import { loadImage, type Image } from "@napi-rs/canvas";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { FPS } from "../clip/audio.js";
import { captionLines, linesAt, type CaptionLine } from "../clip/captions.js";
import type { ClipData } from "../types.js";

export const SIZE = 720;
const COLORS = ["#ffd23f", "#3bceac", "#ff6b6b", "#6fa8ff", "#c792ea", "#ff9f43", "#7bed9f", "#ff7eb6"];

export type Actor = {
  id: string;
  name: string;
  color: string;
  image?: Image;
  /** Smoothed loudness per frame, scaled so this speaker's loudest moment is 1. */
  levels: number[];
};

/** A clip with everything the styles need worked out up front. */
export type Scene = {
  title: string;
  duration: number;
  frames: number;
  actors: Actor[];
  lines: CaptionLine[];
  /** Times of the loudest outbursts, for zooms and booms. */
  peaks: number[];
};

/** What is happening on one frame. */
export type Frame = {
  scene: Scene;
  t: number;
  index: number;
  lines: CaptionLine[];
  actor: (id: string) => Actor;
  level: (actor: Actor) => number;
};

export async function buildScene(data: ClipData, dir: string): Promise<Scene> {
  const frames = Math.max(1, Math.round(data.duration * FPS));
  const actors = await Promise.all(
    data.speakers.map(async (s, i): Promise<Actor> => {
      const image = s.avatarFile
        ? await readFile(join(dir, s.avatarFile)).then(loadImage).catch(() => undefined)
        : undefined;
      return { id: s.id, name: s.name, color: COLORS[i % COLORS.length]!, image, levels: smooth(s.envelope, frames) };
    }),
  );
  const total = Array.from({ length: frames }, (_, f) => data.speakers.reduce((sum, s) => sum + (s.envelope[f] ?? 0), 0));
  return {
    title: data.title,
    duration: data.duration,
    frames,
    actors,
    lines: captionLines(data.words),
    peaks: findPeaks(total),
  };
}

export function frameAt(scene: Scene, index: number): Frame {
  const t = index / FPS;
  return {
    scene,
    t,
    index,
    lines: linesAt(scene.lines, t),
    actor: (id) => scene.actors.find((a) => a.id === id) ?? scene.actors[0]!,
    level: (actor) => actor.levels[index] ?? 0,
  };
}

/** Fast attack, slow release, so avatars pop on each syllable and settle gently. */
function smooth(envelope: number[], frames: number): number[] {
  const loudest = Math.max(0.02, ...envelope);
  let level = 0;
  return Array.from({ length: frames }, (_, f) => {
    const target = Math.min(1, (envelope[f] ?? 0) / loudest) ** 0.7;
    level += (target - level) * (target > level ? 0.6 : 0.18);
    return level;
  });
}

/** Up to three loud moments, at least 2.5 seconds apart, in time order. */
export function findPeaks(levels: number[]): number[] {
  const window = Math.round(FPS * 0.3);
  const scored = levels.map((_, f) => {
    const chunk = levels.slice(f, f + window);
    return { t: f / FPS, score: chunk.reduce((a, b) => a + b, 0) / chunk.length };
  });
  const max = Math.max(...scored.map((s) => s.score));
  const peaks: number[] = [];
  for (const { t, score } of scored.sort((a, b) => b.score - a.score)) {
    if (peaks.length === 3 || score < max * 0.6 || score === 0) break;
    if (peaks.every((p) => Math.abs(p - t) >= 2.5)) peaks.push(t);
  }
  return peaks.sort((a, b) => a - b);
}
