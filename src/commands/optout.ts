import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { Command } from "./index.js";

export const optout: Command = {
  data: new SlashCommandBuilder().setName("optout").setDescription("Stop buffering your voice and erase what's held"),
  async run(interaction, { store, voice }) {
    store.optOut(interaction.guildId, interaction.user.id);
    voice.capture(interaction.guildId)?.forget(interaction.user.id);
    await interaction.reply({
      content: "🛑 You're out. Your buffer has been erased. To remove clips you're already in, use their Delete button.",
      flags: MessageFlags.Ephemeral,
    });
  },
};
