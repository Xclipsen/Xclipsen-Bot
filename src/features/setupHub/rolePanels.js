// Pinning uses Discord's current endpoint; older discord.js versions still use the deprecated route.
async function pinRolePanel(message) {
  if (message.pinned) return null;
  try {
    await message.client.rest.put(`/channels/${message.channelId}/messages/pins/${message.id}`, { reason: 'Keep bot role selection easy to find' });
    return null;
  } catch (error) {
    const warning = `Role panel posted, but could not be pinned in <#${message.channelId}>. Check the bot's Pin Messages permission and the channel's pin limit.`;
    console.warn(`Role panel pin failed in ${message.channelId}: ${error.code || 'unknown'}`);
    return warning;
  }
}

// Repost only tracked bot messages, preserving content without pinging roles again.
async function moveTrackedPostsAfterPanels({ guild, store, section, channelId, afterId }) {
  const config = store.getGuildRuntimeState(guild.id)[section];
  const fields = section === 'miningEvents' ? ['dashboardMessageId'] : [];
  const mapKey = section === 'miningEvents' ? 'pingMessageIds' : 'messageIds';
  const entries = [
    ...fields.map(key => ({ key, messageId: config[key] })),
    ...Object.entries(config[mapKey] || {}).map(([key, messageId]) => ({ key, messageId, map: true }))
  ].filter(e => e.messageId && BigInt(e.messageId) < BigInt(afterId));
  const channel = await guild.channels.fetch(channelId);
  for (const entry of entries) {
    const message = await channel.messages.fetch(entry.messageId).catch(() => null);
    if (!message || message.author?.id !== guild.client.user.id) continue;
    const replacement = await channel.send({ content: message.content || null,
      embeds: message.embeds.map(e => e.toJSON()), components: message.components.map(c => c.toJSON()), allowedMentions: { parse: [] } });
    const latest = store.getGuildRuntimeState(guild.id)[section];
    store.setGuildRuntimeState(guild.id, { [section]: entry.map
      ? { ...latest, [mapKey]: { ...latest[mapKey], [entry.key]: replacement.id } }
      : { ...latest, [entry.key]: replacement.id } });
    await message.delete();
  }
}
module.exports = { pinRolePanel, moveTrackedPostsAfterPanels };
