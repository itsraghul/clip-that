import { Client, Events, GatewayIntentBits, GuildPremiumTier, type Guild } from "discord.js";
import { mkdirSync } from "node:fs";
import { ClipService, type Profile } from "./clip/createClip.js";
import { createMomentPicker } from "./clip/pickMoment.js";
import { RenderQueue } from "./clip/queue.js";
import { createTranscriber } from "./clip/transcribe.js";
import { publishToChannel } from "./commands/clip.js";
import { commandData, handleButton, handleCommand, type Bot } from "./commands/index.js";
import { loadConfig, type Config } from "./config.js";
import { encodeMp3 } from "./render/ffmpeg.js";
import { renderClip } from "./render/render.js";
import { ClipFiles, startCleanup } from "./store/clipFiles.js";
import { Store } from "./store/db.js";
import { VoiceManager } from "./voice/connection.js";

const MB = 1024 * 1024;

const config = readConfig();
mkdirSync(config.dataDir, { recursive: true });
const store = new Store(config.dataDir);
store.deleteUnposted();
const files = new ClipFiles(config.dataDir);
startCleanup(files);

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const voice = new VoiceManager((guildId, userId) => store.isOptedIn(guildId, userId));

const clips = new ClipService({
  mode: config.mode,
  store,
  files,
  queue: new RenderQueue(),
  transcriber: config.stt && createTranscriber(config.stt),
  picker: config.llm && createMomentPicker(config.llm),
  capture: (guildId) => voice.capture(guildId),
  isInBotChannel: (guildId, userId) => {
    const channelId = client.guilds.cache.get(guildId)?.voiceStates.cache.get(userId)?.channelId;
    return !!channelId && channelId === voice.channelId(guildId);
  },
  profile,
  render: renderClip,
  encodeAudio: encodeMp3,
  maxUploadBytes: (guildId) => maxUploadBytes(client.guilds.cache.get(guildId)),
  publishToChannel: (channelId) => publishToChannel(client, config.clipsChannelId ?? channelId),
});
const bot: Bot = { config, store, voice, clips };

client.once(Events.ClientReady, async (ready) => {
  try {
    const guild = await ready.guilds.fetch(config.guildId);
    await guild.commands.set(commandData);
    console.log(`Ready as ${ready.user.tag} in "${guild.name}" (${config.mode} mode)`);
    if (config.mode === "video" && !config.llm) {
      console.warn("ANTHROPIC_API_KEY is not set: clips use the last 10 seconds and a default title.");
    }
  } catch (error) {
    console.error(`Couldn't set up server ${config.guildId}. Is the bot invited there and GUILD_ID right?`, error);
    await shutdown(1);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.inCachedGuild() || interaction.guildId !== config.guildId) return;
  if (interaction.isChatInputCommand()) await handleCommand(interaction, bot);
  else if (interaction.isButton()) await handleButton(interaction, bot);
});

client.on(Events.VoiceStateUpdate, (_before, after) => voice.checkEmpty(after.guild));
client.on(Events.Error, (error) => console.error("[discord]", error));

async function profile(guildId: string, userId: string): Promise<Profile> {
  const guild = client.guilds.cache.get(guildId);
  const member = await guild?.members.fetch(userId).catch(() => undefined);
  if (!member) return { name: "Someone" };
  let avatar: Buffer | undefined;
  try {
    const response = await fetch(member.displayAvatarURL({ extension: "png", size: 256 }), {
      signal: AbortSignal.timeout(5_000),
    });
    if (response.ok) avatar = Buffer.from(await response.arrayBuffer());
  } catch (error) {
    console.warn(`[clip] no avatar for ${userId}:`, error); // the video shows their initial instead
  }
  return { name: member.displayName, avatar };
}

/** Upload limits for bots follow the server's boost level. */
function maxUploadBytes(guild: Guild | undefined): number {
  const limit =
    guild?.premiumTier === GuildPremiumTier.Tier3 ? 100 : guild?.premiumTier === GuildPremiumTier.Tier2 ? 50 : 10;
  return limit * MB - 64 * 1024; // leave room for the rest of the message
}

let stopping = false;
async function shutdown(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  voice.leaveAll();
  await client.destroy();
  store.close();
  process.exit(code);
}
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

try {
  await client.login(config.discordToken);
} catch (error) {
  console.error(`Couldn't log in to Discord. Is DISCORD_TOKEN right? (${(error as Error).message})`);
  await shutdown(1);
}

function readConfig(): Config {
  try {
    return loadConfig();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
