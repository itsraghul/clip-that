import opus from "@discordjs/opus";
import { PACKET_MS, type Burst } from "../voice/ringBuffer.js";

export const SAMPLE_RATE = 48_000;
export const FPS = 30;
export const SAMPLES_PER_FRAME = SAMPLE_RATE / FPS;
const SAMPLES_PER_MS = SAMPLE_RATE / 1000;
const SAMPLES_PER_PACKET = PACKET_MS * SAMPLES_PER_MS;

/** RMS above this counts as somebody making a sound (about -46 dB). */
export const AUDIBLE = 0.005;

/**
 * Decode one speaker's bursts into mono PCM covering exactly [windowStart, windowStart + windowMs).
 * Every speaker uses the same window, so index N is the same instant in all of them.
 */
export function align(bursts: Burst[], windowStart: number, windowMs: number): Int16Array {
  const pcm = new Int16Array(Math.round(windowMs * SAMPLES_PER_MS));
  const decoder = new opus.OpusEncoder(SAMPLE_RATE, 1);
  for (const burst of bursts) {
    const base = Math.round((burst.start - windowStart) * SAMPLES_PER_MS);
    burst.packets.forEach((packet, i) => {
      let decoded: Buffer;
      try {
        decoded = decoder.decode(packet);
      } catch {
        return; // a corrupt packet becomes 20 ms of silence
      }
      const samples = new Int16Array(decoded.buffer, decoded.byteOffset, decoded.length >> 1);
      const at = base + i * SAMPLES_PER_PACKET;
      const from = Math.max(0, -at);
      const to = Math.min(samples.length, pcm.length - at);
      if (to > from) pcm.set(samples.subarray(from, to), at + from);
    });
  }
  return pcm;
}

/** Sum speakers, bring quiet clips up to a sensible level, and limit peaks without hard clipping. */
export function mix(tracks: Int16Array[]): Int16Array {
  const length = Math.max(0, ...tracks.map((t) => t.length));
  const sum = new Float32Array(length);
  for (const track of tracks) {
    for (let i = 0; i < track.length; i++) sum[i]! += track[i]! / 32768;
  }
  let peak = 0;
  for (const s of sum) peak = Math.max(peak, Math.abs(s));
  const gain = peak > 0 ? Math.min(4, Math.max(1, 0.8 / peak)) : 1;
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) out[i] = toInt16(softLimit(sum[i]! * gain));
  return out;
}

/** Linear up to 0.8, then curves gently towards 1. */
export function softLimit(x: number): number {
  const a = Math.abs(x);
  if (a <= 0.8) return x;
  return Math.sign(x) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
}

export function toInt16(x: number): number {
  return Math.round(Math.max(-1, Math.min(1, x)) * 32767);
}

/** RMS loudness for each video frame. */
export function envelope(pcm: Int16Array): number[] {
  const frames = Math.ceil(pcm.length / SAMPLES_PER_FRAME);
  return Array.from({ length: frames }, (_, f) => {
    const chunk = pcm.subarray(f * SAMPLES_PER_FRAME, (f + 1) * SAMPLES_PER_FRAME);
    let sum = 0;
    for (const s of chunk) sum += (s / 32768) ** 2;
    return Math.sqrt(sum / chunk.length);
  });
}

export function slice(pcm: Int16Array, start: number, end: number): Int16Array {
  return pcm.slice(Math.round(start * SAMPLE_RATE), Math.round(end * SAMPLE_RATE));
}

export function wav(pcm: Int16Array, sampleRate = SAMPLE_RATE): Buffer {
  const header = Buffer.alloc(44);
  const bytes = pcm.length * 2;
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + bytes, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(bytes, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, bytes)]);
}

/** Reads the mono 48 kHz files written by `wav`. */
export function readWav(file: Buffer): Int16Array {
  const data = Uint8Array.prototype.slice.call(file, 44);
  return new Int16Array(data.buffer, data.byteOffset, data.length >> 1);
}

/** 48 kHz to 16 kHz for speech-to-text. Averaging each three samples is filter enough for speech. */
export function to16k(pcm: Int16Array): Int16Array {
  const out = new Int16Array(Math.floor(pcm.length / 3));
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.round((pcm[i * 3]! + pcm[i * 3 + 1]! + pcm[i * 3 + 2]!) / 3);
  }
  return out;
}
