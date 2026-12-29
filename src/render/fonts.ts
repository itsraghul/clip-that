import { GlobalFonts } from "@napi-rs/canvas";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const FILES = [
  ["@fontsource/anton/files/anton-latin-400-normal.woff2", "ClipDisplay"],
  ["@fontsource/inter/files/inter-latin-700-normal.woff2", "ClipSans"],
  ["@fontsource/lora/files/lora-latin-600-italic.woff2", "ClipSerif"],
] as const;

// Names and captions can be in any script. The Docker image installs Noto; macOS has its own.
const FALLBACK =
  '"Noto Sans", "Noto Sans Tamil", "Noto Sans Devanagari", "Noto Sans Telugu", "Noto Sans Malayalam", ' +
  '"Noto Sans Kannada", "Noto Sans Arabic", "Noto Sans CJK JP", "Noto Color Emoji", "Apple Color Emoji", sans-serif';

export const DISPLAY = `ClipDisplay, ${FALLBACK}`;
export const SANS = `ClipSans, ${FALLBACK}`;
export const SERIF = `ClipSerif, ${FALLBACK}`;

let registered = false;
export function registerFonts(): void {
  if (registered) return;
  for (const [file, family] of FILES) {
    if (!GlobalFonts.registerFromPath(require.resolve(file), family)) throw new Error(`Could not load font ${file}`);
  }
  registered = true;
}
