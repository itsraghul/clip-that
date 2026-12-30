/**
 * Makes sample clips without Discord: two synthetic voices (macOS `say`) go through the same Opus
 * buffer, alignment, mixing and voice effects as a real call. Output lands in ./demo/voices.
 *
 *   npm run demo
 */
import opus from "@discordjs/opus";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { align, mix, readWav, SAMPLE_RATE, wav } from "../src/clip/audio.js";
import { encodeMp3 } from "../src/clip/encode.js";
import { VOICE_IDS, VOICES } from "../src/clip/voices.js";
import { SpeakerBuffer } from "../src/voice/ringBuffer.js";

const LINES = [
  { voice: "Samantha", at: 0.2, text: "Oh my God, he ate the cat food!" },
  { voice: "Daniel", at: 2.2, text: "It was really well seasoned!" },
];

const work = mkdtempSync(join(tmpdir(), "clip-that-demo-"));
const tracks = LINES.map(({ voice, at, text }, n) => {
  const file = join(work, `${n}.wav`);
  execFileSync("say", ["-v", voice, "-o", `${file}.aiff`, text]);
  const format = ["-ar", String(SAMPLE_RATE), "-ac", "1", "-map_metadata", "-1", "-fflags", "+bitexact"];
  execFileSync("ffmpeg", ["-loglevel", "error", "-i", `${file}.aiff`, ...format, file]);
  const pcm = readWav(readFileSync(file));
  const encoder = new opus.OpusEncoder(SAMPLE_RATE, 1);
  const buffer = new SpeakerBuffer();
  for (let i = 0; i + 960 <= pcm.length; i += 960) {
    const packet = encoder.encode(Buffer.from(pcm.buffer, pcm.byteOffset + i * 2, 1920));
    buffer.push(Buffer.from(packet), at * 1000 + i / 48 + Math.random() * 15);
  }
  return align(buffer.snapshot(0, 5_000), 0, 5_000);
});
const mixed = join(work, "mix.wav");
writeFileSync(mixed, wav(mix(tracks)));

mkdirSync("demo/voices", { recursive: true });
await Promise.all(VOICE_IDS.map((id) => encodeMp3(mixed, `demo/voices/${id}.mp3`, VOICES[id].filter)));
rmSync(work, { recursive: true, force: true });
console.log(`Wrote ${VOICE_IDS.length} clips to demo/voices`);
