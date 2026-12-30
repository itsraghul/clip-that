import { describe, expect, it } from "vitest";
import { align, envelope, mix, readWav, wav } from "../src/clip/audio.js";
import { SpeakerBuffer } from "../src/voice/ringBuffer.js";
import { soundSpan, tonePackets } from "./helpers.js";

const slice = (pcm: Int16Array, start: number, end: number) => pcm.slice(start * 48_000, Math.round(end * 48_000));

describe("align", () => {
  it("keeps two people in sync over 10 minutes of overlapping speech with jitter", () => {
    const a = new SpeakerBuffer();
    const b = new SpeakerBuffer();
    const burst = tonePackets(1.5);
    let now = 0;
    // A talks 1.5 s in every 4 s; B always comes in exactly 500 ms after A.
    for (let round = 0; round < 150; round++) {
      const start = round * 4_000;
      const events = burst.flatMap((p, i) => [
        { to: a, p, at: start + i * 20 + Math.random() * 40 },
        { to: b, p, at: start + 500 + i * 20 + Math.random() * 40 },
      ]);
      // UDP can delay packets, but each speaker's own packets are read in order here.
      const clock = new Map<SpeakerBuffer, number>();
      for (const e of events) {
        const at = Math.max(e.at, clock.get(e.to) ?? 0);
        clock.set(e.to, at);
        e.to.push(e.p, at);
        now = Math.max(now, at);
      }
      if ((round + 1) % 15 !== 0) continue; // 10 clips
      const from = start - 26_000;
      const [pa, pb] = [a, b].map((s) => align(s.snapshot(from, from + 30_000), from, 30_000));
      const lastA = soundSpan(slice(pa!, 26, 30));
      const lastB = soundSpan(slice(pb!, 26, 30));
      expect(Math.abs(lastB.from - lastA.from - 500)).toBeLessThan(40);
      expect(Math.abs(lastA.to - lastA.from - 1_500)).toBeLessThan(30);
    }
  });

  it("fills pauses with silence and survives corrupt packets", () => {
    const packets = tonePackets(1);
    packets[10] = Buffer.from([255, 255, 255, 1, 2, 3]);
    const pcm = align([{ start: 5_000, packets }, { start: 8_000, packets: tonePackets(1) }], 4_000, 6_000);
    expect(pcm.length).toBe(6 * 48_000);
    expect(soundSpan(slice(pcm, 0, 3)).from).toBeCloseTo(1_000, -2);
    expect(slice(pcm, 2.2, 3.9).every((s) => s === 0)).toBe(true);
    expect(soundSpan(slice(pcm, 3, 6)).from).toBeCloseTo(1_000, -2);
  });

  it("cuts packets that hang over the edges of the window", () => {
    const pcm = align([{ start: -10, packets: tonePackets(2) }], 0, 1_000);
    expect(pcm.length).toBe(48_000);
  });
});

describe("mix", () => {
  it("never clips, however many people shout", () => {
    const shout = align([{ start: 0, packets: tonePackets(1, 300, 0.95) }], 0, 1_000);
    const mixed = mix([shout, shout, shout, shout]);
    const peak = mixed.reduce((max, s) => Math.max(max, Math.abs(s)), 0);
    expect(peak).toBeGreaterThan(26_000);
    expect(peak).toBeLessThanOrEqual(32_767);
  });

  it("raises a quiet speaker", () => {
    const quiet = align([{ start: 0, packets: tonePackets(1, 300, 0.05) }], 0, 1_000);
    expect(Math.max(...envelope(mix([quiet])))).toBeGreaterThan(Math.max(...envelope(quiet)) * 3);
  });
});

it("round-trips WAV files", () => {
  const pcm = Int16Array.from({ length: 1_000 }, (_, i) => i * 30 - 15_000);
  expect(readWav(wav(pcm))).toEqual(pcm);
});
