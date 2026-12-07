const { EmbedBuilder, MessageFlags } = require('discord.js');

const { helpSections, getHelpSectionById } = require('../config/help');

const MAX_FIELDS_PER_EMBED = 25;

function createHelpFeature() {
  function buildOverviewEmbed() {
    return new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle('Help')
      .setDescription('Use `/help section:<name>` to jump to a specific category. Commands marked as admin-only need `Manage Server` or a whitelisted admin ID.')
      .addFields(
        ...helpSections.map((section) => ({
          name: section.label,
          value: `${section.summary}\nExamples: ${section.commands.slice(0, 2).map((command) => `\`${command.example}\``).join(', ')}`,
          inline: false
        }))
      )
      .setFooter({ text: 'Start with Player Tools for public utility commands.' });
  }

  // An embed holds at most 25 fields, so larger sections continue in further embeds.
  function buildSectionEmbeds(section) {
    const embeds = [];
    for (let start = 0; start < section.commands.length; start += MAX_FIELDS_PER_EMBED) {
      const embed = new EmbedBuilder()
        .setColor(0x3498db)
        .addFields(
          ...section.commands.slice(start, start + MAX_FIELDS_PER_EMBED).map((command) => ({
            name: command.command,
            value: `${command.description}\nExample: \`${command.example}\`${command.adminOnly ? '\nAdmin-only.' : ''}`,
            inline: false
          }))
        );
      if (start === 0) {
        embed.setTitle(`Help - ${section.label}`).setDescription(section.summary);
      }
      embeds.push(embed);
    }
    embeds.at(-1).setFooter({ text: 'Use /help without a section to see every category.' });
    return embeds;
  }

  async function handleHelpCommand(interaction) {
    const sectionId = interaction.options.getString('section');
    const section = sectionId ? getHelpSectionById(sectionId) : null;

    await interaction.reply({
      embeds: section ? buildSectionEmbeds(section) : [buildOverviewEmbed()],
      flags: MessageFlags.Ephemeral
    });
  }

  return {
    handleHelpCommand
  };
}

module.exports = { createHelpFeature };
