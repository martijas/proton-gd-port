// Shared by the Ultra LDM bake and preview: reading the committed atlases.

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { objectAnimationFor } from "../../src/render/anim";
import type { AtlasFile, AtlasFrame } from "../../src/assets/atlasTypes";
import { builtPath } from "../paths";

export type Res = "sd" | "hd" | "uhd";

export function readAtlas(res: Res): AtlasFile {
  return JSON.parse(readFileSync(builtPath(`assets/atlas/${res}.json`), "utf8")) as AtlasFile;
}

/** The region a frame covers in its sheet, in px, turned as it is stored. */
export function sheetRect(f: AtlasFrame): { x: number; y: number; w: number; h: number } {
  return f.r ? { x: f.x, y: f.y, w: f.h, h: f.w } : { x: f.x, y: f.y, w: f.w, h: f.h };
}

/** Sheets whose every frame is a glow: Ultra LDM draws none of them. */
export const BLANK_SHEETS = new Set(["GJ_GameSheetGlow"]);

/** Frames left out by name: glows and shines wherever they live. */
export function blankByName(name: string): boolean {
  return /_glow_|glow_\d|_shine_|Shine_/i.test(name);
}

export function lookup(atlas: AtlasFile, name: string): { sheet: string; frame: AtlasFrame } | undefined {
  const at = atlas.frames[name];
  if (!at) return undefined;
  const a = atlas.atlases[at[0]];
  const f = a?.frames[at[1]];
  return a && f ? { sheet: a.name, frame: f } : undefined;
}

/**
 * Every frame a level can draw: any image an object's record names (its
 * sprites, children, glows, and the variants it picks between), every frame
 * its animation plays — asked of the renderer's own animation code, so the
 * two cannot disagree — and the parts of the skeletal hazards. Ultra LDM
 * redraws only these. The same sheets also carry the interface's buttons,
 * checkboxes and logos, which the menus draw off the same texture units, so
 * everything else is copied into the flat sheets untouched and the menus keep
 * their real art.
 */
export function levelFrames(): Set<string> {
  return levelFrameData().frames;
}

/**
 * Each animation frame, and the resting frame its animation starts from — so
 * a frame with no design of its own can be drawn with its resting frame's,
 * and an animated object never flickers between a design and a silhouette.
 */
export function animationRests(): Map<string, string> {
  return levelFrameData().rests;
}

let cached: { frames: Set<string>; rests: Map<string, string> } | null = null;

function levelFrameData(): { frames: Set<string>; rests: Map<string, string> } {
  if (cached) return cached;
  const out = new Set<string>();
  const rests = new Map<string, string>();
  const atlas = readAtlas("uhd");
  const exists = (name: string) => name in atlas.frames;
  const pngs = (v: unknown, into: string[]): string[] => {
    if (typeof v === "string") {
      if (v.endsWith(".png")) into.push(v);
    } else if (Array.isArray(v)) for (const x of v) pngs(x, into);
    else if (v && typeof v === "object") for (const x of Object.values(v)) pngs(x, into);
    return into;
  };
  const objects = (JSON.parse(readFileSync(builtPath("assets/objects.json"), "utf8")) as { objects: Record<string, unknown> }).objects;
  for (const [id, record] of Object.entries(objects)) {
    const named = pngs(record, []);
    for (const f of named) out.add(f);
    const animation = objectAnimationFor(Number(id), exists);
    if (!animation) continue;
    for (const f of named) {
      for (const detail of [false, true]) {
        for (const frame of animation.framesFor(f, detail) ?? []) {
          out.add(frame.f);
          if (frame.f !== f && !rests.has(frame.f)) rests.set(frame.f, f);
        }
      }
    }
  }
  for (const file of readdirSync(builtPath("assets/anims"))) {
    // The shop keepers stand in the shops, not in levels.
    if (!file.endsWith(".json") || file.startsWith("GJShopKeeper")) continue;
    for (const f of pngs(JSON.parse(readFileSync(builtPath(`assets/anims/${file}`), "utf8")), [])) out.add(f);
  }
  cached = { frames: out, rests };
  return cached;
}

/**
 * A fingerprint of every input the bake reads besides the designs: the
 * atlases, the icon pages' index, the object records, the skeletal hazards
 * and the animation table. Stored with the sheets; the tests compare it, so
 * re-packed art or changed objects without a fresh bake fail.
 */
export function bakeInputs(): string {
  const files = [
    "assets/atlas/uhd.json",
    "assets/atlas/hd.json",
    "assets/icons/icons.json",
    "assets/objects.json",
    ...readdirSync(builtPath("assets/anims"))
      .filter((f) => f.endsWith(".json"))
      .sort()
      .map((f) => `assets/anims/${f}`),
  ];
  const hash = createHash("sha256");
  for (const f of files) hash.update(f).update(readFileSync(builtPath(f)));
  hash.update(readFileSync(new URL("../../src/assets/gameAnimations.ts", import.meta.url)));
  hash.update(readFileSync(new URL("../../src/render/anim.ts", import.meta.url)));
  return hash.digest("hex").slice(0, 16);
}
