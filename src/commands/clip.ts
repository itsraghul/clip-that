import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  DiscordAPIError,
  escapeMarkdown,
  RESTJSONErrorCodes,
  SlashCommandBuilder,
  type ButtonInteraction,
  type Client,
} from "discord.js";
import type { Post, Publish } from "../clip/createClip.js";
import { VOICE_IDS, VOICES, type VoiceId } from "../clip/voices.js";
import type { ClipRequest } from "../types.js";
import type { Bot, Command, CommandInteraction } from "./index.js";

export const clip: Command = {
  data: new SlashCommandBuilder()
    .setName("clip")
    .setDescription("Clip the last 30 seconds of voice chat")
    .addIntegerOption((o) =>
      o.setName("seconds").setDescription("Use exactly this many seconds").setMinValue(5).setMaxValue(60),
    )
    .addStringOption((o) =>
      o
        .setName("style")
        .setDescription("Change how everyone sounds")
        .addChoices(...VOICE_IDS.map((id) => ({ name: VOICES[id].label, value: id }))),
    )
    .addUserOption((o) => o.setName("user").setDescription("Only this person's audio")),
  async run(interaction, bot) {
    await makeClip(interaction, bot, {
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      requesterId: interaction.user.id,
      source: "command",
      seconds: interaction.options.getInteger("seconds") ?? undefined,
      voice: (interaction.options.getString("style") as VoiceId | null) ?? undefined,
      onlyUserId: interaction.options.getUser("user")?.id,
    });
  },
};

export async function clipButton(interaction: ButtonInteraction<"cached">, bot: Bot): Promise<void> {
  await makeClip(interaction, bot, {
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    requesterId: interaction.user.id,
    source: "button",
  });
}

async function makeClip(interaction: CommandInteraction | ButtonInteraction<"cached">, bot: Bot, req: ClipRequest) {
  const frozen = bot.clips.freeze(req); // before any waiting, so the moment can't be overwritten
  await interaction.deferReply();
  await interaction.editReply("🎬 Clipping...");
  const { clipsChannelId } = bot.config;
  await bot.clips.finish(frozen, async (post) => {
    if (clipsChannelId && clipsChannelId !== interaction.channelId) {
      const posted = await publishToChannel(interaction.client, clipsChannelId)(post);
      const url = `https://discord.com/channels/${req.guildId}/${posted.channelId}/${posted.messageId}`;
      await interaction.editReply(`🎬 Clip posted: ${url}`).catch((e) => console.warn("[clip] couldn't link clip:", e));
      return posted;
    }
    const message = await interaction.editReply(clipMessage(post));
    return { channelId: message.channelId, messageId: message.id };
  });
}

export async function voiceButton(interaction: ButtonInteraction<"cached">, bot: Bot, id: string): Promise<void> {
  await interaction.deferUpdate();
  await bot.clips.changeVoice(id, async (post) => {
    const message = await interaction.message.edit({ ...clipMessage(post), attachments: [] });
    return { channelId: message.channelId, messageId: message.id };
  });
}

export async function deleteButton(interaction: ButtonInteraction<"cached">, bot: Bot, id: string): Promise<void> {
  await bot.clips.delete(id, interaction.user.id, async () => {
    await interaction.deferUpdate();
    await interaction.message.delete().catch((error) => {
      const alreadyGone = error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;
      if (!alreadyGone) throw error;
    });
  });
}

export function publishToChannel(client: Client, channelId: string): Publish {
  return async (post) => {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isSendable()) throw new Error(`Can't post in channel ${channelId}`);
    const message = await channel.send(clipMessage(post));
    return { channelId: message.channelId, messageId: message.id };
  };
}

export function clipMessage(post: Post) {
  const { label } = VOICES[post.voice];
  const heading = `🔊 **${post.voice === "normal" ? "Audio clip" : `${label} voice`}**`;
  const content = post.text ? `${heading}\n${escapeMarkdown(post.text)}` : heading;
  return {
    content: content.length > 2_000 ? `${content.slice(0, 1_999)}…` : content,
    files: [new AttachmentBuilder(post.file, { name: `clip-${post.voice}.mp3` })],
    components: [
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`voice:${post.clipId}`)
          .setLabel("Change voice")
          .setEmoji("🎭")
          .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
          .setCustomId(`delete:${post.clipId}`)
          .setLabel("Delete")
          .setEmoji("🗑️")
          .setStyle(ButtonStyle.Danger),
      ),
    ],
    allowedMentions: { parse: [] },
  };
}
