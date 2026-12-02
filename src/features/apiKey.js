const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {
  ActionRowBuilder,
  MessageFlags,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} = require('discord.js');

// /apikey: the owner enters a new Hypixel API key in a modal. The bot never applies it itself;
// it drops a request file into data/apikey/ (mounted from the host), where the host watcher
// (deploy/apikey/sweepline-apikey-apply) checks the key with Hypixel, swaps it in Sweepline's and
// the bot's env files and answers with a result file. The key is never logged or echoed.
const APIKEY_MODAL_ID = 'apikey:modal';
const APIKEY_INPUT_ID = 'apikey:key';
const REQUEST_FILE_NAME = 'request.json';
const REQUEST_VERSION = 1;
const RATE_LIMIT_MAX_ATTEMPTS = 3;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const DEFAULT_RESULT_TIMEOUT_MS = 150 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 1000;
const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const RESULT_MESSAGES = {
  ok: 'Done. Hypixel accepted the new key, Sweepline and the mod backend were restarted, and the bot uses the new key now.',
  restart_failed: 'Hypixel accepted the new key and it is saved for Sweepline, the mod backend and the bot, but a restart failed (Sweepline not healthy or mod backend not recreated). Check `journalctl -u sweepline-apikey.service`. The bot uses the new key now.',
  invalid_key: 'Hypixel rejected this key. Nothing was changed.',
  hypixel_unavailable: 'Could not check the key because Hypixel is unreachable or returned an error. Nothing was changed, try again later.',
  hypixel_throttled: 'Hypixel is rate limiting right now, so the key could not be checked. Nothing was changed, try again in a few minutes.',
  rate_limited: 'Too many key changes in the last 10 minutes. Nothing was changed, try again later.',
  expired: 'The request was too old when the host picked it up. Nothing was changed, please try again.',
  bad_request: 'The host could not read the request. Nothing was changed.',
  internal_error: 'The host failed while applying the key. Check `journalctl -u sweepline-apikey.service`.'
};

// Hypixel keys are UUIDs; accepts them with or without dashes and returns the dashed lower-case form, or null.
function normalizeApiKey(value) {
  const compact = String(value || '').trim().toLowerCase().replace(/-/g, '');
  if (!/^[0-9a-f]{32}$/.test(compact)) {
    return null;
  }

  const dashed = `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
  return KEY_PATTERN.test(dashed) ? dashed : null;
}

function defaultWait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function createApiKeyFeature({
  env,
  allowedUserIds,
  exchangeDir,
  resultTimeoutMs = DEFAULT_RESULT_TIMEOUT_MS,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  now = () => Date.now(),
  wait = defaultWait,
  createRequestId = () => crypto.randomBytes(16).toString('hex'),
  logger = console
}) {
  const allowed = new Set([...(allowedUserIds || [])].map(String));
  const attempts = [];
  let pendingRequestId = null;

  function isEnabled() {
    return allowed.size > 0 && Boolean(exchangeDir);
  }

  function isAllowed(interaction) {
    return allowed.has(String(interaction.user?.id || ''));
  }

  function pruneAttempts() {
    const cutoff = now() - RATE_LIMIT_WINDOW_MS;
    while (attempts.length > 0 && attempts[0] <= cutoff) {
      attempts.shift();
    }
  }

  // Milliseconds until the next attempt is allowed, or 0 when one is free.
  function getRetryDelayMs() {
    pruneAttempts();
    if (attempts.length < RATE_LIMIT_MAX_ATTEMPTS) {
      return 0;
    }

    return Math.max(1000, attempts[0] + RATE_LIMIT_WINDOW_MS - now());
  }

  function buildRequest(key, userId) {
    return {
      version: REQUEST_VERSION,
      id: createRequestId(),
      key,
      requestedBy: String(userId),
      requestedAt: new Date(now()).toISOString()
    };
  }

  // Temp file (0600, never overwritten) plus rename, so the watcher only ever sees a complete file.
  function writeRequestFile(request) {
    fs.mkdirSync(exchangeDir, { recursive: true, mode: 0o700 });
    const tempPath = path.join(exchangeDir, `.request-${request.id}.tmp`);
    try {
      const fd = fs.openSync(tempPath, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(request));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tempPath, path.join(exchangeDir, REQUEST_FILE_NAME));
    } catch (error) {
      fs.rmSync(tempPath, { force: true });
      throw error;
    }
  }

  // Removes request.json when it is still ours; false when the watcher already took it.
  function withdrawRequest(requestId) {
    const requestPath = path.join(exchangeDir, REQUEST_FILE_NAME);
    try {
      const pending = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
      if (pending?.id === requestId) {
        fs.rmSync(requestPath, { force: true });
        return true;
      }
    } catch {
      // Already taken by the watcher.
    }
    return false;
  }

  function readResult(requestId) {
    const resultPath = path.join(exchangeDir, `result-${requestId}.json`);
    let raw;
    try {
      raw = fs.readFileSync(resultPath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }

    fs.rmSync(resultPath, { force: true });
    try {
      const result = JSON.parse(raw);
      return result && typeof result === 'object' && result.id === requestId ? result : { id: requestId, status: 'bad_result' };
    } catch {
      return { id: requestId, status: 'bad_result' };
    }
  }

  async function waitForResult(requestId) {
    const deadline = now() + resultTimeoutMs;
    for (;;) {
      const result = readResult(requestId);
      if (result) {
        return result;
      }
      if (now() >= deadline) {
        return null;
      }
      await wait(pollIntervalMs);
    }
  }

  function describeResult(result, withdrawn) {
    const seconds = Math.round(resultTimeoutMs / 1000);
    if (!result && withdrawn) {
      return `The host watcher did not pick up the request within ${seconds} seconds, so it was withdrawn and nothing was changed. Is \`sweepline-apikey.path\` enabled on the server?`;
    }
    if (!result) {
      return `The host watcher took the request but did not finish within ${seconds} seconds. It may still apply the key; check \`journalctl -u sweepline-apikey.service\`. The bot keeps its current key until it is restarted.`;
    }

    return RESULT_MESSAGES[result.status] || `The host answered with an unexpected result (\`${String(result.status).slice(0, 40)}\`). Check \`journalctl -u sweepline-apikey.service\`.`;
  }

  async function reject(interaction, source) {
    logger.warn(`Rejected ${source} from Discord user ${interaction.user?.id || 'unknown'}.`);
    await interaction.reply({ content: 'You are not allowed to use this command.', flags: MessageFlags.Ephemeral });
  }

  function buildModal() {
    return new ModalBuilder()
      .setCustomId(APIKEY_MODAL_ID)
      .setTitle('New Hypixel API key')
      .addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
        .setCustomId(APIKEY_INPUT_ID)
        .setLabel('Hypixel API key (Sweepline and the bot)')
        .setStyle(TextInputStyle.Short)
        .setPlaceholder('xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx')
        .setMinLength(32)
        .setMaxLength(36)
        .setRequired(true)));
  }

  function formatRetry(ms) {
    return `${Math.ceil(ms / 60_000)} min`;
  }

  async function handleApiKeyCommand(interaction) {
    if (!isAllowed(interaction) || !isEnabled()) {
      await reject(interaction, '/apikey');
      return;
    }

    if (pendingRequestId) {
      await interaction.reply({ content: 'A key change is still running. Wait for its result first.', flags: MessageFlags.Ephemeral });
      return;
    }

    const retryDelayMs = getRetryDelayMs();
    if (retryDelayMs > 0) {
      await interaction.reply({ content: `You can change the key at most ${RATE_LIMIT_MAX_ATTEMPTS} times in 10 minutes. Try again in ${formatRetry(retryDelayMs)}.`, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.showModal(buildModal());
  }

  // Returns true when the interaction was the /apikey modal (handled or rejected).
  async function handleModalSubmit(interaction) {
    if (!interaction.isModalSubmit?.() || interaction.customId !== APIKEY_MODAL_ID) {
      return false;
    }

    if (!isAllowed(interaction) || !isEnabled()) {
      await reject(interaction, 'the /apikey modal');
      return true;
    }

    const key = normalizeApiKey(interaction.fields.getTextInputValue(APIKEY_INPUT_ID));
    if (!key) {
      await interaction.reply({ content: 'That does not look like a Hypixel API key (a UUID such as `xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`). Nothing was changed.', flags: MessageFlags.Ephemeral });
      return true;
    }

    if (pendingRequestId) {
      await interaction.reply({ content: 'A key change is still running. Wait for its result first.', flags: MessageFlags.Ephemeral });
      return true;
    }

    const retryDelayMs = getRetryDelayMs();
    if (retryDelayMs > 0) {
      await interaction.reply({ content: `You can change the key at most ${RATE_LIMIT_MAX_ATTEMPTS} times in 10 minutes. Try again in ${formatRetry(retryDelayMs)}.`, flags: MessageFlags.Ephemeral });
      return true;
    }

    attempts.push(now());
    const request = buildRequest(key, interaction.user.id);
    pendingRequestId = request.id;
    try {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      try {
        writeRequestFile(request);
      } catch (error) {
        logger.error(`Could not write the API key request ${request.id}: ${error.code || error.name}`);
        await interaction.editReply({ content: 'Could not hand the key to the host watcher (the data/apikey folder is not writable). Nothing was changed.' });
        return true;
      }

      logger.log(`Hypixel API key change requested (request ${request.id}).`);
      await interaction.editReply({ content: 'Checking the key with Hypixel and applying it. This takes up to a minute.' });
      const result = await waitForResult(request.id);
      const withdrawn = result ? false : withdrawRequest(request.id);

      // The host only reports keySaved after Hypixel accepted the key and both env files were written.
      if (result?.keySaved === true && (result.status === 'ok' || result.status === 'restart_failed')) {
        env.HYPIXEL_API_KEY = key;
        logger.log(`Hypixel API key updated in memory (request ${request.id}).`);
      }

      logger.log(`Hypixel API key request ${request.id} finished: ${result ? String(result.status).slice(0, 40) : 'timeout'}.`);
      await interaction.editReply({ content: describeResult(result, withdrawn) });
      return true;
    } finally {
      pendingRequestId = null;
    }
  }

  return {
    isEnabled,
    isAllowed,
    handleApiKeyCommand,
    handleModalSubmit,
    buildRequest
  };
}

module.exports = {
  APIKEY_MODAL_ID,
  APIKEY_INPUT_ID,
  REQUEST_FILE_NAME,
  RATE_LIMIT_MAX_ATTEMPTS,
  RATE_LIMIT_WINDOW_MS,
  createApiKeyFeature,
  normalizeApiKey
};
