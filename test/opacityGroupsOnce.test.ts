// A group an object lists twice fades it once: the game's opacity-group list
// holds each group once. [gdp GameObject::addToOpacityGroup :169823-169847;
// groupOpacityMod :170163-170182]
import { test } from "node:test";
import assert from "node:assert/strict";
import { opacityGroups } from "../src/render/colourGroups";
import { shownOpacity } from "../src/render/circleWaves";
import { mainOpacityMod } from "../src/render/particles";
import type { LevelObject } from "../src/level/types";

test("the list holds each group from 1 to 9999 once", () => {
  assert.deepEqual([...opacityGroups({ groups: [7, 3, 7, 0, 10000, 3] })], [3, 7]);
});

test("a repeated group's Alpha applies once", () => {
  const object = { id: 1, groups: [4, 4], props: {} } as unknown as LevelObject;
  const half = (g: number) => (g === 4 ? 0.5 : 1);
  assert.equal(mainOpacityMod(object, 0, { colors: null, groupAlphaOf: half }), 0.5);
  assert.equal(shownOpacity(1, opacityGroups(object), half), shownOpacity(1, [4], half));
});
