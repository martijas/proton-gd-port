// Ultra LDM design preview: the original frame beside its redraw.
//
//   node --import tsx tools/ultra/preview.ts <designs.ts> [--out <file.png>] [--only a.png,b.png]
//   node --import tsx tools/ultra/preview.ts --info a.png,b.png
//
// For each frame in the design file, one row: the original (uhd, on a
// checkerboard), the design as drawn, the design tinted the way an object's
// colour channel tints it, and the design laid over the original at half
// strength (to check the shapes line up with the art and the hitbox).
// --info prints each frame's region size (the design's coordinate space).

import { createCanvas, loadImage, type Image } from "canvas";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { drawDesign, type PathContext } from "../../src/render/ultra/draw";
import type { DesignSet } from "../../src/render/ultra/style";
import { builtPath } from "../paths";
import { lookup, readAtlas } from "./frames";

const CELL = 220;
const LABEL = 18;
const TINT = [80, 200, 255];

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const atlas = readAtlas("uhd");
  const infoAt = args.indexOf("--info");
  if (infoAt >= 0) {
    for (const name of (args[infoAt + 1] ?? "").split(",").filter(Boolean)) {
      const hit = lookup(atlas, name);
      if (!hit) console.log(`${name}: not in the atlas`);
      else {
        const f = hit.frame;
        console.log(`${name}: region ${f.w}x${f.h} (uhd px) in ${hit.sheet}; untrimmed ${f.sw ?? f.w}x${f.sh ?? f.h}, region at (${f.tx ?? 0},${f.ty ?? 0}) inside it`);
      }
    }
    return;
  }
  const file = args.find((a) => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--out" && args[args.indexOf(a) - 1] !== "--only");
  if (!file) throw new Error("usage: preview.ts <designs.ts> [--out file.png] [--only a.png,b.png]");
  const outAt = args.indexOf("--out");
  const out = outAt >= 0 ? resolve(args[outAt + 1]) : resolve(file.replace(/\.ts$/, ".preview.png"));
  const onlyAt = args.indexOf("--only");
  const only = onlyAt >= 0 ? new Set(args[onlyAt + 1].split(",")) : null;

  const mod = (await import(pathToFileURL(resolve(file)).href)) as { designs?: DesignSet; default?: DesignSet };
  const designs = mod.designs ?? mod.default;
  if (!designs) throw new Error(`${file} exports no \`designs\``);
  const names = Object.keys(designs).filter((n) => !only || only.has(n));

  const sheets = new Map<string, Promise<Image>>();
  const sheetImage = (name: string) => {
    let p = sheets.get(name);
    if (!p) {
      const a = atlas.atlases.find((x) => x.name === name);
      if (!a) throw new Error(`no sheet ${name}`);
      p = loadImage(builtPath(`assets/${a.image}`));
      sheets.set(name, p);
    }
    return p;
  };

  const cols = 4;
  const canvas = createCanvas(cols * CELL, Math.max(1, names.length) * (CELL + LABEL));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1b1b22";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = "13px sans-serif";

  for (let row = 0; row < names.length; row++) {
    const name = names[row];
    const top = row * (CELL + LABEL);
    ctx.fillStyle = "#ddd";
    const hit = lookup(atlas, name);
    if (!hit) {
      ctx.fillStyle = "#f66";
      ctx.fillText(`${name}: NOT IN THE ATLAS`, 6, top + 14);
      continue;
    }
    const f = hit.frame;
    ctx.fillText(`${name}  ${f.w}x${f.h}`, 6, top + 14);
    const scale = Math.min((CELL - 20) / f.w, (CELL - 20) / f.h, 3);
    const dw = f.w * scale;
    const dh = f.h * scale;

    // The original, upright, on a checkerboard.
    const orig = createCanvas(f.w, f.h);
    const octx = orig.getContext("2d");
    const img = await sheetImage(hit.sheet);
    if (f.r) {
      octx.translate(0, f.h);
      octx.rotate(-Math.PI / 2);
      octx.drawImage(img, f.x, f.y, f.h, f.w, 0, 0, f.h, f.w);
      octx.setTransform(1, 0, 0, 1, 0, 0);
    } else octx.drawImage(img, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);

    const design = createCanvas(f.w, f.h);
    const dctx = design.getContext("2d");
    try {
      drawDesign(dctx as unknown as PathContext, designs[name], f.w, f.h);
    } catch (e) {
      ctx.fillStyle = "#f66";
      ctx.fillText(`ERROR: ${(e as Error).message}`, 6, top + LABEL + 14);
      continue;
    }
    const tinted = createCanvas(f.w, f.h);
    const tctx = tinted.getContext("2d");
    tctx.drawImage(design, 0, 0);
    const px = tctx.getImageData(0, 0, f.w, f.h);
    for (let i = 0; i < px.data.length; i += 4) {
      px.data[i] = (px.data[i] * TINT[0]) / 255;
      px.data[i + 1] = (px.data[i + 1] * TINT[1]) / 255;
      px.data[i + 2] = (px.data[i + 2] * TINT[2]) / 255;
    }
    tctx.putImageData(px, 0, 0);

    for (let c = 0; c < cols; c++) {
      const x0 = c * CELL + (CELL - dw) / 2;
      const y0 = top + LABEL + (CELL - dh) / 2;
      if (c === 0) checker(ctx, x0, y0, dw, dh);
      else {
        ctx.fillStyle = c === 2 ? "#283040" : "#3a3a46";
        ctx.fillRect(x0, y0, dw, dh);
      }
      if (c === 0) ctx.drawImage(orig, x0, y0, dw, dh);
      if (c === 1) ctx.drawImage(design, x0, y0, dw, dh);
      if (c === 2) ctx.drawImage(tinted, x0, y0, dw, dh);
      if (c === 3) {
        ctx.drawImage(orig, x0, y0, dw, dh);
        ctx.globalAlpha = 0.55;
        ctx.drawImage(design, x0, y0, dw, dh);
        ctx.globalAlpha = 1;
      }
      // The region's bounds, so clipping at an edge is visible.
      ctx.strokeStyle = "#ff3b8b";
      ctx.lineWidth = 1;
      ctx.strokeRect(x0 - 0.5, y0 - 0.5, dw + 1, dh + 1);
    }
  }
  writeFileSync(out, canvas.toBuffer("image/png"));
  console.log(`${names.length} frames -> ${out}`);
}

function checker(ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>, x: number, y: number, w: number, h: number): void {
  const s = 10;
  for (let j = 0; j < h; j += s)
    for (let i = 0; i < w; i += s) {
      ctx.fillStyle = ((i + j) / s) % 2 ? "#555" : "#777";
      ctx.fillRect(x + i, y + j, Math.min(s, w - i), Math.min(s, h - j));
    }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
