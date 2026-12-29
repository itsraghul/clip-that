import { SAMPLE_RATE, softLimit, toInt16 } from "../clip/audio.js";

/** Every sound here is synthesised, so there is nothing to license. */
export type Cue = { at: number; sound: Float32Array; volume: number };

const TAU = Math.PI * 2;

function render(seconds: number, fn: (t: number, i: number) => number): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => fn(i / SAMPLE_RATE, i));
}

/** Deep hit with a falling pitch. */
export function boom(): Float32Array {
  let phase = 0;
  return render(1.6, (t) => {
    phase += (TAU * (42 + 90 * Math.exp(-t * 14))) / SAMPLE_RATE;
    const body = Math.tanh(Math.sin(phase) * 2.2) * Math.exp(-t * 2.8);
    const click = (Math.random() * 2 - 1) * Math.exp(-t * 90) * 0.5;
    return (body + click) * 0.9;
  });
}

/** Noise that swells and brightens into whatever comes next. */
export function riser(seconds = 0.8): Float32Array {
  let low = 0;
  return render(seconds, (t) => {
    const x = t / seconds;
    low += (Math.random() * 2 - 1 - low) * (0.02 + 0.3 * x * x);
    return low * x * x * 0.9;
  });
}

/** Two short brass-like stabs and a long one: a made-up news jingle. */
export function newsSting(): Float32Array {
  const notes = [
    { at: 0, length: 0.14, chord: [196, 293.7, 392] },
    { at: 0.18, length: 0.14, chord: [196, 293.7, 392] },
    { at: 0.36, length: 1.1, chord: [233.1, 349.2, 466.2, 587.3] },
  ];
  return render(1.7, (t) => {
    let out = 0;
    for (const { at, length, chord } of notes) {
      const local = t - at;
      if (local < 0) continue;
      const level = Math.min(1, local / 0.01) * (local < length ? 1 : Math.exp(-(local - length) * 12));
      for (const f of chord) {
        for (let h = 1; h <= 6; h++) out += (Math.sin(TAU * f * h * local) / h) * level * 0.09;
      }
    }
    return out;
  });
}

/** Soft chord with the occasional bird. */
export function forest(seconds: number): Float32Array {
  const chirps = Array.from({ length: Math.ceil(seconds * 0.9) }, () => ({
    at: Math.random() * seconds,
    pitch: 2400 + Math.random() * 1600,
    notes: 2 + Math.floor(Math.random() * 3),
  }));
  return render(seconds, (t) => {
    const fade = Math.min(1, t / 0.8, (seconds - t) / 0.8);
    let out = 0;
    for (const [i, f] of [130.8, 196, 261.6, 329.6].entries()) {
      out += Math.sin(TAU * f * t) * (0.6 + 0.4 * Math.sin(t * (0.7 + i * 0.23) + i)) * 0.07;
    }
    for (const { at, pitch, notes } of chirps) {
      const local = t - at;
      if (local < 0 || local > notes * 0.13) continue;
      const n = local % 0.13;
      if (n < 0.08) out += Math.sin(TAU * (pitch * n + 9000 * n * n)) * Math.sin((Math.PI * n) / 0.08) * 0.12;
    }
    return out * fade;
  });
}

/** Lay the sound effects under the voices, keeping the clip's exact length. */
export function mixCues(voices: Int16Array, cues: Cue[]): Int16Array {
  const sum = Float32Array.from(voices, (s) => s / 32768);
  for (const { at, sound, volume } of cues) {
    const offset = Math.round(at * SAMPLE_RATE);
    for (let i = Math.max(0, -offset); i < sound.length && offset + i < sum.length; i++) {
      sum[offset + i]! += sound[i]! * volume;
    }
  }
  return Int16Array.from(sum, (s) => toInt16(softLimit(s)));
}
