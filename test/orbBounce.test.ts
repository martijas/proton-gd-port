// An orb bounces when a player takes it: out to a peak in 0.15 s, back to
// rest in 0.25 s. The toggle block never does, and the two Disable Orb Scale
// options turn it off.
// [gdp EffectGameObject::playTriggerEffect :308579-308704; PlayerObject::
//  ringJump LABEL_153 :159956-159958; RingObject::setRScaleX :298027]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { ObjectRecord } from "../src/assets/objectTypes";
import type { Level, LevelObject } from "../src/level/types";
import { pulseScale } from "../src/audio/pulse";
import { ColorTable } from "../src/render/colors";
import { DrawList, orbBounces, orbBounceScale, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { NO_INPUT } from "../src/physics/types";
import { makeSim } from "./helpers";
import { emptyLevel, HOLD, makeHeader, stepN } from "./levelKit";

const near = (a: number, b: number, what: string): void => assert.ok(Math.abs(a - b) < 1e-6, `${what}: expected ${b}, got ${a}`);

test("the bounce runs out to 0.7 over where it started, 1.7 at most, then back to 0.4", () => {
  near(orbBounceScale(0.8, false, false, 0) as number, 0.8, "the start");
  near(orbBounceScale(0.8, false, false, 0.15) as number, 1.5, "the peak, exactly");
  near(orbBounceScale(1.2, false, false, 0.15) as number, 1.7, "the peak's cap");
  // Exponential out: 1 - 2^(-10 t / 0.15).
  near(orbBounceScale(0.8, false, false, 0.075) as number, 0.8 + 0.7 * (1 - 2 ** -5), "half way out");
  // Ease in-out at rate 2: half way back at half time.
  near(orbBounceScale(0.8, false, false, 0.275) as number, 1.5 + (0.4 - 1.5) * 0.5, "half way back");
  near(orbBounceScale(0.8, false, false, 0.2125) as number, 1.5 + (0.4 - 1.5) * 0.125, "a quarter of the way back in time");
  near(orbBounceScale(0.8, false, false, 0.3999999) as number, 0.4, "the rest");
  assert.equal(orbBounceScale(0.8, false, false, 0.4), null, "over");
});

test("a trigger orb goes 1.1 over, 2.1 at most; No Audio Scale rests at 1", () => {
  near(orbBounceScale(0.8, true, false, 0.15) as number, 1.9, "the trigger orb's peak");
  near(orbBounceScale(1.2, true, false, 0.15) as number, 2.1, "its cap");
  near(orbBounceScale(1, false, true, 0.15) as number, 1.7, "key 372: from 1");
  near(orbBounceScale(1, false, true, 0.3999999) as number, 1, "key 372: back to 1");
});

test("the toggle block never bounces, and each option stops its own orbs", () => {
  assert.equal(orbBounces(36, true, true), true);
  assert.equal(orbBounces(3643, true, true), false);
  assert.equal(orbBounces(36, false, true), false, "Disable Orb Scale");
  assert.equal(orbBounces(1594, false, true), true, "which leaves the trigger orb alone");
  assert.equal(orbBounces(1594, true, false), false, "Disable Trigger Orb Scale");
  assert.equal(orbBounces(36, true, false), true);
});

test("the step an orb fires in lists it, and the next step does not", () => {
  // A 432-unit orb the cube stands in: the press takes the orb.
  const level = emptyLevel([{ id: 36, x: 15, y: 150, scaleX: 12, scaleY: 12 }]);
  const orb = level.objects.findIndex((o) => o.id === 36);
  const sim = makeSim(level, undefined, { start: { x: 15, y: 45 } });
  stepN(sim, NO_INPUT, 20);
  assert.deepEqual([...sim.ringHits], []);
  sim.step(HOLD);
  assert.deepEqual([...sim.ringHits], [orb]);
  sim.step(NO_INPUT);
  assert.deepEqual([...sim.ringHits], []);
});

function atlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 256, h: 128, frames: [{ n: "a.png", x: 0, y: 0, w: 120, h: 120 }] }],
    frames: { "a.png": [0, 0] },
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

const RECORD: ObjectRecord = { k: "orb", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f: "a.png", bc: 1004, ct: "B" } as ObjectRecord;
const VIEW = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };

function orbList(props: Record<number, string> = {}): { list: DrawList; width: () => number } {
  const header = makeHeader();
  const table = ColorTable.resolve(header);
  const object: LevelObject = {
    index: 0,
    id: 36,
    x: 0,
    y: 0,
    rotation: 0,
    flipX: false,
    flipY: false,
    scaleX: 1,
    scaleY: 1,
    groups: [],
    zLayer: null,
    zOrder: null,
    baseColor: null,
    detailColor: null,
    legacyColor: null,
    baseHsv: null,
    detailHsv: null,
    editorLayer: null,
    props: { 1: "36", 2: "0", 3: "0", ...props },
    settings: null,
  };
  const level: Level = { header, objects: [object], lengthUnits: 1000 };
  const list = DrawList.build(level, () => RECORD, atlas(), table);
  const live = {
    colors: table,
    triggers: { hasMotion: false, groupAlphaOf: () => 1 } as unknown as TriggerRuntime,
    pulse: () => 0.5,
  } as LiveScene;
  // The sprite's half width as drawn: the length of its x axis.
  const width = (): number => {
    const data = list.visible(VIEW, live, 0);
    assert.equal(list.visibleCount, 1);
    return Math.hypot(data[0], data[1]);
  };
  return { list, width };
}

test("a taken orb is drawn at the bounce's size, then goes back to the music's", () => {
  const { list, width } = orbList();
  const ring = pulseScale("ring", 0.5);
  const pulsed = width();
  const one = pulsed / ring;
  list.orbHit(0, 0.5);
  near(list.bounceOf(0) as number, ring, "it starts from the size the music had it at");
  list.stepBounces(0.15);
  near(width() / one, Math.min(ring + 0.7, 1.7), "the peak");
  list.stepBounces(0.2);
  assert.ok(width() / one < 0.6, "nearly back at 0.4");
  // Taken again mid-bounce: from where it is.
  const now = list.bounceOf(0) as number;
  list.orbHit(0, 0.5);
  list.stepBounces(0.15);
  near(width() / one, Math.min(now + 0.7, 1.7), "a second hit starts from the running bounce");
  list.stepBounces(0.25);
  assert.equal(list.bounceOf(0), null);
  near(width(), pulsed, "the music's size again");
});

test("an orb with No Audio Scale bounces too, from 1 back to 1", () => {
  const { list, width } = orbList({ 372: "1" });
  const one = width();
  list.orbHit(0, 0.5);
  list.stepBounces(0.15);
  near(width() / one, 1.7, "the peak");
  list.stepBounces(0.2499);
  near(width() / one, 1, "the rest");
  list.stepBounces(0.01);
  near(width(), one, "over");
});

test("a new attempt leaves no orb mid-bounce", () => {
  const { list } = orbList();
  list.orbHit(0, 0.5);
  list.reset();
  assert.equal(list.bounceOf(0), null);
});
