process.env.DISCORD_TOKEN ||= 'test-token';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { embedLength } = require('discord.js');
const { createNetworthFeature, formatCoins, CATEGORY_FALLBACK_ICONS } = require('../src/features/networth');
const { createModBackendClient } = require('../src/utils/modBackend');
const { createHelpFeature } = require('../src/features/help');
const { commands, commandNames } = require('../src/config/commands');

const BACKEND_URL = 'https://backend.test';
const UUID = '0123456789abcdef0123456789abcdef';
const PROFILE_ID = 'aaaaaaaa000040008000000000000001';
const NOW = 1797000180000;
const RESPONSE = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'networth-response.json'), 'utf8'));
const SELECT_ID = `nw:${UUID}:${PROFILE_ID}:TestPlayer`;

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

// Fakes the backend behind a real mod backend client; `answer(url)` returns [status, body].
function fixture(t, { answer = () => [200, RESPONSE], linkedAccount = { minecraftUsernames: ['linked'] }, appEmojis } = {}) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url: new URL(url), options });
    const [status, body] = await answer(new URL(url));
    return jsonResponse(status, body);
  });
  const networthApi = createModBackendClient({ MOD_BACKEND_URL: `${BACKEND_URL}/`, MOD_BACKEND_AUTH_TOKEN: 'secret' });
  const linkStore = { getBridgeLinkedAccount: async () => linkedAccount };
  return { requests, networthApi, feature: createNetworthFeature({ networthApi, linkStore, appEmojis, now: () => NOW }) };
}

async function runCommand(feature, options = {}) {
  const replies = [];
  await feature.handleNetworthCommand({
    user: { id: '123456789012345678' },
    options: { getString: (name) => options[name] ?? null },
    deferReply: async () => {},
    editReply: async (payload) => { replies.push(payload); }
  });
  assert.equal(replies.length, 1);
  return replies[0];
}

async function runSelect(feature, { customId = SELECT_ID, values, kind = 'select', content = '' }) {
  const calls = [];
  const record = (type) => async (payload) => { calls.push({ type, payload }); };
  const handled = await feature.handleNetworthSelect({
    customId,
    values,
    message: { content },
    isStringSelectMenu: () => kind === 'select',
    reply: record('reply'),
    deferUpdate: record('deferUpdate'),
    editReply: record('editReply'),
    followUp: record('followUp')
  });
  return { handled, calls };
}

function selectMenu(reply) {
  return reply.components[0].toJSON().components[0];
}

test('the overview shows totals, coins, categories in backend order and marks the extras', async (t) => {
  const { feature, requests } = fixture(t);
  const reply = await runCommand(feature, { player: 'TestPlayer', profile: 'apple' });

  assert.equal(requests.length, 1);
  assert.equal(requests[0].url.origin + requests[0].url.pathname, `${BACKEND_URL}/api/skyblock/networth`);
  assert.equal(requests[0].url.searchParams.get('username'), 'TestPlayer');
  assert.equal(requests[0].url.searchParams.get('profile'), 'apple');
  assert.equal(requests[0].options.headers.Authorization, undefined, 'public route, no bot token');

  assert.equal(reply.content, undefined);
  const embed = reply.embeds[0].toJSON();
  assert.equal(embed.title, "TestPlayer's Networth on Apple");
  assert.equal(embed.description, [
    '## 💰 12.35B',
    '**Total networth:** 12,345,678,902 coins',
    '🔓 **Unsoulbound:** 9.88B · 💧 **Liquid:** 9B',
    '👛 **Purse:** 3.9B · 🏦 **Bank:** 1.1B · 💳 **Personal Bank:** 1.1B'
  ].join('\n'));
  assert.deepEqual(embed.fields.map(({ name, value }) => ({ name, value })), [
    { name: 'Categories', value: '🛡️ **Armor:** 1.3B\n🎒 **Inventory:** 2.4B\n🐾 **Pets:** 950K\n✨ **Essence:** 75M' },
    { name: '✦ Extras (not counted by SkyHelper)', value: '🗃️ **Hunting Box:** 300M\n🔮 **Attributes:** 45M' }
  ]);
  assert.equal(embed.footer.text, 'Prices: SkyHelper prices + Hypixel Bazaar (updated 3 min ago) · Calculated 1 min ago (cached, refreshes every 5 min)');
  assert.equal(embed.timestamp, new Date(RESPONSE.calculatedAt).toISOString());

  const menu = selectMenu(reply);
  assert.equal(menu.custom_id, SELECT_ID);
  assert.ok(menu.custom_id.length <= 100);
  assert.ok(`nw:${UUID}:${PROFILE_ID}:${'n'.repeat(16)}`.length <= 100);
  assert.deepEqual(menu.options.map((option) => [option.value, option.description, option.default, option.emoji?.name]), [
    ['overview', 'Total 12.35B', true, '💰'],
    ['armor', '1.3B', false, '🛡️'],
    ['inventory', '2.4B', false, '🎒'],
    ['pets', '950K', false, '🐾'],
    ['essence', '75M', false, '✨'],
    ['hunting_box', '300M · ✦ not counted by SkyHelper', false, '🗃️'],
    ['attributes', '45M · ✦ not counted by SkyHelper', false, '🔮']
  ]);
});

test('the overview warns when the inventory API is off', async (t) => {
  const response = { ...RESPONSE, apiAccess: { ...RESPONSE.apiAccess, inventory: false }, cached: false };
  const { feature } = fixture(t, { answer: () => [200, response] });
  const embed = (await runCommand(feature, { player: 'TestPlayer' })).embeds[0].toJSON();
  assert.match(embed.description, /\n\n⚠️ \*\*Inventory API is off:\*\* inventory, ender chest/);
  assert.equal(embed.footer.text, 'Prices: SkyHelper prices + Hypixel Bazaar (updated 3 min ago) · Calculated 1 min ago');
});

test('the category menu opens the top items and leads back to the overview', async (t) => {
  const { feature, requests } = fixture(t);
  const inventory = await runSelect(feature, { values: ['inventory'], content: 'Using linked username `TestPlayer`.' });
  assert.equal(inventory.handled, true);
  assert.deepEqual(inventory.calls.map((call) => call.type), ['deferUpdate', 'editReply']);
  assert.equal(requests[0].url.searchParams.get('username'), 'TestPlayer');
  assert.equal(requests[0].url.searchParams.get('profile'), 'aaaaaaaa-0000-4000-8000-000000000001');

  const payload = inventory.calls[1].payload;
  assert.equal(payload.content, 'Using linked username `TestPlayer`.');
  const embed = payload.embeds[0].toJSON();
  assert.equal(embed.title, "TestPlayer's Networth on Apple – Inventory");
  assert.equal(embed.description, [
    '## 🎒 2.4B',
    '**Value:** 2,400,000,000 coins (unsoulbound: 2.3B)',
    '',
    '🥇 Hyperion — 2.1B',
    '🥈 Enchanted \\*Diamond\\* Block ×64 — 200M',
    '🥉 Dungeon Stone — 100M 🔒',
    '',
    'Showing the top 3 of 40 entries.\n🔒 = soulbound'
  ].join('\n'));
  assert.equal(selectMenu(payload).options.find((option) => option.default).value, 'inventory');

  const extra = await runSelect(feature, { values: ['attributes'] });
  assert.match(extra.calls[1].payload.embeds[0].toJSON().description, /✦ Not counted by SkyHelper\.\n💧 Not liquid/);

  const back = await runSelect(feature, { values: ['overview'] });
  assert.equal(back.calls[1].payload.embeds[0].toJSON().title, "TestPlayer's Networth on Apple");
  assert.equal(selectMenu(back.calls[1].payload).options[0].default, true);
});

test('uploaded application emojis replace the Unicode icons in text and in the menu', async (t) => {
  const uploaded = { nw_networth: '111111111111111111', nw_armor: '222222222222222222' };
  const appEmojis = {
    get: (name, fallback = '') => (uploaded[name] ? `<:${name}:${uploaded[name]}>` : fallback),
    url: () => null,
    has: (name) => Boolean(uploaded[name]),
    sync: async () => {}
  };
  const { feature } = fixture(t, { appEmojis });
  const reply = await runCommand(feature, { player: 'TestPlayer' });
  const embed = reply.embeds[0].toJSON();
  assert.match(embed.description, /^## <:nw_networth:111111111111111111> 12\.35B\n/);
  assert.match(embed.fields[0].value, /^<:nw_armor:222222222222222222> \*\*Armor:\*\* 1\.3B\n🎒 \*\*Inventory:\*\*/);

  const options = selectMenu(reply).options;
  assert.deepEqual(options[0].emoji, { animated: false, name: 'nw_networth', id: '111111111111111111' });
  assert.deepEqual(options.find((option) => option.value === 'armor').emoji, { animated: false, name: 'nw_armor', id: '222222222222222222' });
  assert.deepEqual(options.find((option) => option.value === 'pets').emoji, { name: '🐾' });

  const detail = await runSelect(feature, { values: ['armor'] });
  assert.match(detail.calls[1].payload.embeds[0].toJSON().description, /^## <:nw_armor:222222222222222222> 1\.25B\n/);
});

test('every category with a fallback icon has an application emoji in the manifest', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'assets', 'app-emojis', 'manifest.json'), 'utf8'));
  const names = ['networth', 'unsoulbound', 'liquid', 'purse', 'personal_bank', ...Object.keys(CATEGORY_FALLBACK_ICONS)].map((key) => `nw_${key}`);
  for (const name of names) {
    assert.ok(manifest[name], `${name} is missing in the manifest`);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'assets', 'app-emojis', manifest[name].file)), `${manifest[name].file} is missing`);
  }
});

test('the menu asks the backend by profile id', async (t) => {
  const { feature, requests } = fixture(t, {
    answer: (url) => (url.searchParams.get('profile') === 'aaaaaaaa-0000-4000-8000-000000000001'
      ? [200, RESPONSE]
      : [404, { ok: false, code: 'profile_not_found', error: 'no such profile', profiles: RESPONSE.profiles }])
  });
  const result = await runSelect(feature, { values: ['armor'] });
  assert.deepEqual(result.calls.map((call) => call.type), ['deferUpdate', 'editReply']);
  assert.deepEqual(requests.map((request) => request.url.searchParams.get('profile')), ['aaaaaaaa-0000-4000-8000-000000000001']);
  assert.equal(result.calls[1].payload.embeds[0].toJSON().title, "TestPlayer's Networth on Apple – Armor");

  const gone = await runSelect(feature, { customId: `nw:${UUID}:${'c'.repeat(32)}:TestPlayer`, values: ['armor'] });
  assert.equal(gone.calls[1].type, 'followUp');
  assert.match(gone.calls[1].payload.content, /no longer available/);
});

test('categories outside every total are marked as shown only', async (t) => {
  const rift = { label: 'Rift', total: 2000000000, unsoulboundTotal: 2000000000, liquid: false, extra: true, counted: false, itemCount: 1,
    items: [{ name: 'Celestial Starstone', id: 'CELESTIAL_STARSTONE', count: 1, price: 2000000000, soulbound: false }] };
  const answer = { ...RESPONSE, categories: { ...RESPONSE.categories, rift } };
  const { feature } = fixture(t, { answer: () => [200, answer] });
  const reply = await runCommand(feature, {});
  const extras = reply.embeds[0].toJSON().fields.find((field) => field.name.includes('Extras'));
  assert.match(extras.value, /🌀 \*\*Rift:\*\* 2B \*\(shown only, not counted\)\*/);
  assert.equal(selectMenu(reply).options.find((option) => option.value === 'rift').description, '2B · shown only, not counted');

  const detail = await runSelect(feature, { values: ['rift'] });
  const description = detail.calls[1].payload.embeds[0].toJSON().description;
  assert.match(description, /🚫 Shown only: not part of any networth total\./);
  assert.doesNotMatch(description, /Not liquid/);
});

test('broken or foreign menu ids are rejected without asking the backend', async (t) => {
  const { feature, requests } = fixture(t);
  for (const customId of ['nw:broken', `nw:${UUID}:${PROFILE_ID}:bad:name`, `nw:${UUID}:${PROFILE_ID}:`]) {
    const result = await runSelect(feature, { customId, values: ['armor'] });
    assert.equal(result.handled, true);
    assert.match(result.calls[0].payload.content, /expired\. Run `\/networth` again/);
  }
  assert.equal((await runSelect(feature, { customId: 'trophy-fish-select:x:y', values: ['a'] })).handled, false);
  assert.equal((await runSelect(feature, { values: ['armor'], kind: 'button' })).handled, false);
  assert.equal(requests.length, 0);
});

test('backend error codes become friendly messages', async (t) => {
  const cases = [
    [400, { ok: false, code: 'invalid_username', error: 'x' }, '`Bad-Name` is not a valid Minecraft username.'],
    [404, { ok: false, code: 'not_found', error: 'x' }, 'No Minecraft player named `Bad-Name` was found.'],
    [404, { ok: false, code: 'no_skyblock_profiles', error: 'x' }, '`Bad-Name` has no SkyBlock profiles.'],
    [404, { ok: false, code: 'profile_not_found', error: 'x', profiles: RESPONSE.profiles },
      '`Bad-Name` has no SkyBlock profile named `Cherry`. Available profiles: `Apple` (selected), `Banana`.'],
    [429, { ok: false, code: 'hypixel_rate_limited', error: 'x' }, 'The Hypixel API is rate limited right now. Try again in a minute.'],
    [503, { ok: false, code: 'hypixel_key_invalid', error: 'x' }, 'The networth service has no working Hypixel API key right now. Try again later.'],
    [503, { ok: false, code: 'hypixel_key_missing', error: 'x' }, 'The networth service has no working Hypixel API key right now. Try again later.'],
    [502, { ok: false, code: 'hypixel_error', error: 'x' }, 'The Hypixel API did not answer. Try again later.'],
    [502, { ok: false, code: 'mojang_error', error: 'x' }, 'Could not look up the Minecraft account right now. Try again later.'],
    [503, { ok: false, code: 'prices_unavailable', error: 'x' }, 'Item prices are not available right now. Try again in a few minutes.'],
    [429, { error: 'rate limit exceeded' }, 'Too many networth requests right now. Try again in a minute.'],
    [500, { error: 'boom' }, 'Could not calculate the networth right now. Try again later.'],
    [200, { ok: true, username: 'x' }, 'The networth service sent an invalid answer. Try again later.']
  ];
  for (const [status, body, message] of cases) {
    const { feature, networthApi } = fixture(t, { answer: () => [status, body] });
    const reply = await runCommand(feature, { player: 'Bad-Name', profile: 'Cherry' });
    assert.equal(reply.content, message);
    assert.equal(reply.embeds, undefined);
    await assert.rejects(networthApi.getSkyblockNetworth('Bad-Name', 'Cherry'), (error) => error.code === (body.code
      || (status === 429 ? 'backend_rate_limited' : status === 200 ? 'backend_invalid_response' : 'backend_error')));
  }

  t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('timed out', 'TimeoutError'); });
  const client = createModBackendClient({ MOD_BACKEND_URL: BACKEND_URL });
  await assert.rejects(client.getSkyblockNetworth('TestPlayer'), { code: 'backend_timeout', message: 'The networth calculation took too long. Try again in a moment.' });
  await assert.rejects(createModBackendClient({}).getSkyblockNetworth('TestPlayer'), { code: 'backend_unconfigured' });
});

test('without player: the linked username is used and named in the reply', async (t) => {
  const { feature, requests } = fixture(t);
  const reply = await runCommand(feature, {});
  assert.equal(requests[0].url.searchParams.get('username'), 'linked');
  assert.equal(requests[0].url.searchParams.has('profile'), false);
  assert.equal(reply.content, 'Using linked username `TestPlayer`.');
  assert.equal(reply.embeds[0].toJSON().title, "TestPlayer's Networth on Apple");

  const unlinked = fixture(t, { linkedAccount: null });
  const notLinked = await runCommand(unlinked.feature, {});
  assert.match(notLinked.content, /^No `player:` given and no linked Minecraft account found\./);
  assert.equal(unlinked.requests.length, 0);
});

test('/networth and /nw are registered with player and profile options and listed in /help', async () => {
  for (const name of [commandNames.networth, commandNames.nw]) {
    const command = commands.find((entry) => entry.name === name).toJSON();
    assert.deepEqual(command.options.map((option) => [option.name, option.required]), [['player', false], ['profile', false]]);
  }

  const replies = [];
  await createHelpFeature().handleHelpCommand({
    options: { getString: () => 'player-tools' },
    reply: async (payload) => { replies.push(payload); }
  });
  const embeds = replies[0].embeds.map((embed) => embed.toJSON());
  assert.ok(embeds.every((embed) => embed.fields.length <= 25));
  assert.ok(embeds.reduce((sum, embed) => sum + embedLength(embed), 0) <= 6000);
  assert.ok(embeds.flatMap((embed) => embed.fields).some((field) => field.name.startsWith('/networth')));
});

test('coin values are shortened', () => {
  assert.deepEqual(
    [0, 950, 999.6, 1500, 999960, 1234567, 999960000, 2.5e12, Number.NaN].map((value) => formatCoins(value)),
    ['0', '950', '1K', '1.5K', '1M', '1.2M', '1B', '2.5T', 'Unknown']
  );
  assert.equal(formatCoins(12345678901.5, 2), '12.35B');
});

test('with more than 24 categories the select keeps the most valuable ones in backend order', async (t) => {
  const keys = Array.from({ length: 30 }, (_, index) => `cat_${index}`);
  const categories = Object.fromEntries(keys.map((key, index) => [key, {
    label: `Cat ${index}`, total: (index % 2 === 0 ? 1000 : 1) * (index + 1), unsoulboundTotal: 0, liquid: true, extra: false, itemCount: 0, items: []
  }]));
  const { feature } = fixture(t, { answer: () => [200, { ...RESPONSE, categoryOrder: keys, categories }] });
  const reply = await runCommand(feature, { player: 'TestPlayer' });
  const values = selectMenu(reply).options.map((option) => option.value);
  assert.equal(values.length, 25);
  assert.equal(values[0], 'overview');
  // The six smallest (odd indexes 1..11) are dropped; even ones always stay.
  assert.deepEqual(values.slice(1), keys.filter((key, index) => index % 2 === 0 || index > 11));
});

test('a category list over one field is spread evenly over the fields', async (t) => {
  const keys = Array.from({ length: 30 }, (_, index) => `cat_${index}`);
  const categories = Object.fromEntries(keys.map((key, index) => [key, {
    label: `Category number ${index}`, total: 1e9 + index, unsoulboundTotal: 0, liquid: true, extra: false, itemCount: 0, items: []
  }]));
  const appEmojis = { get: (name) => `<:${name}:1533219153102508116>`, url: () => null, has: () => true, sync: async () => {} };
  const { feature } = fixture(t, { appEmojis, answer: () => [200, { ...RESPONSE, categoryOrder: keys, categories }] });
  const embed = (await runCommand(feature, { player: 'TestPlayer' })).embeds[0].toJSON();
  assert.ok(embedLength(embed) <= 6000);
  assert.deepEqual(embed.fields.map((field) => field.value.split('\n').length), [15, 15]);
  assert.deepEqual(embed.fields.map((field) => field.name), ['Categories', '​']);
  assert.ok(embed.fields.every((field) => field.value.length <= 1024));
});
