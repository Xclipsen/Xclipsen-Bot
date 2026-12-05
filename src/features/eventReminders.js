const { EmbedBuilder } = require('discord.js');

const {
  EVENT_DEFINITIONS,
  getAllEventSchedules,
  getDisplayEndAt,
  getDisplayStartAt,
  getReminderDeleteAt,
  getReminderStatusLine,
  formatScheduleDuration
} = require('./eventCalendar');

function createEventRemindersService({ client, store, minecraft = null, mayorAlerts = null, feastProvider = null, nowFn = Date.now, scheduleProvider = getAllEventSchedules }) {
  async function loadElectionDataForSchedules({ logErrors = true } = {}) {
    const cachedElectionData = mayorAlerts?.getCachedElectionData?.();
    if (cachedElectionData) {
      return cachedElectionData;
    }

    if (typeof mayorAlerts?.fetchElectionData !== 'function') {
      return null;
    }

    try {
      return await mayorAlerts.fetchElectionData();
    } catch (error) {
      if (logErrors) {
        console.error('Could not load mayor data for event reminders:', error);
      }
      return null;
    }
  }

  async function checkForReminders() {
    const now = nowFn();
    const electionData = await loadElectionDataForSchedules();
    const schedules = scheduleProvider(now, {
      mayor: electionData?.mayor || null,
      mayorFetchedAt: mayorAlerts?.getCachedElectionDataFetchedAt?.() ?? null
    });

    const feast = (schedules.grandFeast?.isActive || schedules.harvestFeast?.isActive) ? await feastProvider?.getCurrent().catch(() => null) : null;

    for (const guildId of store.getEventReminderConfiguredGuildIds()) {
      try {
        const config = store.getGuildConfig(guildId).eventReminders;
        const channel = await getReminderChannel(guildId);
        let statusChanged = false;

        statusChanged = await cleanupExpiredReminderMessages(guildId, channel, now) || statusChanged;

        for (const definition of EVENT_DEFINITIONS) {
          const schedule = schedules[definition.key];
          if (!schedule?.isActive) {
            continue;
          }

          const lastSent = store.getGuildRuntimeState(guildId).eventReminders.lastSentStarts[definition.key] ?? null;
          const isFeast = ['grandFeast', 'harvestFeast'].includes(definition.key);
          const currentFeast = isFeast && feast?.available && feast.grand === (definition.key === 'grandFeast') ? feast : null;
          const previous = store.getGuildRuntimeState(guildId).eventReminders.feastRotations?.[definition.key];
          const signature = currentFeast ? [...currentFeast.crops].sort().join('|') : null;
          const rememberCrops = () => {
            if (!signature) return;
            const state = store.getGuildRuntimeState(guildId).eventReminders;
            store.setGuildRuntimeState(guildId, { eventReminders: { ...state, feastRotations: { ...state.feastRotations, [definition.key]: { signature, windowStartAt: schedule.windowStartAt } } } });
          };
          if (lastSent === schedule.windowStartAt) {
            if (!signature) continue;
            if (!previous || previous.windowStartAt !== schedule.windowStartAt) {
              // Upgrade existing reminders with crop data without pinging the role again.
              const existing = await findExistingEventReminderMessage(guildId, channel, definition.key);
              if (existing) await existing.edit({ embeds: [createEventReminderEmbed(definition, schedule, currentFeast)], allowedMentions: { parse: [] } });
              rememberCrops();
              continue;
            }
            if (previous.signature === signature) continue;
          }

          await sendEventReminder(guildId, channel, definition, schedule, config.roles[definition.key], { feast: currentFeast, cropsChanged: lastSent === schedule.windowStartAt });
          rememberCrops();
          statusChanged = true;

          const runtimeState = store.getGuildRuntimeState(guildId).eventReminders;
          store.setGuildRuntimeState(guildId, {
            ...store.getGuildRuntimeState(guildId),
            eventReminders: {
              ...runtimeState,
              lastSentStarts: {
                ...runtimeState.lastSentStarts,
                [definition.key]: schedule.windowStartAt
              }
            }
          });
        }

        if (statusChanged) {
          await mayorAlerts?.refreshStatusForGuild?.(guildId);
        }
      } catch (error) {
        console.error(`Event reminder failed for guild ${guildId}:`, error);
      }
    }
  }

  async function sendEventReminder(guildId, channel, definition, schedule, roleId = null, options = {}) {
    const existingMessage = await findExistingEventReminderMessage(guildId, channel, definition.key);
    if (existingMessage) {
      await existingMessage.delete().catch(() => null);
    }

    const statusLine = options.cropsChanged ? `${definition.label}: new in-season crops are available.` : getReminderStatusLine(definition);
    const content = roleId ? [`<@&${roleId}>`, statusLine].join('\n') : statusLine;

    const sentMessage = await channel.send({
      content,
      embeds: [createEventReminderEmbed(definition, schedule, options.feast)],
      allowedMentions: roleId ? { roles: [roleId] } : { parse: [] }
    });

    await minecraft?.sendEventMessage?.(
      definition.key,
      definition.label,
      statusLine,
      { isTest: options.isTest === true }
    );

    const runtimeState = store.getGuildRuntimeState(guildId).eventReminders;
    store.setGuildRuntimeState(guildId, {
      ...store.getGuildRuntimeState(guildId),
      eventReminders: {
        ...runtimeState,
        channelId: sentMessage.channelId,
        messageIds: {
          ...runtimeState.messageIds,
          [definition.key]: sentMessage.id
        },
        messageExpireAts: {
          ...runtimeState.messageExpireAts,
          [definition.key]: getReminderDeleteAt(schedule)
        }
      }
    });
  }

  async function sendTestReminder(guildId, eventKey) {
    const definition = EVENT_DEFINITIONS.find((entry) => entry.key === eventKey);
    if (!definition) {
      throw new Error(`Unknown event reminder key: ${eventKey}`);
    }

    const config = store.getGuildConfig(guildId).eventReminders;
    const channel = await getReminderChannel(guildId);
    const electionData = await loadElectionDataForSchedules({ logErrors: false });
    const schedule = {
      ...definition.getSchedule(Date.now(), {
        mayor: electionData?.mayor || null,
        mayorFetchedAt: mayorAlerts?.getCachedElectionDataFetchedAt?.() ?? null
      }),
      isActive: true
    };

    const feast = ['grandFeast', 'harvestFeast'].includes(eventKey) ? await feastProvider?.getCurrent().catch(() => null) : null;
    await sendEventReminder(guildId, channel, definition, schedule, config.roles[definition.key], { isTest: true, feast: feast?.available && feast.grand === (eventKey === 'grandFeast') ? feast : null });
  }

  async function getReminderChannel(guildId) {
    const channelId = store.getGuildConfig(guildId).eventReminders.channelId;
    if (!channelId) {
      throw new Error(`Guild ${guildId} does not have a configured events channel.`);
    }

    const channel = await client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) {
      throw new Error('Configured events channel is not a text channel.');
    }

    return channel;
  }

  async function findExistingEventReminderMessage(guildId, channel, eventKey) {
    const runtimeState = store.getGuildRuntimeState(guildId).eventReminders;
    const storedMessageId = runtimeState.messageIds[eventKey] || null;

    if (storedMessageId && (!runtimeState.channelId || runtimeState.channelId === channel.id)) {
      const storedMessage = await channel.messages.fetch(storedMessageId).catch(() => null);
      if (storedMessage) {
        return storedMessage;
      }
    }

    const definition = EVENT_DEFINITIONS.find((entry) => entry.key === eventKey);
    if (!definition) {
      return null;
    }

    const recentMessages = await channel.messages.fetch({ limit: 50 });
    const matchingMessages = recentMessages
      .filter((message) => isEventReminderMessage(message, client.user?.id, definition))
      .sort((left, right) => right.createdTimestamp - left.createdTimestamp);

    if (matchingMessages.size === 0) {
      return null;
    }

    const [latestMessage, ...olderMessages] = [...matchingMessages.values()];
    await Promise.all(olderMessages.map((message) => message.delete().catch(() => null)));

    store.setGuildRuntimeState(guildId, {
      ...store.getGuildRuntimeState(guildId),
      eventReminders: {
        ...runtimeState,
        channelId: latestMessage.channelId,
        messageIds: {
          ...runtimeState.messageIds,
          [eventKey]: latestMessage.id
        }
      }
    });

    return latestMessage;
  }

  async function cleanupExpiredReminderMessages(guildId, channel, now) {
    const runtimeState = store.getGuildRuntimeState(guildId).eventReminders;
    const nextMessageIds = { ...runtimeState.messageIds };
    const nextMessageExpireAts = { ...runtimeState.messageExpireAts };
    let changed = false;

    for (const definition of EVENT_DEFINITIONS) {
      const messageId = nextMessageIds[definition.key] || null;
      const expireAt = nextMessageExpireAts[definition.key] ?? null;
      if (!messageId || !Number.isFinite(expireAt) || now < expireAt) {
        continue;
      }

      const message = await channel.messages.fetch(messageId).catch(() => null);
      if (message) {
        await message.delete().catch(() => null);
      }

      delete nextMessageIds[definition.key];
      delete nextMessageExpireAts[definition.key];
      changed = true;
    }

    if (!changed) {
      return false;
    }

    store.setGuildRuntimeState(guildId, {
      ...store.getGuildRuntimeState(guildId),
      eventReminders: {
        ...runtimeState,
        channelId: channel.id,
        messageIds: nextMessageIds,
        messageExpireAts: nextMessageExpireAts
      }
    });

    return true;
  }

  return {
    checkForReminders,
    sendTestReminder
  };
}

function isEventReminderMessage(message, clientUserId, definition) {
  if (!message || message.author?.id !== clientUserId) {
    return false;
  }

  if (message.embeds.some((embed) => embed.title === `${definition.emoji} ${definition.label} is ACTIVE`)) {
    return true;
  }

  return typeof message.content === 'string' && message.content.includes(`${definition.label} is active now.`);
}

function createEventReminderEmbed(definition, schedule, feast = null) {
  const displayStartAt = getDisplayStartAt(schedule);
  const displayEndAt = getDisplayEndAt(schedule);
  const lines = [];

  if (Number.isFinite(displayStartAt)) {
    lines.push(`Start: <t:${Math.floor(displayStartAt / 1000)}:F>`);
  }

  if (Number.isFinite(displayEndAt)) {
    lines.push(`End: <t:${Math.floor(displayEndAt / 1000)}:F>`);
  }

  const durationLine = formatScheduleDuration(displayStartAt, displayEndAt);
  if (durationLine) {
    lines.push(durationLine);
  }

  if (typeof definition.extraLines === 'function') {
    lines.push(...definition.extraLines(schedule));
  }

  if (lines.length === 0) {
    lines.push('Schedule depends on mayor election data.');
  }

  const embed = new EmbedBuilder()
    .setColor(definition.color)
    .setTitle(`${definition.emoji} ${definition.label} is ACTIVE`)
    .setDescription(lines.join('\n'))
    .setTimestamp();
  if (['grandFeast', 'harvestFeast'].includes(definition.key)) {
    if (feast?.available) {
      embed.addFields(
        { name: 'In-season crops', value: `${feast.crops.join(', ')}\nUntil <t:${Math.floor(feast.until / 1000)}:R>` },
        { name: 'Upcoming crops', value: feast.upcoming.length ? feast.upcoming.map(([at, crops]) => `<t:${Math.floor(at / 1000)}:R>: ${crops.join(', ')}`).join('\n') : 'No further rotations reported yet.' }
      ).setFooter({ text: 'EliteSkyBlock community data • New ping when confirmed crops change' });
    } else embed.addFields({ name: 'In-season crops', value: 'No confirmed current crop data available yet.' });
  }
  return embed;
}

module.exports = { createEventRemindersService };
