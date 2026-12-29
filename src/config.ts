import { z } from "zod";

const optional = z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().optional());
const required = z.string("is required").trim().min(1, "is required");

const Env = z.object({
  DISCORD_TOKEN: required,
  GUILD_ID: required,
  CLIPS_CHANNEL_ID: optional,
  CLIP_MODE: z.enum(["video", "audio"]).default("video"),
  STT_PROVIDER: z.enum(["deepgram", "groq", "openai"]).default("deepgram"),
  DEEPGRAM_API_KEY: optional,
  GROQ_API_KEY: optional,
  OPENAI_API_KEY: optional,
  STT_LANGUAGE: optional,
  ANTHROPIC_API_KEY: optional,
  LLM_MODEL: z.string().trim().min(1).default("claude-haiku-5-5"),
  DATA_DIR: z.string().trim().min(1).default("./data"),
});

export type SttProvider = "deepgram" | "groq" | "openai";

export type Config = {
  discordToken: string;
  guildId: string;
  clipsChannelId?: string;
  mode: "video" | "audio";
  stt?: { provider: SttProvider; apiKey: string; language?: string };
  llm?: { apiKey: string; model: string };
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
  if (e.CLIP_MODE === "video" && !sttKey) {
    throw new Error(
      `CLIP_MODE=video needs ${e.STT_PROVIDER.toUpperCase()}_API_KEY for captions. ` +
        "Set it, or use CLIP_MODE=audio to test voice capture first.",
    );
  }
  return {
    discordToken: e.DISCORD_TOKEN,
    guildId: e.GUILD_ID,
    clipsChannelId: e.CLIPS_CHANNEL_ID,
    mode: e.CLIP_MODE,
    stt: sttKey ? { provider: e.STT_PROVIDER, apiKey: sttKey, language: e.STT_LANGUAGE } : undefined,
    llm: e.ANTHROPIC_API_KEY ? { apiKey: e.ANTHROPIC_API_KEY, model: e.LLM_MODEL } : undefined,
    dataDir: e.DATA_DIR,
  };
}
