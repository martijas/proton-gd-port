// Bakes Ultra LDM's sheets: a copy of every atlas sheet and icon page with each
// frame redrawn flat — from its hand-made design when it has one
// (src/render/ultra/designs), as its own flat silhouette when it doesn't, and
// left empty when it is a glow.
//
//   npm run ultra
//
// The frames keep their exact places in the sheet, so the game draws these
// with the same atlas index it uses for the real art. Output goes to
// prebuilt/assets/atlas/ultra/hd/ (Ultra LDM always loads the hd sheets) and
// prebuilt/assets/icons/ultra/, with a
// manifest whose hash the tests compare against the designs, so a design
// change that was never baked fails `npm test`.

import { createCanvas, loadImage } from "canvas";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ultraImage } from "../../src/assets/atlas";
import type { AtlasFrame } from "../../src/assets/atlasTypes";
import { drawDesign, type PathContext } from "../../src/render/ultra/draw";
import { ULTRA_DESIGNS } from "../../src/render/ultra/designs";
import { clearRegion, silhouette } from "../../src/render/ultra/silhouette";
import { STROKE, type Design } from "../../src/render/ultra/style";
import { ultraHash } from "../../src/render/ultra/hash";
import { builtPath } from "../paths";
import { ULTRA_RES } from "../../src/save/schema";
import { animationRests, bakeInputs, BLANK_SHEETS, blankByName, levelFrames, readAtlas, sheetRect } from "./frames";

/**
 * Sheets the hd atlas lists that nothing in the game draws (the death
 * explosion's frames; the death effect is drawn another way). Left empty, so
 * the flat copies cost next to nothing.
 */
const UNUSED_SHEET = /^PlayerExplosion_/;

interface Counts {
  /** Frames no level draws (the interface's art), copied as they are. */
  kept: number;
  designed: number;
  blank: number;
  silhouette: number;
}

async function bakeSheet(
  imagePath: string,
  outPath: string,
  sheetName: string,
  frames: readonly AtlasFrame[],
  pxPerUnit: number,
  reference: (f: AtlasFrame) => AtlasFrame | undefined,
  counts: Counts,
  inLevels: (name: string) => boolean,
): Promise<void> {
  const img = await loadImage(builtPath(`assets/${imagePath}`));
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, img.width, img.height);
  const edge = (STROKE * pxPerUnit) / 4;
  const designed: AtlasFrame[] = [];
  for (const f of frames) {
    const rect = sheetRect(f);
    if (UNUSED_SHEET.test(sheetName)) {
      clearRegion(pixels.data, img.width, rect);
      counts.blank++;
    } else if (!inLevels(f.n)) {
      counts.kept++;
    } else if (BLANK_SHEETS.has(sheetName) || blankByName(f.n)) {
      clearRegion(pixels.data, img.width, rect);
      counts.blank++;
    } else if (designOf(f.n) && reference(f)) {
      clearRegion(pixels.data, img.width, rect);
      designed.push(f);
    } else {
      silhouette(pixels.data, img.width, rect, edge);
      counts.silhouette++;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  for (const f of designed) {
    const ref = reference(f);
    if (!ref) continue;
    const rect = sheetRect(f);
    ctx.save();
    ctx.beginPath();
    ctx.rect(rect.x, rect.y, rect.w, rect.h);
    ctx.clip();
    // A rotated frame is stored turned 90° clockwise: upright (fx, fy) lands
    // at (x + h - fy, y + fx). See atlasTypes.ts.
    if (f.r) {
      ctx.translate(f.x + f.h, f.y);
      ctx.rotate(Math.PI / 2);
    } else ctx.translate(f.x, f.y);
    // A design is drawn in the uhd frame's trimmed region. The two sheets trim
    // a frame separately, so it is placed through the untrimmed box both share:
    // uhd region → uhd box → this sheet's box (scaled) → this sheet's region.
    const kx = (f.sw ?? f.w) / (ref.sw ?? ref.w);
    const ky = (f.sh ?? f.h) / (ref.sh ?? ref.h);
    ctx.translate(-(f.tx ?? 0), -(f.ty ?? 0));
    ctx.scale(kx, ky);
    ctx.translate(ref.tx ?? 0, ref.ty ?? 0);
    drawDesign(ctx as unknown as PathContext, designOf(f.n) ?? [], 1, 1);
    ctx.restore();
    counts.designed++;
  }
  mkdirSync(dirname(builtPath(`assets/${outPath}`)), { recursive: true });
  writeFileSync(builtPath(`assets/${outPath}`), canvas.toBuffer("image/png", { compressionLevel: 9 }));
}

/** Animation frames with no design of their own, and the designed resting frame they borrow from. */
const borrowed = new Map<string, string>();
for (const [frame, rest] of animationRests()) if (!ULTRA_DESIGNS[frame] && ULTRA_DESIGNS[rest]) borrowed.set(frame, rest);

/** A frame's design: its own, or its animation's resting frame's, fitted to its box. */
function designOf(name: string): Design | undefined {
  return ULTRA_DESIGNS[name] ?? (borrowed.has(name) ? ULTRA_DESIGNS[borrowed.get(name) as string] : undefined);
}

async function main(): Promise<void> {
  const uhd = readAtlas("uhd");
  // The uhd frame a design was drawn on: the frame's own, or the resting
  // frame's for a borrowed design (the box mapping then fits it to this one).
  const reference = (f: AtlasFrame) => {
    const at = uhd.frames[borrowed.get(f.n) ?? f.n];
    const ref = at ? uhd.atlases[at[0]]?.frames[at[1]] : undefined;
    return ref;
  };
  // `--only sheets` or `--only icons` bakes just that half.
  const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : null;
  const report: Record<string, Counts> = {};
  const level = levelFrames();
  // Ultra LDM loads one resolution whatever Texture Quality says.
  if (!only || only === "sheets") {
    const res = ULTRA_RES;
    const atlas = readAtlas(res);
    const counts: Counts = { kept: 0, designed: 0, blank: 0, silhouette: 0 };
    for (const a of atlas.atlases) {
      process.stdout.write(`${res} ${a.name}... `);
      await bakeSheet(a.image, ultraImage(a.image), a.name, a.frames, atlas.pxPerUnit, reference, counts, (n) => level.has(n));
      console.log("done");
    }
    report[res] = counts;
  }

  if (!only || only === "icons") {
    // The player's icons: every layer flat, glows left out.
    const icons = JSON.parse(readFileSync(builtPath("assets/icons/icons.json"), "utf8")) as {
      pxPerUnit: number;
      pages: Array<{ image: string; frames: AtlasFrame[] }>;
    };
    const counts: Counts = { kept: 0, designed: 0, blank: 0, silhouette: 0 };
    for (const page of icons.pages) {
      process.stdout.write(`icons ${page.image}... `);
      await bakeSheet(page.image, ultraImage(page.image), "icons", page.frames, icons.pxPerUnit, () => undefined, counts, () => true);
      console.log("done");
    }
    report.icons = counts;
  }

  if (only) {
    // A partial bake leaves the manifest as it was: it vouches for both halves.
    console.log(`baked ${only} only; the manifest is unchanged, so run a full bake before committing.`);
    console.log(JSON.stringify(report));
    return;
  }
  const manifest = { version: 1, hash: ultraHash(ULTRA_DESIGNS), inputs: bakeInputs(), designs: Object.keys(ULTRA_DESIGNS).length, report };
  writeFileSync(builtPath("assets/atlas/ultra/manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify(manifest.report));
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? (e.stack ?? e.message) : e);
  process.exit(1);
});
