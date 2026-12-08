const {
  ActionRowBuilder,
  EmbedBuilder,
  MessageFlags,
  StringSelectMenuBuilder,
  escapeMarkdown,
  parseEmoji
} = require('discord.js');
const { buildLinkedUsernameNotice, resolveMinecraftUsernameOption } = require('./linkedMinecraftUser');
const { normalizeUuid } = require('../utils/hypixelApi');
const { NO_APP_EMOJIS } = require('../utils/appEmojis');

// The networth is calculated and cached (5 minutes) by the Xclipsen mod backend
// (GET /api/skyblock/networth); this feature only shows the backend's answer.
const NETWORTH_OVERVIEW = 'overview';
// The category select carries `nw:<uuid>:<profile id>:<player name>` (at most 85 characters),
// so it keeps working after a restart; the chosen option is the view (overview or a category key).
const NETWORTH_SELECT_PREFIX = 'nw:';
const EXTRA_MARKER = '✦';
const SOULBOUND_MARKER = '🔒';
const MAX_SELECT_OPTIONS = 25;
const FIELD_VALUE_LIMIT = 1024;
const DESCRIPTION_LIMIT = 4096;
const PRICE_SOURCE = 'SkyHelper prices + Hypixel Bazaar';
const COMPACT_UNITS = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
// Category icons are the application emojis `nw_<category key>` (assets/app-emojis); these Unicode
// emojis stand in until the upload is done and for keys without an icon.
const CATEGORY_FALLBACK_ICONS = {
  armor: '🛡️',
  equipment: '📿',
  wardrobe: '👔',
  inventory: '🎒',
  enderchest: '🟪',
  storage: '📦',
  accessories: '💍',
  personal_vault: '🔐',
  fishing_bag: '🎣',
  potion_bag: '🧪',
  sacks_bag: '👝',
  quiver: '🏹',
  candy_inventory: '🍬',
  carnival_mask_inventory: '🎭',
  museum: '🏛️',
  pets: '🐾',
  sacks: '💼',
  essence: '✨',
  farming_toolkit: '🌾',
  hunting_toolkit: '🪤',
  hunting_box: '🗃️',
  attributes: '🔮',
  rift: '🌀',
  forge: '⚒️',
  auctions: '🔨',
  garden: '🌱',
  garden_chips: '💾',
  currencies: '🪙'
};
const DEFAULT_CATEGORY_ICON = '▫️';
const RANK_MEDALS = ['🥇', '🥈', '🥉'];

function formatNumber(value) {
  return new Intl.NumberFormat('en-US').format(Math.round(Number(value) || 0));
}

function trimDecimals(text) {
  return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

// 1234567 -> 1.2M; a value that rounds up to 1000 of a unit moves to the next unit (999.96K -> 1M).
function formatCoins(value, decimals = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return 'Unknown';
  }

  const absolute = Math.abs(number);
  for (let index = 0; index < COMPACT_UNITS.length; index += 1) {
    const [size, unit] = COMPACT_UNITS[index];
    if (absolute >= size || (index === COMPACT_UNITS.length - 1 && Math.round(absolute) >= 1000)) {
      const scaled = Number((number / size).toFixed(decimals));
      if (Math.abs(scaled) >= 1000 && index > 0) {
        const [largerSize, largerUnit] = COMPACT_UNITS[index - 1];
        return `${trimDecimals((number / largerSize).toFixed(decimals))}${largerUnit}`;
      }
      return `${trimDecimals(scaled.toFixed(decimals))}${unit}`;
    }
  }

  return String(Math.round(number));
}

function formatRelativeTime(timestamp, now) {
  const seconds = Math.round((now - Number(timestamp)) / 1000);
  if (!Number.isFinite(seconds)) {
    return null;
  }
  if (seconds < 45) {
    return 'just now';
  }
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) {
    return `${hours} h ago`;
  }
  return `${Math.round(hours / 24)} days ago`;
}

function toHyphenatedUuid(value) {
  const id = normalizeUuid(value);
  return /^[0-9a-f]{32}$/.test(id)
    ? `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`
    : id;
}

function buildSelectId({ uuid, profileId, playerName }) {
  return `${NETWORTH_SELECT_PREFIX}${uuid}:${profileId}:${playerName}`;
}

function getSelectContext(data) {
  const context = {
    uuid: normalizeUuid(data.uuid),
    profileId: normalizeUuid(data.profile?.id),
    playerName: String(data.username || '')
  };
  return isValidContext(context) ? context : null;
}

function isValidContext({ uuid, profileId, playerName }) {
  return /^[0-9a-f]{32}$/.test(uuid) && /^[0-9a-f]{32}$/.test(profileId) && /^\w{1,16}$/.test(playerName);
}

function parseSelectId(customId) {
  const [uuid, profileId, playerName, ...rest] = customId.slice(NETWORTH_SELECT_PREFIX.length).split(':');
  const context = { uuid, profileId, playerName };
  return rest.length === 0 && isValidContext(context) ? context : null;
}

// Every category in the backend's display order; keys the order does not know come last.
function listCategories(data) {
  const categories = data.categories || {};
  const keys = [...new Set([...data.categoryOrder, ...Object.keys(categories)])];
  return keys
    .filter((key) => categories[key] && typeof categories[key] === 'object')
    .map((key) => ({ key, ...categories[key], label: String(categories[key].label || key).slice(0, 100) }));
}

function listNonEmptyCategories(data) {
  return listCategories(data).filter((category) => Number(category.total) > 0);
}

// Splits lines into embed fields of at most 1024 characters; follow-up fields have a blank name.
// The lines are spread evenly, so a list just over the limit does not leave one line on its own.
function buildLineFields(name, lines) {
  const fitted = lines.map((line) => line.slice(0, FIELD_VALUE_LIMIT));
  const fits = (group) => group.reduce((length, line) => length + line.length + 1, 0) - 1 <= FIELD_VALUE_LIMIT;
  let groups = [];
  for (let count = Math.ceil(fitted.join('\n').length / FIELD_VALUE_LIMIT); count <= fitted.length; count += 1) {
    const size = Math.ceil(fitted.length / count);
    groups = Array.from({ length: Math.ceil(fitted.length / size) }, (_, index) => fitted.slice(index * size, (index + 1) * size));
    if (groups.every(fits)) {
      break;
    }
  }
  return groups.map((group, index) => ({ name: index === 0 ? name : '\u200b', value: group.join('\n'), inline: false }));
}

function fitLines(lines, limit) {
  const kept = [];
  let length = 0;
  for (const line of lines) {
    if (length + line.length + 1 > limit) {
      break;
    }
    kept.push(line);
    length += line.length + 1;
  }
  return kept.join('\n');
}

// Select options take `{ id, name, animated }` for a custom emoji and `{ name }` for a Unicode one.
function toComponentEmoji(text) {
  const { id, name, animated } = parseEmoji(text) || {};
  return id ? { id, name, animated: Boolean(animated) } : { name };
}

function createNetworthFeature({ networthApi, linkStore, appEmojis = NO_APP_EMOJIS, now = Date.now }) {
  const icon = (name, fallback) => appEmojis.get(name, fallback);
  const categoryIcon = (key) => icon(`nw_${key}`, CATEGORY_FALLBACK_ICONS[key] || DEFAULT_CATEGORY_ICON);

  function describeApiAccess(apiAccess = {}) {
    const notes = [];
    if (apiAccess.inventory === false) {
      notes.push('⚠️ **Inventory API is off:** inventory, ender chest, storage, wardrobe, bags and other items are missing.');
    }
    if (apiAccess.museum === false) {
      notes.push('⚠️ **Museum API is off:** donated museum items are missing.');
    }
    return notes;
  }

  function buildFooterText(data) {
    const parts = [];
    const pricesUpdated = formatRelativeTime(data.prices?.updatedAt, now());
    parts.push(pricesUpdated ? `Prices: ${PRICE_SOURCE} (updated ${pricesUpdated})` : `Prices: ${PRICE_SOURCE}`);
    const calculated = formatRelativeTime(data.calculatedAt, now());
    if (calculated) {
      parts.push(`Calculated ${calculated}${data.cached ? ' (cached, refreshes every 5 min)' : ''}`);
    }
    return parts.join(' · ');
  }

  function applyCommonParts(embed, data) {
    embed.setColor(0xf1c40f).setFooter({ text: buildFooterText(data) });
    const calculatedAt = Number(data.calculatedAt);
    if (Number.isFinite(calculatedAt) && calculatedAt > 0) {
      embed.setTimestamp(new Date(calculatedAt));
    }
    return embed;
  }

  function profileTitle(data, subject) {
    return `${data.username}'s ${subject} on ${data.profile?.name || 'Unknown'}`;
  }

  function buildOverviewEmbed(data) {
    const coins = data.coins || {};
    const lines = [
      `## ${icon('nw_networth', '💰')} ${formatCoins(data.networth, 2)}`,
      `**Total networth:** ${formatNumber(data.networth)} coins`,
      `${icon('nw_unsoulbound', '🔓')} **Unsoulbound:** ${formatCoins(data.unsoulboundNetworth, 2)} · ${icon('nw_liquid', '💧')} **Liquid:** ${formatCoins(data.liquidNetworth, 2)}`,
      `${icon('nw_purse', '👛')} **Purse:** ${formatCoins(coins.purse)} · ${icon('sb_bank_interest', '🏦')} **Bank:** ${formatCoins(coins.bank)} · ${icon('nw_personal_bank', '💳')} **Personal Bank:** ${formatCoins(coins.personalBank)}`
    ];
    if (data.profile?.gameMode) {
      lines.push(`**Game mode:** ${escapeMarkdown(String(data.profile.gameMode))}`);
    }
    const apiNotes = describeApiAccess(data.apiAccess);
    if (apiNotes.length > 0) {
      lines.push('', ...apiNotes);
    }

    const categories = listNonEmptyCategories(data);
    const counted = categories.filter((category) => !category.extra);
    const extras = categories.filter((category) => category.extra);
    const embed = new EmbedBuilder()
      .setTitle(profileTitle(data, 'Networth'))
      .setDescription(lines.join('\n'));

    if (categories.length === 0) {
      embed.addFields({ name: 'Categories', value: 'No items with a known value found.', inline: false });
    }
    embed.addFields(
      ...buildLineFields('Categories', counted.map((category) => `${categoryIcon(category.key)} **${category.label}:** ${formatCoins(category.total)}`)),
      ...buildLineFields(
        `${EXTRA_MARKER} Extras (not counted by SkyHelper)`,
        extras.map((category) => `${categoryIcon(category.key)} **${category.label}:** ${formatCoins(category.total)}${category.counted === false ? ' *(shown only, not counted)*' : ''}`)
      )
    );
    return applyCommonParts(embed, data);
  }

  function buildItemLine(item, index) {
    const name = escapeMarkdown(String(item?.name || item?.id || 'Unknown item').replace(/\s+/g, ' ').slice(0, 80));
    const count = Number(item?.count);
    const countText = Number.isFinite(count) && count > 1 ? ` ×${formatNumber(count)}` : '';
    return `${RANK_MEDALS[index] || `**${index + 1}.**`} ${name}${countText} — ${formatCoins(item?.price)}${item?.soulbound ? ` ${SOULBOUND_MARKER}` : ''}`;
  }

  function buildCategoryEmbed(data, category) {
    const items = Array.isArray(category.items) ? category.items : [];
    const total = Number(category.total) || 0;
    const unsoulbound = Number(category.unsoulboundTotal);
    const header = [
      `## ${categoryIcon(category.key)} ${formatCoins(total, 2)}`,
      `**Value:** ${formatNumber(total)} coins${Number.isFinite(unsoulbound) && unsoulbound !== total ? ` (unsoulbound: ${formatCoins(unsoulbound, 2)})` : ''}`
    ];
    if (category.extra) {
      header.push(`${EXTRA_MARKER} Not counted by SkyHelper.`);
    }
    if (category.counted === false) {
      header.push('🚫 Shown only: not part of any networth total.');
    } else if (category.liquid === false) {
      header.push('💧 Not liquid: not part of the liquid networth.');
    }

    const itemCount = Number(category.itemCount);
    const footerLines = [];
    if (Number.isFinite(itemCount) && itemCount > items.length) {
      footerLines.push(`Showing the top ${items.length} of ${formatNumber(itemCount)} entries.`);
    }
    if (items.some((item) => item?.soulbound)) {
      footerLines.push(`${SOULBOUND_MARKER} = soulbound`);
    }

    const itemLines = items.length > 0 ? items.map(buildItemLine) : ['No items with a known value.'];
    const fixedText = [...header, '', ...(footerLines.length > 0 ? ['', ...footerLines] : [])].join('\n');
    const description = [
      header.join('\n'),
      '',
      fitLines(itemLines, DESCRIPTION_LIMIT - fixedText.length - 2),
      ...(footerLines.length > 0 ? ['', footerLines.join('\n')] : [])
    ].join('\n');

    return applyCommonParts(
      new EmbedBuilder().setTitle(`${profileTitle(data, 'Networth')} – ${category.label}`).setDescription(description),
      data
    );
  }

  function buildViewSelect(data, selectedView) {
    const context = getSelectContext(data);
    if (!context) {
      return [];
    }

    // Discord allows 25 options: with more categories, the least valuable ones are left out, the rest keep their order.
    const nonEmpty = listNonEmptyCategories(data);
    const kept = new Set([...nonEmpty]
      .sort((left, right) => (Number(right.total) || 0) - (Number(left.total) || 0))
      .slice(0, MAX_SELECT_OPTIONS - 1));
    const categories = nonEmpty.filter((category) => kept.has(category));
    const options = [
      {
        label: 'Overview',
        value: NETWORTH_OVERVIEW,
        description: `Total ${formatCoins(data.networth, 2)}`,
        emoji: toComponentEmoji(icon('nw_networth', '💰')),
        default: selectedView === NETWORTH_OVERVIEW
      },
      ...categories.map((category) => ({
        label: category.label,
        value: category.key.slice(0, 100),
        emoji: toComponentEmoji(categoryIcon(category.key)),
        description: `${formatCoins(category.total)}${category.counted === false ? ' · shown only, not counted' : category.extra ? ` · ${EXTRA_MARKER} not counted by SkyHelper` : ''}`,
        default: selectedView === category.key
      }))
    ];

    return [
      new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId(buildSelectId(context))
          .setPlaceholder('Show the top items of a category')
          .addOptions(options)
      )
    ];
  }

  function buildNetworthPayload(data, view, content) {
    const category = view !== NETWORTH_OVERVIEW
      ? listCategories(data).find((entry) => entry.key === view)
      : null;
    const selectedView = category ? category.key : NETWORTH_OVERVIEW;
    return {
      content,
      embeds: [category ? buildCategoryEmbed(data, category) : buildOverviewEmbed(data)],
      components: buildViewSelect(data, selectedView)
    };
  }

  // The select carries the profile id, which the backend accepts in place of the profile name.
  async function fetchForContext({ uuid, profileId, playerName }) {
    let data;
    try {
      data = await networthApi.getSkyblockNetworth(playerName, toHyphenatedUuid(profileId));
    } catch (error) {
      if (error?.code === 'profile_not_found') {
        throw new Error('This SkyBlock profile is no longer available. Run `/networth` again.');
      }
      throw error;
    }

    if (normalizeUuid(data.uuid) !== uuid || normalizeUuid(data.profile?.id) !== profileId) {
      throw new Error('This player or profile changed. Run `/networth` again.');
    }
    return data;
  }

  async function handleNetworthCommand(interaction) {
    await interaction.deferReply();

    try {
      const { username, usedLinkedAccount } = await resolveMinecraftUsernameOption({ interaction, linkStore, optionName: 'player' });
      const requestedProfile = interaction.options.getString('profile', false)?.trim() || null;
      const data = await networthApi.getSkyblockNetworth(username, requestedProfile);

      await interaction.editReply(buildNetworthPayload(
        data,
        NETWORTH_OVERVIEW,
        usedLinkedAccount ? buildLinkedUsernameNotice(data.username || username) : undefined
      ));
    } catch (error) {
      await interaction.editReply({
        content: error.message || 'Failed to fetch the networth.'
      });
    }
  }

  async function handleNetworthSelect(interaction) {
    if (!interaction.isStringSelectMenu() || !interaction.customId.startsWith(NETWORTH_SELECT_PREFIX)) {
      return false;
    }

    const context = parseSelectId(interaction.customId);
    const view = interaction.values?.[0];
    if (!context || !view) {
      await interaction.reply({
        content: 'This networth menu has expired. Run `/networth` again.',
        flags: MessageFlags.Ephemeral
      });
      return true;
    }

    // A cold backend run can take longer than Discord's 3 second answer window.
    await interaction.deferUpdate();
    try {
      const data = await fetchForContext(context);
      await interaction.editReply(buildNetworthPayload(data, view, interaction.message?.content || undefined));
    } catch (error) {
      await interaction.followUp({
        content: error.message || 'Failed to update the networth view.',
        flags: MessageFlags.Ephemeral
      });
    }
    return true;
  }

  return {
    handleNetworthCommand,
    handleNetworthSelect
  };
}

module.exports = { createNetworthFeature, formatCoins, NETWORTH_SELECT_PREFIX, CATEGORY_FALLBACK_ICONS };
