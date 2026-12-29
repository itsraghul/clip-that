export const STYLE_IDS = ["dramatic-zoom", "breaking-news", "nature-documentary"] as const;
export type StyleId = (typeof STYLE_IDS)[number];

export type ClipRequest = {
  guildId: string;
  channelId: string;
  requesterId: string;
  source: "command" | "button" | "soundboard" | "voice";
  /** Set = exact length. Unset = last 30 seconds, then auto-pick. */
  seconds?: number;
  /** Unset = chosen at random. */
  style?: StyleId;
  onlyUserId?: string;
};

export type Clip = {
  id: string;
  title: string;
  style: StyleId;
  speakerIds: string[];
  messageId: string;
};

/** A transcribed word. Times are in seconds from the start of the audio it belongs to. */
export type Word = { text: string; start: number; end: number };
export type SpokenWord = Word & { speakerId: string };

export type ClipSpeaker = {
  id: string;
  name: string;
  /** File name inside the clip folder, if the avatar could be downloaded. */
  avatarFile?: string;
  /** Loudness (RMS, 0..1) for each video frame. */
  envelope: number[];
};

/** Everything a render needs, saved next to the audio so Remix can reuse it. */
export type ClipData = {
  title: string;
  duration: number;
  speakers: ClipSpeaker[];
  words: SpokenWord[];
};

/** An error whose message is safe and useful to show in Discord. */
export class UserError extends Error {}
