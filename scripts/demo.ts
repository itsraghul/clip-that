/**
 * Makes sample clips without Discord: synthetic voices (macOS `say`) go through the same Opus
 * buffer, alignment, mixing and voice effects as a real call. The landing page plays the results,
 * so if you change LINES, copy the printed timings and loudness into site/index.html.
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
  { voice: "Samantha", pause: 0.1, text: "Did you lock the front door?" },
  { voice: "Daniel", pause: 0.3, text: "Yes." },
  { voice: "Samantha", pause: 0.3, text: "Then why is there a goat in the kitchen?" },
  { voice: "Daniel", pause: 0.7, text: "He had a key." },
];
const OUT = "site/voices";

const work = mkdtempSync(join(tmpdir(), "clip-that-demo-"));
const speech = LINES.map(({ voice, text }, n) => {
  const file = join(work, `${n}.wav`);
  execFileSync("say", ["-v", voice, "-o", `${file}.aiff`, text]);
  const format = ["-ar", String(SAMPLE_RATE), "-ac", "1", "-map_metadata", "-1", "-fflags", "+bitexact"];
  execFileSync("ffmpeg", ["-loglevel", "error", "-i", `${file}.aiff`, ...format, file]);
  return readWav(readFileSync(file));
});
let end = 0;
const times = LINES.map(({ pause }, n) => {
  const start = end + pause;
  end = start + speech[n]!.length / SAMPLE_RATE;
  return [start, end];
});
const windowMs = Math.ceil(end * 1000) + 300;

const tracks = [...new Set(LINES.map((l) => l.voice))].map((voice) => {
  const encoder = new opus.OpusEncoder(SAMPLE_RATE, 1);
  const buffer = new SpeakerBuffer();
  LINES.forEach((line, n) => {
    if (line.voice !== voice) return;
    const pcm = speech[n]!;
    for (let i = 0; i + 960 <= pcm.length; i += 960) {
      const packet = encoder.encode(Buffer.from(pcm.buffer, pcm.byteOffset + i * 2, 1920));
      buffer.push(Buffer.from(packet), times[n]![0]! * 1000 + i / 48 + Math.random() * 15);
    }
  });
  return align(buffer.snapshot(0, windowMs), 0, windowMs);
});
const mix16 = mix(tracks);
const mixed = join(work, "mix.wav");
writeFileSync(mixed, wav(mix16));

mkdirSync(OUT, { recursive: true });
await Promise.all(VOICE_IDS.map((id) => encodeMp3(mixed, `${OUT}/${id}.mp3`, VOICES[id].filter)));
rmSync(work, { recursive: true, force: true });

const BARS = 56;
const size = Math.floor(mix16.length / BARS);
const loudness = Array.from({ length: BARS }, (_, i) =>
  Math.sqrt(mix16.subarray(i * size, (i + 1) * size).reduce((sum, x) => sum + x * x, 0) / size),
);
const loudest = Math.max(...loudness);
console.log(`Wrote ${VOICE_IDS.length} clips to ${OUT}`);
console.log("timings", JSON.stringify(times.map((t) => t.map((x) => Number(x.toFixed(2))))));
console.log("loudness", JSON.stringify(loudness.map((x) => Math.round((x / loudest) * 100))));
