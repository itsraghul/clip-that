import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { ClipFiles } from "../store/clipFiles.js";
import type { Store } from "../store/db.js";
import { STYLE_IDS, UserError, type Clip, type ClipData, type ClipRequest, type SpokenWord, type StyleId } from "../types.js";
import type { Burst } from "../voice/ringBuffer.js";
import type { VoiceCapture } from "../voice/capture.js";
import { align, AUDIBLE, envelope, FPS, mix, slice } from "./audio.js";
import { captionLines, lineText } from "./captions.js";
import { DEFAULT_TITLE, pickMoment, type MomentPicker } from "./pickMoment.js";
import type { RenderQueue } from "./queue.js";
import { dropSilentWords, type Transcriber } from "./transcribe.js";

const DEFAULT_SECONDS = 30;
const COOLDOWN_MS = 10_000;

export type Post = {
  clipId: string;
  kind: "video" | "audio";
  file: string;
  title: string;
  style: StyleId;
  /** Transcript for audio clips, or a note about what went wrong. */
  text?: string;
};

/** Puts a finished clip in chat and says where it landed. */
export type Publish = (post: Post) => Promise<{ channelId: string; messageId: string }>;

export type Profile = { name: string; avatar?: Buffer };

export type ClipDeps = {
  mode: "video" | "audio";
  store: Store;
  files: ClipFiles;
  queue: RenderQueue;
  transcriber?: Transcriber;
  picker?: MomentPicker;
  capture: (guildId: string) => VoiceCapture | undefined;
  /** The requester's current voice channel must be the bot's. */
  isInBotChannel: (guildId: string, userId: string) => boolean;
  profile: (guildId: string, userId: string) => Promise<Profile>;
  render: (input: { data: ClipData; mix: Int16Array; style: StyleId; dir: string; maxBytes: number }) => Promise<string>;
  encodeAudio: (wavFile: string, output: string) => Promise<void>;
  maxUploadBytes: (guildId: string) => number;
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

export class ClipService {
  private readonly lastClipAt = new Map<string, number>();
  private readonly remixing = new Set<string>();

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
      throw new UserError("That person hasn't opted in, so I have no audio of them.");
    }
    const wait = (this.lastClipAt.get(req.guildId) ?? -Infinity) + COOLDOWN_MS - capture.now();
    if (wait > 0) throw new UserError(`One clip at a time! Try again in ${Math.ceil(wait / 1000)}s.`);

    const windowMs = (req.seconds ?? DEFAULT_SECONDS) * 1000;
    const now = capture.now();
    const speakers = capture.snapshot(now - windowMs, now, req.onlyUserId);
    if (speakers.length === 0) throw nobodySpoke(windowMs);
    this.lastClipAt.set(req.guildId, now);
    return { req, windowStart: now - windowMs, windowMs, speakers };
  }

  async finish(frozen: FrozenClip, publish: Publish): Promise<Clip> {
    const { req, windowMs } = frozen;
    const { mode, store, files, queue } = this.deps;

    const tracks = [];
    for (const { userId, bursts } of frozen.speakers) {
      const pcm = align(bursts, frozen.windowStart, windowMs);
      const track = { userId, pcm, envelope: envelope(pcm) };
      if (track.envelope.some((level) => level > AUDIBLE)) tracks.push(track);
      await breathe();
    }
    if (tracks.length === 0) throw nobodySpoke(windowMs);
    const allSpeakers = tracks.map((t) => t.userId);

    this.assertStillOptedIn(req.guildId, allSpeakers);
    const [{ words, failed }, profiles] = await Promise.all([
      this.transcribe(tracks),
      Promise.all(tracks.map(async (t) => [t.userId, await this.deps.profile(req.guildId, t.userId)] as const)).then(
        (entries) => new Map(entries),
      ),
    ]);

    const duration = windowMs / 1000;
    const lastFrame = Math.max(...tracks.map((t) => t.envelope.findLastIndex((level) => level > AUDIBLE)));
    const moment =
      mode === "audio"
        ? { start: 0, end: duration, title: DEFAULT_TITLE, style: "dramatic-zoom" as const }
        : await pickMoment(this.deps.picker, {
            words,
            names: new Map([...profiles].map(([id, p]) => [id, p.name])),
            duration,
            lastSound: (lastFrame + 1) / FPS,
            exact: req.seconds !== undefined,
          });
    const style = req.style ?? moment.style;

    const heard = tracks
      .map((t) => {
        const pcm = slice(t.pcm, moment.start, moment.end);
        return { userId: t.userId, pcm, envelope: envelope(pcm) };
      })
      .filter((t) => t.envelope.some((level) => level > AUDIBLE));
    if (heard.length === 0) throw nobodySpoke(windowMs);
    const speakerIds = heard.map((t) => t.userId);

    const avatars = new Map<string, Buffer>();
    const data: ClipData = {
      title: moment.title,
      duration: moment.end - moment.start,
      speakers: heard.map((t) => {
        const { name, avatar } = profiles.get(t.userId)!;
        const avatarFile = avatar && `avatar-${t.userId}.png`;
        if (avatarFile) avatars.set(avatarFile, avatar);
        return { id: t.userId, name, avatarFile, envelope: t.envelope };
      }),
      words: words
        .filter((w) => w.end > moment.start && w.start < moment.end && speakerIds.includes(w.speakerId))
        .map((w) => ({
          ...w,
          start: Math.max(0, w.start - moment.start),
          end: Math.min(moment.end, w.end) - moment.start,
        })),
    };
    const mixed = mix(heard.map((t) => t.pcm));

    const id = randomUUID();
    this.assertStillOptedIn(req.guildId, speakerIds);
    // Recorded before posting so the buttons work from the first moment the message is visible.
    store.addClip({
      id,
      guildId: req.guildId,
      channelId: req.channelId,
      messageId: null,
      requesterId: req.requesterId,
      title: data.title,
      style,
      speakerIds,
      createdAt: Date.now(),
    });
    try {
      await files.save(id, data, mixed, avatars);
      const dir = files.dir(id);
      const file = await queue.run(async () => {
        if (mode === "video") {
          return this.deps.render({ data, mix: mixed, style, dir, maxBytes: this.deps.maxUploadBytes(req.guildId) });
        }
        const output = join(dir, "clip.mp3");
        await this.deps.encodeAudio(join(dir, "mix.wav"), output);
        return output;
      });
      this.assertStillOptedIn(req.guildId, speakerIds);
      const text = failed
        ? "Transcription failed, so this one has no captions."
        : mode === "audio"
          ? transcriptText(data)
          : undefined;
      const posted = await publish({ clipId: id, kind: mode, file, title: data.title, style, text });
      store.setPosted(id, posted.channelId, posted.messageId);
      await rm(file, { force: true }); // Discord has it now
      return { id, title: data.title, style, speakerIds, messageId: posted.messageId };
    } catch (error) {
      store.deleteClip(id);
      await files.remove(id);
      throw error;
    }
  }

  /** Render a saved clip again in the next style and hand it to `replace`, which swaps the video. */
  async remix(id: string, replace: Publish): Promise<void> {
    const { store, files, queue } = this.deps;
    if (this.remixing.has(id)) throw new UserError("Already remixing this one.");
    this.remixing.add(id);
    try {
      const clip = store.getClip(id);
      const saved = clip && (await files.load(id));
      if (!clip || !saved) throw new UserError("Remix only works for 24 hours. This clip's audio has been deleted.");
      const style = STYLE_IDS[(STYLE_IDS.indexOf(clip.style) + 1) % STYLE_IDS.length]!;
      const file = await queue.run(() =>
        this.deps.render({ ...saved, style, dir: files.dir(id), maxBytes: this.deps.maxUploadBytes(clip.guildId) }),
      );
      // Someone may have pressed Delete while it was rendering.
      if (!store.getClip(id)) {
        await files.remove(id);
        throw new UserError("That clip was deleted.");
      }
      await replace({ clipId: id, kind: "video", file, title: clip.title, style });
      store.setStyle(id, style);
      await rm(file, { force: true });
    } finally {
      this.remixing.delete(id);
    }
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
    tracks: { userId: string; pcm: Int16Array; envelope: number[] }[],
  ): Promise<{ words: SpokenWord[]; failed: boolean }> {
    const { transcriber } = this.deps;
    if (!transcriber) return { words: [], failed: false };
    const results = await Promise.allSettled(
      tracks.map(async (t) => {
        const words = await transcriber.transcribe(t.pcm);
        return dropSilentWords(words, t.envelope).map((w) => ({ ...w, speakerId: t.userId }));
      }),
    );
    for (const r of results) if (r.status === "rejected") console.error("[clip] transcription failed:", r.reason);
    return {
      words: results.flatMap((r) => (r.status === "fulfilled" ? r.value : [])),
      failed: results.every((r) => r.status === "rejected"),
    };
  }

  private assertStillOptedIn(guildId: string, userIds: string[]): void {
    if (userIds.some((id) => !this.deps.store.isOptedIn(guildId, id))) {
      throw new UserError("Someone in this clip just opted out, so I threw it away.");
    }
  }
}

function transcriptText(data: ClipData): string | undefined {
  const names = new Map(data.speakers.map((s) => [s.id, s.name]));
  const turns: { speakerId: string; text: string }[] = [];
  for (const line of captionLines(data.words)) {
    const last = turns.at(-1);
    if (last?.speakerId === line.speakerId) last.text += ` ${lineText(line)}`;
    else turns.push({ speakerId: line.speakerId, text: lineText(line) });
  }
  return turns.map((t) => `${names.get(t.speakerId)}: ${t.text}`).join("\n") || undefined;
}

function nobodySpoke(windowMs: number): UserError {
  return new UserError(
    `Nobody who opted in has spoken in the last ${windowMs / 1000} seconds. Use /optin to be included in clips.`,
  );
}

/** Let voice packets in between chunks of heavy work. */
function breathe(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
