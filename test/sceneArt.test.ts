// What the scene puts on the GPU and when it takes it off again: scenery
// uploaded from an image decoded for the upload alone and let go after it,
// a background's mean taken while that image is in hand, the art a level
// brought in released when it is left, and the small rules the scene draws
// by (which sheets have a unit, which icon pages stay, when an additive
// black sprite and a blended background are work for nothing).

import { test } from "node:test";
import assert from "node:assert/strict";
import { Scene, backdropCovers, bandIsPartial, blackAdditiveIdle, pagesToKeep, sheetCount } from "../src/render/scene";
import { SceneryRenderer } from "../src/render/scenery";
import { SHEET_BACKGROUND } from "../src/engine/gl/spriteBatch";
import type { Scenery } from "../src/assets/scenery";
import type { SceneryImage } from "../src/assets/miscTypes";
import type { LevelHeader } from "../src/level/types";
import type { GlContext } from "../src/engine/gl/context";

/** Stands in for the browser's ImageBitmap, which releaseSource closes. */
class FakeBitmap {
  closed = false;
  constructor(readonly path: string) {}
  close(): void {
    this.closed = true;
  }
}

/** A context that makes textures, counts the uploads and remembers what was deleted. */
function fakeGl(): { gl: WebGL2RenderingContext; made: object[]; deleted: object[]; uploads: FakeBitmap[] } {
  const made: object[] = [];
  const deleted: object[] = [];
  const uploads: FakeBitmap[] = [];
  const own: Record<string, unknown> = {
    createTexture: () => {
      const texture = { id: made.length };
      made.push(texture);
      return texture;
    },
    deleteTexture: (texture: object) => void deleted.push(texture),
    texImage2D: (...args: unknown[]) => {
      const source = args[args.length - 1] as FakeBitmap;
      // The upload reads the image: it must not have been let go yet.
      assert.equal(source.closed, false, "uploaded after it was released");
      uploads.push(source);
    },
  };
  const gl = new Proxy(own, { get: (target, key: string) => target[key] ?? (/^[A-Z_0-9]+$/.test(key) ? 0 : () => undefined) });
  return { gl: gl as unknown as WebGL2RenderingContext, made, deleted, uploads };
}

function entry(name: string, opaque?: boolean): SceneryImage {
  return { image: `scenery/${name}.png`, w: 2048, h: 2048, ...(opaque ? { opaque } : {}) };
}

/** Scenery with three backgrounds (the third not marked opaque) and one ground. */
function fakeScenery(decode?: (e: SceneryImage) => Promise<FakeBitmap>): { scenery: Scenery; decoded: FakeBitmap[] } {
  const decoded: FakeBitmap[] = [];
  const backgrounds: Record<number, SceneryImage> = { 1: entry("bg_01", true), 2: entry("bg_02", true), 3: entry("bg_03") };
  const scenery = {
    pxPerUnit: 4,
    background: (id: number) => backgrounds[id],
    ground: () => ({ base: entry("ground_01"), detail: entry("ground_01_2") }),
    foreground: () => undefined,
    bitmap: async (e: SceneryImage) => {
      const bitmap = decode ? await decode(e) : new FakeBitmap(e.image);
      decoded.push(bitmap);
      return bitmap;
    },
  };
  return { scenery: scenery as unknown as Scenery, decoded };
}

const header = (background: number): LevelHeader => ({ background, ground: 1 }) as unknown as LevelHeader;

/** Runs `body` with the browser's ImageBitmap and OffscreenCanvas stood in for. */
async function withBrowser(body: (drawn: FakeBitmap[]) => Promise<void>): Promise<void> {
  const g = globalThis as Record<string, unknown>;
  const before = { ImageBitmap: g.ImageBitmap, OffscreenCanvas: g.OffscreenCanvas };
  const drawn: FakeBitmap[] = [];
  g.ImageBitmap = FakeBitmap;
  g.OffscreenCanvas = class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      const size = this.width * this.height;
      return {
        drawImage: (image: FakeBitmap) => {
          assert.equal(image.closed, false, "measured after it was released");
          drawn.push(image);
        },
        // bg_01 reads as mid grey, anything else as white.
        getImageData: () => ({ data: new Uint8ClampedArray(size * 4).fill(drawn[drawn.length - 1]!.path.includes("bg_01") ? 51 : 255).map((v, i) => (i % 4 === 3 ? 255 : v)) }),
      };
    }
  };
  try {
    await body(drawn);
  } finally {
    g.ImageBitmap = before.ImageBitmap;
    g.OffscreenCanvas = before.OffscreenCanvas;
  }
}

test("only the sheets with a unit of their own are uploaded", () => {
  assert.equal(SHEET_BACKGROUND, 8);
  // uhd and sd list the eight; hd goes on with the death effect's nineteen.
  assert.equal(sheetCount(8), 8);
  assert.equal(sheetCount(27), 8);
  assert.equal(sheetCount(3), 3);
  assert.equal(sheetCount(0), 0);
});

test("the icon pages that stay when a level is left: on a unit, a menu's, the player's own", () => {
  assert.deepEqual([...pagesToKeep([4, 9], [9, 2], [0])].sort((a, b) => a - b), [0, 2, 4, 9]);
  assert.deepEqual([...pagesToKeep([], [], [])], []);
  assert.equal(pagesToKeep(new Map([[7, 11]]).keys(), [], [7]).size, 1);
});

test("a black additive sprite is left out except in a frame with a partial band", () => {
  // No screen effect: nothing reads the sprites' alpha.
  assert.equal(blackAdditiveIdle(null), true);
  // A band that holds the background (layers from 1 or below) is opaque.
  assert.equal(bandIsPartial({ layerMin: 1 }), false);
  assert.equal(blackAdditiveIdle({ layerMin: 1 }), true);
  assert.equal(blackAdditiveIdle({ layerMin: -3 }), true);
  // One that starts above it is laid over by its alpha, which the sprite adds to.
  assert.equal(bandIsPartial({ layerMin: 2 }), true);
  assert.equal(blackAdditiveIdle({ layerMin: 2 }), false);
  assert.equal(blackAdditiveIdle({ layerMin: 9 }), false);
  // A layer that is no number is no claim to hold the background.
  assert.equal(blackAdditiveIdle({ layerMin: Number.NaN }), false);
});

test("the background is drawn as covering only when art, tint and target all allow it", () => {
  assert.equal(backdropCovers(true, 255, false), true);
  assert.equal(backdropCovers(false, 255, false), false);
  assert.equal(backdropCovers(true, 254, false), false);
  assert.equal(backdropCovers(true, 0, false), false);
  assert.equal(backdropCovers(true, 255, true), false);
});

test("scenery is uploaded from an image decoded for the upload and let go after it", async () => {
  await withBrowser(async () => {
    const { gl, made, uploads } = fakeGl();
    const { scenery, decoded } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    const textures = await renderer.setLevel(scenery, header(1));
    assert.deepEqual(decoded.map((b) => b.path), ["scenery/bg_01.png", "scenery/ground_01.png", "scenery/ground_01_2.png"]);
    assert.deepEqual(uploads, decoded);
    assert.ok(decoded.every((b) => b.closed), "a decoded image was kept");
    assert.deepEqual(textures.slice(SHEET_BACKGROUND), made);
    // The same art again, by the level or by a trigger: nothing is decoded.
    await renderer.setLevel(scenery, header(1));
    await renderer.setBackground(scenery, 1);
    assert.equal(decoded.length, 3);
  });
});

test("two requests for one image still loading share the one upload", async () => {
  await withBrowser(async () => {
    const { gl, made } = fakeGl();
    const { scenery, decoded } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    const [a, b] = await Promise.all([renderer.setBackground(scenery, 2), renderer.setBackground(scenery, 2)]);
    assert.equal(decoded.length, 1);
    assert.equal(made.length, 1);
    assert.equal(a, b);
  });
});

test("an image that would not load is asked for afresh, and one that would not upload too", async () => {
  await withBrowser(async () => {
    const { gl } = fakeGl();
    let fail = true;
    const { scenery, decoded } = fakeScenery(async (e) => {
      if (fail) throw new Error(`${e.image} could not be loaded`);
      return new FakeBitmap(e.image);
    });
    const renderer = new SceneryRenderer(gl);
    await assert.rejects(renderer.setBackground(scenery, 1), /bg_01/);
    fail = false;
    assert.ok(await renderer.setBackground(scenery, 1));
    assert.equal(decoded.length, 1);

    // A context that makes no texture: the image is still let go.
    const broken = fakeGl();
    (broken.gl as unknown as { createTexture: () => null }).createTexture = () => null;
    const second = fakeScenery();
    const other = new SceneryRenderer(broken.gl);
    await assert.rejects(other.setBackground(second.scenery, 1), /texture/);
    await assert.rejects(other.setBackground(second.scenery, 1), /texture/);
    assert.equal(second.decoded.length, 2);
    assert.ok(second.decoded.every((b) => b.closed));
  });
});

test("leaving a level takes every scenery image off the GPU but the art now shown", async () => {
  await withBrowser(async () => {
    const { gl, made, deleted } = fakeGl();
    const { scenery, decoded } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    await renderer.setLevel(scenery, header(1));
    // A trigger swaps the background twice: 2, then 3.
    const second = await renderer.setBackground(scenery, 2);
    const third = await renderer.setBackground(scenery, 3);
    assert.equal(made.length, 5);
    // Shown: background 3 and the ground's two. Backgrounds 1 and 2 go.
    assert.equal(renderer.releaseUnshown(), 2);
    assert.deepEqual(deleted, [made[0], second]);
    assert.ok(!deleted.includes(third!));
    // Nothing more to let go, however often it is asked.
    assert.equal(renderer.releaseUnshown(), 0);
    // What went is decoded and uploaded again when a level asks for it.
    const again = await renderer.setBackground(scenery, 2);
    assert.equal(decoded.length, 6);
    assert.notEqual(again, second);
    // What stayed is not.
    await renderer.setGround(scenery, 1);
    assert.equal(decoded.length, 6);
  });
});

test("the release leaves what the caller names", async () => {
  await withBrowser(async () => {
    const { gl, deleted } = fakeGl();
    const { scenery } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    const first = await renderer.setBackground(scenery, 1);
    const second = await renderer.setBackground(scenery, 2);
    await renderer.setBackground(scenery, 3);
    // 3 is shown; 1 is not, but the caller still has it on a unit.
    assert.equal(renderer.releaseUnshown([first, null, undefined]), 1);
    assert.equal(deleted.length, 1);
    assert.equal(deleted[0], second);
    assert.equal(renderer.releaseUnshown(), 1);
    assert.equal(deleted[1], first);
  });
});

test("nothing is released while art is on its way in: an image uploaded and not yet shown stays", async () => {
  await withBrowser(async () => {
    const { gl, made, deleted } = fakeGl();
    let hold: (() => void) | null = null;
    const { scenery: base } = fakeScenery(async (e) => {
      // The middleground's second image waits; its first is uploaded at once.
      if (e.image.includes("fg_01_2")) await new Promise<void>((resolve) => (hold = resolve));
      return new FakeBitmap(e.image);
    });
    const scenery = { ...(base as unknown as object), foreground: () => ({ base: entry("fg_01"), detail: entry("fg_01_2") }) } as unknown as Scenery;
    const renderer = new SceneryRenderer(gl);
    const old = await renderer.setBackground(scenery, 1);
    await renderer.setBackground(scenery, 2);
    const loading = renderer.setMiddleground(scenery, 1, 15);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.ok(hold, "the second image never started loading");
    // Uploaded: both backgrounds and the middleground's first image, which
    // nothing shows yet. The level is left now.
    assert.equal(made.length, 3);
    assert.equal(renderer.releaseUnshown(), 0);
    assert.equal(deleted.length, 0);
    (hold as () => void)();
    await loading;
    const passes = renderer.middlegroundPasses.map((p) => p.texture);
    assert.equal(passes.length, 2);
    // Settled: only the background no longer shown goes.
    assert.equal(renderer.releaseUnshown(), 1);
    assert.equal(deleted.length, 1);
    assert.equal(deleted[0], old);
    assert.ok(passes.every((texture) => !(deleted as object[]).includes(texture)));
  });
});

test("a load that fails does not leave the release held for good", async () => {
  await withBrowser(async () => {
    const { gl, deleted } = fakeGl();
    let fail = false;
    const { scenery } = fakeScenery(async (e) => {
      if (fail) throw new Error(`${e.image} could not be loaded`);
      return new FakeBitmap(e.image);
    });
    const renderer = new SceneryRenderer(gl);
    await renderer.setBackground(scenery, 1);
    await renderer.setBackground(scenery, 2);
    fail = true;
    await assert.rejects(renderer.setBackground(scenery, 3), /bg_03/);
    await assert.rejects(renderer.setGround(scenery, 1), /ground_01/);
    assert.equal(renderer.releaseUnshown(), 1);
    assert.equal(deleted.length, 1);
  });
});

test("in Performance Mode a background's mean is taken as it is uploaded, once, and outlives its texture", async () => {
  await withBrowser(async (drawn) => {
    const { gl } = fakeGl();
    const { scenery, decoded } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    renderer.wantMean = true;
    assert.equal(renderer.backdropMean, null);
    assert.equal(renderer.backdropMeanPending, false);
    await renderer.setLevel(scenery, header(1));
    // Measured as it was uploaded: only the background, not the ground.
    assert.deepEqual(drawn.map((b) => b.path), ["scenery/bg_01.png"]);
    assert.equal(renderer.backdropMeanPending, false);
    assert.deepEqual(renderer.backdropMean, { r: 0.2, g: 0.2, b: 0.2 });
    await renderer.setBackground(scenery, 2);
    assert.deepEqual(renderer.backdropMean, { r: 1, g: 1, b: 1 });
    assert.equal(drawn.length, 2);
    // Background 1 is released and comes back: uploaded again, not measured again.
    renderer.releaseUnshown();
    await renderer.setBackground(scenery, 1);
    assert.equal(decoded.filter((b) => b.path === "scenery/bg_01.png").length, 2);
    assert.equal(drawn.length, 2);
    assert.deepEqual(renderer.backdropMean, { r: 0.2, g: 0.2, b: 0.2 });
    // Asking is free: nothing is decoded or drawn for it.
    for (let i = 0; i < 3; i++) void renderer.backdropMean;
    assert.equal(drawn.length, 2);
    assert.equal(decoded.length, 5);
  });
});

test("the default look measures nothing; the mode turned on mid-level measures once, off the upload", async () => {
  await withBrowser(async (drawn) => {
    const { gl, uploads } = fakeGl();
    const { scenery, decoded } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    await renderer.setLevel(scenery, header(1));
    await renderer.setBackground(scenery, 2);
    await renderer.setBackground(scenery, 1);
    // Performance Mode off: no image was drawn anywhere to be measured.
    assert.equal(drawn.length, 0);
    assert.equal(decoded.length, 4);
    // The mode goes on: the scene asks, every frame, and is told to wait.
    renderer.wantMean = true;
    assert.equal(renderer.backdropMeanPending, true);
    for (let i = 0; i < 5; i++) assert.equal(renderer.backdropMean, null);
    assert.equal(renderer.backdropMeanPending, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // One decode for it, let go again, and nothing more uploaded.
    assert.equal(decoded.length, 5);
    assert.equal(decoded[4]!.path, "scenery/bg_01.png");
    assert.equal(decoded[4]!.closed, true);
    assert.equal(uploads.length, 4);
    assert.deepEqual(drawn, [decoded[4]]);
    assert.equal(renderer.backdropMeanPending, false);
    assert.deepEqual(renderer.backdropMean, { r: 0.2, g: 0.2, b: 0.2 });
  });
});

test("a background that will not load again for its mean has none, and is not asked for twice", async () => {
  await withBrowser(async () => {
    const { gl } = fakeGl();
    let fail = false;
    let asked = 0;
    const { scenery } = fakeScenery(async (e) => {
      asked++;
      if (fail) throw new Error(`${e.image} could not be loaded`);
      return new FakeBitmap(e.image);
    });
    const renderer = new SceneryRenderer(gl);
    await renderer.setBackground(scenery, 1);
    fail = true;
    assert.equal(renderer.backdropMean, null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Not pending any more: the sky goes plain on the background channel alone.
    assert.equal(renderer.backdropMeanPending, false);
    assert.equal(renderer.backdropMean, null);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(asked, 2);
  });
});

test("the renderer says whether the background shown is marked opaque", async () => {
  await withBrowser(async () => {
    const { gl } = fakeGl();
    const { scenery } = fakeScenery();
    const renderer = new SceneryRenderer(gl);
    assert.equal(renderer.backgroundOpaque, false);
    await renderer.setBackground(scenery, 1);
    assert.equal(renderer.backgroundOpaque, true);
    await renderer.setBackground(scenery, 3);
    assert.equal(renderer.backgroundOpaque, false);
  });
});

test("an icon page that would not load is not asked for again until a level is entered or left, and then is", async () => {
  await withBrowser(async () => {
    const { gl, deleted } = fakeGl();
    const scene = new Scene({ gl, isLost: false } as unknown as GlContext);
    let works = false;
    let asked = 0;
    const decoded: FakeBitmap[] = [];
    const inner = scene as unknown as {
      icons: { bitmap(page: number): Promise<FakeBitmap> };
      uploadPage(page: number): Promise<void>;
      iconTextures: Map<number, object>;
    };
    inner.icons = {
      bitmap: async (page) => {
        asked++;
        if (!works) throw new Error(`page ${page} could not be loaded`);
        const bitmap = new FakeBitmap(`icons/${page}.png`);
        decoded.push(bitmap);
        return bitmap;
      },
    };
    const warn = console.warn;
    console.warn = () => {};
    try {
      await inner.uploadPage(3);
    } finally {
      console.warn = warn;
    }
    assert.equal(asked, 1);
    assert.equal(inner.iconTextures.has(3), false);
    // The draw asks every frame: the page that failed is not fetched again.
    works = true;
    await inner.uploadPage(3);
    assert.equal(asked, 1);
    // Leaving or entering a level gives it another try.
    scene.releaseLevelArt();
    await inner.uploadPage(3);
    assert.equal(asked, 2);
    assert.equal(inner.iconTextures.has(3), true);
    assert.equal(decoded[0]!.closed, true, "the page's image was not let go after its upload");
    // It is on no unit, no menu's and not the player's own: the next release takes it.
    scene.releaseLevelArt();
    assert.equal(inner.iconTextures.has(3), false);
    assert.equal(deleted.length, 1);
  });
});
