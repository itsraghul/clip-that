/**
 * Renders sample clips without Discord: synthetic voices (macOS `say`) go through the same Opus
 * buffer, alignment, moment picker and renderer as a real call. Output lands in ./demo.
 *
 *   npm run demo                 all three styles
 *   npm run demo breaking-news   just one
 */
import opus from "@discordjs/opus";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envelope, FPS, readWav, SAMPLE_RATE } from "../src/clip/audio.js";
import { ClipService } from "../src/clip/createClip.js";
import { createMomentPicker } from "../src/clip/pickMoment.js";
import { RenderQueue } from "../src/clip/queue.js";
import { encodeMp3 } from "../src/render/ffmpeg.js";
import { renderClip } from "../src/render/render.js";
import { ClipFiles } from "../src/store/clipFiles.js";
import { Store } from "../src/store/db.js";
import { STYLE_IDS, type StyleId, type Word } from "../src/types.js";
import type { VoiceCapture } from "../src/voice/capture.js";
import { SpeakerBuffer } from "../src/voice/ringBuffer.js";

const LINES = [
  { who: "Maya", voice: "Samantha", at: 1, text: "Okay so what do you want for dinner tonight?" },
  { who: "Dev", voice: "Daniel", at: 4.5, text: "I already ate. I had the lasagna from the fridge." },
  { who: "Maya", voice: "Samantha", at: 8.5, text: "What lasagna? We don't have any lasagna." },
  { who: "Dev", voice: "Daniel", at: 12, text: "The one in the blue box, on the bottom shelf." },
  { who: "Sam", voice: "Karen", at: 15.5, text: "Dev. That was cat food." },
  { who: "Maya", voice: "Samantha", at: 17, text: "Oh my God, he ate the cat food!" },
  { who: "Dev", voice: "Daniel", at: 19.5, text: "It was really well seasoned!" },
  { who: "Sam", voice: "Karen", at: 23, text: "Anyway, is anyone free on Saturday?" },
];

const only = process.argv[2] as StyleId | undefined;
const work = mkdtempSync(join(tmpdir(), "clip-that-demo-"));
const buffers = new Map<string, SpeakerBuffer>();
const spoken = new Map<string, Word[]>();
const now = 100_000;

for (const [i, line] of LINES.entries()) {
  const file = join(work, `${i}.wav`);
  execFileSync("say", ["-v", line.voice, "-o", `${file}.aiff`, line.text]);
  execFileSync("ffmpeg", ["-loglevel", "error", "-i", `${file}.aiff`, "-ar", "48000", "-ac", "1", "-map_metadata", "-1", "-fflags", "+bitexact", file]);
  const pcm = readWav(readFileSync(file));

  const encoder = new opus.OpusEncoder(SAMPLE_RATE, 1);
  const buffer = buffers.get(line.who) ?? new SpeakerBuffer();
  buffers.set(line.who, buffer);
  for (let at = 0; at + 960 <= pcm.length; at += 960) {
    const packet = encoder.encode(Buffer.from(pcm.buffer, pcm.byteOffset + at * 2, 1920));
    buffer.push(Buffer.from(packet), now - 30_000 + line.at * 1000 + (at / 48) + Math.random() * 15);
  }

  // Stand-in for speech-to-text: spread the words over the sounding part by length.
  const levels = envelope(pcm);
  const from = levels.findIndex((l) => l > 0.01) / FPS;
  const to = (levels.findLastIndex((l) => l > 0.01) + 1) / FPS;
  const words = line.text.split(" ");
  const letters = words.reduce((n, w) => n + w.length + 1, 0);
  let t = line.at + from;
  const list = spoken.get(line.who) ?? [];
  spoken.set(line.who, list);
  for (const text of words) {
    const length = ((to - from) * (text.length + 1)) / letters;
    list.push({ text, start: t, end: t + length * 0.92 });
    t += length;
  }
}

const store = new Store(work);
for (const who of buffers.keys()) store.optIn("demo", who);
const people = [...buffers.keys()];
let nextSpeaker = 0;
const apiKey = process.env.ANTHROPIC_API_KEY;

const service = new ClipService({
  mode: "video",
  store,
  files: new ClipFiles(work),
  queue: new RenderQueue(),
  transcriber: { transcribe: async () => spoken.get(people[nextSpeaker++ % people.length]!)! },
  picker: apiKey ? createMomentPicker({ apiKey, model: process.env.LLM_MODEL || "claude-haiku-5-5" }) : undefined,
  capture: () =>
    ({
      now: () => now,
      snapshot: () => people.map((userId) => ({ userId, bursts: buffers.get(userId)!.snapshot(now - 30_000, now) })),
    }) as unknown as VoiceCapture,
  isInBotChannel: () => true,
  profile: async (_guild, name) => ({ name }),
  render: renderClip,
  encodeAudio: encodeMp3,
  maxUploadBytes: () => 10 * 1024 * 1024,
  publishToChannel: () => async (post) => {
    mkdirSync("demo", { recursive: true });
    copyFileSync(post.file, join("demo", `${post.style}.mp4`));
    return { channelId: "demo", messageId: "demo" };
  },
});

// Clip once, then Remix into the other styles, exactly as the buttons would.
const started = performance.now();
const clip = await service.createClip({
  guildId: "demo",
  channelId: "demo",
  requesterId: "Maya",
  source: "command",
  style: only ?? STYLE_IDS[0],
});
console.log(`"${clip.title}" with ${clip.speakerIds.join(", ")} in ${((performance.now() - started) / 1000).toFixed(1)}s`);
if (!only) {
  for (const _ of STYLE_IDS.slice(1)) {
    const t = performance.now();
    await service.remix(clip.id, async (post) => {
      copyFileSync(post.file, join("demo", `${post.style}.mp4`));
      console.log(`remixed to ${post.style} in ${((performance.now() - t) / 1000).toFixed(1)}s`);
      return { channelId: "demo", messageId: "demo" };
    });
  }
}
store.close();
rmSync(work, { recursive: true, force: true });
