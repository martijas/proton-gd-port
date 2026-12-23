// A middleground id past the third shows the third, from the level's own
// setting or a Change Middleground trigger.
// [gdp GJBaseGameLayer::createMiddleground, gd-ida-decomp.cpp:418223-418236;
//  asyncMGLoaded :418884-418888; swapMiddleground :418904-418937;
//  GameManager::getMGTexture :112251-112260]

import { test } from "node:test";
import assert from "node:assert/strict";
import { middlegroundArtId, Scenery } from "../src/assets/scenery";
import { SceneryRenderer } from "../src/render/scenery";

const image = (name: string) => ({ image: name, w: 1024, h: 512 });
const file = {
  pxPerUnit: 4,
  backgrounds: {},
  grounds: {},
  foregrounds: {
    1: { base: image("fg_01") },
    2: { base: image("fg_02"), detail: image("fg_02_2") },
    3: { base: image("fg_03"), detail: image("fg_03_2") },
  },
};

test("a middleground id is none at 0 or less and the third from 3 up", () => {
  assert.deepEqual([-2, 0, 1, 2, 3, 4, 59].map(middlegroundArtId), [0, 0, 1, 2, 3, 3, 3]);
  const scenery = new (Scenery as unknown as new (f: typeof file) => Scenery)(file);
  assert.equal(scenery.foreground(4), scenery.foreground(3));
  assert.equal(scenery.foreground(2)?.base.image, "fg_02");
});

test("the renderer shows the third middleground, at its height, for an id of 5", async () => {
  const gl = new Proxy({}, { get: (_, key) => (key === "createTexture" ? () => ({}) : typeof key === "string" && key === key.toUpperCase() ? 0 : () => undefined) });
  const renderer = new SceneryRenderer(gl as unknown as WebGL2RenderingContext);
  const asked: string[] = [];
  const scenery = {
    pxPerUnit: 4,
    foreground: (id: number) => file.foregrounds[middlegroundArtId(id) as 1 | 2 | 3],
    bitmap: async (entry: { image: string }) => (asked.push(entry.image), {}),
  } as unknown as Scenery;
  const shown = renderer as unknown as { middleground: { baseY: number; width: number } | null };
  await renderer.setMiddleground(scenery, 5, 15);
  assert.deepEqual(asked, ["fg_03", "fg_03_2"]);
  assert.equal(shown.middleground?.baseY, 30, "the third's height, not 0");
  assert.equal(shown.middleground?.width, 256);
  await renderer.setMiddleground(scenery, 0, 15);
  assert.equal(shown.middleground, null, "0 takes it away");
});
