import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  escapeMarkdown,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type Guild,
} from "discord.js";
import { UserError } from "../types.js";
import type { Command } from "./index.js";

/** So anyone in the call can set up a copy for their own server. */
export const REPO_URL = "https://github.com/itsraghul/clip-that";

export const join: Command = {
  data: new SlashCommandBuilder().setName("join").setDescription("Bring the bot into your voice channel"),
  async run(interaction, { voice, store, config }) {
    const channel = interaction.member.voice.channel;
    if (!channel) throw new UserError("Join a voice channel first, then use /join.");
    const permissions = channel.permissionsFor(interaction.client.user);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
      throw new UserError(`I need the View Channel and Connect permissions for ${channel}.`);
    }
    const current = voice.channelId(interaction.guildId);
    if (current && current !== channel.id && hasPeople(interaction.guild, current)) {
      throw new UserError(`I'm already in <#${current}> with other people.`);
    }

    await interaction.deferReply();
    await voice.join(channel);

    const people = channel.members.filter((m) => !m.user.bot);
    const buffered = people.filter((m) => store.isOptedIn(interaction.guildId, m.id));
    const names = buffered.map((m) => escapeMarkdown(m.displayName)).join(", ");
    await interaction.editReply({
      content: [
        ...(config.recordEveryone
          ? [
              `🔴 **Recording ${channel} for clips.** Everyone who talks here is included.`,
              `**In the call now:** ${names || "nobody"}.`,
              "Don't want to be recorded? Use **/optout** and your voice is erased straight away.",
            ]
          : [
              `🎙️ Joined ${channel}.`,
              `**Being buffered:** ${names || "nobody yet"}. Only people who opted in are ever recorded.`,
              "**/optin** to be in clips, **/optout** to stop and erase your buffer.",
            ]),
        "The last 60 seconds stay in memory only. Nothing is saved until someone makes a clip.",
      ].join("\n"),
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId("clip-it").setLabel("Clip it").setEmoji("🎬").setStyle(ButtonStyle.Primary),
          new ButtonBuilder().setURL(REPO_URL).setLabel("Get this bot").setStyle(ButtonStyle.Link),
        ),
      ],
      allowedMentions: { parse: [] },
    });
  },
};

function hasPeople(guild: Guild, channelId: string): boolean {
  return guild.voiceStates.cache.some((s) => s.channelId === channelId && !s.member?.user.bot);
}
