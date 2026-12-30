import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { Command } from "./index.js";

export const optout: Command = {
  data: new SlashCommandBuilder().setName("optout").setDescription("Stop being recorded and erase what the bot is holding"),
  async run(interaction, { store, voice }) {
    store.optOut(interaction.guildId, interaction.user.id);
    voice.capture(interaction.guildId)?.forget(interaction.user.id);
    await interaction.reply({
      content: "🛑 You're out. I've erased your voice and won't record you again unless you use **/optin**. To remove clips you're already in, use their Delete button.",
      flags: MessageFlags.Ephemeral,
    });
  },
};
