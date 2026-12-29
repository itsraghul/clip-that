import { createCanvas } from "@napi-rs/canvas";
import { clamp, drawAvatar, drawCaptions, fitText, layout, lerp, noise, vignette, type Ctx } from "../draw.js";
import { SANS, SERIF } from "../fonts.js";
import { SIZE } from "../scene.js";
import { forest } from "../sfx.js";
import type { Style } from "./index.js";

const BAR = 64;

export const natureDocumentary: Style = {
  prepare(scene) {
    const wide = SIZE + 80; // room for the slow pan
    const sky = layer(wide, (ctx) => {
      const g = ctx.createLinearGradient(0, 0, 0, SIZE);
      g.addColorStop(0, "#f6c978");
      g.addColorStop(0.45, "#e8a25b");
      g.addColorStop(1, "#5c7a45");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, wide, SIZE);
      const sun = ctx.createRadialGradient(560, 200, 10, 560, 200, 240);
      sun.addColorStop(0, "rgba(255,250,215,1)");
      sun.addColorStop(0.22, "rgba(255,240,180,0.8)");
      sun.addColorStop(1, "rgba(255,230,160,0)");
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, wide, SIZE);
      hills(ctx, wide, 330, 46, 0.008, "#8a9a5b");
      hills(ctx, wide, 390, 38, 0.012, "#5f7d43");
    });
    const trees = layer(wide, (ctx) => {
      for (let i = 0; i < 16; i++) {
        const x = (i / 15) * wide + (noise(i) - 0.5) * 40;
        const height = 120 + noise(i + 40) * 110;
        ctx.fillStyle = "#38562f";
        ctx.fillRect(x - 5, 450 - height * 0.4, 10, height * 0.5);
        for (let k = 0; k < 3; k++) {
          const y = 440 - height * (0.35 + k * 0.25);
          const half = 46 - k * 11;
          ctx.beginPath();
          ctx.moveTo(x - half, y + 42);
          ctx.lineTo(x, y - 30);
          ctx.lineTo(x + half, y + 42);
          ctx.fill();
        }
      }
      hills(ctx, wide, 450, 20, 0.016, "#38562f");
    });
    const grass = layer(wide, (ctx) => {
      for (let i = 0; i < 520; i++) {
        const x = noise(i) * wide;
        const height = 50 + noise(i + 1000) * 95;
        const lean = (noise(i + 2000) - 0.5) * 40;
        ctx.fillStyle = ["#1f3a1c", "#27481f", "#335a27", "#1a3018"][i % 4]!;
        ctx.beginPath();
        ctx.moveTo(x - 5, SIZE);
        ctx.quadraticCurveTo(x, 600 - height * 0.4, x + lean, 600 - height);
        ctx.quadraticCurveTo(x + 6, 600 - height * 0.3, x + 7, SIZE);
        ctx.fill();
      }
      ctx.fillStyle = "#1a3018";
      ctx.fillRect(0, 590, wide, SIZE);
    });
    const spots = layout(scene.actors.length, SIZE / 2, 400, 620, 100);
    const star = scene.actors.reduce((a, b) => (sum(b.levels) > sum(a.levels) ? b : a));
    const subtitle =
      scene.actors.length === 1
        ? `The ${star.name}, observed in its natural habitat`
        : `A wild ${star.name} asserts dominance over the group`;

    return (ctx, { t, lines, level, actor }) => {
      const pan = t / scene.duration;
      ctx.drawImage(sky, lerp(0, -25, pan), 0);
      ctx.drawImage(trees, lerp(0, -50, pan), 0);
      scene.actors.forEach((a, i) => {
        const { x, y, radius } = spots[i]!;
        const sway = Math.sin(t * 1.3 + i * 2) * 5;
        drawAvatar(ctx, a, x + sway, y, radius, level(a));
      });
      ctx.drawImage(grass, lerp(0, -80, pan), 0);

      for (let i = 0; i < 22; i++) {
        const x = (noise(i) * SIZE + t * (8 + noise(i + 5) * 18)) % SIZE;
        const y = 180 + noise(i + 60) * 380 + Math.sin(t * 1.1 + i) * 16;
        ctx.fillStyle = `rgba(255,244,190,${0.25 + 0.35 * Math.abs(Math.sin(t * 1.4 + i * 1.7))})`;
        ctx.beginPath();
        ctx.arc(x, y, 1.5 + noise(i + 90) * 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
      vignette(ctx, SIZE, 0.5);

      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, SIZE, BAR);
      ctx.fillRect(0, SIZE - BAR, SIZE, BAR);

      ctx.save();
      ctx.globalAlpha = clamp(t / 0.8);
      ctx.shadowColor = "rgba(0,0,0,0.75)";
      ctx.shadowBlur = 12;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = "#fffaf0";
      const title = fitText(ctx, scene.title, SERIF, 44, 620, 2);
      ctx.font = `${title.px}px ${SERIF}`;
      title.lines.forEach((line, i) => ctx.fillText(line, SIZE / 2, BAR + title.px * (1.35 + i * 1.15)));
      const under = fitText(ctx, subtitle, SERIF, 22, 620);
      ctx.font = `${under.px}px ${SERIF}`;
      ctx.fillStyle = "rgba(255,250,240,0.9)";
      ctx.fillText(under.lines[0]!, SIZE / 2, BAR + title.px * (1.35 + (title.lines.length - 1) * 1.15) + 36);
      ctx.restore();

      drawCaptions(ctx, lines.map((line) => ({ line, actor: actor(line.speakerId) })), t, SIZE / 2, SIZE - BAR - 22, {
        family: SERIF,
        size: 48,
        maxWidth: 640,
        active: "#ffe9a8",
        spoken: "#ffffff",
        upcoming: "rgba(255,255,255,0.5)",
        outline: 7,
        nameFamily: SANS,
      });
    };
  },

  cues: (scene) => [{ at: 0, sound: forest(scene.duration), volume: 0.5 }],
};

function layer(width: number, paint: (ctx: Ctx) => void) {
  const canvas = createCanvas(width, SIZE);
  paint(canvas.getContext("2d"));
  return canvas;
}

function hills(ctx: Ctx, width: number, y: number, height: number, frequency: number, color: string): void {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, SIZE);
  for (let x = 0; x <= width; x += 8) {
    ctx.lineTo(x, y + Math.sin(x * frequency + y) * height + Math.sin(x * frequency * 2.7) * height * 0.35);
  }
  ctx.lineTo(width, SIZE);
  ctx.fill();
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}
