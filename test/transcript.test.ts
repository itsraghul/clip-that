import { expect, it } from "vitest";
import { dropSilentWords } from "../src/clip/transcribe.js";
import { transcriptText } from "../src/clip/transcript.js";

const say = (speakerId: string, start: number, text: string) =>
  text.split(" ").map((t, i) => ({ speakerId, text: t, start: start + i * 0.3, end: start + i * 0.3 + 0.25 }));
const speakers = [
  { id: "a", name: "Maya" },
  { id: "b", name: "Dev" },
];

it("writes one line per turn, keeping sentences whole when people overlap", () => {
  const words = [...say("a", 0, "I never said that"), ...say("b", 0.4, "yes you did"), ...say("b", 3, "twice"), ...say("a", 5, "fine")];
  expect(transcriptText({ speakers, words })).toBe("Maya: I never said that\nDev: yes you did twice\nMaya: fine");
  expect(transcriptText({ speakers, words: [] })).toBeUndefined();
});

it("drops words the transcriber made up during silence", () => {
  const envelope = [...Array(30).fill(0.1), ...Array(60).fill(0)];
  const words = [
    { text: "hello", start: 0.2, end: 0.6 },
    { text: "thanks", start: 2, end: 2.4 },
  ];
  expect(dropSilentWords(words, envelope).map((w) => w.text)).toEqual(["hello"]);
});
