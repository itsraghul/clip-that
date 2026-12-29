import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClipService, type ClipDeps, type Post } from "../src/clip/createClip.js";
import { RenderQueue } from "../src/clip/queue.js";
import { ClipFiles } from "../src/store/clipFiles.js";
import { Store } from "../src/store/db.js";
import type { ClipRequest } from "../src/types.js";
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
      mode: "video",
      store,
      files,
      queue: new RenderQueue(),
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
      profile: async (_guild, id) => ({ name: id, avatar: Buffer.from("png") }),
      render: async ({ dir: d, style }) => {
        const file = join(d, `${style}.mp4`);
        await writeFile(file, "video");
        return file;
      },
      encodeAudio: async (_input, output) => writeFile(output, "mp3"),
      maxUploadBytes: () => 1e7,
      publishToChannel: () => publish,
      ...over,
    });
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "clip-that-test-"));
    store = new Store(dir);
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

  it("makes a clip, saves it and moves word times to the clip's own start", async () => {
    const clip = await service().createClip(req);
    expect(clip).toMatchObject({ title: "“Hello there”", speakerIds: ["alice", "bob"], messageId: "m1" });
    expect(store.getClip(clip.id)).toMatchObject({ messageId: "m1", requesterId: "alice" });
    const saved = await files.load(clip.id);
    // They talk from 20 to 26 s, and the clip keeps 0.2 s before and 0.4 s after.
    expect(saved!.data.duration).toBeCloseTo(6.6);
    expect(saved!.mix.length / 48_000).toBeCloseTo(6.6);
    expect(saved!.data.words[0]).toMatchObject({ text: "Hello", start: expect.closeTo(2.7), speakerId: "alice" });
    expect(existsSync(posts[0]!.file)).toBe(false); // only audio and transcript are kept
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

  it("honours seconds, style and user", async () => {
    const clip = await service().createClip({ ...req, seconds: 15, style: "nature-documentary", onlyUserId: "bob" });
    expect(clip).toMatchObject({ style: "nature-documentary", speakerIds: ["bob"], title: "“Hello there”" });
    expect((await files.load(clip.id))!.data.duration).toBe(15);
  });

  it("still posts when transcription fails", async () => {
    const transcriber = { transcribe: () => Promise.reject(new Error("down")) };
    await service({ transcriber }).createClip(req);
    expect(posts[0]).toMatchObject({ title: expect.stringContaining("alice"), text: expect.stringMatching(/no captions/) });
  });

  it("makes videos without a transcriber, and doesn't call that a failure", async () => {
    await service({ transcriber: undefined }).createClip(req);
    expect(posts[0]).toMatchObject({ kind: "video", title: expect.stringContaining("alice"), text: undefined });
  });

  it("posts the whole mix with a transcript in audio mode", async () => {
    await service({ mode: "audio" }).createClip(req);
    expect(posts[0]).toMatchObject({ kind: "audio", text: "alice: Hello there\nbob: Hello there" });
    expect(posts[0]!.file).toMatch(/\.mp3$/);
  });

  it("throws the clip away if someone opts out while it renders", async () => {
    const s = service({
      render: async ({ dir: d }) => {
        store.optOut("g", "bob");
        return join(d, "x.mp4");
      },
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

  it("remixes into the next style without transcribing again", async () => {
    const transcribe = vi.fn(async () => []);
    const s = service({ transcriber: { transcribe } });
    const { id } = await s.createClip({ ...req, style: "dramatic-zoom" });
    transcribe.mockClear();
    const styles: string[] = [];
    for (let i = 0; i < 3; i++) await s.remix(id, async (p) => (styles.push(p.style), { channelId: "c", messageId: "m1" }));
    expect(styles).toEqual(["breaking-news", "nature-documentary", "dramatic-zoom"]);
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

  it("doesn't bring back a clip deleted during a remix", async () => {
    let s: ClipService;
    let id = "";
    let renders = 0;
    s = service({
      render: async ({ dir: d }) => {
        if (++renders === 2) await s.delete(id, "alice", async () => {});
        return join(d, "x.mp4");
      },
    });
    id = (await s.createClip(req)).id;
    const replace = vi.fn(publish);
    await expect(s.remix(id, replace)).rejects.toThrow(/deleted/);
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
    await expect(s.remix(id, publish)).rejects.toThrow(/24 hours/);
  });

  it("remembers opt-ins after a restart", () => {
    store.optOut("g", "bob");
    store.close();
    store = new Store(dir);
    expect([store.isOptedIn("g", "alice"), store.isOptedIn("g", "bob"), store.isOptedIn("other", "alice")]).toEqual([true, false, false]);
  });
});

it("renders one at a time and refuses when too many are waiting", async () => {
  const queue = new RenderQueue(3);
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
