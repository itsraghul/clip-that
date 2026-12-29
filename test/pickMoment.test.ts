import { describe, expect, it } from "vitest";
import { FPS } from "../src/clip/audio.js";
import { pickMoment, type PickInput } from "../src/clip/pickMoment.js";
import type { SpokenWord } from "../src/types.js";

/** Loudness per frame from [start, end, level] stretches; silent everywhere else. */
const track = (userId: string, seconds: number, ...talk: [number, number, number][]) => ({
  userId,
  envelope: Array.from({ length: seconds * FPS }, (_, f) => talk.find(([s, e]) => f / FPS >= s && f / FPS < e)?.[2] ?? 0),
});
const say = (speakerId: string, start: number, text: string): SpokenWord[] =>
  text.split(" ").map((t, i) => ({ speakerId, text: t, start: start + i * 0.3, end: start + i * 0.3 + 0.25 }));
const pick = (over: Partial<PickInput>) =>
  pickMoment({
    tracks: [track("a", 30, [0, 30, 0.1])],
    words: [],
    names: new Map([["a", "Alice"], ["b", "Bob"], ["c", "Cy"]]),
    duration: 30,
    exact: false,
    random: () => 0,
    ...over,
  });

describe("choosing the moment", () => {
  it("prefers people talking over each other to one person rambling", () => {
    const { start, end } = pick({
      tracks: [track("a", 30, [0, 6, 0.1], [12, 18, 0.1], [22, 26, 0.1]), track("b", 30, [12.5, 18, 0.1])],
    });
    expect(start).toBeLessThanOrEqual(12);
    expect(end).toBeGreaterThanOrEqual(18);
  });

  it("isn't fooled by one loud microphone", () => {
    const { start } = pick({ tracks: [track("a", 30, [0, 5, 0.5]), track("b", 30, [15, 22, 0.02])] });
    expect(start).toBeGreaterThan(12);
  });

  it("prefers the most recent of two equal moments", () => {
    expect(pick({ tracks: [track("a", 30, [2, 8, 0.1], [20, 26, 0.1])] }).start).toBeCloseTo(19.8, 1);
  });

  it("starts and ends in pauses instead of mid-sentence", () => {
    const { start, end } = pick({ tracks: [track("a", 30, [5, 11, 0.1], [11.5, 20, 0.3], [20.5, 28, 0.1])] });
    const talking = (t: number) => (t >= 5 && t < 11) || (t >= 11.5 && t < 20) || (t >= 20.5 && t < 28);
    expect(talking(start) && talking(end - 0.05)).toBe(false);
  });

  it.each([
    ["a single short word", [track("a", 30, [28, 28.5, 0.1])], 30],
    ["speech at the very start", [track("a", 30, [0, 1, 0.1])], 30],
    ["non-stop talking", [track("a", 30, [0, 30, 0.1])], 30],
  ])("stays 5 to 10 seconds long and inside the audio with %s", (_name, tracks, duration) => {
    const { start, end } = pick({ tracks, duration });
    expect(end - start).toBeGreaterThanOrEqual(4.99);
    expect(end - start).toBeLessThanOrEqual(10.01);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeLessThanOrEqual(duration);
  });

  it("uses exactly what the user asked for", () => {
    const tracks = [track("a", 15, [12, 14, 0.1])];
    expect(pick({ tracks, duration: 15, exact: true })).toMatchObject({ start: 0, end: 15 });
  });
});

describe("titles", () => {
  const tracks = [track("a", 30, [20, 22, 0.05], [24, 26, 0.3]), track("b", 30, [22, 24, 0.1], [2, 3, 0.4])];

  it("quotes the loudest sentence inside the clip", () => {
    const words = [
      ...say("b", 2, "this is long gone"),
      ...say("a", 20, "I had the lasagna."),
      ...say("b", 22, "What lasagna?"),
      ...say("a", 24, "It was cat food."),
    ];
    expect(pick({ tracks, words }).title).toBe("“It was cat food”");
  });

  it("prefers an outburst to a slightly louder ordinary sentence", () => {
    const even = [track("a", 30, [20, 23, 0.1], [23, 26, 0.11])];
    const words = [...say("a", 20, "He ate the cat food!"), ...say("a", 23.5, "Is anyone free on Saturday?")];
    expect(pick({ tracks: even, words }).title).toBe("“He ate the cat food!”");
  });

  it("shortens long quotes", () => {
    const { title } = pick({ tracks: [track("a", 30, [18, 28, 0.2])], words: say("a", 19, "absolutely ".repeat(20).trim()) });
    expect([...title].length).toBeLessThanOrEqual(60);
    expect(title).toMatch(/…”$/);
  });

  it("names the people when there is no transcript", () => {
    expect(pick({ tracks }).title).toBe("Alice vs Bob");
    expect(pick({}).title).toBe("Alice Has Something to Say");
    expect(pick({ tracks: ["a", "b", "c"].map((id) => track(id, 30, [20, 26, 0.1])) }).title).toBe("Everyone at Once");
  });
});

it("can choose every style", () => {
  const styles = [0, 0.4, 0.999].map((r) => pick({ random: () => r }).style);
  expect(styles).toEqual(["dramatic-zoom", "breaking-news", "nature-documentary"]);
});
