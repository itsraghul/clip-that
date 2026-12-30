import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { wav } from "../src/clip/audio.js";
import { VOICE_IDS, VOICES } from "../src/clip/voices.js";
import { encodeMp3 } from "../src/clip/encode.js";

const dir = mkdtempSync(join(tmpdir(), "clip-that-voices-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const input = join(dir, "tone.wav");
writeFileSync(input, wav(Int16Array.from({ length: 48_000 * 4 }, (_, i) => Math.sin((2 * Math.PI * 300 * i) / 48_000) * 12_000)));

async function measure(filter?: string) {
  const file = join(dir, `${Math.random()}.mp3`);
  await encodeMp3(input, file, filter);
  const raw = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "s16le", "-ac", "1", "-ar", "48000", "-"], { maxBuffer: 1e8 });
  const pcm = new Int16Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const middle = pcm.subarray(48_000, 96_000); // one second
  let crossings = 0;
  for (let i = 1; i < middle.length; i++) if (middle[i - 1]! < 0 && middle[i]! >= 0) crossings++;
  return { seconds: pcm.length / 48_000, hz: crossings, peak: pcm.reduce((m, s) => Math.max(m, Math.abs(s)), 0) };
}

it.concurrent.each([
  ["normal", 300, 4],
  ["high-pitch", 420, 4],
  ["minion", 510, 4 / 1.12],
  ["deep", 216, 4],
  ["slow-mo", 234, 4 / 0.78],
] as const)("%s shifts a 300 Hz tone to about %i Hz", async (voice, hz, seconds) => {
  const result = await measure(VOICES[voice].filter);
  expect(Math.abs(result.hz - hz)).toBeLessThan(hz * 0.04);
  expect(Math.abs(result.seconds - seconds)).toBeLessThan(0.15);
});

it.concurrent.each(VOICE_IDS)("%s is audible and doesn't clip", async (voice) => {
  const { peak } = await measure(VOICES[voice].filter);
  expect(peak).toBeGreaterThan(3_000);
  expect(peak).toBeLessThan(32_000);
});
