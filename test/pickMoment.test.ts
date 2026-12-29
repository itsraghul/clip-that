import { beforeEach, describe, expect, it, vi } from "vitest";
import { pickMoment, type PickInput } from "../src/clip/pickMoment.js";

const input: PickInput = {
  words: Array.from({ length: 50 }, (_, i) => ({ speakerId: "a", text: "word", start: i * 0.5, end: i * 0.5 + 0.4 })),
  names: new Map([["a", "Alice"]]),
  duration: 30,
  lastSound: 24.9,
  exact: false,
};
const answer = (over: object) => async () => ({ start: 3, end: 10, title: "The Cake Incident", style: "breaking-news", ...over });

describe("pickMoment", () => {
  beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("uses a good answer", async () => {
    expect(await pickMoment(answer({}), input)).toEqual({ start: 3, end: 10, title: "The Cake Incident", style: "breaking-news" });
  });

  it("adjusts lengths that are slightly off", async () => {
    expect(await pickMoment(answer({ start: 3, end: 20 }), input)).toMatchObject({ start: 3, end: 13 });
    expect(await pickMoment(answer({ start: 10, end: 12 }), input)).toMatchObject({ start: 8.5, end: 13.5 });
    expect(await pickMoment(answer({ start: 0, end: 2 }), input)).toMatchObject({ start: 0, end: 5 });
  });

  it.each([
    ["not an object", async () => "nope"],
    ["an unknown style", answer({ style: "opera" })],
    ["times outside the clip", answer({ start: 40, end: 48 })],
    ["a backwards range", answer({ start: 9, end: 2 })],
    ["a silent stretch", answer({ start: 25.2, end: 30 })],
    ["an API error", async () => Promise.reject(new Error("overloaded"))],
  ])("falls back to the last 10 seconds of speech on %s", async (_name, picker) => {
    const moment = await pickMoment(picker, input);
    expect(moment).toMatchObject({ title: "Clip That", style: "dramatic-zoom" });
    expect(moment.end).toBeCloseTo(25.2);
    expect(moment.start).toBeCloseTo(15.2);
  });

  it("keeps the exact length the user asked for", async () => {
    const exact = { ...input, duration: 15, exact: true };
    expect(await pickMoment(answer({}), exact)).toMatchObject({ start: 0, end: 15, title: "The Cake Incident" });
    expect(await pickMoment(undefined, exact)).toMatchObject({ start: 0, end: 15, title: "Clip That" });
  });

  it("tidies the title", async () => {
    expect((await pickMoment(answer({ title: ' "Big\n News" ' }), input)).title).toBe("Big News");
    expect([...(await pickMoment(answer({ title: "x".repeat(200) }), input)).title]).toHaveLength(60);
    expect((await pickMoment(answer({ title: "  " }), input)).title).toBe("Clip That");
  });
});
