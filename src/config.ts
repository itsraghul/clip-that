import { z } from "zod";

const optional = z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().optional());
const required = z.string("is required").trim().min(1, "is required");

const Env = z.object({
  DISCORD_TOKEN: required,
  GUILD_ID: required,
  CLIPS_CHANNEL_ID: optional,
  RECORD_EVERYONE: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["true", "false"]).default("false")),
  STT_PROVIDER: z.enum(["deepgram", "groq", "openai"]).default("deepgram"),
  DEEPGRAM_API_KEY: optional,
  GROQ_API_KEY: optional,
  OPENAI_API_KEY: optional,
  STT_LANGUAGE: optional,
  DATA_DIR: z.string().trim().min(1).default("./data"),
});

export type SttProvider = "deepgram" | "groq" | "openai";

export type Config = {
  discordToken: string;
  guildId: string;
  clipsChannelId?: string;
  /** Record everyone in the call unless they opt out. */
  recordEveryone: boolean;
  stt?: { provider: SttProvider; apiKey: string; language?: string };
  dataDir: string;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid configuration. Check your .env file:\n${problems.join("\n")}`);
  }
  const e = parsed.data;
  const sttKey = { deepgram: e.DEEPGRAM_API_KEY, groq: e.GROQ_API_KEY, openai: e.OPENAI_API_KEY }[e.STT_PROVIDER];
  return {
    discordToken: e.DISCORD_TOKEN,
    guildId: e.GUILD_ID,
    clipsChannelId: e.CLIPS_CHANNEL_ID,
    recordEveryone: e.RECORD_EVERYONE === "true",
    stt: sttKey ? { provider: e.STT_PROVIDER, apiKey: sttKey, language: e.STT_LANGUAGE } : undefined,
    dataDir: e.DATA_DIR,
  };
}
