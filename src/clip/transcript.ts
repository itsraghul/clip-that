import type { ClipData, SpokenWord } from "../types.js";

/** A pause this long ends a turn, so replies land in the order they were said. */
const PAUSE = 0.7;

/** One line per turn, such as "Maya: What lasagna?". Undefined if nothing was transcribed. */
export function transcriptText({ speakers, words }: ClipData): string | undefined {
  const names = new Map(speakers.map((s) => [s.id, s.name]));
  const phrases: { speakerId: string; words: SpokenWord[] }[] = [];
  const open = new Map<string, SpokenWord[]>();
  for (const word of [...words].sort((a, b) => a.start - b.start)) {
    const phrase = open.get(word.speakerId);
    if (phrase && word.start - phrase.at(-1)!.end < PAUSE) {
      phrase.push(word);
    } else {
      const next = [word];
      open.set(word.speakerId, next);
      phrases.push({ speakerId: word.speakerId, words: next });
    }
  }
  const turns: { speakerId: string; text: string }[] = [];
  for (const phrase of phrases) {
    const text = phrase.words.map((w) => w.text).join(" ");
    const last = turns.at(-1);
    if (last?.speakerId === phrase.speakerId) last.text += ` ${text}`;
    else turns.push({ speakerId: phrase.speakerId, text });
  }
  return turns.map((t) => `${names.get(t.speakerId)}: ${t.text}`).join("\n") || undefined;
}
