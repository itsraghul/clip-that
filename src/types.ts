import type { VoiceId } from "./clip/voices.js";

export type ClipRequest = {
  guildId: string;
  channelId: string;
  requesterId: string;
  source: "command" | "button" | "soundboard" | "voice";
  /** How far back to go. Unset = 30 seconds. */
  seconds?: number;
  /** Unset = normal voices. */
  voice?: VoiceId;
  onlyUserId?: string;
};

export type Clip = {
  id: string;
  voice: VoiceId;
  speakerIds: string[];
  messageId: string;
};

/** A transcribed word. Times are in seconds from the start of the audio it belongs to. */
export type Word = { text: string; start: number; end: number };
export type SpokenWord = Word & { speakerId: string };

/** Saved next to the audio so Change voice can post the same clip again. */
export type ClipData = {
  speakers: { id: string; name: string }[];
  /** Empty unless transcription is on. */
  words: SpokenWord[];
};

/** An error whose message is safe and useful to show in Discord. */
export class UserError extends Error {}
