import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClipService, type ClipDeps, type Post } from "../src/clip/createClip.js";
import { JobQueue } from "../src/clip/queue.js";
import { ClipFiles } from "../src/store/clipFiles.js";
import { Store } from "../src/store/db.js";
import type { ClipRequest } from "../src/types.js";
import { VOICE_IDS, VOICES } from "../src/clip/voices.js";
import type { VoiceCapture } from "../src/voice/capture.js";
import { SpeakerBuffer } from "../src/voice/ringBuffer.js";
import { tonePackets } from "./helpers.js";

const packets = tonePackets(4);
const req: ClipRequest = { guildId: "g", channelId: "c", requesterId: "alice", source: "command" };

describe("ClipService", () => {
  let dir: string;
  let now: number;
  let store: Store;
  let files: ClipFiles;
  let buffers: Map<string, SpeakerBuffer>;
  let posts: Post[];
  const publish = async (post: Post) => {
    posts.push(post);
    return { channelId: "c", messageId: `m${posts.length}` };
  };

  function talk(userId: string, at: number) {
    const buffer = buffers.get(userId) ?? new SpeakerBuffer();
    buffers.set(userId, buffer);
    packets.forEach((p, i) => buffer.push(p, at + i * 20));
  }

  function service(over: Partial<ClipDeps> = {}) {
    const capture = {
      now: () => now,
      snapshot: (from: number, to: number, only?: string) =>
        [...buffers]
          .filter(([userId]) => !only || only === userId)
          .map(([userId, b]) => ({ userId, bursts: b.snapshot(from, to) }))
          .filter((s) => s.bursts.length > 0),
    } as unknown as VoiceCapture;
    return new ClipService({
      store,
      files,
      queue: new JobQueue(),
      transcriber: {
        // 7.5 seconds before the end, when both of them are talking
        transcribe: async (pcm) => {
          const start = pcm.length / 48_000 - 7.5;
          return [
            { text: "Hello", start, end: start + 0.5 },
            { text: "there", start: start + 0.5, end: start + 1 },
          ];
        },
      },
      capture: () => capture,
      isInBotChannel: (_guild, user) => user !== "outsider",
      displayName: async (_guild, id) => id,
      encode: async (_input, output) => writeFile(output, "mp3"),
      publishToChannel: () => publish,
      ...over,
    });
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "clip-that-test-"));
    store = new Store(dir, false);
    files = new ClipFiles(dir);
    buffers = new Map();
    posts = [];
    now = 100_000;
    for (const id of ["alice", "bob"]) store.optIn("g", id);
    talk("alice", 90_000); // 20-24 s into the 30 s window
    talk("bob", 92_000);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("posts the whole mix with a transcript, and keeps the original audio", async () => {
    const clip = await service().createClip(req);
    expect(clip).toMatchObject({ voice: "normal", speakerIds: ["alice", "bob"], messageId: "m1" });
    expect(posts[0]).toMatchObject({ voice: "normal", text: "alice: Hello there\nbob: Hello there" });
    expect(store.getClip(clip.id)).toMatchObject({ messageId: "m1", requesterId: "alice" });
    expect(readdirSync(files.dir(clip.id)).sort()).toEqual(["clip.json", "mix.wav"]);
    expect(statSync(join(files.dir(clip.id), "mix.wav")).size).toBe(44 + 30 * 48_000 * 2);
  });

  it("explains why a clip can't be made", async () => {
    const s = service();
    expect(() => s.freeze({ ...req, requesterId: "outsider" })).toThrow(/in my voice channel/);
    expect(() => s.freeze({ ...req, onlyUserId: "carol" })).toThrow(/hasn't opted in/);
    expect(() => service({ capture: () => undefined }).freeze(req)).toThrow(/\/join/);
    buffers.clear();
    expect(() => s.freeze(req)).toThrow(/Nobody who opted in has spoken/);
  });

  it("allows one clip per server every 10 seconds, and failures don't count", () => {
    const s = service();
    expect(() => s.freeze({ ...req, onlyUserId: "carol" })).toThrow();
    s.freeze(req);
    now += 9_000;
    expect(() => s.freeze(req)).toThrow(/Try again in 1s/);
    now += 1_000;
    s.freeze(req);
  });

  it("honours seconds and user", async () => {
    const clip = await service().createClip({ ...req, seconds: 15, onlyUserId: "bob" });
    expect(clip.speakerIds).toEqual(["bob"]);
    expect(statSync(join(files.dir(clip.id), "mix.wav")).size).toBe(44 + 15 * 48_000 * 2);
  });

  it("still posts when transcription fails", async () => {
    const transcriber = { transcribe: () => Promise.reject(new Error("down")) };
    await service({ transcriber }).createClip(req);
    expect(posts[0]!.text).toMatch(/no transcript/);
  });

  it("posts just the audio when transcription is off", async () => {
    await service({ transcriber: undefined }).createClip(req);
    expect(posts[0]!.text).toBeUndefined();
  });

  it("throws the clip away if someone opts out while it is being made", async () => {
    const s = service({
      encode: async () => store.optOut("g", "bob"),
    });
    await expect(s.createClip(req)).rejects.toThrow(/opted out/);
    expect(posts).toEqual([]);
    expect(readdirSync(join(dir, "clips"))).toEqual([]);
  });

  it("leaves nothing behind when posting fails", async () => {
    const s = service({ publishToChannel: () => () => Promise.reject(new Error("Discord down")) });
    await expect(s.createClip(req)).rejects.toThrow("Discord down");
    expect(readdirSync(join(dir, "clips"))).toEqual([]);
  });

  it("changes the voice, then steps through all of them without transcribing again", async () => {
    const encode = vi.fn(async (_input: string, output: string) => writeFile(output, "mp3"));
    const transcribe = vi.fn(async () => []);
    const s = service({ encode, transcriber: { transcribe } });
    const { id } = await s.createClip({ ...req, voice: "helium" });
    expect(encode).toHaveBeenLastCalledWith(expect.stringMatching(/mix\.wav$/), expect.any(String), VOICES.helium.filter);
    transcribe.mockClear();
    const heard: string[] = [];
    for (let i = 0; i < VOICE_IDS.length; i++) {
      await s.changeVoice(id, async (p) => (heard.push(p.voice), { channelId: "c", messageId: "m1" }));
    }
    expect(heard[0]).toBe("deep");
    expect(heard.at(-1)).toBe("helium");
    expect(new Set(heard).size).toBe(VOICE_IDS.length);
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("lets only speakers and the requester delete, and removes everything", async () => {
    const s = service();
    const { id } = await s.createClip({ ...req, requesterId: "carol", onlyUserId: "bob" });
    const removeMessage = vi.fn(async () => {});
    await expect(s.delete(id, "alice", removeMessage)).rejects.toThrow(/Only people heard/);
    expect(removeMessage).not.toHaveBeenCalled();
    await s.delete(id, "bob", removeMessage);
    expect(removeMessage).toHaveBeenCalledOnce();
    expect(store.getClip(id)).toBeUndefined();
    expect(existsSync(files.dir(id))).toBe(false);
  });

  it("doesn't bring back a clip deleted while its voice was changing", async () => {
    let s: ClipService;
    let id = "";
    let runs = 0;
    s = service({ encode: async () => void (++runs === 2 && (await s.delete(id, "alice", async () => {}))) });
    id = (await s.createClip(req)).id;
    const replace = vi.fn(publish);
    await expect(s.changeVoice(id, replace)).rejects.toThrow(/deleted/);
    expect(replace).not.toHaveBeenCalled();
  });

  it("deletes saved audio after 24 hours but keeps the record", async () => {
    const s = service();
    const { id } = await s.createClip(req);
    expect(await files.removeExpired()).toBe(0);
    const old = new Date(Date.now() - 24 * 60 * 60 * 1000 - 1);
    await utimes(join(files.dir(id), "clip.json"), old, old);
    expect(await files.removeExpired()).toBe(1);
    expect(store.getClip(id)).toBeDefined();
    await expect(s.changeVoice(id, publish)).rejects.toThrow(/24 hours/);
  });

  it("remembers opt-ins after a restart", () => {
    store.optOut("g", "bob");
    store.close();
    store = new Store(dir, false);
    expect([store.isOptedIn("g", "alice"), store.isOptedIn("g", "bob"), store.isOptedIn("other", "alice")]).toEqual([true, false, false]);
  });
});

it("makes clips one at a time and refuses when too many are waiting", async () => {
  const queue = new JobQueue(3);
  let running = 0;
  let most = 0;
  const job = async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 5));
    running--;
  };
  const jobs = [queue.run(job), queue.run(() => job().then(() => Promise.reject(new Error("x")))).catch(() => {}), queue.run(job)];
  await expect(queue.run(job)).rejects.toThrow(/busy/);
  await Promise.all(jobs);
  expect(most).toBe(1);
  await queue.run(job);
});
