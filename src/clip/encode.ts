import { spawn } from "node:child_process";

const TIMEOUT_MS = 60_000;

/** Turn a WAV into an MP3. `filter` changes the voices; the limiter stops effects from clipping. */
export async function encodeMp3(input: string, output: string, filter?: string): Promise<void> {
  const effects = filter ? ["-af", `${filter},alimiter=limit=0.9:level=false`] : [];
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", input, ...effects];
  const child = spawn("ffmpeg", [...args, "-ar", "48000", "-c:a", "libmp3lame", "-b:a", "96k", output], {
    stdio: ["ignore", "ignore", "pipe"],
    timeout: TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  let log = "";
  child.stderr.on("data", (chunk: Buffer) => (log = (log + chunk.toString()).slice(-2_000)));
  await new Promise<void>((resolve, reject) => {
    child.once("error", (error) => reject(new Error(`Could not run ffmpeg: ${error.message}`)));
    child.once("close", (code, signal) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${signal ?? code}): ${log.trim()}`)),
    );
  });
}
