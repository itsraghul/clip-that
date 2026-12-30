import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { ClipFiles } from "../store/clipFiles.js";
import type { Store } from "../store/db.js";
import { UserError, type Clip, type ClipData, type ClipRequest, type SpokenWord } from "../types.js";
import type { Burst } from "../voice/ringBuffer.js";
import type { VoiceCapture } from "../voice/capture.js";
import { align, AUDIBLE, envelope, mix } from "./audio.js";
import type { JobQueue } from "./queue.js";
import { dropSilentWords, type Transcriber } from "./transcribe.js";
import { transcriptText } from "./transcript.js";
import { nextVoice, VOICES, type VoiceId } from "./voices.js";

const DEFAULT_SECONDS = 30;
const COOLDOWN_MS = 10_000;

export type Post = {
  clipId: string;
  file: string;
  voice: VoiceId;
  /** The transcript, or a note about what went wrong. */
  text?: string;
};

/** Puts a finished clip in chat and says where it landed. */
export type Publish = (post: Post) => Promise<{ channelId: string; messageId: string }>;

export type ClipDeps = {
  store: Store;
  files: ClipFiles;
  queue: JobQueue;
  /** Without one, clips have no transcript. */
  transcriber?: Transcriber;
  capture: (guildId: string) => VoiceCapture | undefined;
  /** The requester's current voice channel must be the bot's. */
  isInBotChannel: (guildId: string, userId: string) => boolean;
  displayName: (guildId: string, userId: string) => Promise<string>;
  encode: (wavFile: string, output: string, filter?: string) => Promise<void>;
  /** Used when no reply is available to edit, e.g. for the later voice and soundboard triggers. */
  publishToChannel: (channelId: string) => Publish;
};

/** A request plus the audio as it was when the trigger arrived. */
export type FrozenClip = {
  req: ClipRequest;
  windowStart: number;
  windowMs: number;
  speakers: { userId: string; bursts: Burst[] }[];
};

type Track = { userId: string; pcm: Int16Array; levels: number[] };

export class ClipService {
  private readonly lastClipAt = new Map<string, number>();
  private readonly changing = new Set<string>();

  constructor(private readonly deps: ClipDeps) {}

  /** The one entry point for every trigger. */
  async createClip(req: ClipRequest): Promise<Clip> {
    return this.finish(this.freeze(req), this.deps.publishToChannel(req.channelId));
  }

  /**
   * Check the request and copy the buffers. Synchronous, so nothing can be overwritten between
   * the trigger arriving and the copy being taken.
   */
  freeze(req: ClipRequest): FrozenClip {
    const { capture: getCapture, isInBotChannel, store } = this.deps;
    const capture = getCapture(req.guildId);
    if (!capture) throw new UserError("I'm not in a voice channel. Use /join first.");
    if (!isInBotChannel(req.guildId, req.requesterId)) {
      throw new UserError("You need to be in my voice channel to make a clip.");
    }
    if (req.onlyUserId && !store.isOptedIn(req.guildId, req.onlyUserId)) {
      throw new UserError(
        store.recordEveryone
          ? "That person has opted out, so I have no audio of them."
          : "That person hasn't opted in, so I have no audio of them.",
      );
    }
    const wait = (this.lastClipAt.get(req.guildId) ?? -Infinity) + COOLDOWN_MS - capture.now();
    if (wait > 0) throw new UserError(`One clip at a time! Try again in ${Math.ceil(wait / 1000)}s.`);

    const windowMs = (req.seconds ?? DEFAULT_SECONDS) * 1000;
    const now = capture.now();
    const speakers = capture.snapshot(now - windowMs, now, req.onlyUserId);
    if (speakers.length === 0) throw this.nobodySpoke(windowMs);
    this.lastClipAt.set(req.guildId, now);
    return { req, windowStart: now - windowMs, windowMs, speakers };
  }

  async finish(frozen: FrozenClip, publish: Publish): Promise<Clip> {
    const { req, windowMs } = frozen;
    const { store, files } = this.deps;

    const tracks: Track[] = [];
    for (const { userId, bursts } of frozen.speakers) {
      const pcm = align(bursts, frozen.windowStart, windowMs);
      const levels = envelope(pcm);
      if (levels.some((level) => level > AUDIBLE)) tracks.push({ userId, pcm, levels });
      await breathe();
    }
    if (tracks.length === 0) throw this.nobodySpoke(windowMs);
    const speakerIds = tracks.map((t) => t.userId);

    this.assertStillOptedIn(req.guildId, speakerIds);
    const [{ words, failed }, speakers] = await Promise.all([
      this.transcribe(tracks),
      Promise.all(speakerIds.map(async (id) => ({ id, name: await this.deps.displayName(req.guildId, id) }))),
    ]);
    const data: ClipData = { speakers, words };
    const voice = req.voice ?? "normal";

    const id = randomUUID();
    this.assertStillOptedIn(req.guildId, speakerIds);
    // Recorded before posting so the buttons work from the first moment the message is visible.
    store.addClip({
      id,
      guildId: req.guildId,
      channelId: req.channelId,
      messageId: null,
      requesterId: req.requesterId,
      voice,
      speakerIds,
      createdAt: Date.now(),
    });
    try {
      await files.save(id, data, mix(tracks.map((t) => t.pcm)));
      const file = await this.encode(id, voice);
      this.assertStillOptedIn(req.guildId, speakerIds);
      const text = failed ? "Transcription failed, so this one has no transcript." : transcriptText(data);
      const posted = await publish({ clipId: id, file, voice, text });
      store.setPosted(id, posted.channelId, posted.messageId);
      await rm(file, { force: true }); // Discord has it now
      return { id, voice, speakerIds, messageId: posted.messageId };
    } catch (error) {
      store.deleteClip(id);
      await files.remove(id);
      throw error;
    }
  }

  /** Make a saved clip again in the next voice and hand it to `replace`, which swaps the file. */
  async changeVoice(id: string, replace: Publish): Promise<void> {
    const { store, files } = this.deps;
    if (this.changing.has(id)) throw new UserError("Already changing this one.");
    this.changing.add(id);
    try {
      const clip = store.getClip(id);
      const data = clip && (await files.load(id));
      if (!clip || !data) throw new UserError("That only works for 24 hours. This clip's audio has been deleted.");
      const voice = nextVoice(clip.voice);
      const file = await this.encode(id, voice);
      // Someone may have pressed Delete in the meantime.
      if (!store.getClip(id)) {
        await files.remove(id);
        throw new UserError("That clip was deleted.");
      }
      await replace({ clipId: id, file, voice, text: transcriptText(data) });
      store.setVoice(id, voice);
      await rm(file, { force: true });
    } finally {
      this.changing.delete(id);
    }
  }

  private async encode(id: string, voice: VoiceId): Promise<string> {
    const dir = this.deps.files.dir(id);
    const output = join(dir, `${voice}.mp3`);
    await this.deps.queue.run(() => this.deps.encode(join(dir, "mix.wav"), output, VOICES[voice].filter));
    return output;
  }

  /** `removeMessage` runs after the audio is gone; if it fails the record stays so Delete can be retried. */
  async delete(id: string, userId: string, removeMessage: () => Promise<void>): Promise<void> {
    const { store, files } = this.deps;
    const clip = store.getClip(id);
    if (!clip) throw new UserError("I no longer have a record of this clip. Ask a moderator to delete the message.");
    if (clip.requesterId !== userId && !clip.speakerIds.includes(userId)) {
      throw new UserError("Only people heard in this clip, or whoever made it, can delete it.");
    }
    await files.remove(id);
    await removeMessage();
    store.deleteClip(id);
  }

  private async transcribe(
    tracks: Track[],
  ): Promise<{ words: SpokenWord[]; failed: boolean }> {
    const { transcriber } = this.deps;
    if (!transcriber) return { words: [], failed: false };
    const results = await Promise.allSettled(
      tracks.map(async (t) => {
        const words = await transcriber.transcribe(t.pcm);
        return dropSilentWords(words, t.levels).map((w) => ({ ...w, speakerId: t.userId }));
      }),
    );
    for (const r of results) if (r.status === "rejected") console.error("[clip] transcription failed:", r.reason);
    return {
      words: results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
      failed: results.every((r) => r.status === "rejected"),
    };
  }

  private nobodySpoke(windowMs: number): UserError {
    const seconds = windowMs / 1000;
    return new UserError(
      this.deps.store.recordEveryone
        ? `I haven't heard anyone in the last ${seconds} seconds. Check that you're unmuted. If you opted out, use /optin.`
        : `Nobody who opted in has spoken in the last ${seconds} seconds. Use /optin to be included in clips.`,
    );
  }

  private assertStillOptedIn(guildId: string, userIds: string[]): void {
    if (userIds.some((id) => !this.deps.store.isOptedIn(guildId, id))) {
      throw new UserError("Someone in this clip just opted out, so I threw it away.");
    }
  }
}

/** Let voice packets in between chunks of heavy work. */
function breathe(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
