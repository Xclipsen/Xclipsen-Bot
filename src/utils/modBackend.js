function createModBackendClient(env) {
  const baseUrl = String(env.MOD_BACKEND_URL || '').replace(/\/+$/, '');
  const authToken = String(env.MOD_BACKEND_AUTH_TOKEN || '');
  const requestTimeoutMs = 10_000;
  // A cold networth run fetches profiles, auctions, garden and prices, so it may take longer.
  const networthTimeoutMs = 30_000;
  const maximumLinkCodeTtlMs = 15 * 60 * 1000;

  async function request(path, options = {}) {
    if (!baseUrl || !authToken) {
      throw new Error('Mod backend URL or auth token is not configured.');
    }

    const response = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        'Authorization': `Bearer ${authToken}`,
        'Content-Type': 'application/json'
      },
      body: options.body == null ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(requestTimeoutMs)
    });

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('application/json')) {
      throw new Error(`Mod backend returned a non-JSON response (${response.status}).`);
    }

    const payload = await response.json().catch(() => null);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error(`Mod backend returned invalid JSON (${response.status}).`);
    }

    if (!response.ok) {
      throw new Error(`Mod backend request failed (${response.status}).`);
    }

    return payload;
  }

  async function getBridgeLinkedAccount(discordUserId) {
    const payload = await request(`/api/bot/links?discordUserId=${encodeURIComponent(String(discordUserId || ''))}`);
    return payload.account || null;
  }

  async function linkVerifiedBridgeMinecraftAccount(discordUserId, minecraftAccount, metadata = {}) {
    const result = await request('/api/bot/links/upsert', {
      method: 'POST',
      body: {
        discordUserId,
        minecraftUsernames: [minecraftAccount.name],
        minecraftAccounts: [minecraftAccount],
        discordUsername: metadata.discordUsername,
        discordDisplayName: metadata.discordDisplayName
      }
    });

    if (result.ok === false) {
      const error = String(result.error || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .trim()
        .slice(0, 200);
      return { ok: false, error: error || 'The Minecraft account could not be linked.' };
    }

    const modLink = await request('/api/bot/links/issue-code', {
      method: 'POST',
      body: {
        discordUserId,
        minecraftUuid: minecraftAccount.uuid
      }
    });
    const code = modLink.code;
    const expiresAt = modLink.expiresAt;
    const linkedAccount = modLink.account;
    const now = Date.now();
    if (
      result.ok !== true ||
      !result.account || typeof result.account !== 'object' || Array.isArray(result.account) ||
      typeof code !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(code) ||
      !Number.isFinite(expiresAt) || expiresAt <= now || expiresAt > now + maximumLinkCodeTtlMs ||
      linkedAccount?.uuid !== minecraftAccount.uuid || linkedAccount?.name !== minecraftAccount.name
    ) {
      throw new Error('Mod backend returned an invalid link-code response.');
    }

    return { ...result, modLink };
  }

  async function removeBridgeLinkedAccount(discordUserId) {
    return request('/api/bot/links/remove', {
      method: 'POST',
      body: { discordUserId }
    });
  }

  async function removeBridgeMinecraftUsername(discordUserId, minecraftUsername) {
    return request('/api/bot/links/remove-username', {
      method: 'POST',
      body: { discordUserId, minecraftUsername }
    });
  }

  async function setBridgeEventPreference(discordUserId, eventKey, enabled) {
    return request('/api/bot/links/event-preference', {
      method: 'POST',
      body: { discordUserId, eventKey, enabled }
    });
  }

  async function findBridgeLinkByMinecraftUsername(username) {
    const payload = await request(`/api/link/status?playerName=${encodeURIComponent(String(username || ''))}`);
    if (!payload.linked) {
      return null;
    }

    return {
      discordUserId: payload.discordUserId,
      entry: {
        discordDisplayName: payload.discordDisplayName,
        minecraftUsernames: payload.minecraftUsernames || [],
        preferredMinecraftUsername: payload.preferredMinecraftUsername || '',
        requiresHypixelVerification: payload.requiresHypixelVerification === true,
        eventPreferences: payload.eventPreferences || {}
      }
    };
  }

  async function listHideonleafStats() {
    const payload = await request('/api/bot/hideonleaf');
    return Array.isArray(payload.entries) ? payload.entries : [];
  }

  // Public route; the backend calculates and caches the networth (5 min), the bot only shows it.
  // `profile` is a profile name or id; errors carry `code` and, for profile_not_found, `profiles`.
  async function getSkyblockNetworth(username, profile = null) {
    if (!baseUrl) {
      throw new NetworthError('backend_unconfigured', 'The networth service is not configured.');
    }

    const params = new URLSearchParams({ username: String(username || '') });
    if (profile) {
      params.set('profile', String(profile));
    }

    let response;
    try {
      response = await fetch(`${baseUrl}/api/skyblock/networth?${params}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(networthTimeoutMs)
      });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      throw new NetworthError(
        timedOut ? 'backend_timeout' : 'backend_unreachable',
        timedOut
          ? 'The networth calculation took too long. Try again in a moment.'
          : 'The networth service is not reachable right now. Try again later.'
      );
    }

    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.toLowerCase().includes('application/json')
      ? await response.json().catch(() => null)
      : null;
    const validPayload = payload && typeof payload === 'object' && !Array.isArray(payload);

    if (!response.ok || (validPayload && payload.ok === false)) {
      const code = validPayload && typeof payload.code === 'string' ? payload.code : null;
      const profiles = validPayload && Array.isArray(payload.profiles) ? payload.profiles : [];
      throw new NetworthError(
        code || (response.status === 429 ? 'backend_rate_limited' : 'backend_error'),
        describeNetworthError({ code, status: response.status, username, profile, profiles }),
        { status: response.status, profiles }
      );
    }

    if (
      !validPayload || payload.ok !== true ||
      typeof payload.username !== 'string' || !payload.username ||
      !Number.isFinite(payload.networth) ||
      !Array.isArray(payload.categoryOrder) ||
      !payload.categories || typeof payload.categories !== 'object'
    ) {
      throw new NetworthError('backend_invalid_response', 'The networth service sent an invalid answer. Try again later.');
    }

    return payload;
  }

  return {
    getBridgeLinkedAccount,
    linkVerifiedBridgeMinecraftAccount,
    removeBridgeLinkedAccount,
    removeBridgeMinecraftUsername,
    setBridgeEventPreference,
    findBridgeLinkByMinecraftUsername,
    listHideonleafStats,
    getSkyblockNetworth
  };
}

class NetworthError extends Error {
  constructor(code, message, { status = null, profiles = [] } = {}) {
    super(message);
    this.name = 'NetworthError';
    this.code = code;
    this.status = status;
    this.profiles = profiles;
  }
}

// Shown inside inline code, so backticks and line breaks are removed.
function quoteName(value) {
  return `\`${String(value || '').replace(/[`\r\n]/g, '').slice(0, 40) || '?'}\``;
}

function describeProfiles(profiles) {
  const names = profiles
    .filter((profile) => profile && typeof profile.name === 'string' && profile.name)
    .map((profile) => `${quoteName(profile.name)}${profile.selected ? ' (selected)' : ''}`);
  return names.length > 0 ? ` Available profiles: ${names.join(', ')}.` : '';
}

// Error codes of GET /api/skyblock/networth (see the networth contract in the mod backend).
function describeNetworthError({ code, status, username, profile, profiles }) {
  switch (code) {
    case 'invalid_username':
      return `${quoteName(username)} is not a valid Minecraft username.`;
    case 'not_found':
      return `No Minecraft player named ${quoteName(username)} was found.`;
    case 'no_skyblock_profiles':
      return `${quoteName(username)} has no SkyBlock profiles.`;
    case 'profile_not_found':
      return `${quoteName(username)} has no SkyBlock profile named ${quoteName(profile)}.${describeProfiles(profiles)}`;
    case 'hypixel_rate_limited':
      return 'The Hypixel API is rate limited right now. Try again in a minute.';
    case 'hypixel_key_invalid':
    case 'hypixel_key_missing':
      return 'The networth service has no working Hypixel API key right now. Try again later.';
    case 'hypixel_error':
      return 'The Hypixel API did not answer. Try again later.';
    case 'mojang_error':
      return 'Could not look up the Minecraft account right now. Try again later.';
    case 'prices_unavailable':
      return 'Item prices are not available right now. Try again in a few minutes.';
    default:
      return status === 429
        ? 'Too many networth requests right now. Try again in a minute.'
        : 'Could not calculate the networth right now. Try again later.';
  }
}

module.exports = { createModBackendClient, NetworthError };
