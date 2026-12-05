const test = require('node:test');
const assert = require('node:assert/strict');
const { pinRolePanel, moveTrackedPostsAfterPanels } = require('../src/features/setupHub/rolePanels');
const { createSetupHub } = require('../src/features/setupHub');
const { interactionIds } = require('../src/config/interactionIds');

test('pin uses current Discord endpoint and skips already pinned panels', async () => {
  const paths = [];
  const message = { id: '20', channelId: '100', client: { rest: { put: async path => paths.push(path) } } };
  assert.equal(await pinRolePanel(message), null);
  assert.deepEqual(paths, ['/channels/100/messages/pins/20']);
  message.pinned = true;
  await pinRolePanel(message);
  assert.equal(paths.length, 1);
});
test('pin failure is nonfatal and explains the missing permission', async () => {
  const warning = await pinRolePanel({ id: '20', channelId: '100', client: { rest: { put: async () => { throw { code: 50013 }; } } } });
  assert.match(warning, /Pin Messages/);
});
test('tracked old bot messages move below panels without sending mentions', async () => {
  const state = { miningEvents: { dashboardMessageId: '10', pingMessageIds: { raffle: '11', future: '30' }, activeEvents: { raffle: {} } } };
  const sent = [], deleted = [];
  const channel = { messages: { fetch: async id => ({ id, author: { id: 'bot' }, content: '<@&123>', embeds: [{ toJSON: () => ({ title: 'Event' }) }], components: [], delete: async () => deleted.push(id) }) }, send: async payload => { sent.push(payload); return { id: String(40 + sent.length) }; } };
  const store = { getGuildRuntimeState: () => state, setGuildRuntimeState: (_, patch) => Object.assign(state, patch) };
  await moveTrackedPostsAfterPanels({ guild: { id: 'guild', client: { user: { id: 'bot' } }, channels: { fetch: async () => channel } }, store, section: 'miningEvents', channelId: '100', afterId: '20' });
  assert.deepEqual(deleted, ['10', '11']);
  assert.ok(sent.every(p => p.allowedMentions.parse.length === 0));
  assert.equal(state.miningEvents.dashboardMessageId, '41');
  assert.equal(state.miningEvents.pingMessageIds.raffle, '42');
  assert.equal(state.miningEvents.pingMessageIds.future, '30');
  assert.deepEqual(state.miningEvents.activeEvents, { raffle: {} });
});
test('tracked references never cause other users messages to be moved', async () => {
  let sent = false;
  await moveTrackedPostsAfterPanels({ guild: { id: 'guild', client: { user: { id: 'bot' } }, channels: { fetch: async () => ({ messages: { fetch: async () => ({ author: { id: 'human' } }) }, send: async () => { sent = true; } }) } }, store: { getGuildRuntimeState: () => ({ eventReminders: { messageIds: { feast: '10' } } }) }, section: 'eventReminders', channelId: '100', afterId: '20' });
  assert.equal(sent, false);
});
test('calendar role panel and pin precede the mayor/calendar status post', async () => {
  const calls = [];
  const state = { eventReminders: { messageIds: {} } };
  const message = { id: '20', channelId: '100', client: { rest: { put: async () => calls.push('pin') } } };
  const channel = { isTextBased: () => true, send: async () => { calls.push('panel'); return message; } };
  const store = { getGuildConfig: () => ({ roleId: '123' }), getGuildRuntimeState: () => state, setGuildRuntimeState: (_, patch) => Object.assign(state, patch) };
  const hub = createSetupHub({ store, ensureSetupAccess: async () => true, interactionIds, mayorAlerts: { deleteTrackedMessagesForGuild: async () => calls.push('clear-status'), refreshStatusForGuild: async () => calls.push('status') }, reactionRoles: { addReactionRoleBinding: async () => calls.push('binding') } });
  await hub.postEventRoleMessageThenStatus({ id: 'guild', channels: { fetch: async () => channel } }, '100', { darkAuction: '456' });
  assert.deepEqual(calls, ['clear-status', 'panel', 'binding', 'binding', 'pin', 'status']);
  assert.equal(state.eventReminders.rolePanelMessageId, '20');
});
