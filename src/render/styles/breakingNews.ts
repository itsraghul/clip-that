import { createCanvas } from "@napi-rs/canvas";
import { drawAvatar, drawCaptions, easeOut, fitText, noise } from "../draw.js";
import { DISPLAY, SANS } from "../fonts.js";
import { SIZE } from "../scene.js";
import { newsSting } from "../sfx.js";
import type { Style } from "./index.js";

const TICKER = [
  "EXPERTS SAY THIS WAS AVOIDABLE",
  "WITNESSES CONFIRM: IT WAS LOUD",
  "SOURCES CLOSE TO THE MICROPHONE DECLINE TO COMMENT",
  "MUTE BUTTON REMAINS UNUSED",
  "VIEWERS ADVISED TO CLIP THAT",
];

export const breakingNews: Style = {
  prepare(scene) {
    const background = createCanvas(SIZE, SIZE);
    const bg = background.getContext("2d");
    const sky = bg.createLinearGradient(0, 0, 0, SIZE);
    sky.addColorStop(0, "#0a1f4d");
    sky.addColorStop(1, "#04091c");
    bg.fillStyle = sky;
    bg.fillRect(0, 0, SIZE, SIZE);
    bg.strokeStyle = "rgba(120,170,255,0.10)";
    bg.lineWidth = 2;
    for (let i = 1; i < 6; i++) {
      bg.beginPath();
      bg.ellipse(SIZE / 2, 270, i * 75, 300, 0, 0, Math.PI * 2);
      bg.stroke();
      bg.beginPath();
      bg.moveTo(0, i * 95 - 20);
      bg.lineTo(SIZE, i * 95 - 20);
      bg.stroke();
    }

    // One camera feed per person, laid out like a split-screen interview.
    const count = scene.actors.length;
    const columns = count <= 3 ? count : Math.ceil(count / 2);
    const rows = Math.ceil(count / columns);
    const area = { x: 24, y: 84, w: SIZE - 48, h: 300 };
    const gap = 12;
    const w = (area.w - gap * (columns - 1)) / columns;
    const h = (area.h - gap * (rows - 1)) / rows;
    const ticker = `${TICKER.join("   •   ")}   •   `;

    return (ctx, { t, index, lines, level, actor }) => {
      ctx.drawImage(background, 0, 0);
      ctx.fillStyle = "rgba(90,150,255,0.10)";
      for (let i = 0; i < 4; i++) {
        const x = ((t * 60 + i * 260) % (SIZE + 300)) - 200;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 70, 0);
        ctx.lineTo(x - 90, SIZE);
        ctx.lineTo(x - 160, SIZE);
        ctx.fill();
      }

      scene.actors.forEach((a, i) => {
        const row = Math.floor(i / columns);
        const inRow = row === rows - 1 ? count - columns * row : columns;
        const x = area.x + (area.w - inRow * w - (inRow - 1) * gap) / 2 + (i % columns) * (w + gap);
        const y = area.y + row * (h + gap);
        const loud = level(a);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
        const feed = ctx.createLinearGradient(x, y, x + w, y + h);
        feed.addColorStop(0, "#27406f");
        feed.addColorStop(1, "#101b38");
        ctx.fillStyle = feed;
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = "rgba(255,255,255,0.05)";
        for (let n = 0; n < 5; n++) ctx.fillRect(x, y + noise(index + n * 31 + i) * h, w, 2);
        const radius = Math.min(w * 0.34, h * 0.3);
        drawAvatar(ctx, a, x + w / 2, y + h / 2 - 6, radius, loud);
        ctx.fillStyle = "rgba(3,8,26,0.85)";
        ctx.fillRect(x, y + h - 36, w, 36);
        const name = fitText(ctx, a.name, SANS, 20, w - 24);
        ctx.font = `${name.px}px ${SANS}`;
        ctx.fillStyle = "#fff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(name.lines[0]!, x + w / 2, y + h - 17);
        ctx.restore();
        ctx.strokeStyle = loud > 0.25 ? "#ff2d2d" : "rgba(255,255,255,0.55)";
        ctx.lineWidth = loud > 0.25 ? 5 : 2;
        ctx.strokeRect(x, y, w, h);
      });

      // LIVE badge
      ctx.fillStyle = "#d40f0f";
      ctx.fillRect(24, 24, 108, 42);
      ctx.fillStyle = Math.floor(t * 2) % 2 === 0 ? "#fff" : "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.arc(46, 45, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `26px ${DISPLAY}`;
      ctx.fillStyle = "#fff";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("LIVE", 64, 46);
      ctx.font = `18px ${SANS}`;
      ctx.textAlign = "right";
      ctx.fillStyle = "rgba(255,255,255,0.8)";
      ctx.fillText("VOICE CHAT NEWS NETWORK", SIZE - 24, 46);

      drawCaptions(ctx, lines.map((line) => ({ line, actor: actor(line.speakerId) })).slice(-1), t, SIZE / 2, 498, {
        family: DISPLAY,
        size: 52,
        maxWidth: 660,
        active: "#ffe600",
        spoken: "#ffffff",
        upcoming: "rgba(255,255,255,0.45)",
        outline: 10,
        nameFamily: SANS,
      });

      // Headline slides in from the left.
      const slide = (1 - easeOut(t / 0.45)) * -SIZE;
      ctx.save();
      ctx.translate(slide, 0);
      ctx.fillStyle = "#d40f0f";
      ctx.fillRect(0, 530, 250, 42);
      ctx.fillStyle = "#fff";
      ctx.font = `28px ${DISPLAY}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText("BREAKING NEWS", 24, 552);
      ctx.fillStyle = "#f6f6f6";
      ctx.fillRect(0, 572, SIZE, 100);
      const title = fitText(ctx, scene.title.toUpperCase(), DISPLAY, 54, SIZE - 48, 2);
      const size = title.lines.length === 2 ? Math.min(title.px, 36) : title.px;
      ctx.font = `${size}px ${DISPLAY}`;
      ctx.fillStyle = "#0a1430";
      title.lines.forEach((line, i) => {
        ctx.fillText(line, 24, 624 + (i - (title.lines.length - 1) / 2) * size * 1.2);
      });
      ctx.restore();

      ctx.fillStyle = "#ffcc00";
      ctx.fillRect(0, 672, SIZE, 48);
      ctx.font = `20px ${SANS}`;
      ctx.fillStyle = "#111";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const tickerWidth = ctx.measureText(ticker).width;
      for (let x = -((t * 130) % tickerWidth); x < SIZE; x += tickerWidth) ctx.fillText(ticker, x, 697);
    };
  },

  cues: () => [{ at: 0, sound: newsSting(), volume: 0.4 }],
};
