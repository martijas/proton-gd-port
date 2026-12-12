// Single pictures the menus show one at a time: the Map's promo picture and
// the two closed chests. (The dialog portraits are copied by the ui step.)
//
// They are drawn as loose images (the interface's "image" widget), each its
// own small texture uploaded when a screen first shows it, so they cost the
// packed interface page nothing; that page is full. The promo is a loose PNG
// in the install; the chests are cut out of
// GJ_ShopSheet, a shop sheet the port does not otherwise ship.
//
// [2209 GJPromoPopup::create("mapPromo.png"); RewardsPage::getRewardFrame]

import { createCanvas, loadImage } from "canvas";
import { join } from "node:path";
import type { PicturesFile } from "../../src/assets/miscTypes";
import { PX_PER_UNIT } from "./config";
import { copyIfChanged, ensureDir, fileSize, listFiles, pngSize, writeIfChanged, writeJson } from "./fsx";
import { dict, readPlist, rect, str } from "./plist";
import type { StepContext, StepModule, StepResult } from "./step";

const LOOSE: readonly string[] = ["mapPromo"];

/** Frames cut from a sheet: the small and the big chest, closed. [2209 RewardsPage::getRewardFrame(type, 1)] */
const CUT: readonly { sheet: string; frame: string }[] = [
  { sheet: "GJ_ShopSheet", frame: "chest_01_01_001.png" },
  { sheet: "GJ_ShopSheet", frame: "chest_02_01_001.png" },
  // The fire on the search page's Hyped button. [2209 LevelSearchLayer::init: SearchButton "particle_228_001.png"]
  { sheet: "GJ_ParticleSheet", frame: "particle_228_001.png" },
  // The loading screen's RobTop logo over the title and fmod's mark over cocos2d-x's.
  // [2209 LoadingLayer::init: GJ_LaunchSheet "RobTopLogoBig_001.png", "fmodLogo.png"]
  { sheet: "GJ_LaunchSheet", frame: "RobTopLogoBig_001.png" },
  { sheet: "GJ_LaunchSheet", frame: "fmodLogo.png" },
  // The icon kit's way into the shop. [2209 GJGarageLayer::init: "shopRope_001.png"]
  { sheet: "GJ_GameSheet03", frame: "shopRope_001.png" },
  // The end screen's level leaderboard button. [2209 EndLevelLayer::customSetup: "GJ_levelLeaderboardBtn_001.png"]
  { sheet: "GJ_GameSheet03", frame: "GJ_levelLeaderboardBtn_001.png" },
  // My Levels' New button, its lists toggle and the folder button.
  // [2209 LevelBrowserLayer::init: "GJ_newBtn_001.png", "GJ_viewListsBtn_001.png", "gj_folderBtn_001.png"]
  { sheet: "GJ_GameSheet03", frame: "GJ_newBtn_001.png" },
  { sheet: "GJ_GameSheet03", frame: "GJ_viewListsBtn_001.png" },
  { sheet: "GJ_GameSheet03", frame: "gj_folderBtn_001.png" },
  // The saved levels' select-all toggle. [2209 GJSelectionStrip::init: "threadBtn_selectAll_001.png"]
  { sheet: "GJ_GameSheet04", frame: "threadBtn_selectAll_001.png" },
];

const SUFFIXES = [
  { suffix: "-uhd", px: PX_PER_UNIT.uhd },
  { suffix: "-hd", px: PX_PER_UNIT.hd },
  { suffix: "", px: PX_PER_UNIT.sd },
] as const;

function bestLoose(name: string, present: Set<string>): { file: string; px: number } | null {
  for (const s of SUFFIXES) if (present.has(`${name}${s.suffix}.png`)) return { file: `${name}${s.suffix}.png`, px: s.px };
  return null;
}

function sheetsFor(sheet: string, present: Set<string>): { plist: string; png: string; px: number }[] {
  return SUFFIXES.filter((s) => present.has(`${sheet}${s.suffix}.plist`) && present.has(`${sheet}${s.suffix}.png`)).map((s) => ({
    plist: `${sheet}${s.suffix}.plist`,
    png: `${sheet}${s.suffix}.png`,
    px: s.px,
  }));
}

export const picturesStep: StepModule = {
  name: "pictures",

  inputs(ctx: StepContext): string[] {
    const present = new Set(listFiles(ctx.src, (n) => n.endsWith(".png") || n.endsWith(".plist")));
    const out: string[] = [];
    for (const name of LOOSE) {
      const best = bestLoose(name, present);
      if (best) out.push(join(ctx.src, best.file));
    }
    for (const cut of CUT) {
      const sheet = sheetsFor(cut.sheet, present)[0];
      if (sheet) out.push(join(ctx.src, sheet.plist), join(ctx.src, sheet.png));
    }
    return [...new Set(out)];
  },

  async run(ctx: StepContext): Promise<StepResult> {
    const present = new Set(listFiles(ctx.src, (n) => n.endsWith(".png") || n.endsWith(".plist")));
    const images: PicturesFile["images"] = {};
    const outputs: string[] = [];
    const absent: string[] = [];
    let bytes = 0;
    let written = 0;
    ensureDir(join(ctx.out, "pictures"));

    for (const name of LOOSE) {
      const best = bestLoose(name, present);
      if (!best) {
        absent.push(name);
        continue;
      }
      const rel = `pictures/${name}.png`;
      const src = join(ctx.src, best.file);
      if (ctx.opts.verify) bytes += fileSize(join(ctx.out, rel));
      else {
        const c = copyIfChanged(src, join(ctx.out, rel));
        bytes += c.bytes;
        if (c.copied) written++;
      }
      const size = pngSize(src);
      images[name] = { image: rel, w: size.w, h: size.h, pxPerUnit: best.px };
      outputs.push(rel);
    }

    for (const cut of CUT) {
      const name = cut.frame.replace(/\.png$/, "");
      let done = false;
      for (const sheet of sheetsFor(cut.sheet, present)) {
        const frames = dict(dict(readPlist(join(ctx.src, sheet.plist)), sheet.plist).frames, `${sheet.plist} frames`);
        const entry = frames[cut.frame];
        if (!entry) continue;
        const f = dict(entry, cut.frame);
        const r = rect(str(f.textureRect, "textureRect"));
        const rotated = f.textureRotated === true;
        const canvas = createCanvas(r.w, r.h);
        const g = canvas.getContext("2d");
        const image = await loadImage(join(ctx.src, sheet.png));
        if (!rotated) g.drawImage(image, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
        else {
          // Stored turned 90° clockwise: h across by w down.
          g.translate(0, r.h);
          g.rotate(-Math.PI / 2);
          g.drawImage(image, r.x, r.y, r.h, r.w, 0, 0, r.h, r.w);
        }
        const rel = `pictures/${name}.png`;
        if (ctx.opts.verify) bytes += fileSize(join(ctx.out, rel));
        else {
          const w = writeIfChanged(join(ctx.out, rel), canvas.toBuffer("image/png"));
          bytes += w.bytes;
          if (w.written) written++;
        }
        images[name] = { image: rel, w: r.w, h: r.h, pxPerUnit: sheet.px };
        outputs.push(rel);
        done = true;
        break;
      }
      if (!done) absent.push(cut.frame);
    }

    const file: PicturesFile = { version: 1, images };
    if (ctx.opts.verify) bytes += fileSize(join(ctx.out, "pictures.json"));
    else {
      const w = writeJson(join(ctx.out, "pictures.json"), file, true);
      bytes += w.bytes;
      if (w.written) written++;
    }
    outputs.push("pictures.json");
    if (absent.length > 0) ctx.log.note(`${absent.length} picture(s) are not in this install: ${absent.slice(0, 4).join(", ")}`);
    return { files: written, bytes, skipped: outputs.length - written, summary: `${Object.keys(images).length} pictures`, outputs };
  },
};
