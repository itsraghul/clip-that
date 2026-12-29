import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { readWav, wav } from "../clip/audio.js";
import type { ClipData } from "../types.js";

export const KEEP_MS = 24 * 60 * 60 * 1000;

/** Saved audio and transcripts, one folder per clip, kept for 24 hours so Remix works. */
export class ClipFiles {
  private readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, "clips");
  }

  dir(id: string): string {
    if (!/^[\w-]+$/.test(id)) throw new Error("Invalid clip id");
    return join(this.root, id);
  }

  async save(id: string, data: ClipData, mix: Int16Array, avatars: Map<string, Buffer>): Promise<void> {
    const dir = this.dir(id);
    await mkdir(dir, { recursive: true });
    await Promise.all([
      writeFile(join(dir, "mix.wav"), wav(mix)),
      writeFile(join(dir, "clip.json"), JSON.stringify(data)),
      ...[...avatars].map(([file, image]) => writeFile(join(dir, file), image)),
    ]);
  }

  /** Undefined once the 24 hours are up. */
  async load(id: string): Promise<{ data: ClipData; mix: Int16Array } | undefined> {
    try {
      const dir = this.dir(id);
      const [json, audio] = await Promise.all([readFile(join(dir, "clip.json"), "utf8"), readFile(join(dir, "mix.wav"))]);
      return { data: JSON.parse(json) as ClipData, mix: readWav(audio) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    await rm(this.dir(id), { recursive: true, force: true });
  }

  async removeExpired(now = Date.now()): Promise<number> {
    const ids = await readdir(this.root).catch(() => [] as string[]);
    let removed = 0;
    for (const id of ids) {
      const path = join(this.root, id);
      // Judge by clip.json: a Remix writes into the folder, which would refresh the folder's own date.
      const info = await stat(join(path, "clip.json")).catch(() => stat(path).catch(() => undefined));
      if (info && now - info.mtimeMs >= KEEP_MS) {
        await rm(path, { recursive: true, force: true });
        removed++;
      }
    }
    return removed;
  }
}

export function startCleanup(files: ClipFiles): NodeJS.Timeout {
  const run = () =>
    files.removeExpired().then(
      (n) => n > 0 && console.log(`[cleanup] removed audio for ${n} expired clip(s)`),
      (error) => console.error("[cleanup] failed:", error),
    );
  void run();
  const timer = setInterval(run, 10 * 60 * 1000);
  timer.unref();
  return timer;
}
