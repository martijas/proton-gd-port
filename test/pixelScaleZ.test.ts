// setupPixelScale nudges a pixel-art object's default z order after
// customSetup has set it: +1 for 66 ids, -1 for 5, +2 for 2280.
// [gdp GameObject::setupPixelScale :605347-605489; customSetup
//  :178389-178394, LABEL_794 :178441-178448, LABEL_787 :178511-178519]

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import type { ObjectsFile } from "../src/assets/objectTypes";
import { pixelScaleZNudge } from "../tools/assets/objects";
import { builtPath } from "./helpers";

test("the nudge table is the decompile's", () => {
  const by = { up: 0, down: 0, two: 0 };
  for (let id = 1; id <= 4600; id++) {
    const d = pixelScaleZNudge(id);
    if (d === 1) by.up++;
    else if (d === -1) by.down++;
    else if (d === 2) by.two++;
    else assert.equal(d, 0);
  }
  assert.deepEqual(by, { up: 66, down: 5, two: 1 });
  assert.equal(pixelScaleZNudge(2280), 2);
  for (const id of [2089, 2092, 2097, 2466, 2549]) assert.equal(pixelScaleZNudge(id), -1, `${id}`);
  for (const id of [2082, 2088, 2120, 2121, 2130, 2136, 2138, 2141, 2155, 2230, 2238, 2279, 2472, 2474, 2519, 2523, 2525, 2597, 4368, 4383]) {
    assert.equal(pixelScaleZNudge(id), 1, `${id}`);
  }
  for (const id of [2081, 2122, 2137, 2142, 2229, 2239, 2518, 2524, 2542, 4367, 4384]) assert.equal(pixelScaleZNudge(id), 0, `${id}`);
});

const OBJECTS = builtPath("assets/objects.json");

test("the object table carries the nudged orders", { skip: existsSync(OBJECTS) ? false : "run `npm run assets` first" }, () => {
  const file = JSON.parse(readFileSync(OBJECTS, "utf8")) as ObjectsFile;
  const z = (id: number): [number | undefined, number | undefined] => [file.objects[String(id)].zl, file.objects[String(id)].zo];
  // From customSetup's blanket 9.
  for (const id of [2082, 2088, 2120, 2121, 2543]) assert.deepEqual(z(id), [3, 10], `${id}`);
  for (const id of [2097, 2089, 2549]) assert.deepEqual(z(id), [3, 8], `${id}`);
  // From LABEL_794's 10.
  for (let id = 2230; id <= 2236; id++) assert.deepEqual(z(id), [3, 11], `${id}`);
});
