import { STYLE_IDS, type SpokenWord, type StyleId } from "../types.js";
import { AUDIBLE, FPS } from "./audio.js";

export const MIN_PICK = 5;
export const MAX_PICK = 10;
export const DEFAULT_TITLE = "Clip That";
const MAX_TITLE = 60;

export type Moment = { start: number; end: number; title: string; style: StyleId };

export type PickInput = {
  /** Loudness per video frame for each speaker, all covering the same stretch of time. */
  tracks: { userId: string; envelope: number[] }[];
  /** Empty when transcription is off or failed. */
  words: SpokenWord[];
  names: Map<string, string>;
  /** Length of the audio in seconds. */
  duration: number;
  /** True when the user asked for an exact length: use all of it. */
  exact: boolean;
  random?: () => number;
};

/** Chooses the liveliest 5-10 seconds, a title and a style, from the sound and transcript alone. */
export function pickMoment(input: PickInput): Moment {
  const { duration, exact, random = Math.random } = input;
  const energy = energyPerFrame(input.tracks);
  const range = exact ? { start: 0, end: duration } : liveliestRange(energy, duration);
  return { ...range, title: pickTitle(input, range, random), style: choose(STYLE_IDS, random) };
}

/**
 * How lively each frame is. Each speaker is measured against their own loudest moment, so a hot
 * microphone doesn't win every time, and people talking over each other counts extra.
 */
function energyPerFrame(tracks: PickInput["tracks"]): number[] {
  const frames = Math.max(0, ...tracks.map((t) => t.envelope.length));
  const energy = new Array<number>(frames).fill(0);
  const talking = new Array<number>(frames).fill(0);
  for (const { envelope } of tracks) {
    const loudest = envelope.reduce((max, level) => Math.max(max, level), 0.02);
    envelope.forEach((level, f) => {
      if (level <= AUDIBLE) return;
      energy[f]! += level / loudest;
      talking[f]!++;
    });
  }
  return energy.map((e, f) => e + 0.5 * Math.max(0, talking[f]! - 1));
}

function liveliestRange(energy: number[], duration: number): { start: number; end: number } {
  const total = energy.length;
  const size = Math.min(total, MAX_PICK * FPS);
  let sum = energy.slice(0, size).reduce((a, b) => a + b, 0);
  let best = { from: 0, score: -1 };
  for (let from = 0; from + size <= total; from++) {
    if (from > 0) sum += energy[from + size - 1]! - energy[from - 1]!;
    // People clip right after the funny part, so later moments get up to 25% extra.
    const score = sum * (1 + 0.25 * ((from + size) / total));
    if (score >= best.score) best = { from, score };
  }

  let from = best.from;
  let to = from + size;
  // Don't cut someone off: if an edge lands mid-speech, move it to a pause up to 1.5 seconds away.
  const reach = 1.5 * FPS;
  const silent = (f: number) => energy[f] === 0;
  if (from > 0 && !silent(from)) {
    const before = energy.slice(Math.max(0, from - reach), from).lastIndexOf(0);
    const after = energy.slice(from, from + reach).indexOf(0);
    if (before >= 0) from = Math.max(0, from - reach) + before;
    else if (after >= 0) from += after;
    to = Math.min(to, from + size);
  }
  if (to < total && !silent(to - 1)) {
    const pause = energy.slice(to - reach, to).lastIndexOf(0);
    if (pause >= 0) to = to - reach + pause + 1;
  }
  // Then trim the silence at both ends, leaving a little air.
  const first = energy.findIndex((e, f) => f >= from && e > 0);
  const last = energy.findLastIndex((e, f) => f < to && e > 0);
  if (first >= 0 && last >= first) {
    from = first;
    while (from > 0 && silent(from - 1) && first - from < 0.2 * FPS) from--;
    to = last + 1;
    while (to < total && silent(to) && to - last <= 0.4 * FPS) to++;
    to = Math.min(to, from + size);
  }

  let start = from / FPS;
  let end = Math.min(duration, to / FPS);
  if (end - start < MIN_PICK) {
    end = Math.min(duration, start + MIN_PICK);
    start = Math.max(0, end - MIN_PICK);
  }
  return { start, end };
}

/** Quotes the loudest sentence in the clip, or names who is in it when there is no transcript. */
function pickTitle(input: PickInput, range: { start: number; end: number }, random: () => number): string {
  const levels = new Map(input.tracks.map((t) => [t.userId, t.envelope]));
  let loudest = { text: "", level: -1 };
  for (const sentence of sentences(input.words)) {
    const { speakerId, words } = sentence;
    const start = words[0]!.start;
    const end = words.at(-1)!.end;
    if (words.length < 2 || start < range.start || end > range.end + 0.1) continue;
    const envelope = levels.get(speakerId) ?? [];
    const frames = envelope.slice(Math.floor(start * FPS), Math.ceil(end * FPS));
    const average = frames.reduce((a, b) => a + b, 0) / Math.max(1, frames.length) / Math.max(0.02, ...envelope);
    const level = average * (words.some((w) => w.text.includes("!")) ? 1.5 : 1); // outbursts make better titles
    if (level > loudest.level) loudest = { text: words.map((w) => w.text).join(" "), level };
  }
  if (loudest.text) return `“${shorten(loudest.text.replace(/[.,]+$/, ""), MAX_TITLE - 2)}”`;

  const heard = input.tracks
    .filter((t) => t.envelope.slice(Math.floor(range.start * FPS), Math.ceil(range.end * FPS)).some((l) => l > AUDIBLE))
    .map((t) => input.names.get(t.userId) ?? "Someone");
  const [a, b] = heard;
  if (!a) return DEFAULT_TITLE;
  const options = !b
    ? [`${a} Has Something to Say`, `${a}, Unprompted`, `Nobody Asked ${a}`]
    : heard.length === 2
      ? [`${a} vs ${b}`, `${a} and ${b} Discuss`, `Meanwhile, ${a} and ${b}`]
      : ["Everyone at Once", "A Civil Discussion", `${heard.length} People, Zero Listening`];
  return shorten(choose(options, random), MAX_TITLE);
}

function sentences(words: SpokenWord[]): { speakerId: string; words: SpokenWord[] }[] {
  const all: { speakerId: string; words: SpokenWord[] }[] = [];
  const current = new Map<string, SpokenWord[]>();
  for (const word of [...words].sort((a, b) => a.start - b.start)) {
    const open = current.get(word.speakerId);
    const previous = open?.at(-1);
    if (open && previous && word.start - previous.end < 0.7 && !/[.?!।]$/.test(previous.text)) {
      open.push(word);
    } else {
      const next = [word];
      current.set(word.speakerId, next);
      all.push({ speakerId: word.speakerId, words: next });
    }
  }
  return all;
}

function shorten(text: string, max: number): string {
  const chars = [...text.replace(/\s+/g, " ").trim()];
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

function choose<T>(options: readonly T[], random: () => number): T {
  return options[Math.min(options.length - 1, Math.floor(random() * options.length))]!;
}
