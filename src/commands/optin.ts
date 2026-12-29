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

export function optInMessage({ stt, llm, mode }: Config): string {
  const sharing = [
    stt && `the audio goes to ${STT_NAMES[stt.provider]} to be transcribed`,
    stt && llm && mode === "video" && "the transcript goes to Anthropic's Claude to pick the moment and title",
  ].filter(Boolean);
  return [
    "✅ You're in. While I'm in a voice channel I keep your last 60 seconds in memory, and nothing else.",
    sharing.length > 0
      ? `When someone makes a clip, ${sharing.join(", and ")}.`
      : "When someone makes a clip, the audio is processed on the bot's own server.",
    "Clip audio is saved for 24 hours so Remix works. Anyone heard in a clip can delete it.",
    "Use **/optout** at any time to stop and erase your buffer.",
  ].join("\n");
}
