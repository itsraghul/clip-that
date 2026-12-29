import { spawn } from "node:child_process";
import { once } from "node:events";
import { rename, stat } from "node:fs/promises";
import { FPS } from "../clip/audio.js";
import { SIZE } from "./scene.js";

const TIMEOUT_MS = 180_000;
const AUDIO_KBPS = 128;

/** Runs ffmpeg. `feed` writes raw video to it, waiting whenever ffmpeg falls behind. */
async function ffmpeg(args: string[], feed?: (write: (data: Buffer) => Promise<void>) => Promise<void>): Promise<void> {
  const child = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    stdio: [feed ? "pipe" : "ignore", "ignore", "pipe"],
    timeout: TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  let log = "";
  child.stderr!.on("data", (chunk: Buffer) => (log = (log + chunk.toString()).slice(-2_000)));
  const exited = new Promise<void>((resolve, reject) => {
    child.once("error", (error) => reject(new Error(`Could not run ffmpeg: ${error.message}`)));
    child.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${signal ?? code}): ${log.trim()}`)),
    );
  });
  if (feed) {
    const stdin = child.stdin!;
    stdin.on("error", () => {}); // a broken pipe shows up as ffmpeg's exit code
    const feeding = feed(async (data) => {
      if (stdin.destroyed) throw new Error("ffmpeg stopped early");
      if (!stdin.write(data)) await Promise.race([once(stdin, "drain"), exited]);
    }).then(
      () => void stdin.end(),
      (error) => {
        child.kill("SIGKILL");
        throw error;
      },
    );
    // ffmpeg's own error explains more than "stopped early", so report that one first.
    const [exit, fed] = await Promise.allSettled([exited, feeding]);
    if (fed.status === "rejected" && !(fed.reason as Error).message.includes("stopped early")) throw fed.reason;
    if (exit.status === "rejected") throw exit.reason;
  }
  await exited;
}

export async function encodeVideo(
  frames: number,
  draw: (index: number) => Buffer,
  audioFile: string,
  output: string,
): Promise<void> {
  await ffmpeg(
    [
      ...["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${SIZE}x${SIZE}`, "-r", String(FPS), "-i", "pipe:0"],
      ...["-i", audioFile],
      ...["-c:v", "libx264", "-preset", "veryfast", "-crf", "22", "-pix_fmt", "yuv420p"],
      ...["-c:a", "aac", "-b:a", `${AUDIO_KBPS}k`, "-t", (frames / FPS).toFixed(3), "-movflags", "+faststart"],
      output,
    ],
    async (write) => {
      for (let i = 0; i < frames; i++) {
        await write(draw(i));
        // Voice packets for other people's clips keep arriving while this renders.
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  );
}

export async function encodeMp3(input: string, output: string): Promise<void> {
  await ffmpeg(["-i", input, "-c:a", "libmp3lame", "-b:a", "96k", output]);
}

/** Re-encode at a bitrate worked out from the limit, if the file is too big to upload. */
export async function shrinkToFit(file: string, seconds: number, maxBytes: number): Promise<void> {
  for (const share of [0.85, 0.6]) {
    if ((await stat(file)).size <= maxBytes) return;
    const kbps = Math.floor((maxBytes * 8 * share) / seconds / 1000);
    const audio = Math.min(AUDIO_KBPS, Math.max(32, Math.floor(kbps * 0.2)));
    const video = Math.max(60, kbps - audio);
    const smaller = `${file}.small.mp4`;
    await ffmpeg([
      ...["-i", file, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
      ...["-b:v", `${video}k`, "-maxrate", `${video}k`, "-bufsize", `${video}k`],
      ...(video < 500 ? ["-vf", "scale=480:480"] : []),
      ...["-c:a", "aac", "-b:a", `${audio}k`, "-movflags", "+faststart", smaller],
    ]);
    await rename(smaller, file);
  }
  if ((await stat(file)).size > maxBytes) throw new Error("Couldn't make the video small enough to upload");
}
