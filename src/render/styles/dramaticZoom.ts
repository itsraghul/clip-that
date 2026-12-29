import { clamp, drawAvatar, drawCaptions, easeOut, fitText, layout, lerp, noise, vignette } from "../draw.js";
import { DISPLAY, SANS } from "../fonts.js";
import { SIZE } from "../scene.js";
import { boom, riser } from "../sfx.js";
import type { Style } from "./index.js";

/** How long a punch-in holds before the camera eases back out. */
const HOLD = 1.3;

export const dramaticZoom: Style = {
  prepare(scene) {
    const spots = layout(scene.actors.length, SIZE / 2, 340, 640, 125);
    const focus = { x: SIZE / 2, y: 340 };

    return (ctx, { t, index, lines, level, actor }) => {
      const levels = scene.actors.map(level);
      const loudest = levels.indexOf(Math.max(...levels));
      const punch = scene.peaks.reduce((max, p) => {
        const since = t - p;
        if (since < 0) return max;
        return Math.max(max, easeOut(since / 0.12) * (1 - easeOut((since - HOLD) / 0.5)));
      }, 0);
      const impact = scene.peaks.reduce((max, p) => (t >= p ? Math.max(max, Math.exp(-(t - p) * 9)) : max), 0);

      // The camera glides to whoever is loudest and punches in on the big moments.
      const target = spots[loudest]!;
      const pull = 0.06 + punch * 0.12;
      focus.x += (target.x - focus.x) * pull;
      focus.y += (target.y - focus.y) * pull;
      const zoom = lerp(1, 1.14, t / scene.duration) + punch * 0.55;
      const shake = impact * 16;

      ctx.fillStyle = "#0b0b12";
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.save();
      ctx.translate(SIZE / 2 + (noise(index) - 0.5) * shake, 340 + (noise(index + 99) - 0.5) * shake);
      ctx.scale(zoom, zoom);
      const follow = clamp(zoom - 1) * 1.4;
      ctx.translate(-lerp(SIZE / 2, focus.x, clamp(follow)), -lerp(340, focus.y, clamp(follow)));

      const glow = ctx.createRadialGradient(target.x, target.y, 20, target.x, target.y, 620);
      glow.addColorStop(0, scene.actors[loudest]!.color);
      glow.addColorStop(0.45, "#3a1230");
      glow.addColorStop(1, "#0b0b12");
      ctx.globalAlpha = 0.55 + punch * 0.35;
      ctx.fillStyle = glow;
      ctx.fillRect(-SIZE, -SIZE, SIZE * 3, SIZE * 3);
      ctx.globalAlpha = 1;

      ctx.save();
      ctx.translate(focus.x, focus.y);
      ctx.fillStyle = `rgba(255,255,255,${0.04 + punch * 0.13})`;
      for (let i = 0; i < 44; i++) {
        const seed = i + Math.floor(index / 3) * 44;
        const angle = (i / 44) * Math.PI * 2 + noise(seed) * 0.1;
        const inner = 230 + noise(seed + 7) * 120;
        const half = 0.006 + noise(seed + 13) * 0.014;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
        ctx.lineTo(Math.cos(angle - half) * 1100, Math.sin(angle - half) * 1100);
        ctx.lineTo(Math.cos(angle + half) * 1100, Math.sin(angle + half) * 1100);
        ctx.fill();
      }
      ctx.restore();

      scene.actors.forEach((a, i) => drawAvatar(ctx, a, spots[i]!.x, spots[i]!.y, spots[i]!.radius, levels[i]!));
      ctx.restore();

      vignette(ctx, SIZE, 0.55 + punch * 0.3);
      if (impact > 0.05) {
        ctx.fillStyle = `rgba(255,255,255,${impact * 0.45})`;
        ctx.fillRect(0, 0, SIZE, SIZE);
      }

      const title = fitText(ctx, scene.title.toUpperCase(), DISPLAY, 50, 640, 2);
      ctx.font = `${title.px}px ${DISPLAY}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#000";
      ctx.lineWidth = 10;
      ctx.fillStyle = "#fff";
      title.lines.forEach((line, i) => {
        const y = 40 + title.px * (0.75 + i * 1.18);
        ctx.strokeText(line, SIZE / 2, y);
        ctx.fillText(line, SIZE / 2, y);
      });

      drawCaptions(ctx, lines.map((line) => ({ line, actor: actor(line.speakerId) })), t, SIZE / 2, 672, {
        family: DISPLAY,
        size: 66,
        maxWidth: 650,
        active: "#ffe600",
        spoken: "#ffffff",
        upcoming: "rgba(255,255,255,0.45)",
        outline: 12,
        uppercase: true,
        nameFamily: SANS,
      });
    };
  },

  cues(scene) {
    return scene.peaks.flatMap((at) => [
      { at: at - 0.8, sound: riser(), volume: 0.35 },
      { at, sound: boom(), volume: 0.55 },
    ]);
  },
};
