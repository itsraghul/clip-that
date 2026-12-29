import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { envelope, FPS } from "../src/clip/audio.js";
import { renderClip } from "../src/render/render.js";
import { findPeaks } from "../src/render/scene.js";
import { STYLE_IDS, type ClipData } from "../src/types.js";

const dir = mkdtempSync(join(tmpdir(), "clip-that-render-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const mix = Int16Array.from({ length: 48_000 * 2 }, (_, i) => Math.sin(i / 20) * 9_000);
const data: ClipData = {
  title: "A Very Long Title That Has To Wrap Onto Two Lines Somehow",
  duration: 2,
  speakers: [
    { id: "a", name: "Alice", envelope: envelope(mix), avatarFile: "missing.png" },
    { id: "b", name: "ராகுல் 🎧", envelope: envelope(mix) },
  ],
  words: [
    { speakerId: "a", text: "hello", start: 0.2, end: 0.8 },
    { speakerId: "b", text: "வணக்கம்", start: 0.5, end: 1.4 },
  ],
};

function probe(file: string) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]);
  return JSON.parse(out.toString()) as {
    streams: { codec_name: string; width?: number; height?: number; pix_fmt?: string }[];
    format: { duration: string };
  };
}

describe("renderClip", () => {
  it.concurrent.each(STYLE_IDS)("makes a phone-friendly 720x720 MP4 in %s", async (style) => {
    const file = await renderClip({ data, mix, style, dir, maxBytes: 1e7 });
    const { streams, format } = probe(file);
    expect(streams[0]).toMatchObject({ codec_name: "h264", width: 720, height: 720, pix_fmt: "yuv420p" });
    expect(streams[1]).toMatchObject({ codec_name: "aac" });
    expect(Number(format.duration)).toBeCloseTo(2, 1);
  }, 60_000);

  it("re-encodes until it fits the upload limit", async () => {
    const small = mkdtempSync(join(dir, "small-"));
    const file = await renderClip({ data, mix, style: "nature-documentary", dir: small, maxBytes: 90_000 });
    expect(statSync(file).size).toBeLessThanOrEqual(90_000);
  }, 60_000);
});

it("finds separate loud moments", () => {
  const levels = Array.from({ length: 10 * FPS }, (_, f) => (f / FPS >= 2 && f / FPS < 2.5 ? 1 : f / FPS >= 7 && f / FPS < 7.5 ? 0.9 : 0.1));
  const peaks = findPeaks(levels);
  expect(peaks).toHaveLength(2);
  expect(peaks[0]).toBeCloseTo(2, 0);
  expect(peaks[1]).toBeCloseTo(7, 0);
});
