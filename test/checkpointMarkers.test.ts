// Every checkpoint leaves a marker standing in the level where the player
// was, and taking the checkpoint away takes the marker with it.
// [gdp PlayLayer::createCheckpoint :105208-105221; storeCheckpoint
//  :93925-93937; removeCheckpoint :93837-93876; markCheckpoint
//  :105241-105268; GameObject::removeGlow :166205-166216]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import { INSTANCE_BYTES, INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import { CHECKPOINT_LIMIT, hidePreviousMarker, removeLastCheckpoint, storeCheckpoint, type Checkpoint } from "../src/game/checkpoints";
import type { SimSnapshot } from "../src/physics/types";
import { drawLayerRuns, slotOfZ, type ZRuns } from "../src/render/batchNodes";
import { CHECKPOINT_FRAME, CheckpointMarkers } from "../src/render/checkpointMarkers";
import { LAYER_Z } from "../src/triggers/shaderState";

const at = (x: number, tick = 0): Checkpoint => ({ snapshot: {} as SimSnapshot, tick, x, y: 15 });

test("a 51st checkpoint drops the oldest, marker and all", () => {
  const list: Checkpoint[] = [];
  for (let i = 0; i < CHECKPOINT_LIMIT; i++) storeCheckpoint(list, at(i));
  assert.equal(list.length, 50);
  storeCheckpoint(list, at(50));
  assert.equal(list.length, 50);
  assert.equal(list[0].x, 1, "the first one went");
  assert.equal(list[49].x, 50);
});

test("in a classic level every marker stays up; in a platformer's practice only the newest", () => {
  const classic: Checkpoint[] = [];
  for (let i = 0; i < 3; i++) {
    storeCheckpoint(classic, at(i));
    hidePreviousMarker(classic, false);
  }
  assert.deepEqual(classic.map((c) => c.hidden === true), [false, false, false]);
  const platformer: Checkpoint[] = [];
  for (let i = 0; i < 3; i++) {
    storeCheckpoint(platformer, at(i));
    hidePreviousMarker(platformer, true);
  }
  assert.deepEqual(platformer.map((c) => c.hidden === true), [true, true, false]);
});

test("taking the newest away shows the one before again in a platformer's practice, and stamps it as made now", () => {
  const list: Checkpoint[] = [];
  for (let i = 0; i < 3; i++) {
    storeCheckpoint(list, at(i, i * 100));
    hidePreviousMarker(list, true);
  }
  assert.equal(removeLastCheckpoint(list, true, 777), true);
  assert.deepEqual(list.map((c) => c.hidden === true), [true, false]);
  assert.equal(list[1].tick, 777);
  assert.equal(list[0].tick, 0, "only the new last one");
  // Even one a checkpoint object laid, whose marker was never shown.
  const object: Checkpoint[] = [{ ...at(5), hidden: true }, at(9)];
  removeLastCheckpoint(object, true, 1);
  assert.equal(object[0].hidden, false);
});

test("in a classic level taking one away changes nothing of the others", () => {
  const list: Checkpoint[] = [{ ...at(1, 10), hidden: true }, at(2, 20)];
  assert.equal(removeLastCheckpoint(list, false, 999), true);
  assert.deepEqual([list.length, list[0].hidden, list[0].tick], [1, true, 10]);
  assert.equal(removeLastCheckpoint(list, false, 999), true);
  assert.equal(removeLastCheckpoint(list, false, 999), false, "none left");
});

// 68 x 126 pixels at 4 a unit: 17 by 31.5 units.
const atlasFile: AtlasFile = {
  version: 1,
  res: "uhd",
  pxPerUnit: 4,
  atlases: [{ name: "t", image: "t.png", w: 256, h: 256, frames: [{ n: CHECKPOINT_FRAME, x: 0, y: 0, w: 68, h: 126 }] }],
  frames: { [CHECKPOINT_FRAME]: [0, 0] },
};
const atlas = new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(atlasFile);
const SCREEN = { x0: 0, y0: -90, x1: 480, y1: 230 };

test("a marker is drawn where its checkpoint is, whole, in the object layer's T1 batch", () => {
  const markers = new CheckpointMarkers();
  assert.equal(markers.build([{ x: 200, y: 15 }], atlas, SCREEN), 1);
  const d = markers.data;
  assert.deepEqual([d[0], d[1], d[2], d[3], d[4], d[5]], [8.5, 0, 0, 15.75, 200, 15]);
  const bytes = new Uint8Array(d.buffer);
  assert.deepEqual([...bytes.slice(40, 44)], [255, 255, 255, 255], "its own colours, at full opacity");
  assert.equal(markers.runs, 1);
  assert.equal(markers.runCount[0], 1);
  const slot = slotOfZ(CheckpointMarkers.nodeZ);
  assert.equal(markers.layerRuns[slot], 1);
  assert.equal(markers.layerRuns.reduce((a, b) => a + b, 0), 1, "in one draw layer only");
});

test("a checkpoint taken away, a hidden one and one off screen draw nothing", () => {
  const markers = new CheckpointMarkers();
  const list: Checkpoint[] = [at(100), at(200), at(300)];
  assert.equal(markers.build(list, atlas, SCREEN), 3);
  removeLastCheckpoint(list, false, 0);
  assert.equal(markers.build(list, atlas, SCREEN), 2, "the marker goes with its checkpoint");
  list[0].hidden = true;
  assert.equal(markers.build(list, atlas, SCREEN), 1);
  assert.equal(markers.data[4], 200);
  list.length = 0;
  assert.equal(markers.build(list, atlas, SCREEN), 0, "a restart clears them");
  assert.equal(markers.runs, 0);
  assert.equal(markers.build([{ x: 900, y: 15 }], atlas, SCREEN), 0);
  assert.equal(markers.build([{ x: 200, y: 15 }], null, SCREEN), 0, "no sheet yet");
});

test("it fades over the 70 units inside each edge, as the level's objects do", () => {
  const markers = new CheckpointMarkers();
  const alphaAt = (x: number): number => {
    markers.build([{ x, y: 15 }], atlas, SCREEN);
    return new Uint8Array(markers.data.buffer)[43];
  };
  assert.equal(alphaAt(445), 128, "35 inside the right edge");
  assert.equal(alphaAt(35), 128, "35 inside the left edge");
  assert.equal(alphaAt(240), 255);
});

test("its run is drawn straight after its batch, before the batch above", () => {
  const markers = new CheckpointMarkers();
  markers.build([{ x: 200, y: 15 }], atlas, SCREEN);
  const z = CheckpointMarkers.nodeZ;
  const slot = slotOfZ(z);
  // The level's sprites in that draw layer: its own batch, then one above.
  const sprites: ZRuns = {
    runZ: Int16Array.from([z, z + 1]),
    runStart: Int32Array.from([0, 4]),
    runCount: Int32Array.from([4, 2]),
    layerRunFirst: new Int32Array(LAYER_Z.length),
    layerRuns: new Int32Array(LAYER_Z.length),
  };
  sprites.layerRunFirst[slot] = 0;
  sprites.layerRuns[slot] = 2;
  const drawn: [number, number, number][] = [];
  drawLayerRuns(sprites, null, slot, (buffer, count, start) => void drawn.push([buffer, count, start]), undefined, null, null, null, markers);
  assert.deepEqual(drawn, [
    [0, 4, 0],
    [5, 1, 0],
    [0, 2, 4],
  ]);
  assert.equal(INSTANCE_BYTES, INSTANCE_FLOATS * 4);
});
