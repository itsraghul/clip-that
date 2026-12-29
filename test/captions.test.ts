import { expect, it } from "vitest";
import { captionLines, linesAt, lineText } from "../src/clip/captions.js";
import { dropSilentWords } from "../src/clip/transcribe.js";

const say = (speakerId: string, start: number, text: string) =>
  text.split(" ").map((t, i) => ({ speakerId, text: t, start: start + i * 0.3, end: start + i * 0.3 + 0.25 }));

it("breaks lines at sentences, pauses and length", () => {
  const lines = captionLines([...say("a", 0, "No way. You did what with the entire birthday cake"), ...say("a", 9, "okay")]);
  expect(lines.map(lineText)).toEqual(["No way.", "You did what with the", "entire birthday cake", "okay"]);
});

it("shows both people when they talk over each other", () => {
  const lines = captionLines([...say("a", 0, "I never said that"), ...say("b", 0.4, "yes you did")]);
  expect(linesAt(lines, 0.6).map(lineText)).toEqual(["I never said that", "yes you did"]);
  expect(linesAt(lines, 5)).toEqual([]);
});

it("drops words the transcriber made up during silence", () => {
  const envelope = [...Array(30).fill(0.1), ...Array(60).fill(0)];
  const words = [
    { text: "hello", start: 0.2, end: 0.6 },
    { text: "thanks", start: 2, end: 2.4 },
  ];
  expect(dropSilentWords(words, envelope).map((w) => w.text)).toEqual(["hello"]);
});
