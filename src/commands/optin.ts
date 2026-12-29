import { MessageFlags, SlashCommandBuilder } from "discord.js";
import type { Config } from "../config.js";
import type { Command } from "./index.js";

const STT_NAMES = { deepgram: "Deepgram", groq: "Groq", openai: "OpenAI" };

export const optin: Command = {
  data: new SlashCommandBuilder().setName("optin").setDescription("Let the bot buffer your voice so you can be in clips"),
  async run(interaction, { store, voice, config }) {
    store.optIn(interaction.guildId, interaction.user.id);
    voice.capture(interaction.guildId)?.optedIn(interaction.user.id);
    await interaction.reply({ content: optInMessage(config), flags: MessageFlags.Ephemeral });
  },
};

export function optInMessage({ stt }: Config): string {
  return [
    "✅ You're in. While I'm in a voice channel I keep your last 60 seconds in memory, and nothing else.",
    stt
      ? `When someone makes a clip, the audio goes to ${STT_NAMES[stt.provider]} to be transcribed. It isn't sent anywhere else.`
      : "When someone makes a clip, the audio is processed on the bot's own server and isn't sent to any other service.",
    "Clip audio is saved for 24 hours so Remix works. Anyone heard in a clip can delete it.",
    "Use **/optout** at any time to stop and erase your buffer.",
  ].join("\n");
}
