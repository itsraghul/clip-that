import { SAMPLE_RATE } from "./audio.js";

export const VOICE_IDS = ["normal", "high-pitch", "minion", "deep", "robot", "radio", "stadium", "slow-mo"] as const;
export type VoiceId = (typeof VOICE_IDS)[number];

/** Raise or lower the pitch. `speed` is how fast the result plays; 1 keeps the original length. */
const pitch = (factor: number, speed = 1) =>
  `asetrate=${Math.round(SAMPLE_RATE * factor)},aresample=${SAMPLE_RATE},atempo=${(speed / factor).toFixed(6)}`;

/** `filter` is an ffmpeg audio filter chain. */
export const VOICES: Record<VoiceId, { label: string; filter?: string }> = {
  normal: { label: "Normal" },
  "high-pitch": { label: "High pitch", filter: pitch(1.4) },
  minion: { label: "Minion", filter: pitch(1.7, 1.12) },
  deep: { label: "Deep", filter: pitch(0.72) },
  robot: {
    label: "Robot",
    filter: "afftfilt=real='hypot(re,im)*sin(0)':imag='hypot(re,im)*cos(0)':win_size=512:overlap=0.75,volume=5",
  },
  radio: { label: "Walkie-talkie", filter: "highpass=f=450,lowpass=f=2800,acrusher=bits=6:mode=log:mix=0.35,volume=1.8" },
  stadium: { label: "Stadium", filter: "aecho=0.8:0.8:130|270|430:0.45|0.3|0.2" },
  "slow-mo": { label: "Slow motion", filter: pitch(0.78, 0.78) },
};

export function nextVoice(voice: VoiceId): VoiceId {
  return VOICE_IDS[(VOICE_IDS.indexOf(voice) + 1) % VOICE_IDS.length]!;
}
