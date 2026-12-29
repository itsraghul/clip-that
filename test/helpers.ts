import opus from "@discordjs/opus";
import { SAMPLE_RATE } from "../src/clip/audio.js";

/** A sine tone cut into 20 ms Opus packets, like Discord sends. */
export function tonePackets(seconds: number, frequency = 440, volume = 0.4): Buffer[] {
  const encoder = new opus.OpusEncoder(SAMPLE_RATE, 2);
  return Array.from({ length: Math.round(seconds * 50) }, (_, p) => {
    const pcm = Buffer.alloc(960 * 4);
    for (let i = 0; i < 960; i++) {
      const s = Math.round(Math.sin((2 * Math.PI * frequency * (p * 960 + i)) / SAMPLE_RATE) * volume * 32767);
      pcm.writeInt16LE(s, i * 4);
      pcm.writeInt16LE(s, i * 4 + 2);
    }
    return Buffer.from(encoder.encode(pcm));
  });
}

/** First and last moments, in ms, where the audio is louder than a whisper. */
export function soundSpan(pcm: Int16Array): { from: number; to: number } {
  const loud = (s: number) => Math.abs(s) > 1500;
  return { from: pcm.findIndex(loud) / 48, to: pcm.findLastIndex(loud) / 48 };
}
