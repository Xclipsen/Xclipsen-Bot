const { ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder } = require('discord.js');
const { getHelpSectionChoices } = require('./help');
const { simulatedMayors } = require('./simulationData');
const { EVENT_DEFINITIONS } = require('../features/eventCalendar');
const { MINING_EVENT_DEFINITIONS } = require('../features/miningEvents');
const { PESTS, SELL_METHOD_LABELS } = require('../features/bestPest');
const { BAITS, CROPS, REFORGE_OPTIONS } = require('../features/pestFarmingProfit');

const helpCommand = new SlashCommandBuilder()
  .setName('help')
  .setDescription('Show grouped command help and examples.')
  .addStringOption((option) => option
    .setName('section')
    .setDescription('Optional help category to open directly')
    .setRequired(false)
    .addChoices(...getHelpSectionChoices()));

const setupCommand = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Open the setup hub for this server.');

const simulateCommand = new SlashCommandBuilder()
  .setName('simulate')
  .setDescription('Simulate election states for testing.')
  .addSubcommand((subcommand) => subcommand
    .setName('custom')
    .setDescription('Simulate a mayor with a random perk set.')
    .addStringOption((option) => option
      .setName('mayor')
      .setDescription('Mayor to simulate')
      .setRequired(true)
      .addChoices(...simulatedMayors.map((mayor) => ({ name: mayor.name, value: mayor.key }))))
    .addIntegerOption((option) => option
      .setName('perk_count')
      .setDescription('How many random perks to assign')
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(5))
    .addBooleanOption((option) => option
      .setName('booth_open')
      .setDescription('Whether the election booth should be open')
      .setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('clear')
    .setDescription('Clear the current simulation and use the real API again.'));

const reactionRoleCommand = new SlashCommandBuilder()
  .setName('reactionrole')
  .setDescription('Configure reaction roles for a specific message.')
  .addSubcommand((subcommand) => subcommand
    .setName('add')
    .setDescription('Add a reaction role binding.')
    .addChannelOption((option) => option.setName('channel').setDescription('Channel containing the target message').setRequired(true))
    .addStringOption((option) => option.setName('message_id').setDescription('Target message ID').setRequired(true))
    .addRoleOption((option) => option.setName('role').setDescription('Role to assign when reacting').setRequired(true))
    .addStringOption((option) => option.setName('emoji').setDescription('Emoji to watch, e.g. ✅ or <:diaz:123>').setRequired(true))
    .addRoleOption((option) => option.setName('required_role').setDescription('Optional role required before this reaction can grant the target role').setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('remove')
    .setDescription('Remove a reaction role binding.')
    .addChannelOption((option) => option.setName('channel').setDescription('Channel containing the target message').setRequired(true))
    .addStringOption((option) => option.setName('message_id').setDescription('Target message ID').setRequired(true))
    .addStringOption((option) => option.setName('emoji').setDescription('Emoji to remove from the binding').setRequired(true)))
  .addSubcommand((subcommand) => subcommand
    .setName('list')
    .setDescription('List all configured reaction roles for this server.'))
  .addSubcommand((subcommand) => subcommand
    .setName('purge')
    .setDescription('Purge reaction role bindings in this server, a channel, or one message.')
    .addChannelOption((option) => option.setName('channel').setDescription('Optional channel scope').setRequired(false))
    .addStringOption((option) => option.setName('message_id').setDescription('Optional message ID scope').setRequired(false)));

function addPlayerProfileOptions(command) {
  return command
    .addStringOption((option) => option
      .setName('player')
      .setDescription('Minecraft username, or leave empty to use your linked account')
      .setRequired(false))
    .addStringOption((option) => option
      .setName('profile')
      .setDescription('SkyBlock profile name, or leave empty to use the selected profile')
      .setRequired(false));
}

// /cata and /catacombs are the same command under two names.
const [cataCommand, catacombsCommand] = ['cata', 'catacombs'].map((name) => addPlayerProfileOptions(new SlashCommandBuilder()
  .setName(name)
  .setDescription('Show a catacombs overview for a player.')));

// /networth and /nw are the same command under two names; the mod backend calculates the value.
const [networthCommand, nwCommand] = ['networth', 'nw'].map((name) => addPlayerProfileOptions(new SlashCommandBuilder()
  .setName(name)
  .setDescription('Show a SkyBlock networth overview for a player.')));

const itemEmojiCommand = new SlashCommandBuilder()
  .setName('itememoji')
  .setDescription('Post a SkyBlock item emoji into the current channel.')
  .addStringOption((option) => option
    .setName('item')
    .setDescription('SkyBlock custom item ID, for example HYPERION')
    .setRequired(true)
    .setAutocomplete(true))
  .addBooleanOption((option) => option
    .setName('enchanted')
    .setDescription('Use the enchanted emoji variant if available')
    .setRequired(false));

const trophyFishingCommand = addPlayerProfileOptions(new SlashCommandBuilder()
  .setName('trophyfishing')
  .setDescription('Show a Trophy Fish overview for a player.'));

const trophyFrogsCommand = addPlayerProfileOptions(new SlashCommandBuilder()
  .setName('trophyfrogs')
  .setDescription('Show a Trophy Frog overview for a player.'));

const sellMethodChoices = Object.entries(SELL_METHOD_LABELS).map(([value, name]) => ({ name, value }));

// /pest and /pests are the same command under two names.
const [pestCommand, pestsCommand] = ['pest', 'pests'].map((name) => new SlashCommandBuilder()
  .setName(name)
  .setDescription('Show the best pest to farm for a given Farming Fortune.')
  .addIntegerOption((option) => option
    .setName('fortune')
    .setDescription('Farming Fortune used for the pest profit estimate')
    .setRequired(true)
    .setMinValue(0))
  .addStringOption((option) => option
    .setName('sell_method')
    .setDescription('How to value pest drops')
    .setRequired(true)
    .addChoices(...sellMethodChoices)));

const setFarmingStatsCommand = new SlashCommandBuilder()
  .setName('setfarmingstats')
  .setDescription('Save your pest farming stats for the profit calculator.')
  .addIntegerOption((option) => option
    .setName('bonus_pest_chance')
    .setDescription('Your Bonus Pest Chance stat')
    .setRequired(true)
    .setMinValue(0)
    .setMaxValue(1000))
  .addIntegerOption((option) => option
    .setName('pest_shard_level')
    .setDescription('Your Pest Shard level')
    .setRequired(true)
    .setMinValue(0)
    .setMaxValue(10))
  .addStringOption((option) => option
    .setName('reforge')
    .setDescription('Your farming tool reforge')
    .setRequired(true)
    .addChoices(...Object.entries(REFORGE_OPTIONS).map(([value, reforge]) => ({ name: reforge.label, value }))))
  // Optional and only shown back; omitted levels keep the saved value.
  .addIntegerOption((option) => option
    .setName('cropeetle_level')
    .setDescription('Your Cropeetle level (shown only, not used in the calculation)')
    .setRequired(false)
    .setMinValue(0)
    .setMaxValue(10))
  .addIntegerOption((option) => option
    .setName('rarefinder_level')
    .setDescription('Your Rarefinder level (shown only, not used in the calculation)')
    .setRequired(false)
    .setMinValue(0)
    .setMaxValue(20));

const pestFarmingProfitsCommand = new SlashCommandBuilder()
  .setName('pestfarmingprofits')
  .setDescription('Calculate profit per hour from pest farming with baits and vinyls.')
  .addStringOption((option) => option
    .setName('bait')
    .setDescription('Which bait to use in the Sprayonator')
    .setRequired(true)
    .addChoices(...BAITS.map((bait) => ({ name: bait.label, value: bait.key }))))
  .addStringOption((option) => option
    .setName('vinyl')
    .setDescription('Which pest to boost with InfiniVacuum')
    .setRequired(true)
    .addChoices(...PESTS.map((pest) => ({ name: pest.label, value: pest.key }))))
  .addStringOption((option) => option
    .setName('crop')
    .setDescription('Which crop are you farming')
    .setRequired(true)
    .addChoices(...CROPS.map((crop) => ({ name: crop.label, value: crop.key }))))
  .addIntegerOption((option) => option
    .setName('fortune')
    .setDescription('Your true Farming Fortune for harvested crops while farming')
    .setRequired(true)
    .setMinValue(0))
  .addIntegerOption((option) => option
    .setName('plots')
    .setDescription('How many plots your farm uses')
    .setRequired(true)
    .setMinValue(1)
    .setMaxValue(25))
  .addStringOption((option) => option
    .setName('sell_method')
    .setDescription('How to value crop and pest drops')
    .setRequired(true)
    .addChoices(...sellMethodChoices))
  .addIntegerOption((option) => option
    .setName('pest_fortune')
    .setDescription('Your Farming Fortune when vacuuming pests; leave empty to use `fortune - 300`')
    .setRequired(false)
    .setMinValue(0));

const lastPestFarmingProfitsCommand = new SlashCommandBuilder()
  .setName('lastpestfarmingprofits')
  .setDescription('Recalculate your last pest farming profit setup with current prices.');

const uuidCommand = new SlashCommandBuilder()
  .setName('uuid')
  .setDescription('Look up a Minecraft player UUID from an IGN.')
  .addStringOption((option) => option
    .setName('player')
    .setDescription('Minecraft username, or leave empty to use your linked account')
    .setRequired(false));

const nameHistoryCommand = new SlashCommandBuilder()
  .setName('namehistory')
  .setDescription('Look up a Minecraft player name history.')
  .addStringOption((option) => option
    .setName('player')
    .setDescription('Minecraft username, or leave empty to use your linked account')
    .setRequired(false));

const gifCommand = new SlashCommandBuilder()
  .setName('gif')
  .setDescription('Convert an uploaded image or video, or a Twitter/X video, into a GIF.')
  .addAttachmentOption((option) => option
    .setName('media')
    .setDescription('Image or video (MP4, MOV, WebM) to convert')
    .setRequired(false))
  .addStringOption((option) => option
    .setName('link')
    .setDescription('Link to a Twitter/X post with a video')
    .setRequired(false));

const ttsCommand = new SlashCommandBuilder()
  .setName('tts')
  .setDescription('Read messages aloud in your voice channel.')
  .addSubcommand((subcommand) => subcommand
    .setName('join')
    .setDescription('Join your voice channel and read this channel aloud.'))
  .addSubcommand((subcommand) => subcommand
    .setName('leave')
    .setDescription('Leave the voice channel.'))
  .addSubcommand((subcommand) => subcommand
    .setName('say')
    .setDescription('Read a text aloud.')
    .addStringOption((option) => option
      .setName('text')
      .setDescription('Text to read aloud')
      .setRequired(true)
      .setMaxLength(500))
    .addStringOption((option) => option
      .setName('voice')
      .setDescription('Voice for this text only')
      .setRequired(false)
      .setAutocomplete(true)))
  .addSubcommand((subcommand) => subcommand
    .setName('whisper')
    .setDescription('Whisper a text.')
    .addStringOption((option) => option
      .setName('text')
      .setDescription('Text to read aloud')
      .setRequired(true)
      .setMaxLength(500)))
  .addSubcommand((subcommand) => subcommand
    .setName('sleepy')
    .setDescription('Read a text sleepily.')
    .addStringOption((option) => option
      .setName('text')
      .setDescription('Text to read aloud')
      .setRequired(true)
      .setMaxLength(500)))
  .addSubcommand((subcommand) => subcommand
    .setName('drunk')
    .setDescription('Read a text like a drunk.')
    .addStringOption((option) => option
      .setName('text')
      .setDescription('Text to read aloud')
      .setRequired(true)
      .setMaxLength(500)))
  .addSubcommand((subcommand) => subcommand
    .setName('angry')
    .setDescription('Shout a text angrily.')
    .addStringOption((option) => option
      .setName('text')
      .setDescription('Text to read aloud')
      .setRequired(true)
      .setMaxLength(500)))
  .addSubcommand((subcommand) => subcommand
    .setName('follow')
    .setDescription('Bot owners only: read every message of a user aloud.')
    .addUserOption((option) => option
      .setName('user')
      .setDescription('User whose messages are read')
      .setRequired(true))
    .addBooleanOption((option) => option
      .setName('enabled')
      .setDescription('On or off; toggles when left empty')
      .setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('list')
    .setDescription('Show who is read aloud, followed users and voices.'))
  .addSubcommand((subcommand) => subcommand
    .setName('uservoice')
    .setDescription('Give a user their own TTS voice; leave voice empty to reset.')
    .addUserOption((option) => option
      .setName('user')
      .setDescription('User to give a voice (others need bot access)')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('voice')
      .setDescription('Voice for this user; empty resets to the server voice')
      .setRequired(false)
      .setAutocomplete(true)))
  .addSubcommand((subcommand) => subcommand
    .setName('voice')
    .setDescription('Choose the TTS voice for this server.')
    .addStringOption((option) => option
      .setName('voice')
      .setDescription('Voice to use')
      .setRequired(true)
      .setAutocomplete(true)));

const musicCommand = new SlashCommandBuilder()
  .setName('music')
  .setDescription('Play music and radio in your voice channel (only in the music channel).')
  .addSubcommand((subcommand) => subcommand
    .setName('play')
    .setDescription('Play or queue a YouTube video or a Spotify track, album or playlist.')
    .addStringOption((option) => option
      .setName('query')
      .setDescription('YouTube or Spotify link, or search text')
      .setRequired(true)
      .setMaxLength(300)))
  .addSubcommand((subcommand) => subcommand
    .setName('radio')
    .setDescription('Play a lofi / chill radio station.')
    .addStringOption((option) => option
      .setName('station')
      .setDescription('Radio station')
      .setRequired(true)
      .setAutocomplete(true)))
  .addSubcommand((subcommand) => subcommand
    .setName('skip')
    .setDescription('Skip the current track.'))
  .addSubcommand((subcommand) => subcommand
    .setName('stop')
    .setDescription('Stop playback and clear the queue.'))
  .addSubcommand((subcommand) => subcommand
    .setName('pause')
    .setDescription('Pause playback.'))
  .addSubcommand((subcommand) => subcommand
    .setName('resume')
    .setDescription('Resume playback.'))
  .addSubcommand((subcommand) => subcommand
    .setName('queue')
    .setDescription('Show the queue.'))
  .addSubcommand((subcommand) => subcommand
    .setName('nowplaying')
    .setDescription('Show what is playing.'))
  .addSubcommand((subcommand) => subcommand
    .setName('volume')
    .setDescription('Set the playback volume.')
    .addIntegerOption((option) => option
      .setName('level')
      .setDescription('Volume in percent')
      .setRequired(true)
      .setMinValue(0)
      .setMaxValue(100)))
  .addSubcommand((subcommand) => subcommand
    .setName('playnext')
    .setDescription('Play a YouTube video right after the current track.')
    .addStringOption((option) => option
      .setName('query')
      .setDescription('YouTube or Spotify link, or search text')
      .setRequired(true)
      .setMaxLength(300)))
  .addSubcommand((subcommand) => subcommand
    .setName('shuffle')
    .setDescription('Shuffle the queue (the current track keeps playing).'))
  .addSubcommand((subcommand) => subcommand
    .setName('clear')
    .setDescription('Clear the queue (the current track keeps playing).'))
  .addSubcommand((subcommand) => subcommand
    .setName('remove')
    .setDescription('Remove a track from the queue.')
    .addIntegerOption((option) => option
      .setName('position')
      .setDescription('Position in /music queue')
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(100)))
  .addSubcommand((subcommand) => subcommand
    .setName('move')
    .setDescription('Move a track to another position in the queue.')
    .addIntegerOption((option) => option.setName('from').setDescription('Current position').setRequired(true).setMinValue(1).setMaxValue(100))
    .addIntegerOption((option) => option.setName('to').setDescription('New position').setRequired(true).setMinValue(1).setMaxValue(100)))
  .addSubcommand((subcommand) => subcommand
    .setName('loop')
    .setDescription('Repeat the current track or the whole queue.')
    .addStringOption((option) => option
      .setName('mode')
      .setDescription('Loop mode')
      .setRequired(true)
      .addChoices(
        { name: 'off', value: 'off' },
        { name: 'track', value: 'track' },
        { name: 'queue', value: 'queue' }
      )))
  .addSubcommand((subcommand) => subcommand
    .setName('autoplay')
    .setDescription('Queue similar songs when the queue runs out (saved per server).')
    .addStringOption((option) => option
      .setName('mode')
      .setDescription('on or off (default: toggle)')
      .setRequired(false)
      .addChoices(
        { name: 'on', value: 'on' },
        { name: 'off', value: 'off' }
      )))
  .addSubcommand((subcommand) => subcommand
    .setName('continue')
    .setDescription('Continue the last stopped session (kept for 24 hours) where it was.'));

// Every option called `name` autocompletes playlists: your own first, then public ones.
function playlistNameOption(option, description = 'Playlist name') {
  return option.setName('name').setDescription(description).setRequired(true).setMaxLength(50).setAutocomplete(true);
}

function playlistOwnerOption(option) {
  return option.setName('user').setDescription('Owner of a public playlist (default: you)').setRequired(false);
}

const playlistCommand = new SlashCommandBuilder()
  .setName('playlist')
  .setDescription('Your own music playlists, private or public (only in the music channel).')
  .addSubcommand((subcommand) => subcommand
    .setName('create')
    .setDescription('Create an empty private playlist.')
    .addStringOption((option) => option.setName('name').setDescription('Name (1-50 characters)').setRequired(true).setMaxLength(50)))
  .addSubcommand((subcommand) => subcommand
    .setName('delete')
    .setDescription('Delete one of your playlists.')
    .addStringOption((option) => playlistNameOption(option)))
  .addSubcommand((subcommand) => subcommand
    .setName('rename')
    .setDescription('Rename one of your playlists.')
    .addStringOption((option) => playlistNameOption(option))
    .addStringOption((option) => option.setName('new_name').setDescription('New name (1-50 characters)').setRequired(true).setMaxLength(50)))
  .addSubcommand((subcommand) => subcommand
    .setName('visibility')
    .setDescription('Make one of your playlists public or private.')
    .addStringOption((option) => playlistNameOption(option))
    .addStringOption((option) => option
      .setName('mode')
      .setDescription('public: everyone here can see and play it')
      .setRequired(true)
      .addChoices({ name: 'public', value: 'public' }, { name: 'private', value: 'private' })))
  .addSubcommand((subcommand) => subcommand
    .setName('add')
    .setDescription('Add a YouTube video to one of your playlists.')
    .addStringOption((option) => playlistNameOption(option))
    .addStringOption((option) => option.setName('query').setDescription('YouTube or Spotify link or search; empty adds the current track').setRequired(false).setMaxLength(300)))
  .addSubcommand((subcommand) => subcommand
    .setName('remove')
    .setDescription('Remove a track from one of your playlists.')
    .addStringOption((option) => playlistNameOption(option))
    .addIntegerOption((option) => option.setName('position').setDescription('Position in /playlist show').setRequired(true).setMinValue(1).setMaxValue(200)))
  .addSubcommand((subcommand) => subcommand
    .setName('show')
    .setDescription('Show the tracks of a playlist.')
    .addStringOption((option) => playlistNameOption(option))
    .addUserOption((option) => playlistOwnerOption(option)))
  .addSubcommand((subcommand) => subcommand
    .setName('list')
    .setDescription('List your playlists and the public ones, or the public playlists of one member.')
    .addUserOption((option) => option.setName('user').setDescription('Only playlists of this member').setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('play')
    .setDescription('Queue a playlist (joins your voice channel).')
    .addStringOption((option) => playlistNameOption(option))
    .addUserOption((option) => playlistOwnerOption(option))
    .addBooleanOption((option) => option.setName('shuffle').setDescription('Shuffle the tracks').setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('save')
    .setDescription('Save the current track and queue as your playlist (replaces it if it exists).')
    .addStringOption((option) => playlistNameOption(option)))
  .addSubcommand((subcommand) => subcommand
    .setName('import')
    .setDescription('Import up to 100 tracks of a YouTube or Spotify playlist into your playlist.')
    .addStringOption((option) => playlistNameOption(option))
    .addStringOption((option) => option.setName('url').setDescription('YouTube playlist or Spotify playlist, album or artist link').setRequired(true).setMaxLength(300)))
  .addSubcommand((subcommand) => subcommand
    .setName('copy')
    .setDescription('Copy a public playlist of someone into your own playlists.')
    .addUserOption((option) => option.setName('user').setDescription('Owner of the playlist').setRequired(true))
    .addStringOption((option) => playlistNameOption(option, 'Their playlist'))
    .addStringOption((option) => option.setName('new_name').setDescription('Your copy\'s name (default: the same)').setRequired(false).setMaxLength(50)));

const hideonleafCommand = new SlashCommandBuilder()
  .setName('hideonleaf')
  .setDescription('Show the Hideonleaf leaderboard for kills, shards, money, and money per hour.');

const shitterCommand = new SlashCommandBuilder()
  .setName('shitter')
  .setDescription('Manage and query the shitter list.')
  .addSubcommand((subcommand) => subcommand
    .setName('add')
    .setDescription('Add or update a shitter list entry.')
    .addStringOption((option) => option
      .setName('reason')
      .setDescription('Why this IGN is on the list')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('name')
      .setDescription('Minecraft IGN, or leave empty to use your linked account')
      .setRequired(false))
    .addAttachmentOption((option) => option
      .setName('screenshot')
      .setDescription('Optional screenshot proof')
      .setRequired(false))
    .addAttachmentOption((option) => option
      .setName('screenshot_2')
      .setDescription('Optional screenshot proof')
      .setRequired(false))
    .addAttachmentOption((option) => option
      .setName('screenshot_3')
      .setDescription('Optional screenshot proof')
      .setRequired(false))
    .addAttachmentOption((option) => option
      .setName('screenshot_4')
      .setDescription('Optional screenshot proof')
      .setRequired(false))
    .addAttachmentOption((option) => option
      .setName('screenshot_5')
      .setDescription('Optional screenshot proof')
      .setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('query')
    .setDescription('Check whether an IGN is on the shitter list.')
    .addStringOption((option) => option
      .setName('name')
      .setDescription('Minecraft IGN, or leave empty to use your linked account')
      .setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('remove')
    .setDescription('Mark an IGN as no longer on the shitter list.')
    .addStringOption((option) => option
      .setName('name')
      .setDescription('Minecraft IGN, or leave empty to use your linked account')
      .setRequired(false)))
  .addSubcommand((subcommand) => subcommand
    .setName('list')
    .setDescription('List all shitter entries for this server.'));

const linkEventChoices = EVENT_DEFINITIONS.map((definition) => ({
  name: definition.label,
  value: definition.key
}));

const miningEventChoices = MINING_EVENT_DEFINITIONS.map((definition) => ({
  name: definition.roleName,
  value: definition.key
}));

const testCommand = new SlashCommandBuilder()
  .setName('test')
  .setDescription('Send a test notification for one bot feature.')
  .addSubcommand((subcommand) => subcommand
    .setName('event')
    .setDescription('Send one event reminder test to Discord and IRC.')
    .addStringOption((option) => option
      .setName('event')
      .setDescription('Event reminder to test')
      .setRequired(true)
      .addChoices(...linkEventChoices)))
  .addSubcommand((subcommand) => subcommand
    .setName('miningevent')
    .setDescription('Send one mining event ping test to the configured mining events channel.')
    .addStringOption((option) => option
      .setName('event')
      .setDescription('Mining event to test')
      .setRequired(true)
      .addChoices(...miningEventChoices)))
  .addSubcommand((subcommand) => subcommand
    .setName('weather')
    .setDescription('Send one SkyBlock weather ping test to the configured weather channel.')
    .addStringOption((option) => option
      .setName('tier')
      .setDescription('Weather tier to test')
      .setRequired(true)
      .addChoices({ name: 'Mild', value: 'mild' }, { name: 'EXTREME', value: 'extreme' })));

const linkCommand = new SlashCommandBuilder()
  .setName('link')
  .setDescription('Link your Discord account to Minecraft through your Hypixel Discord social link.')
  .addStringOption((option) => option
    .setName('username')
    .setDescription('Minecraft username to verify and issue a short-lived mod link code for')
    .setRequired(false))
  .addStringOption((option) => option
    .setName('remove')
    .setDescription('Minecraft username to remove from your link')
    .setRequired(false))
  .addStringOption((option) => option
    .setName('event')
    .setDescription('Event ping to toggle')
    .setRequired(false)
    .addChoices(...linkEventChoices))
  .addBooleanOption((option) => option
    .setName('enabled')
    .setDescription('Whether the selected event should reach your Minecraft client')
    .setRequired(false))
  .addBooleanOption((option) => option
    .setName('unlink')
    .setDescription('Remove your backend link and all linked Minecraft usernames')
    .setRequired(false));

const seasonCommand = new SlashCommandBuilder().setName('season').setDescription('Show current Harvest Feast in-season crops and their remaining time');
const harvestFeastCommand = new SlashCommandBuilder().setName('harvestfeast').setDescription('Show Harvest Feast crops and upcoming rotations');

// Owner-only and DM-only (global command, never registered per server); see src/features/apiKey.js.
const apikeyCommand = new SlashCommandBuilder()
  .setName('apikey')
  .setDescription('Replace the Hypixel API key for Sweepline and the bot (owner only).')
  .setContexts(InteractionContextType.BotDM)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall);

const commands = [
  seasonCommand,
  harvestFeastCommand,
  helpCommand,
  setupCommand,
  simulateCommand,
  testCommand,
  reactionRoleCommand,
  cataCommand,
  catacombsCommand,
  networthCommand,
  nwCommand,
  itemEmojiCommand,
  trophyFishingCommand,
  trophyFrogsCommand,
  pestCommand,
  pestsCommand,
  setFarmingStatsCommand,
  pestFarmingProfitsCommand,
  lastPestFarmingProfitsCommand,
  uuidCommand,
  nameHistoryCommand,
  gifCommand,
  ttsCommand,
  musicCommand,
  playlistCommand,
  hideonleafCommand,
  shitterCommand,
  linkCommand
];

// Registered once for the whole application, not per server.
const dmCommands = [apikeyCommand];

module.exports = {
  commands,
  dmCommands,
  commandNames: {
    season: 'season',
    harvestfeast: 'harvestfeast',
    help: 'help',
    setup: 'setup',
    simulate: 'simulate',
    test: 'test',
    reactionRole: 'reactionrole',
    cata: 'cata',
    catacombs: 'catacombs',
    networth: 'networth',
    nw: 'nw',
    itememoji: 'itememoji',
    trophyfishing: 'trophyfishing',
    trophyfrogs: 'trophyfrogs',
    pest: 'pest',
    pests: 'pests',
    setfarmingstats: 'setfarmingstats',
    pestfarmingprofits: 'pestfarmingprofits',
    lastpestfarmingprofits: 'lastpestfarmingprofits',
    uuid: 'uuid',
    namehistory: 'namehistory',
    gif: 'gif',
    tts: 'tts',
    music: 'music',
    playlist: 'playlist',
    hideonleaf: 'hideonleaf',
    shitter: 'shitter',
    link: 'link',
    apikey: 'apikey'
  }
};
