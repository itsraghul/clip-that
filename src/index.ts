import { Client, Events, GatewayIntentBits, type Guild } from "discord.js";
import { mkdirSync } from "node:fs";
import { ClipService } from "./clip/createClip.js";
import { encodeMp3 } from "./clip/encode.js";
import { JobQueue } from "./clip/queue.js";
import { createTranscriber } from "./clip/transcribe.js";
import { publishToChannel } from "./commands/clip.js";
import { commandData, handleButton, handleCommand, type Bot } from "./commands/index.js";
import { loadConfig, type Config } from "./config.js";
import { ClipFiles, startCleanup } from "./store/clipFiles.js";
import { ignoreAbandonedSockets } from "./socketGuard.js";
import { Store } from "./store/db.js";
import { VoiceManager } from "./voice/connection.js";

const config = readConfig();
mkdirSync(config.dataDir, { recursive: true });
const store = new Store(config.dataDir, config.recordEveryone);
store.deleteUnposted();
const files = new ClipFiles(config.dataDir);
startCleanup(files);

ignoreAbandonedSockets();
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const voice = new VoiceManager(
  // Other bots, such as music players, are never recorded.
  (guildId, userId) => store.isOptedIn(guildId, userId) && !client.users.cache.get(userId)?.bot,
);

const clips = new ClipService({
  store,
  files,
  queue: new JobQueue(),
  transcriber: config.stt && createTranscriber(config.stt),
  capture: (guildId) => voice.capture(guildId),
  isInBotChannel: (guildId, userId) => {
    const channelId = client.guilds.cache.get(guildId)?.voiceStates.cache.get(userId)?.channelId;
    return !!channelId && channelId === voice.channelId(guildId);
  },
  displayName: async (guildId, userId) => {
    const member = await client.guilds.cache.get(guildId)?.members.fetch(userId).catch(() => undefined);
    return member?.displayName ?? "Someone";
  },
  encode: encodeMp3,
  publishToChannel: (channelId) => publishToChannel(client, config.clipsChannelId ?? channelId),
});
const bot: Bot = { config, store, voice, clips };

client.once(Events.ClientReady, async (ready) => {
  try {
    const guild = await ready.guilds.fetch(config.guildId);
    await guild.commands.set(commandData);
    console.log(`Ready as ${ready.user.tag} in "${guild.name}"`);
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

client.on(Events.VoiceStateUpdate, async (_before, after) => {
  voice.checkEmpty(after.guild);
  if (config.recordEveryone) await tellNewcomers(after.guild);
});
client.on(Events.Error, (error) => console.error("[discord]", error));

/** Anyone who arrives mid-call missed the message from /join, so tell them in the voice channel's chat. */
async function tellNewcomers(guild: Guild): Promise<void> {
  const newcomers = voice.takeUninformed(guild).filter((userId) => store.isOptedIn(guild.id, userId));
  const channel = guild.channels.cache.get(voice.channelId(guild.id) ?? "");
  if (newcomers.length === 0 || !channel?.isVoiceBased()) return;
  try {
    await channel.send({
      content:
        `🔴 ${newcomers.map((id) => `<@${id}>`).join(", ")}, this call is being recorded for clips. ` +
        "Use **/optout** if you don't want to be included.",
      allowedMentions: { users: newcomers },
    });
  } catch (error) {
    console.error("[voice] couldn't tell someone they're being recorded:", error);
  }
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
