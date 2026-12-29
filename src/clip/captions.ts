import type { SpokenWord } from "../types.js";

export type CaptionLine = { speakerId: string; words: SpokenWord[]; start: number; end: number };

const MAX_WORDS = 5;
const MAX_CHARS = 26;
const PAUSE = 0.7;
const LINGER = 0.4;

/** Break each speaker's words into short lines that stay up until they finish or are replaced. */
export function captionLines(words: SpokenWord[]): CaptionLine[] {
  const lines: CaptionLine[] = [];
  const current = new Map<string, CaptionLine>();
  for (const word of [...words].sort((a, b) => a.start - b.start)) {
    const line = current.get(word.speakerId);
    const previous = line?.words.at(-1);
    const chars = line ? line.words.reduce((n, w) => n + w.text.length + 1, word.text.length) : 0;
    const fits =
      line &&
      previous &&
      line.words.length < MAX_WORDS &&
      chars <= MAX_CHARS &&
      word.start - previous.end < PAUSE &&
      !/[.?!।]$/.test(previous.text);
    if (fits) {
      line.words.push(word);
      line.end = word.end + LINGER;
    } else {
      if (line) line.end = Math.min(line.end, word.start);
      const next = { speakerId: word.speakerId, words: [word], start: word.start, end: word.end + LINGER };
      current.set(word.speakerId, next);
      lines.push(next);
    }
  }
  return lines;
}

/** At most two lines at once, so people talking over each other stay readable. */
export function linesAt(lines: CaptionLine[], t: number): CaptionLine[] {
  return lines.filter((l) => t >= l.start && t < l.end).slice(-2);
}

export function lineText(line: CaptionLine): string {
  return line.words.map((w) => w.text).join(" ");
}
