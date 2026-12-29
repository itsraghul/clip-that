import { describe, expect, it } from "vitest";
import { SpeakerBuffer } from "../src/voice/ringBuffer.js";

const packet = (n: number) => Buffer.from([n & 255, n >> 8]);
const id = (b: Buffer) => b.readUInt16LE();

describe("SpeakerBuffer", () => {
  it("overwrites everything older than 60 seconds", () => {
    const buffer = new SpeakerBuffer();
    for (let i = 0; i < 4_000; i++) buffer.push(packet(i), i * 20); // 80 seconds
    expect(buffer.packetCount).toBeLessThanOrEqual(3_001);
    const [burst] = buffer.snapshot(0, 80_000);
    expect(id(burst!.packets[0]!)).toBeGreaterThanOrEqual(999);
    expect(burst!.start).toBe(id(burst!.packets[0]!) * 20);
  });

  it("expires old audio after someone goes quiet", () => {
    const buffer = new SpeakerBuffer();
    for (let i = 0; i < 50; i++) buffer.push(packet(i), i * 20);
    buffer.prune(60_500);
    expect(buffer.packetCount).toBe(25);
    buffer.prune(61_001);
    expect(buffer.packetCount).toBe(0);
  });

  it("keeps the gap between two bursts of speech", () => {
    const buffer = new SpeakerBuffer();
    for (let i = 0; i < 10; i++) buffer.push(packet(i), 1_000 + i * 20);
    for (let i = 0; i < 10; i++) buffer.push(packet(i), 3_000 + i * 20);
    expect(buffer.snapshot(0, 10_000).map((b) => [b.start, b.packets.length])).toEqual([
      [1_000, 10],
      [3_000, 10],
    ]);
  });

  it("smooths out network jitter", () => {
    const buffer = new SpeakerBuffer();
    const late = [35, 0, 48, 12, 60, 5, 0, 22, 31, 9];
    late.forEach((ms, i) => buffer.push(packet(i), 1_000 + i * 20 + ms));
    expect(buffer.snapshot(0, 10_000)).toEqual([{ start: 1_000, packets: late.map((_, i) => packet(i)) }]);
  });

  it("puts packets back in place after the network stalls and catches up", () => {
    const buffer = new SpeakerBuffer();
    for (let i = 0; i < 10; i++) buffer.push(packet(i), 1_000 + i * 20);
    for (let i = 10; i < 30; i++) buffer.push(packet(i), 1_000 + 29 * 20); // a 400 ms stall, then all at once
    const bursts = buffer.snapshot(0, 10_000);
    const times = bursts.flatMap((b) => b.packets.map((p, i) => [id(p), b.start + i * 20]));
    expect(times).toEqual(Array.from({ length: 30 }, (_, i) => [i, 1_000 + i * 20]));
  });

  it("gives a snapshot that later speech can't change", () => {
    const buffer = new SpeakerBuffer();
    for (let i = 0; i < 100; i++) buffer.push(packet(i), i * 20);
    const snapshot = buffer.snapshot(1_000, 2_000);
    for (let i = 100; i < 5_000; i++) buffer.push(packet(i), i * 20);
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]!.start).toBe(1_000);
    expect(snapshot[0]!.packets.map(id)).toEqual(Array.from({ length: 50 }, (_, i) => 50 + i));
  });
});
