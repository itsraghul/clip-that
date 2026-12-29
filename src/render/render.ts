import { createCanvas } from "@napi-rs/canvas";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { wav } from "../clip/audio.js";
import type { ClipData, StyleId } from "../types.js";
import { encodeVideo, shrinkToFit } from "./ffmpeg.js";
import { registerFonts } from "./fonts.js";
import { buildScene, frameAt, SIZE } from "./scene.js";
import { mixCues } from "./sfx.js";
import { STYLES } from "./styles/index.js";

/** Turn saved audio and transcript into an MP4 inside `dir`, and return its path. */
export async function renderClip(input: {
  data: ClipData;
  mix: Int16Array;
  style: StyleId;
  dir: string;
  maxBytes: number;
}): Promise<string> {
  registerFonts();
  const style = STYLES[input.style];
  const scene = await buildScene(input.data, input.dir);
  const soundtrack = join(input.dir, `soundtrack-${input.style}.wav`);
  const output = join(input.dir, `${input.style}.mp4`);
  await writeFile(soundtrack, wav(mixCues(input.mix, style.cues(scene))));
  try {
    const canvas = createCanvas(SIZE, SIZE);
    const ctx = canvas.getContext("2d");
    const paint = style.prepare(scene);
    await encodeVideo(
      scene.frames,
      (index) => {
        ctx.save();
        paint(ctx, frameAt(scene, index));
        ctx.restore();
        return Buffer.from(canvas.data()); // copied, because the canvas is reused for the next frame
      },
      soundtrack,
      output,
    );
    await shrinkToFit(output, input.data.duration, input.maxBytes);
    return output;
  } finally {
    await rm(soundtrack, { force: true });
  }
}
