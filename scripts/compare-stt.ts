/**
 * Milestone 2: run real recordings through every speech-to-text provider you have a key for.
 *
 *   npm run compare-stt data/clips/*\/mix.wav
 */
import { readFileSync } from "node:fs";
import { readWav } from "../src/clip/audio.js";
import { createTranscriber } from "../src/clip/transcribe.js";

const providers = [
  { provider: "deepgram", apiKey: process.env.DEEPGRAM_API_KEY },
  { provider: "groq", apiKey: process.env.GROQ_API_KEY },
  { provider: "openai", apiKey: process.env.OPENAI_API_KEY },
] as const;
const available = providers.flatMap((p) => (p.apiKey ? [{ ...p, apiKey: p.apiKey }] : []));
const recordings = process.argv.slice(2);

if (available.length === 0 || recordings.length === 0) {
  console.error("Usage: npm run compare-stt <mix.wav> [more.wav]\nNeeds at least one speech-to-text key in .env.");
  process.exit(1);
}
for (const file of recordings) {
  const pcm = readWav(readFileSync(file));
  console.log(`\n${file} (${(pcm.length / 48_000).toFixed(1)}s)`);
  const results = await Promise.all(
    available.map(async (p) => {
      const started = performance.now();
      const text = await createTranscriber({ ...p, language: process.env.STT_LANGUAGE || undefined })
        .transcribe(pcm)
        .then((words) => words.map((w) => w.text).join(" ") || "(nothing heard)")
        .catch((error: Error) => `FAILED: ${error.message}`);
      return `  ${p.provider.padEnd(9)} ${((performance.now() - started) / 1000).toFixed(1)}s  ${text}`;
    }),
  );
  console.log(results.join("\n"));
}
