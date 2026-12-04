// Ultra LDM: the vector stylesheet, the baked sheets, and the setting.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, openSync, readFileSync, readSync, closeSync } from "node:fs";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectsFile } from "../src/assets/objectTypes";
import { ultraImage } from "../src/assets/atlas";
import { ULTRA_DESIGNS } from "../src/render/ultra/designs";
import { designMisfit, drawDesign, parsePath, type PathContext } from "../src/render/ultra/draw";
import { ultraHash } from "../src/render/ultra/hash";
import { clearRegion, silhouette } from "../src/render/ultra/silhouette";
import { fillColour } from "../src/render/ultra/style";
import { defaultSave, ldmIntensity, lowDetailExtrasOn, sheetRes, ULTRA_RES, ultraLdmOn, type SaveV1 } from "../src/save/schema";
import { migrate } from "../src/save/store";
import { LdmIntensityScreen, SupportScreen } from "../src/ui/screens/settings";
import type { Screen } from "../src/ui/screen";
import { viewportFor } from "../src/ui/viewport";
import type { Widget } from "../src/ui/widgets";
import type { Game } from "../src/game/game";
import { builtPath } from "../tools/paths";
import { bakeInputs, levelFrames } from "../tools/ultra/frames";

const atlas = (res: string) => JSON.parse(readFileSync(builtPath(`assets/atlas/${res}.json`), "utf8")) as AtlasFile;
const uhd = atlas("uhd");

function uhdFrame(name: string) {
  const at = uhd.frames[name];
  return at ? uhd.atlases[at[0]]?.frames[at[1]] : undefined;
}

/** A PNG's width and height from its header. */
function pngSize(path: string): { w: number; h: number } {
  const fd = openSync(path, "r");
  const head = Buffer.alloc(24);
  readSync(fd, head, 0, 24, 0);
  closeSync(fd);
  return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
}

test("every design names a real frame and stays inside it", () => {
  const names = Object.keys(ULTRA_DESIGNS);
  assert.ok(names.length > 0, "there are designs");
  for (const name of names) {
    const f = uhdFrame(name);
    assert.ok(f, `${name} is not in the atlas`);
    const design = ULTRA_DESIGNS[name];
    for (const shape of design) {
      if (shape.t === "path") parsePath(shape.d);
      if ("fill" in shape && shape.fill !== undefined) fillColour(shape.fill);
    }
    const misfit = designMisfit(design, f);
    assert.equal(misfit, null, `${name} ${misfit}`);
  }
});

test("every gameplay object's art has a design (or is left out as a glow)", () => {
  const objects = (JSON.parse(readFileSync(builtPath("assets/objects.json"), "utf8")) as ObjectsFile).objects;
  const gameplay = new Set(["solid", "hazard", "slope", "orb", "pad", "portal", "collectible", "checkpoint"]);
  const missing = new Set<string>();
  for (const record of Object.values(objects)) {
    if (!gameplay.has(record.k)) continue;
    const frames = [record.f, ...(record.ch ?? []).map((c) => c.f)].filter((f): f is string => !!f);
    for (const f of frames) {
      if (f.startsWith("edit_") || /_glow_|glow_\d|_shine_|Shine_/i.test(f) || !uhdFrame(f)) continue;
      if (!ULTRA_DESIGNS[f]) missing.add(f);
    }
  }
  assert.deepEqual([...missing].sort(), []);
});

test("the baked sheets are up to date with the designs and match the real sheets", () => {
  const manifestPath = builtPath("assets/atlas/ultra/manifest.json");
  assert.ok(existsSync(manifestPath), "run npm run ultra");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { hash: string; inputs: string };
  assert.equal(manifest.hash, ultraHash(ULTRA_DESIGNS), "the designs changed since the sheets were baked: run npm run ultra");
  assert.equal(manifest.inputs, bakeInputs(), "the atlases, objects or animations changed since the sheets were baked: run npm run ultra");
  for (const res of [ULTRA_RES]) {
    for (const a of atlas(res).atlases) {
      const path = builtPath(`assets/${ultraImage(a.image)}`);
      assert.ok(existsSync(path), `${path} is missing`);
      assert.deepEqual(pngSize(path), pngSize(builtPath(`assets/${a.image}`)), `${a.image}'s flat copy is not the same size`);
    }
  }
  const icons = JSON.parse(readFileSync(builtPath("assets/icons/icons.json"), "utf8")) as { pages: Array<{ image: string }> };
  for (const page of icons.pages) assert.ok(existsSync(builtPath(`assets/${ultraImage(page.image)}`)), `${page.image}'s flat copy is missing`);
});

test("ultra copies live beside the real art", () => {
  assert.equal(ultraImage("atlas/uhd/GJ_GameSheet.png"), "atlas/ultra/uhd/GJ_GameSheet.png");
  assert.equal(ultraImage("icons/pages/ball-0.png"), "icons/ultra/pages/ball-0.png");
});

test("the silhouette keeps the shape, blackens the body and whitens a band at the edge", () => {
  const W = 12;
  const data = new Uint8ClampedArray(W * W * 4);
  // A 10x10 opaque red square at (1,1).
  for (let y = 1; y <= 10; y++)
    for (let x = 1; x <= 10; x++) {
      const p = (y * W + x) * 4;
      data[p] = 255;
      data[p + 3] = 255;
    }
  silhouette(data, W, { x: 0, y: 0, w: W, h: W }, 2);
  const at = (x: number, y: number) => Array.from(data.slice((y * W + x) * 4, (y * W + x) * 4 + 4));
  assert.deepEqual(at(0, 0), [0, 0, 0, 0], "outside stays clear");
  assert.deepEqual(at(1, 1), [255, 255, 255, 255], "the edge is white");
  assert.deepEqual(at(6, 6), [0, 0, 0, 255], "the middle is black");
  clearRegion(data, W, { x: 0, y: 0, w: W, h: W });
  assert.ok(data.every((v) => v === 0));
});

test("a design draws through the plain path calls, scaled to the sheet", () => {
  const calls: string[] = [];
  const ctx = new Proxy({} as PathContext, {
    get: (_t, key) => (key === "lineWidth" || key === "fillStyle" || key === "strokeStyle" || key === "lineJoin" || key === "lineCap" ? undefined : (...a: unknown[]) => calls.push(`${String(key)}(${a.join(",")})`)),
    set: (_t, key, v) => (calls.push(`${String(key)}=${String(v)}`), true),
  });
  drawDesign(ctx, [{ t: "poly", p: [60, 4, 116, 116, 4, 116] }], 120, 120, 60, 60);
  assert.ok(calls.includes("scale(0.5,0.5)"));
  assert.ok(calls.includes("fillStyle=#000000"), "a closed shape is dark by default");
  assert.ok(calls.includes("strokeStyle=#ffffff"), "the stroke is white");
  assert.throws(() => parsePath("M0 0 A 5 5 0 0 1 10 10"), /can't use/);
  assert.throws(() => fillColour("#fff" as "#fff"), /not a fill/);
});

test("the intensity only counts while Low Detail Mode is on, and Ultra picks its own sheets", () => {
  const s = defaultSave().settings;
  assert.equal(s.ldmIntensity, "light");
  s.ldmIntensity = "ultra";
  assert.equal(ldmIntensity(s), null, "LDM is off");
  assert.equal(ultraLdmOn(s), false);
  assert.equal(sheetRes(s), "uhd", "Texture Quality decides");
  s.particles = false;
  s.shaders = false;
  assert.equal(ultraLdmOn(s), true);
  assert.equal(lowDetailExtrasOn(s), true, "Ultra includes Performance");
  assert.equal(sheetRes(s), ULTRA_RES, "Ultra overrides Texture Quality");
  s.textureQuality = "low";
  assert.equal(sheetRes(s), ULTRA_RES);
  s.ldmIntensity = "performance";
  assert.equal(lowDetailExtrasOn(s), true);
  assert.equal(sheetRes(s), "sd", "Performance leaves the textures to Texture Quality");
  s.ldmIntensity = "light";
  assert.equal(lowDetailExtrasOn(s), false);
  const old = JSON.parse(JSON.stringify(defaultSave())) as Record<string, Record<string, unknown>>;
  delete old.settings.ldmIntensity;
  assert.equal(migrate(old).settings.ldmIntensity, "light");
  old.settings.ldmIntensity = "extreme";
  assert.equal(migrate(old).settings.ldmIntensity, "light", "an unknown one falls back");
});

function texts(widgets: Widget[]): string[] {
  return widgets.flatMap((w) => (w.kind === "text" ? [w.text] : w.kind === "button" && w.label?.text ? [w.label.text] : []));
}

function fakeGame(save: SaveV1, pushed: Screen[]): Game {
  return {
    save: { get: () => save, set: (fn: (s: SaveV1) => void) => fn(save), flush: () => undefined },
    input: { clear: () => undefined },
    stack: { pop: () => void pushed.pop(), push: (s: Screen) => void pushed.push(s) },
    say: () => undefined,
    audio: { setVolumes: () => undefined, setMenuMusic: () => undefined, ui: () => undefined },
    scene: {},
  } as unknown as Game;
}

test("one LDM box; once it is on, the LDM Intensity drop-down offers Light, Performance and Ultra", () => {
  const save: SaveV1 = defaultSave();
  const pushed: Screen[] = [];
  const game = fakeGame(save, pushed);
  const screen = new SupportScreen(game);
  const view = viewportFor(752, 418);
  assert.ok(!texts(screen.build(view)).includes("LDM Intensity"), "hidden while LDM is off");
  screen.onPress("lowDetail");
  pushed.length = 0;
  const page = texts(screen.build(view));
  assert.ok(page.includes("LDM Intensity"));
  assert.ok(page.includes("Light"), "Light is the first choice");
  screen.onPress("ldmIntensity");
  const picker = pushed[pushed.length - 1];
  assert.ok(picker instanceof LdmIntensityScreen);
  const choices = texts(picker.build(view));
  for (const name of ["Light", "Performance", "Ultra"]) assert.ok(choices.includes(name), name);
  picker.onPress("pick:performance");
  assert.equal(save.settings.ldmIntensity, "performance");
  assert.ok(texts(screen.build(view)).includes("Performance"));
  screen.onPress("lowDetail");
  assert.equal(ldmIntensity(save.settings), null);
  assert.equal(save.settings.ldmIntensity, "performance", "the choice is kept for next time");
  assert.ok(!texts(screen.build(view)).includes("LDM Intensity"));
});

test("the frames Ultra redraws include every frame an animation plays and every variant an object picks", () => {
  const level = levelFrames();
  // The coins' spins, every frame, and the ground spike's random variants.
  for (const f of ["secretCoin_01_004.png", "smallCoin_04_001.png", "smallCoin_04_color_001.png"]) assert.ok(level.has(f), f);
  const objects = (JSON.parse(readFileSync(builtPath("assets/objects.json"), "utf8")) as ObjectsFile).objects;
  const variants = Object.values(objects).flatMap((r) => ((r as { rnd?: string[] }).rnd ?? []));
  assert.ok(variants.length > 0, "some object picks between variants");
  for (const f of variants) assert.ok(level.has(f), f);
  // The interface's art is not a level's.
  assert.ok(!level.has("GJ_checkOn_001.png"));
});
