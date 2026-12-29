import type { StyleId } from "../../types.js";
import type { Ctx } from "../draw.js";
import type { Frame, Scene } from "../scene.js";
import type { Cue } from "../sfx.js";
import { breakingNews } from "./breakingNews.js";
import { dramaticZoom } from "./dramaticZoom.js";
import { natureDocumentary } from "./natureDocumentary.js";

export type Style = {
  /** Called once per render; returns the function that paints each frame. */
  prepare: (scene: Scene) => (ctx: Ctx, frame: Frame) => void;
  cues: (scene: Scene) => Cue[];
};

export const STYLES: Record<StyleId, Style> = {
  "dramatic-zoom": dramaticZoom,
  "breaking-news": breakingNews,
  "nature-documentary": natureDocumentary,
};
