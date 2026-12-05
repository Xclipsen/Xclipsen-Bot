const { Client, Events, GatewayIntentBits, Partials } = require('discord.js');

const { env } = require('./config/env');
const { commands, commandNames } = require('./config/commands');
const { interactionIds } = require('./config/interactionIds');
const { createStore } = require('./storage/store');
const { createAccessControl } = require('./features/accessControl');
const { createSkyblockUtils } = require('./utils/skyblock');
const { createSkyblockItemEmojiUtils } = require('./utils/skyblockItemEmojis');
const { createMinecraftUtils } = require('./utils/minecraft');
const { createModBackendClient } = require('./utils/modBackend');
const { createMayorAlerts } = require('./features/mayorAlerts');
const { createModUpdatesService } = require('./features/modUpdates');
const { createEventRemindersService } = require('./features/eventReminders');
const { createMiningEventsService } = require('./features/miningEvents');
const { createReactionRoleService } = require('./features/reactionRoles');
const { createSetupHub } = require('./features/setupHub');
const { createCatacombsFeature } = require('./features/catacombs');
const { createItemEmojiFeature } = require('./features/itemEmoji');
const { createGifFeature } = require('./features/gif');
const { createHelpFeature } = require('./features/help');
const { createNameHistoryFeature } = require('./features/nameHistory');
const { createPlayerUuidFeature } = require('./features/playerUuid');
const { createShitterListFeature } = require('./features/shitterList');
const { createSimulationFeature } = require('./features/simulation');
const { createMinecraftFeatures } = require('./features/minecraft');
const { createHideonleafFeature } = require('./features/hideonleaf');
const { createLinkingFeature } = require('./features/linking');
const { createTrophyFishingFeature } = require('./features/trophyFishing');
const { createBestPestFeature } = require('./features/bestPest');
const { createPestFarmingProfitFeature } = require('./features/pestFarmingProfit');

const { createHarvestFeastFeature } = require('./features/harvestFeast');
const harvestFeast = createHarvestFeastFeature();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction]
});

const store = createStore({
  configFilePath: env.CONFIG_FILE_PATH,
  shitterFilePath: env.SHITTER_FILE_PATH,
  stateFilePath: env.STATE_FILE_PATH
});

const accessControl = createAccessControl(env.PRIVILEGED_USER_IDS, store);
const skyblock = createSkyblockUtils(env);
const itemEmojis = createSkyblockItemEmojiUtils(env);
const minecraft = createMinecraftUtils(env);
const modBackend = createModBackendClient(env);
const minecraftFeatures = createMinecraftFeatures({ client, env, store, linkStore: modBackend });
const mayorAlerts = createMayorAlerts({ client, env, store, skyblock });
const modUpdates = createModUpdatesService({ client, store });
const eventReminders = createEventRemindersService({ client, store, minecraft: minecraftFeatures, mayorAlerts, feastProvider: harvestFeast });
const miningEvents = createMiningEventsService({ client, store });
const { createPagedLists } = require('./features/pagedLists');
const pagedLists = createPagedLists();
const reactionRoles = createReactionRoleService({
  pagedLists,
  client,
  store,
  ensureSetupAccess: accessControl.ensureServerAccess
});
const setupHub = createSetupHub({
  store,
  ensureSetupAccess: accessControl.ensureSetupAccess,
  ensureServerAccess: accessControl.ensureServerAccess,
  mayorAlerts,
  modUpdates,
  eventReminders,
  reactionRoles,
  interactionIds
});
const { createSetupEditor } = require('./features/setupHub/editor');
const setupEditor = createSetupEditor({ store, accessControl, setupHub, mayorAlerts, modUpdates, pagedLists });

const { createReactionEditor } = require('./features/setupHub/reactionEditor');
const reactionEditor = createReactionEditor({ store, reactionRoles, accessControl, setupEditor });

const catacombs = createCatacombsFeature({ env, minecraft, store });
const itemEmoji = createItemEmojiFeature({ itemEmojis });
const trophyFishing = createTrophyFishingFeature({ env, minecraft, store });
const bestPest = createBestPestFeature({ env, store });
const pestFarmingProfit = createPestFarmingProfitFeature({ env, store });
const gif = createGifFeature();
const help = createHelpFeature();
const nameHistory = createNameHistoryFeature({ minecraft, store });
const playerUuid = createPlayerUuidFeature({ minecraft, store });
const shitterList = createShitterListFeature({
  pagedLists,  store,
  ensureSetupAccess: accessControl.ensureSetupAccess
});
const simulation = createSimulationFeature({ store });
const hideonleaf = createHideonleafFeature({ store: modBackend });
const linking = createLinkingFeature({ store: modBackend, env, minecraft });

let isCheckingElectionState = false;
let isSendingScheduledStatusUpdate = false;
let isCheckingModUpdates = false;
let isCheckingEventReminders = false;
let isCheckingMiningEvents = false;

const LOGIN_RETRY_BASE_DELAY_MS = 5_000;
const LOGIN_RETRY_MAX_DELAY_MS = 60_000;
const RETRIABLE_LOGIN_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT'
]);

function wait(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getErrorCode(error) {
  return error?.code || error?.cause?.code || error?.request?.code;
}

function isRetriableLoginError(error) {
  return RETRIABLE_LOGIN_ERROR_CODES.has(getErrorCode(error));
}

async function loginWithRetry() {
  let retryDelayMs = LOGIN_RETRY_BASE_DELAY_MS;

  while (!client.isReady()) {
    try {
      await client.login(env.DISCORD_TOKEN);
      return;
    } catch (error) {
      if (!isRetriableLoginError(error)) {
        throw error;
      }

      const errorCode = getErrorCode(error) || 'unknown';
      console.error(
        `Discord login failed with ${errorCode}; retrying in ${Math.round(retryDelayMs / 1000)} seconds.`,
        error
      );
      await wait(retryDelayMs);
      retryDelayMs = Math.min(retryDelayMs * 2, LOGIN_RETRY_MAX_DELAY_MS);
    }
  }
}

async function runElectionStateCheck() {
  if (isCheckingElectionState) {
    return;
  }

  isCheckingElectionState = true;
  try {
    await mayorAlerts.checkElectionState();
  } finally {
    isCheckingElectionState = false;
  }
}

async function runScheduledStatusUpdate() {
  if (isSendingScheduledStatusUpdate) {
    return;
  }

  isSendingScheduledStatusUpdate = true;
  try {
    await mayorAlerts.sendScheduledStatusUpdate();
  } finally {
    isSendingScheduledStatusUpdate = false;
  }
}

async function runModUpdateCheck() {
  if (isCheckingModUpdates) {
    return;
  }

  isCheckingModUpdates = true;
  try {
    await modUpdates.checkForUpdates();
  } finally {
    isCheckingModUpdates = false;
  }
}

async function runEventReminderCheck() {
  if (isCheckingEventReminders) {
    return;
  }

  isCheckingEventReminders = true;
  try {
    await eventReminders.checkForReminders();
  } finally {
    isCheckingEventReminders = false;
  }
}

async function runMiningEventsCheck() {
  if (isCheckingMiningEvents) {
    return;
  }

  isCheckingMiningEvents = true;
  try {
    await miningEvents.checkForMiningEvents();
  } finally {
    isCheckingMiningEvents = false;
  }
}

async function registerGuildCommands(guild) {
  console.log(`Registering commands for guild ${guild.id} (${guild.name})`);
  await guild.commands.set(commands.map((command) => command.toJSON()));
  console.log(`Registered commands for guild ${guild.id} (${guild.name})`);
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  console.log(`Connected guilds: ${readyClient.guilds.cache.map((guild) => `${guild.id} (${guild.name})`).join(', ')}`);

  await mayorAlerts.ensureLegacyEnvConfig();

  for (const guild of readyClient.guilds.cache.values()) {
    await registerGuildCommands(guild);
    await setupEditor.ensurePanels(guild);
  }

  await runElectionStateCheck();
  await runScheduledStatusUpdate();
  await runModUpdateCheck();
  await runEventReminderCheck();
  await runMiningEventsCheck();
  await minecraftFeatures.start();
  setInterval(() => void runElectionStateCheck(), env.CHECK_INTERVAL_MINUTES * 60 * 1000);
  setInterval(() => void runScheduledStatusUpdate(), env.STATUS_UPDATE_MINUTES * 60 * 1000);
  setInterval(() => void runModUpdateCheck(), env.MOD_UPDATE_CHECK_MINUTES * 60 * 1000);
  setInterval(() => void runEventReminderCheck(), 60 * 1000);
  setInterval(() => void runMiningEventsCheck(), 60 * 1000);
});

client.on(Events.GuildCreate, async (guild) => {
  console.log(`Joined guild ${guild.id} (${guild.name})`);
  await registerGuildCommands(guild);
});

client.on(Events.MessageReactionAdd, async (reaction, user) => {
  await reactionRoles.applyReactionRoleChange(reaction, user, true);
});

client.on(Events.MessageReactionRemove, async (reaction, user) => {
  await reactionRoles.applyReactionRoleChange(reaction, user, false);
});

client.on(Events.MessageCreate, async (message) => {
  await minecraftFeatures.handleDiscordMessage(message);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (await reactionEditor.handle(interaction)) return;
    if (await pagedLists.handle(interaction)) return;
    if (await reactionRoles.handleListPage(interaction)) return;
    if (await shitterList.handlePagination(interaction)) return;
    if (interaction.customId === 'mod-releases-all' && interaction.inGuild()) {
      await interaction.deferReply({ flags: 64 });
      const statuses = await modUpdates.fetchTrackedReleaseStatuses(interaction.guildId);
      await pagedLists.open(interaction, { title: 'All tracked mod releases', lines: statuses.map(status => `**${status.fullName}**\n${status.repoUrl}\n${status.errorMessage || status.latestReleaseName || 'No release available'}\n${status.latestReleaseUrl || ''}`), update: false });
      return;
    }
    if (await setupEditor.handle(interaction)) return;
    if (interaction.isChatInputCommand() && [commandNames.season, commandNames.harvestfeast].includes(interaction.commandName)) {
      await harvestFeast.handleCommand(interaction);
      return;
    }

    if (interaction.isAutocomplete() && interaction.commandName === commandNames.itememoji) {
      await itemEmoji.handleItemEmojiAutocomplete(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.help) {
      await help.handleHelpCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.setup) {
      await setupHub.handleSetupCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.simulate) {
      if (!(await accessControl.ensureSetupAccess(interaction, 'simulate command'))) {
        return;
      }

      await simulation.handleSimulateCommand(interaction, mayorAlerts);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.test) {
      if (!(await accessControl.ensureSetupAccess(interaction, 'test command'))) {
        return;
      }

      const subcommand = interaction.options.getSubcommand();
      if (subcommand === 'event') {
        const eventKey = interaction.options.getString('event', true);
        await eventReminders.sendTestReminder(interaction.guildId, eventKey);
        await interaction.reply({ content: `Sent test event reminder for \`${eventKey}\`.`, ephemeral: true });
        return;
      }

      if (subcommand === 'miningevent') {
        const eventKey = interaction.options.getString('event', true);
        try {
          await miningEvents.sendTestMiningEventPing(interaction.guildId, eventKey);
          await interaction.reply({ content: `Sent test mining event ping for \`${eventKey}\`.`, ephemeral: true });
        } catch (error) {
          await interaction.reply({ content: `Could not send test mining event ping: ${error.message}`, ephemeral: true });
        }
        return;
      }
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.reactionRole) {
      await reactionRoles.handleReactionRoleCommand(interaction);
      return;
    }

    if (
      interaction.isChatInputCommand() &&
      (interaction.commandName === commandNames.cata || interaction.commandName === commandNames.catacombs)
    ) {
      await catacombs.handleCatacombsCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.itememoji) {
      await itemEmoji.handleItemEmojiCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.trophyfishing) {
      await trophyFishing.handleTrophyFishingCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.trophyfrogs) {
      await trophyFishing.handleTrophyFrogsCommand(interaction);
      return;
    }

    if (
      interaction.isChatInputCommand() &&
      (interaction.commandName === commandNames.pest || interaction.commandName === commandNames.pests)
    ) {
      await bestPest.handleBestPestCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.setfarmingstats) {
      await pestFarmingProfit.handleSetFarmingStatsCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.pestfarmingprofits) {
      await pestFarmingProfit.handlePestFarmingProfitsCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.lastpestfarmingprofits) {
      await pestFarmingProfit.handleLastPestFarmingProfitsCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.uuid) {
      await playerUuid.handlePlayerUuidCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.namehistory) {
      await nameHistory.handleNameHistoryCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.gif) {
      await gif.handleGifCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.hideonleaf) {
      await hideonleaf.handleHideonleafCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.shitter) {
      await shitterList.handleShitterCommand(interaction);
      return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === commandNames.link) {
      await linking.handleLinkCommand(interaction);
      return;
    }

    if (interaction.isStringSelectMenu()) {
      if (await trophyFishing.handleTrophyFishSelect(interaction)) {
        return;
      }

      if (await trophyFishing.handleTrophyFrogSelect(interaction)) {
        return;
      }

      if (await mayorAlerts.handleCandidateSelect(interaction)) {
        return;
      }

      if (await shitterList.handleShitterPlayerSelect(interaction)) {
        return;
      }

      if (await shitterList.handleShitterEntrySelect(interaction)) {
        return;
      }
    }

    if (interaction.isButton() && (await catacombs.handleCatacombsViewButton(interaction))) {
      return;
    }

    if (interaction.isButton() && interaction.customId.startsWith('setup-view-')) {
      await setupHub.handleSetupNavigationButton(interaction);
      return;
    }

    if (
      interaction.isButton() &&
      (
        interaction.customId === interactionIds.SETUP_REACTION_ADD_MODAL_ID ||
        interaction.customId === interactionIds.SETUP_REACTION_REMOVE_MODAL_ID ||
        interaction.customId === interactionIds.SETUP_REACTION_PURGE_ALL_ID ||
        interaction.customId === interactionIds.SETUP_REACTION_PURGE_CHANNEL_MODAL_ID ||
        interaction.customId === interactionIds.SETUP_MAYOR_EDIT_ID ||
        interaction.customId === interactionIds.SETUP_EVENT_REMINDERS_MODAL_ID ||
        interaction.customId === interactionIds.SETUP_EVENT_REMINDERS_QUICK_SETUP_ID ||
        interaction.customId === interactionIds.SETUP_EVENT_REMINDERS_POST_ROLE_MESSAGE_ID ||
        interaction.customId === interactionIds.SETUP_MINING_EVENTS_QUICK_SETUP_ID ||
        interaction.customId === interactionIds.SETUP_MINING_EVENTS_POST_ROLE_MESSAGE_ID ||
        interaction.customId === interactionIds.SETUP_MOD_UPDATES_MODAL_ID ||
        interaction.customId === interactionIds.SETUP_MOD_UPDATES_REFRESH_ID ||
        interaction.customId === interactionIds.SETUP_MOD_UPDATES_TEST_ID ||
        interaction.customId === interactionIds.SETUP_MAYOR_TOGGLE_ELECTION_PING_ID ||
        interaction.customId === interactionIds.SETUP_MAYOR_TOGGLE_CHANGE_PING_ID ||
        interaction.customId === interactionIds.SETUP_SHITTER_MODAL_ID
      )
    ) {
      await setupHub.handleSetupActionButton(interaction);
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_MODAL_ID) {
      await setupHub.handleMayorSetupModalSubmit(interaction);
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_REACTION_ADD_MODAL_ID) {
      await setupHub.handleReactionRoleModalSubmit(interaction, 'add');
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_REACTION_PURGE_CHANNEL_MODAL_ID) {
      await setupHub.handleReactionRolePurgeChannelModalSubmit(interaction);
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_MOD_UPDATES_MODAL_ID) {
      await setupHub.handleModUpdatesSetupModalSubmit(interaction);
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_EVENT_REMINDERS_MODAL_ID) {
      await setupHub.handleEventRemindersSetupModalSubmit(interaction);
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_REACTION_REMOVE_MODAL_ID) {
      await setupHub.handleReactionRoleModalSubmit(interaction, 'remove');
      return;
    }

    if (interaction.isModalSubmit() && interaction.customId === interactionIds.SETUP_SHITTER_MODAL_ID) {
      await setupHub.handleShitterSetupModalSubmit(interaction);
    }
  } catch (error) {
    console.error('Interaction handling failed:', error);

    if (interaction.isRepliable()) {
      const replyPayload = { content: 'Something went wrong while handling that interaction.', flags: 64 };
      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(replyPayload).catch(() => {});
      } else {
        await interaction.reply(replyPayload).catch(() => {});
      }
    }
  }
});

void loginWithRetry().catch((error) => {
  console.error('Discord login failed permanently:', error);
  process.exit(1);
});

process.on('SIGINT', () => {
  void minecraftFeatures.stop().finally(() => process.exit(0));
});

process.on('SIGTERM', () => {
  void minecraftFeatures.stop().finally(() => process.exit(0));
});
