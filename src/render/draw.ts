import type { SKRSContext2D } from "@napi-rs/canvas";
import type { CaptionLine } from "../clip/captions.js";
import type { Actor } from "./scene.js";

export type Ctx = SKRSContext2D;

export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
export const easeOut = (x: number) => 1 - (1 - clamp(x)) ** 3;
export const lerp = (a: number, b: number, x: number) => a + (b - a) * x;

/** Repeatable "random" number in 0..1, so every frame agrees on where things are. */
export function noise(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

export function drawAvatar(ctx: Ctx, actor: Actor, x: number, y: number, radius: number, level: number): void {
  const cy = y - level * radius * 0.28;
  ctx.save();
  ctx.translate(x, cy);
  ctx.scale(1 + level * 0.06, 1 + level * 0.12);

  ctx.shadowColor = actor.color;
  ctx.shadowBlur = 8 + level * 40;
  ctx.fillStyle = actor.color;
  ctx.beginPath();
  ctx.arc(0, 0, radius + 4 + level * 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.clip();
  if (actor.image) {
    ctx.drawImage(actor.image, -radius, -radius, radius * 2, radius * 2);
  } else {
    ctx.fillStyle = "#23262f";
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    ctx.fillStyle = actor.color;
    ctx.font = `${radius}px ClipDisplay, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText([...actor.name][0]?.toUpperCase() ?? "?", 0, radius * 0.06);
  }
  ctx.restore();
}

/** Centre positions for a group, in one or two rows. */
export function layout(count: number, cx: number, cy: number, width: number, maxRadius: number) {
  const rows = count > 4 ? 2 : 1;
  const perRow = Math.ceil(count / rows);
  const cell = width / perRow;
  const radius = Math.min(maxRadius / (rows === 2 ? 1.5 : 1), cell * 0.38);
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / perRow);
    const inRow = row === rows - 1 ? count - perRow * row : perRow;
    return {
      x: cx + ((i % perRow) - (inRow - 1) / 2) * cell,
      y: cy + (row - (rows - 1) / 2) * radius * 3,
      radius,
    };
  });
}

/** Wrap onto as many lines as `maxLines`, shrinking the text until it fits. */
export function fitText(ctx: Ctx, text: string, family: string, size: number, maxWidth: number, maxLines = 1) {
  for (let px = size; ; px -= 2) {
    ctx.font = `${px}px ${family}`;
    const lines = wrap(ctx, text, maxWidth);
    if (px <= 14 || (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= maxWidth))) {
      return { px, lines: lines.slice(0, maxLines) };
    }
  }
}

function wrap(ctx: Ctx, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  return [...lines, line];
}

export type CaptionLook = {
  family: string;
  size: number;
  maxWidth: number;
  /** Colour of the word being said right now. */
  active: string;
  spoken: string;
  upcoming: string;
  outline: number;
  uppercase?: boolean;
  nameFamily: string;
};

/** Draws lines upwards from `bottom`. Words light up as they are said; the current one pops. */
export function drawCaptions(
  ctx: Ctx,
  lines: { line: CaptionLine; actor: Actor }[],
  t: number,
  x: number,
  bottom: number,
  look: CaptionLook,
): void {
  let baseline = bottom;
  for (const { line, actor } of [...lines].reverse()) {
    const words = line.words.map((w) => ({ ...w, text: look.uppercase ? w.text.toUpperCase() : w.text }));
    const { px } = fitText(ctx, words.map((w) => w.text).join(" "), look.family, look.size, look.maxWidth);
    ctx.font = `${px}px ${look.family}`;
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    const space = px * 0.26;
    const widths = words.map((w) => ctx.measureText(w.text).width);
    let left = x - (widths.reduce((a, b) => a + b, 0) + space * (words.length - 1)) / 2;
    const current = words.findLastIndex((w) => t >= w.start);
    words.forEach((word, i) => {
      const width = widths[i]!;
      const pop = i === current ? 1 + 0.16 * (1 - easeOut((t - word.start) / 0.18)) : 1;
      ctx.save();
      ctx.translate(left + width / 2, baseline - px * 0.35);
      ctx.scale(pop, pop);
      ctx.textAlign = "center";
      if (look.outline > 0) {
        ctx.strokeStyle = "#000";
        ctx.lineWidth = look.outline;
        ctx.strokeText(word.text, 0, px * 0.35);
      }
      ctx.fillStyle = i === current ? look.active : i < current ? look.spoken : look.upcoming;
      ctx.fillText(word.text, 0, px * 0.35);
      ctx.restore();
      left += width + space;
    });

    const nameY = baseline - px * 1.12;
    const name = fitText(ctx, actor.name, look.nameFamily, 24, look.maxWidth * 0.7);
    ctx.font = `${name.px}px ${look.nameFamily}`;
    ctx.textAlign = "center";
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.lineWidth = 6;
    ctx.strokeText(actor.name, x, nameY);
    ctx.fillStyle = actor.color;
    ctx.fillText(actor.name, x, nameY);
    baseline = nameY - 36;
  }
}

export function vignette(ctx: Ctx, size: number, strength: number): void {
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.35, size / 2, size / 2, size * 0.75);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
}
