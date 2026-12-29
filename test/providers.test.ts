import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMomentPicker, pickMoment } from "../src/clip/pickMoment.js";
import { createTranscriber } from "../src/clip/transcribe.js";
import { loadConfig } from "../src/config.js";

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => void vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const pcm = new Int16Array(48_000);

describe("transcribers", () => {
  it("reads Deepgram words and retries once when the service is busy", async () => {
    const words = [{ word: "hi", punctuated_word: "Hi!", start: 0.1, end: 0.4 }];
    fetchMock.mockResolvedValueOnce(json({}, 503));
    fetchMock.mockResolvedValueOnce(json({ results: { channels: [{ alternatives: [{ words }] }] } }));
    const result = await createTranscriber({ provider: "deepgram", apiKey: "k" }).transcribe(pcm);
    expect(result).toEqual([{ text: "Hi!", start: 0.1, end: 0.4 }]);
    const [url, init] = fetchMock.mock.calls[1]!;
    expect(String(url)).toBe("https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&language=multi");
    expect(init!.headers).toMatchObject({ Authorization: "Token k", "Content-Type": "audio/wav" });
    expect((init!.body as Uint8Array).length).toBe(44 + 16_000 * 2); // 1 second at 16 kHz
  });

  it("asks Groq for word timestamps", async () => {
    fetchMock.mockResolvedValueOnce(json({ words: [{ word: " hi", start: 0.1, end: 0.4 }] }));
    const result = await createTranscriber({ provider: "groq", apiKey: "k", language: "ta" }).transcribe(pcm);
    expect(result).toEqual([{ text: "hi", start: 0.1, end: 0.4 }]);
    const form = fetchMock.mock.calls[0]![1]!.body as FormData;
    expect(Object.fromEntries([...form].filter(([k]) => k !== "file"))).toEqual({
      model: "whisper-large-v3-turbo",
      response_format: "verbose_json",
      "timestamp_granularities[]": "word",
      language: "ta",
    });
  });

  it("reports a rejected key without retrying", async () => {
    fetchMock.mockResolvedValueOnce(json({ err: "bad key" }, 401));
    await expect(createTranscriber({ provider: "openai", apiKey: "k" }).transcribe(pcm)).rejects.toThrow(/401/);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

it("asks Claude for structured output and reads the answer after its thinking", async () => {
  const answer = { title: "Cat Food Lasagna", style: "breaking-news", start: 1, end: 8 };
  fetchMock.mockResolvedValueOnce(
    json({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "", signature: "s" },
        { type: "text", text: JSON.stringify(answer) },
      ],
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
  );
  const picker = createMomentPicker({ apiKey: "k", model: "claude-haiku-5-5" });
  const moment = await pickMoment(picker, {
    words: [{ speakerId: "u1", text: "That was cat food.", start: 5, end: 6 }],
    names: new Map([["u1", "Sam"]]),
    duration: 30,
    lastSound: 6,
    exact: false,
  });
  expect(moment).toEqual(answer);
  const body = JSON.parse(String(fetchMock.mock.calls[0]![1]!.body));
  expect(body.messages[0].content).toContain("[5.0-6.0] Sam: That was cat food.");
  expect(body.output_config).toMatchObject({
    effort: "low",
    format: { type: "json_schema", schema: { additionalProperties: false, required: ["title", "style", "start", "end"] } },
  });
});

describe("loadConfig", () => {
  const base = { DISCORD_TOKEN: "t", GUILD_ID: "g" };
  it("allows audio mode with only the Discord settings, treating blanks as unset", () => {
    const config = loadConfig({ ...base, CLIP_MODE: "audio", DEEPGRAM_API_KEY: "", ANTHROPIC_API_KEY: "" });
    expect(config).toMatchObject({ mode: "audio", stt: undefined, llm: undefined });
  });
  it("explains what is missing", () => {
    expect(() => loadConfig({})).toThrow(/DISCORD_TOKEN/);
    expect(() => loadConfig({ ...base, CLIP_MODE: "video", STT_PROVIDER: "groq" })).toThrow(/GROQ_API_KEY/);
  });
});
