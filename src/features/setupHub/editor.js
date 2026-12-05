const { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType,
  RoleSelectMenuBuilder, UserSelectMenuBuilder, StringSelectMenuBuilder, EmbedBuilder,
  PermissionsBitField, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { EVENT_DEFINITIONS } = require('../eventCalendar');
const { MINING_EVENT_DEFINITIONS, getMiningEventDefinitionsForIsland, ISLAND_LABELS } = require('../miningEvents');
const { pinRolePanel } = require('./rolePanels');

const SECTIONS = {
  mayor: { title: 'Mayor Alerts', fields: [['channel', 'Calendar / mayor channel', 'channel'], ['role', 'Mayor ping role', 'role']] },
  calendar: { title: 'Event Calendar', fields: [['channel', 'Calendar / mayor channel', 'channel'], ...EVENT_DEFINITIONS.map(e => [e.key, e.label, 'role'])] },
  mining: { title: 'Mining Events', fields: [['channel', 'Event channel', 'channel'], ...MINING_EVENT_DEFINITIONS.map(e => [e.key, `${e.label} — ${ISLAND_LABELS[e.island]}`, 'role'])] },
  mods: { title: 'Mod Updates', fields: [['channel', 'Release channel', 'channel'], ['role', 'Ping role', 'role']] },
  shitter: { title: 'Shitter Permissions', fields: [['allowedRoleIds', 'Allowed roles', 'roles'], ['blockedRoleIds', 'Blocked roles', 'roles'], ['blockedUserIds', 'Blocked users', 'users']] },
  access: { title: 'Bot Access', fields: [['userIds', 'Bot managers', 'users'], ['roleIds', 'Bot manager roles', 'roles']] }
};
const row = (...components) => new ActionRowBuilder().addComponents(...components);
const button = (id, label, style = ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
const id = (action, section, field = 'channel') => `admin:${action}:${section}:${field}`;

function createSetupEditor({ store, accessControl, setupHub, mayorAlerts, modUpdates, pagedLists }) {
  const busy = new Set();
  const confirmations = new Map();
  function read(config, section, field) {
    if (section === 'access') return config.botManagers[field];
    if (section === 'shitter') return config.shitterPermissions[field];
    if (section === 'mayor') return field === 'channel' ? config.eventReminders.channelId || config.channelId : config.roleId;
    const entry = config[{ calendar: 'eventReminders', mining: 'miningEvents', mods: 'modUpdates' }[section]];
    if (field === 'channel') return entry.channelId;
    if (field === 'panel') return entry.rolePanelChannelId;
    if (field === 'role') return entry.roleId;
    return entry.roles[field];
  }
  function render(guild, section, field = SECTIONS[section].fields[0][0], note = '', mode = 'add') {
    const definition = SECTIONS[section];
    const selected = definition.fields.find(f => f[0] === field) || definition.fields[0];
    field = selected[0];
    const config = store.getGuildConfig(guild.id);
    const value = read(config, section, field);
    const format = (value, type) => {
      const list = Array.isArray(value) ? value : value ? [value] : [];
      return list.length ? list.map(v => type === 'channel' ? `<#${v}>` : type === 'users' ? `<@${v}>` : `<@&${v}>`).join(', ') : 'Not selected';
    };
    const embed = new EmbedBuilder().setTitle(`Admin • ${definition.title}`).setColor(0x3498db)
      .setDescription(['Select a setting, then choose its channel, role or users. Changes save immediately. Role panels are posted first and pinned when the bot has permission.', note].filter(Boolean).join('\n\n'))
      .addFields({ name: selected[1], value: Array.isArray(value) ? `${value.length} selected. Use View all to see every entry.` : format(value, selected[2]) })
      .setFooter({ text: 'Only visible to you • Configure any target channel the bot can use' });
    if (section === 'access') embed.addFields({ name: 'Bot managers can', value: 'Change bot channels, pings and moderation settings; rebuild bot posts and reset modules. Access grants and reaction-role bindings remain restricted to server administrators.' });
    if (section === 'mayor' || section === 'calendar') embed.addFields({ name: 'Shared channel', value: 'The pinned event-role panel appears first in this channel, followed by the mayor status and event calendar. Moving the channel moves them together.' });
    if (section === 'shitter' && field === 'allowedRoleIds') embed.addFields({ name: 'Empty selection', value: 'Everyone can use the list, except blocked users and roles.' });
    if (section === 'mods') embed.addFields({ name: 'Repositories', value: `${config.modUpdates.trackedRepos.length} repositories. Use View all to browse the complete list.` });
    const settingMenu = new StringSelectMenuBuilder().setCustomId(id('field', section, field)).setPlaceholder('Choose a setting')
      .addOptions(definition.fields.map(([key, label]) => ({ label, value: key, default: key === field })));
    const multi = ['roles', 'users'].includes(selected[2]);
    let picker;
    if (selected[2] === 'channel') {
      picker = new ChannelSelectMenuBuilder().addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement);
      if (value) picker.setDefaultChannels(value);
    } else if (selected[2] === 'users') {
      picker = new UserSelectMenuBuilder();

    } else {
      picker = new RoleSelectMenuBuilder();
      const values = Array.isArray(value) ? value : value ? [value] : [];
      if (!multi && values.length) picker.setDefaultRoles(values);
    }
    picker.setCustomId(id(multi && mode === 'remove' ? 'removeitems' : 'save', section, field)).setPlaceholder(`${multi ? mode === 'remove' ? 'Remove from' : 'Add to' : 'Choose'} ${selected[1].toLowerCase()}`).setMinValues(0).setMaxValues(multi ? 25 : 1);
    const actions = [];
    if (multi) actions.push(button(id(mode === 'remove' ? 'open' : 'removemode', section, field), mode === 'remove' ? 'Add entries' : 'Remove entries'));
    if (multi || section === 'mods') actions.push(button(id('all', section, field), 'View all'));
    if (selected[2] === 'channel') actions.push(button(id('create', section, field), 'Create new channel'));
    if (['mayor', 'calendar', 'mining', 'mods'].includes(section)) actions.push(button(id('rebuild', section, field), 'Rebuild posts'));
    if (['calendar', 'mining'].includes(section)) actions.push(button(id('auto', section, field), 'Auto-create event roles'));
    if (section === 'mods') actions.push(button(id('repos', section, field), 'Add repositories'), button(id('removerepos', section, field), 'Remove repositories'));
    if (section === 'mayor') actions.push(
      button(id('booth', section, field), `Booth ping: ${config.mayorAlerts.pingElectionOpen ? 'On' : 'Off'}`),
      button(id('mayorping', section, field), `Mayor ping: ${config.mayorAlerts.pingMayorChange ? 'On' : 'Off'}`));
    return { content: null, embeds: [embed], components: [row(settingMenu), row(picker), ...(actions.length ? [row(...actions.slice(0, 5)), ...(actions.length > 5 ? [row(...actions.slice(5))] : [])] : []),
      row(button(id('reset', section, field), 'Reset section', ButtonStyle.Danger), button('setup-view-home', 'Admin Overview'))], allowedMentions: { parse: [] } };
  }
  async function validateChannel(guild, channelId) {
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || ![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type)) throw new Error('Choose a text channel in this server.');
    const me = guild.members.me || await guild.members.fetchMe();
    const permissions = channel.permissionsFor(me);
    const needed = ['ViewChannel', 'SendMessages', 'EmbedLinks', 'ReadMessageHistory'];
    const missing = needed.filter(p => !permissions?.has(PermissionsBitField.Flags[p]));
    if (missing.length) throw new Error(`The bot needs ${missing.join(', ')} in that channel.`);
    return channel;
  }
  async function validateRoles(guild, values) {
    for (const value of values) {
      const role = await guild.roles.fetch(value).catch(() => null);
      if (!role || role.id === guild.id || role.managed) throw new Error('Choose a regular role from this server, not @everyone or a managed bot role.');
    }
  }
  async function save(guild, section, field, values, remove = false) {
    const config = store.getGuildConfig(guild.id);
    const value = values[0] || null;
    if (section === 'access' || section === 'shitter') {
      const key = section === 'access' ? 'botManagers' : 'shitterPermissions';
      store.setGuildConfig(guild.id, { [key]: { ...config[key], [field]: remove ? config[key][field].filter(id => !values.includes(id)) : [...new Set([...config[key][field], ...values])] } });
    } else if ((section === 'mayor' || section === 'calendar') && field !== 'role') {
      const entry = { ...config.eventReminders, roles: { ...config.eventReminders.roles } };
      if (field === 'channel') entry.channelId = value;
      else if (field === 'panel') entry.rolePanelChannelId = value;
      else entry.roles[field] = value;
      if (entry.channelId) await validateChannel(guild, entry.channelId);
      await setupHub.applyEventCalendarConfig(guild, entry.channelId, entry.rolePanelChannelId, entry.roles, { refreshStatus: false });
    } else if (section === 'mayor') {
      store.setGuildConfig(guild.id, { roleId: value });
    } else if (section === 'mining') {
      if (field === 'channel') await setupHub.deleteExistingMiningEventRoleMessages(guild);
      store.setGuildConfig(guild.id, { miningEvents: field === 'channel'
        ? { ...config.miningEvents, channelId: value }
        : { ...config.miningEvents, roles: { ...config.miningEvents.roles, [field]: value } } });
    } else if (section === 'mods') {
      if (field === 'channel') await modUpdates.deleteTrackedStatusMessages(guild.id);
      store.setGuildConfig(guild.id, { modUpdates: { ...config.modUpdates, [field === 'channel' ? 'channelId' : 'roleId']: value } });
    }
  }
  async function rebuild(guild, section) {
    let config = store.getGuildConfig(guild.id);
    const channelId = section === 'mining' ? config.miningEvents.channelId : section === 'mods' ? config.modUpdates.channelId : config.eventReminders.channelId || config.channelId;
    if (!channelId) throw new Error('Select a target channel first.');
    const channel = await validateChannel(guild, channelId);
    if (['mayor', 'calendar', 'mining'].includes(section)) {
      const key = section === 'mining' ? 'miningEvents' : 'eventReminders';
      if (!Object.values(config[key].roles).some(Boolean)) {
        const me = guild.members.me || await guild.members.fetchMe();
        if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles)) throw new Error('Channel saved. The bot needs Manage Roles to create the initial event roles and panel.');
        const result = section === 'mining' ? await setupHub.resolveQuickSetupMiningEventRoles(guild) : await setupHub.resolveQuickSetupEventRoles(guild);
        store.setGuildConfig(guild.id, { [key]: { ...config[key], roles: result.eventRoles } });
        config = store.getGuildConfig(guild.id);
      }
    }
    if (section === 'mods') {
      if (!config.modUpdates.trackedRepos.length) throw new Error('Add a repository first.');
      await modUpdates.deleteTrackedStatusMessages(guild.id);
      await modUpdates.syncStatusMessage(guild.id);
    } else if (section === 'mining') {
      if (!Object.values(config.miningEvents.roles).some(Boolean)) throw new Error('Choose event roles or use Auto-create event roles first.');
      await validatePanelRoles(guild, channel, config.miningEvents.roles);
      await setupHub.postMiningEventRoleMessages(guild, channel, config.miningEvents.roles);
    } else if (['calendar', 'mayor'].includes(section) && (Object.values(config.eventReminders.roles).some(Boolean) || config.roleId)) {
      const panel = await validateChannel(guild, channelId);
      await validatePanelRoles(guild, panel, { ...config.eventReminders.roles, mayor: config.roleId });
      store.setGuildConfig(guild.id, { eventReminders: { ...config.eventReminders, rolePanelChannelId: channelId } });
      await setupHub.postEventRoleMessageThenStatus(guild, panel.id, config.eventReminders.roles);
    } else {
      await mayorAlerts.deleteTrackedMessagesForGuild(guild.id);
      await mayorAlerts.refreshStatusForGuild(guild.id);
    }
  }
  async function validatePanelRoles(guild, channel, roles) {
    const me = guild.members.me || await guild.members.fetchMe();
    if (!channel.permissionsFor(me)?.has(PermissionsBitField.Flags.AddReactions) || !me.permissions.has(PermissionsBitField.Flags.ManageRoles)) throw new Error('The bot needs Add Reactions and Manage Roles to build role panels.');
    const managerRoles = store.getGuildConfig(guild.id).botManagers.roleIds;
    for (const roleId of Object.values(roles).filter(Boolean)) {
      const role = await guild.roles.fetch(roleId).catch(() => null);
      if (!role || !role.editable || managerRoles.includes(roleId) || ['Administrator', 'ManageGuild', 'ManageRoles', 'ManageChannels', 'ManageWebhooks', 'ManageMessages', 'KickMembers', 'BanMembers', 'ModerateMembers', 'MuteMembers', 'DeafenMembers', 'MoveMembers'].some(permission => role.permissions.has(PermissionsBitField.Flags[permission]))) throw new Error('Event panels must use editable event roles without administrator or bot-manager access.');
    }
  }
  async function reset(guild, section) {
    if (section === 'mayor') store.setGuildConfig(guild.id, { roleId: null, mayorAlerts: { pingElectionOpen: false, pingMayorChange: false } });
    if (section === 'calendar') await setupHub.applyEventCalendarConfig(guild, null, null, {}, { refreshStatus: false });
    if (section === 'mining') {
      await setupHub.deleteExistingMiningEventRoleMessages(guild);
      store.setGuildConfig(guild.id, { miningEvents: { channelId: null, roles: {} } });
    }
    if (section === 'mods') {
      await modUpdates.deleteTrackedStatusMessages(guild.id);
      store.setGuildConfig(guild.id, { modUpdates: { channelId: null, roleId: null, trackedRepos: [] } });
    }
    if (section === 'shitter') store.setGuildConfig(guild.id, { shitterPermissions: { blockedUserIds: [], blockedRoleIds: [], allowedRoleIds: [] } });
    if (section === 'access') store.setGuildConfig(guild.id, { botManagers: { userIds: [], roleIds: [] } });
  }
  async function handle(interaction) {
    const routes = {
      'setup-view-mayor': 'admin:open:mayor:channel',
      'setup-mayor-edit': 'admin:open:mayor:role',
      'setup-view-event-reminders': 'admin:open:calendar:channel',
      'setup-event-reminders-modal': 'admin:open:calendar:channel',
      'setup-view-mining-events': 'admin:open:mining:channel',
      'setup-view-mod-updates': 'admin:open:mods:channel',
      'setup-mod-updates-modal': 'admin:open:mods:channel',
      'setup-view-shitter': 'admin:open:shitter:allowedRoleIds',
      'setup-shitter-modal': 'admin:open:shitter:allowedRoleIds'
    };
    const customId = interaction.isButton?.() ? routes[interaction.customId] || interaction.customId : interaction.customId;
    if (!customId?.startsWith('admin:')) return false;
    const [, action, section, requestedField] = customId.split(':');
    if (!SECTIONS[section]) return false;
    const ensure = section === 'access' ? accessControl.ensureServerAccess : accessControl.ensureSetupAccess;
    if (!(await ensure(interaction, 'settings panel'))) return true;
    const field = SECTIONS[section].fields.some(f => f[0] === requestedField) ? requestedField : SECTIONS[section].fields[0][0];
    if (action === 'all') {
      const config = store.getGuildConfig(interaction.guildId);
      const type = SECTIONS[section].fields.find(f => f[0] === field)[2];
      const values = section === 'mods' ? config.modUpdates.trackedRepos : read(config, section, field);
      await pagedLists.open(interaction, { title: `${SECTIONS[section].title} — All entries`, lines: (Array.isArray(values) ? values : values ? [values] : []).map((value, index) => `${index + 1}. ${section === 'mods' ? value : type === 'users' ? `<@${value}>` : `<@&${value}>`}`), guard: ensure, back: id('open', section, field) });
      return true;
    }
    if (action === 'removemode') {
      await interaction.update(render(interaction.guild, section, field, 'Select the entries to remove. Other entries stay unchanged.', 'remove'));
      return true;
    }
    if (action === 'open' || action === 'field') {
      await interaction.update(render(interaction.guild, section, action === 'field' ? interaction.values[0] : field));
      return true;
    }
    if (['repos', 'removerepos'].includes(action) && section === 'mods') {
      const modal = new ModalBuilder().setCustomId(id(action === 'repos' ? 'saverepos' : 'deleterepos', section, field)).setTitle(action === 'repos' ? 'Add repositories' : 'Remove repositories')
        .addComponents(row(new TextInputBuilder().setCustomId('repos').setLabel('One GitHub repository per line').setStyle(TextInputStyle.Paragraph).setRequired(false)
          .setPlaceholder('https://github.com/owner/repository')));
      await interaction.showModal(modal);
      return true;
    }
    if (action === 'reset' || action === 'create' || action === 'auto') {
      const resetText = { mayor: 'Clear the mayor ping role and turn off both pings. The shared calendar channel stays configured.', calendar: 'Disable the shared calendar and mayor status, and clear event roles and role-panel settings.', mining: 'Disable mining alerts and clear their channel and event roles.', mods: 'Disable mod updates and clear the channel, ping role and repositories.', shitter: 'Clear all restrictions. Everyone will be allowed to use the list; existing entries remain.', access: 'Remove every delegated bot manager. Server administrators keep access.' };
      const text = action === 'reset' ? resetText[section] : action === 'create' ? 'Create a new text channel and select it for this setting. Existing channels will not be deleted.' : 'Reuse matching event roles or create missing ones. The role panels will be built first and pinned in the configured channel.';
      const token = require('node:crypto').randomBytes(8).toString('hex');
      for (const [key, entry] of confirmations) if (entry.expires < Date.now()) confirmations.delete(key);
      confirmations.set(token, { action, section, field, guildId: interaction.guildId, userId: interaction.user.id, expires: Date.now() + 5 * 60_000 });
      await interaction.update({ content: null, embeds: [new EmbedBuilder().setTitle('Confirm change').setDescription(text).setColor(0xe0a526)], components: [row(button(id(`confirm-${token}`, section, field), 'Confirm', action === 'reset' ? ButtonStyle.Danger : ButtonStyle.Primary), button(id('open', section, field), 'Cancel'))] });
      return true;
    }
    await interaction.deferUpdate();
    if (busy.has(interaction.guildId)) {
      await interaction.editReply(render(interaction.guild, section, field, 'Another change is being saved. Try again in a moment.'));
      return true;
    }
    busy.add(interaction.guildId);
    let note = 'Saved.';
    try {
      let confirmedAction = null;
      if (action.startsWith('confirm-')) {
        const token = action.slice(8);
        const entry = confirmations.get(token);
        if (!entry || entry.guildId !== interaction.guildId || entry.userId !== interaction.user.id || entry.section !== section || entry.field !== field || entry.expires < Date.now()) throw new Error('Confirmation expired. Open the action again.');
        confirmations.delete(token);
        confirmedAction = entry.action;
      }
      if (action === 'save' || action === 'removeitems') {
        const type = SECTIONS[section].fields.find(f => f[0] === field)[2];
        const values = interaction.values;
        if (!Array.isArray(values) || values.length > (['roles', 'users'].includes(type) ? 25 : 1) || values.some(v => !/^\d{16,20}$/.test(v))) throw new Error('Invalid selection.');
        if (type === 'channel' && values[0]) await validateChannel(interaction.guild, values[0]);
        if (type === 'role' || type === 'roles') await validateRoles(interaction.guild, values);
        if (type === 'users') for (const value of values) if (!(await interaction.guild.members.fetch(value).catch(() => null))) throw new Error('Choose a member of this server.');
        if (action === 'removeitems' && !['roles', 'users'].includes(type)) throw new Error('This setting is not a list.');
        await save(interaction.guild, section, field, values, action === 'removeitems');
        await rebuildIfConfigured(interaction.guild, section);
      } else if (action === 'rebuild') { await rebuild(interaction.guild, section); note = 'Bot posts rebuilt in the configured channel.'; }
      else if (['saverepos', 'deleterepos'].includes(action) && section === 'mods') {
        const trackedRepos = modUpdates.parseTrackedReposInput(interaction.fields.getTextInputValue('repos')).map(r => r.url);
        const config = store.getGuildConfig(interaction.guildId);
        store.setGuildConfig(interaction.guildId, { modUpdates: { ...config.modUpdates, trackedRepos: action === 'deleterepos' ? config.modUpdates.trackedRepos.filter(repo => !trackedRepos.includes(repo)) : [...new Set([...config.modUpdates.trackedRepos, ...trackedRepos])] } });
      } else if (['booth', 'mayorping'].includes(action) && section === 'mayor') {
        const config = store.getGuildConfig(interaction.guildId);
        const key = action === 'booth' ? 'pingElectionOpen' : 'pingMayorChange';
        store.setGuildConfig(interaction.guildId, { mayorAlerts: { ...config.mayorAlerts, [key]: !config.mayorAlerts[key] } });
      } else if (confirmedAction === 'reset') { await reset(interaction.guild, section); note = 'Section reset. Discord channels and roles were kept.'; }
      else if (confirmedAction === 'create') {
        if (SECTIONS[section].fields.find(f => f[0] === field)[2] !== 'channel') throw new Error('Select a channel setting first.');
        const me = interaction.guild.members.me || await interaction.guild.members.fetchMe();
        if (!me.permissions.has(PermissionsBitField.Flags.ManageChannels)) throw new Error('The bot needs Manage Channels to create a channel.');
        const channel = await interaction.guild.channels.create({ name: field === 'panel' ? 'event-roles' : { mayor: 'mayor-channel', calendar: 'event-calendar', mining: 'mining-events', mods: 'mod-updates' }[section], type: ChannelType.GuildText, reason: `Bot setup requested by ${interaction.user.id}` });
        note = `Created <#${channel.id}>.`;
        await validateChannel(interaction.guild, channel.id);
        await save(interaction.guild, section, field, [channel.id]);
        await rebuildIfConfigured(interaction.guild, section);
      } else if (confirmedAction === 'auto' && ['calendar', 'mining'].includes(section)) {
        const me = interaction.guild.members.me || await interaction.guild.members.fetchMe();
        if (!me.permissions.has(PermissionsBitField.Flags.ManageRoles)) throw new Error('The bot needs Manage Roles to create event roles.');
        const result = section === 'calendar' ? await setupHub.resolveQuickSetupEventRoles(interaction.guild) : await setupHub.resolveQuickSetupMiningEventRoles(interaction.guild);
        const config = store.getGuildConfig(interaction.guildId);
        const key = section === 'calendar' ? 'eventReminders' : 'miningEvents';
        store.setGuildConfig(interaction.guildId, { [key]: { ...config[key], roles: result.eventRoles } });
        await rebuildIfConfigured(interaction.guild, section);
        note = `Event roles saved; ${result.createdCount} created. Panels were built if a target channel is configured.`;
      } else throw new Error('Unknown action. Reopen the panel.');
    } catch (error) {
      note = `Could not finish: ${error.message}`;
    } finally { busy.delete(interaction.guildId); }
    const warnings = setupHub.takePanelWarnings?.(interaction.guildId) || [];
    await interaction.editReply(render(interaction.guild, section, field, [note, ...warnings].join('\n')));
    return true;
  }
  async function rebuildIfConfigured(guild, section) {
    if (!['mayor', 'calendar', 'mining'].includes(section)) return;
    const config = store.getGuildConfig(guild.id);
    const channelId = section === 'mining' ? config.miningEvents.channelId : config.eventReminders.channelId || config.channelId;
    if (channelId) await rebuild(guild, section);
  }
  async function ensurePanels(guild) {
    for (const section of ['calendar', 'mining']) {
      try {
        const config = store.getGuildConfig(guild.id);
        const key = section === 'calendar' ? 'eventReminders' : 'miningEvents';
        const channelId = section === 'calendar' ? config.eventReminders.channelId || config.channelId : config.miningEvents.channelId;
        if (!channelId) continue;
        const state = store.getGuildRuntimeState(guild.id);
        const runtime = state[key];
        const panelChannelId = channelId;
        const channel = await guild.channels.fetch(panelChannelId);
        const ids = section === 'calendar' ? [runtime.rolePanelMessageId] : [
          ...(getMiningEventDefinitionsForIsland('DWARVEN_MINES').some(e => config[key].roles[e.key]) ? [runtime.dwarvenRolePanelMessageId] : []),
          ...(getMiningEventDefinitionsForIsland('CRYSTAL_HOLLOWS').some(e => config[key].roles[e.key]) ? [runtime.crystalRolePanelMessageId] : [])
        ];
        const messages = await Promise.all(ids.map(messageId => messageId ? channel.messages.fetch(messageId).catch(() => null) : null));
        const trackedIds = section === 'calendar'
          ? [state.statusChannelId === panelChannelId ? state.statusMessageId : null, ...(runtime.channelId === panelChannelId ? Object.values(runtime.messageIds) : [])]
          : [runtime.dashboardMessageId, ...Object.values(runtime.pingMessageIds)];
        const reversed = messages.some(message => message && trackedIds.some(postId => postId && BigInt(postId) < BigInt(message.id)));
        if (!messages.length || messages.some(message => !message || message.author?.id !== guild.client.user.id) || reversed) {
          await rebuild(guild, section);
        } else {
          for (const message of messages) {
            const warning = await pinRolePanel(message);
            if (warning) console.warn(warning);
          }
        }
        for (const warning of setupHub.takePanelWarnings?.(guild.id) || []) console.warn(warning);
      } catch (error) { console.warn(`Role panels for ${section} in ${guild.id}: ${error.message}`); }
    }
  }
  return { handle, render, validateChannel, ensurePanels, async showOverview(interaction) {
    await setupHub.showOverview(interaction);
  } };
}
module.exports = { createSetupEditor, SECTIONS };
