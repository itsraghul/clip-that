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
import { extname } from "node:path";
import type { Post, Publish } from "../clip/createClip.js";
import { STYLE_IDS, type ClipRequest, type StyleId } from "../types.js";
import type { Bot, Command, CommandInteraction } from "./index.js";

const STYLE_NAMES: Record<StyleId, string> = {
  "dramatic-zoom": "Dramatic zoom",
  "breaking-news": "Breaking news",
  "nature-documentary": "Nature documentary",
};

export const clip: Command = {
  data: new SlashCommandBuilder()
    .setName("clip")
    .setDescription("Turn the last 30 seconds of voice chat into a meme video")
    .addIntegerOption((o) =>
      o.setName("seconds").setDescription("Use exactly this many seconds").setMinValue(5).setMaxValue(60),
    )
    .addStringOption((o) =>
      o
        .setName("style")
        .setDescription("Pick the style yourself")
        .addChoices(...STYLE_IDS.map((id) => ({ name: STYLE_NAMES[id], value: id }))),
    )
    .addUserOption((o) => o.setName("user").setDescription("Only this person's audio")),
  async run(interaction, bot) {
    await makeClip(interaction, bot, {
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      requesterId: interaction.user.id,
      source: "command",
      seconds: interaction.options.getInteger("seconds") ?? undefined,
      style: (interaction.options.getString("style") as StyleId | null) ?? undefined,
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

export async function remixButton(interaction: ButtonInteraction<"cached">, bot: Bot, id: string): Promise<void> {
  await interaction.deferUpdate();
  await bot.clips.remix(id, async (post) => {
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
  const fileName = `${slug(post.title)}${extname(post.file)}`;
  const heading = post.kind === "video" ? `**${escapeMarkdown(post.title)}**` : "🔊 **Audio clip**";
  const text = post.text && escapeMarkdown(post.text);
  const content = text ? `${heading}\n${text}` : heading;
  const buttons = new ActionRowBuilder<ButtonBuilder>();
  if (post.kind === "video") {
    buttons.addComponents(
      new ButtonBuilder()
        .setCustomId(`remix:${post.clipId}`)
        .setLabel("Remix")
        .setEmoji("🎲")
        .setStyle(ButtonStyle.Secondary),
    );
  }
  buttons.addComponents(
    new ButtonBuilder().setCustomId(`delete:${post.clipId}`).setLabel("Delete").setEmoji("🗑️").setStyle(ButtonStyle.Danger),
  );
  return {
    content: content.length > 2_000 ? `${content.slice(0, 1_999)}…` : content,
    files: [new AttachmentBuilder(post.file, { name: fileName })],
    components: [buttons],
    allowedMentions: { parse: [] },
  };
}

function slug(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "clip";
}
