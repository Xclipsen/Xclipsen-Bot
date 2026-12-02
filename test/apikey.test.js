const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

process.env.DISCORD_TOKEN ||= 'test-token';

const { InteractionContextType, MessageFlags } = require('discord.js');
const {
  APIKEY_INPUT_ID,
  APIKEY_MODAL_ID,
  REQUEST_FILE_NAME,
  createApiKeyFeature,
  normalizeApiKey
} = require('../src/features/apiKey');
const { parseUserIdList, OWNER_USER_ID } = require('../src/config/env');
const { commands, dmCommands } = require('../src/config/commands');

const OWNER = '885542911511515146';
const STRANGER = '111111111111111111';
const KEY = '0123abcd-4567-89ab-cdef-0123456789ab';

function createExchangeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apikey-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'apikey');
}

function createLogger() {
  const lines = [];
  const push = (...args) => lines.push(args.map((value) => (value instanceof Error ? `${value.message}\n${value.stack}` : String(value))).join(' '));
  return { lines, log: push, warn: push, error: push };
}

function createInteraction({ userId = OWNER, kind = 'modal', value = KEY } = {}) {
  const replies = [];
  return {
    replies,
    user: { id: userId },
    customId: kind === 'modal' ? APIKEY_MODAL_ID : undefined,
    isModalSubmit: () => kind === 'modal',
    fields: { getTextInputValue: (id) => (id === APIKEY_INPUT_ID ? value : '') },
    async reply(payload) { replies.push({ type: 'reply', payload }); },
    async deferReply(payload) { replies.push({ type: 'defer', payload }); },
    async editReply(payload) { replies.push({ type: 'edit', payload }); },
    async showModal(modal) { replies.push({ type: 'modal', payload: modal.toJSON() }); }
  };
}

// Plays the host watcher: on the bot's first poll wait it takes request.json and answers with `result`.
function createHost(exchangeDir, result) {
  const seen = [];
  return {
    seen,
    async wait() {
      const requestPath = path.join(exchangeDir, REQUEST_FILE_NAME);
      if (!fs.existsSync(requestPath)) {
        return;
      }
      const stat = fs.statSync(requestPath);
      const request = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
      seen.push({ request, mode: stat.mode & 0o777, dirMode: fs.statSync(exchangeDir).mode & 0o777 });
      fs.rmSync(requestPath);
      if (result) {
        fs.writeFileSync(path.join(exchangeDir, `result-${request.id}.json`), JSON.stringify({ id: request.id, ...result }));
      }
    }
  };
}

function createFeature({ exchangeDir, env = { HYPIXEL_API_KEY: 'old-key' }, host, logger = createLogger(), clock = { now: 1_000_000 }, allowedUserIds = [OWNER], resultTimeoutMs = 5000 }) {
  let requestCounter = 0;
  const feature = createApiKeyFeature({
    env,
    allowedUserIds,
    exchangeDir,
    resultTimeoutMs,
    pollIntervalMs: 1000,
    now: () => clock.now,
    wait: async (ms) => {
      await host?.wait();
      clock.now += ms;
    },
    createRequestId: () => `${'a'.repeat(31)}${requestCounter++}`,
    logger
  });
  return { feature, env, logger, clock };
}

test('only allowed users get the modal, and the modal submit is checked again', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const { feature, env, logger } = createFeature({ exchangeDir });

  const stranger = createInteraction({ userId: STRANGER, kind: 'command' });
  await feature.handleApiKeyCommand(stranger);
  assert.equal(stranger.replies.length, 1);
  assert.equal(stranger.replies[0].type, 'reply');
  assert.equal(stranger.replies[0].payload.flags, MessageFlags.Ephemeral);
  assert.match(stranger.replies[0].payload.content, /not allowed/);

  const strangerSubmit = createInteraction({ userId: STRANGER });
  assert.equal(await feature.handleModalSubmit(strangerSubmit), true);
  assert.match(strangerSubmit.replies[0].payload.content, /not allowed/);
  assert.equal(strangerSubmit.replies[0].payload.flags, MessageFlags.Ephemeral);
  assert.equal(fs.existsSync(exchangeDir), false, 'a rejected submit must not write anything');
  assert.equal(env.HYPIXEL_API_KEY, 'old-key');
  assert.ok(logger.lines.some((line) => line.includes(STRANGER)));

  const owner = createInteraction({ kind: 'command' });
  await feature.handleApiKeyCommand(owner);
  assert.equal(owner.replies[0].type, 'modal');
  assert.equal(owner.replies[0].payload.custom_id, APIKEY_MODAL_ID);
  assert.equal(owner.replies[0].payload.components[0].components[0].custom_id, APIKEY_INPUT_ID);
});

test('an empty allowlist locks the command for everyone', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const { feature } = createFeature({ exchangeDir, allowedUserIds: [] });
  assert.equal(feature.isEnabled(), false);

  const owner = createInteraction({ kind: 'command' });
  await feature.handleApiKeyCommand(owner);
  assert.match(owner.replies[0].payload.content, /not allowed/);

  const submit = createInteraction();
  await feature.handleModalSubmit(submit);
  assert.match(submit.replies[0].payload.content, /not allowed/);
  assert.equal(fs.existsSync(exchangeDir), false);
});

test('APIKEY_ALLOWED_USER_IDS defaults to the bot owner, and an empty value means nobody', () => {
  assert.equal(OWNER_USER_ID, OWNER);
  assert.deepEqual([...parseUserIdList(undefined, [OWNER])], [OWNER]);
  assert.deepEqual([...parseUserIdList('', [OWNER])], []);
  assert.deepEqual([...parseUserIdList(' 123456789012345678, nope ,222222222222222222', [OWNER])], ['123456789012345678', '222222222222222222']);
});

test('the modal ignores other interactions', async (t) => {
  const { feature } = createFeature({ exchangeDir: createExchangeDir(t) });
  assert.equal(await feature.handleModalSubmit({ isModalSubmit: () => false }), false);
  assert.equal(await feature.handleModalSubmit({ isModalSubmit: () => true, customId: 'other' }), false);
});

test('a valid key is written as a 0600 request file and applied in memory after an ok result', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const host = createHost(exchangeDir, { status: 'ok', keySaved: true, sweeplineHealthy: true });
  const { feature, env } = createFeature({ exchangeDir, host });

  const submit = createInteraction({ value: ` ${KEY.toUpperCase().replace(/-/g, '')} ` });
  assert.equal(await feature.handleModalSubmit(submit), true);

  assert.equal(host.seen.length, 1);
  const [{ request, mode, dirMode }] = host.seen;
  assert.equal(mode, 0o600);
  assert.equal(dirMode, 0o700);
  assert.deepEqual(Object.keys(request).sort(), ['id', 'key', 'requestedAt', 'requestedBy', 'version']);
  assert.equal(request.version, 1);
  assert.match(request.id, /^[0-9a-f]{32}$/);
  assert.equal(request.key, KEY);
  assert.equal(request.requestedBy, OWNER);
  assert.equal(request.requestedAt, new Date(1_000_000).toISOString());

  assert.equal(env.HYPIXEL_API_KEY, KEY);
  assert.deepEqual(submit.replies[0], { type: 'defer', payload: { flags: MessageFlags.Ephemeral } });
  assert.match(submit.replies.at(-1).payload.content, /^Done\./);
  assert.deepEqual(fs.readdirSync(exchangeDir), [], 'request, temp and result files are gone');
});

test('a key Hypixel rejects leaves the bot key unchanged', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const host = createHost(exchangeDir, { status: 'invalid_key', keySaved: false });
  const { feature, env } = createFeature({ exchangeDir, host });

  const submit = createInteraction();
  await feature.handleModalSubmit(submit);
  assert.equal(env.HYPIXEL_API_KEY, 'old-key');
  assert.match(submit.replies.at(-1).payload.content, /rejected this key/);
});

test('malformed keys are refused before anything is written and do not use up attempts', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const { feature } = createFeature({ exchangeDir });
  for (const value of ['abc', `${KEY}0`, 'zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz', 'not a key at all, really not!!!!!']) {
    const submit = createInteraction({ value });
    await feature.handleModalSubmit(submit);
    assert.match(submit.replies[0].payload.content, /does not look like a Hypixel API key/);
    assert.equal(submit.replies[0].payload.flags, MessageFlags.Ephemeral);
  }
  assert.equal(fs.existsSync(exchangeDir), false);
  assert.equal(normalizeApiKey(KEY.toUpperCase()), KEY);
  assert.equal(normalizeApiKey(KEY.replace(/-/g, '')), KEY);
});

test('at most 3 attempts in 10 minutes', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const host = createHost(exchangeDir, { status: 'invalid_key', keySaved: false });
  const clock = { now: 1_000_000 };
  const { feature } = createFeature({ exchangeDir, host, clock });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const submit = createInteraction();
    await feature.handleModalSubmit(submit);
    assert.match(submit.replies.at(-1).payload.content, /rejected this key/);
  }

  const blockedCommand = createInteraction({ kind: 'command' });
  await feature.handleApiKeyCommand(blockedCommand);
  assert.match(blockedCommand.replies[0].payload.content, /at most 3 times in 10 minutes/);

  const blockedSubmit = createInteraction();
  await feature.handleModalSubmit(blockedSubmit);
  assert.match(blockedSubmit.replies[0].payload.content, /at most 3 times in 10 minutes/);
  assert.equal(host.seen.length, 3);

  clock.now += 10 * 60 * 1000;
  const later = createInteraction();
  await feature.handleModalSubmit(later);
  assert.equal(host.seen.length, 4);
});

test('without an answer the request is withdrawn after the timeout', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const { feature, env } = createFeature({ exchangeDir, resultTimeoutMs: 3000 });

  const submit = createInteraction();
  await feature.handleModalSubmit(submit);
  assert.match(submit.replies.at(-1).payload.content, /did not pick up the request within 3 seconds, so it was withdrawn/);
  assert.equal(fs.existsSync(path.join(exchangeDir, REQUEST_FILE_NAME)), false);
  assert.equal(env.HYPIXEL_API_KEY, 'old-key');
});

test('a request the watcher took but did not finish is reported as still running', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const host = createHost(exchangeDir, null);
  const { feature, env } = createFeature({ exchangeDir, host, resultTimeoutMs: 3000 });

  const submit = createInteraction();
  await feature.handleModalSubmit(submit);
  assert.equal(host.seen.length, 1);
  assert.match(submit.replies.at(-1).payload.content, /took the request but did not finish/);
  assert.equal(env.HYPIXEL_API_KEY, 'old-key');
});

test('the key never shows up in logs or replies', async (t) => {
  const exchangeDir = createExchangeDir(t);
  const logger = createLogger();
  const captured = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[method];
    console[method] = (...args) => captured.push(args.map(String).join(' '));
    t.after(() => { console[method] = original; });
  }

  const scenarios = [
    { status: 'ok', keySaved: true },
    { status: 'restart_failed', keySaved: true },
    { status: 'invalid_key', keySaved: false },
    { status: 'something_new' },
    null
  ];
  const replies = [];
  for (const result of scenarios) {
    const host = createHost(exchangeDir, result);
    const { feature } = createFeature({ exchangeDir, host, logger, resultTimeoutMs: 2000 });
    const submit = createInteraction();
    await feature.handleModalSubmit(submit);
    replies.push(...submit.replies);
  }

  // An unwritable exchange folder (a file in its place) must not leak the key either.
  const blockedDir = path.join(path.dirname(exchangeDir), 'blocked');
  fs.writeFileSync(blockedDir, '');
  const { feature } = createFeature({ exchangeDir: path.join(blockedDir, 'apikey'), logger });
  const submit = createInteraction();
  await feature.handleModalSubmit(submit);
  replies.push(...submit.replies);
  assert.match(submit.replies.at(-1).payload.content, /Could not hand the key/);

  const everything = [...logger.lines, ...captured, ...replies.map((entry) => JSON.stringify(entry.payload || {}))].join('\n').toLowerCase();
  assert.ok(logger.lines.length > 0);
  for (const form of [KEY, KEY.replace(/-/g, ''), KEY.slice(0, 8)]) {
    assert.equal(everything.includes(form), false, `found ${form} in logs or replies`);
  }
});

test('/apikey is a DM-only global command and not part of the per-server commands', () => {
  const definition = dmCommands.find((command) => command.name === 'apikey').toJSON();
  assert.deepEqual(definition.contexts, [InteractionContextType.BotDM]);
  assert.equal(commands.some((command) => command.name === 'apikey'), false);
});
