import { MessageFlags, SlashCommandBuilder } from "discord.js";
import { UserError } from "../types.js";
import type { Command } from "./index.js";

export const leave: Command = {
  data: new SlashCommandBuilder().setName("leave").setDescription("Send the bot out and erase its voice buffer"),
  async run(interaction, { voice }) {
    if (!voice.leave(interaction.guildId)) throw new UserError("I'm not in a voice channel.");
    await interaction.reply({ content: "👋 Left the channel and erased the buffer.", flags: MessageFlags.Ephemeral });
  },
};
