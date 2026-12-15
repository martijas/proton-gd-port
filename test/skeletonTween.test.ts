// An Animate trigger that reaches a beast on screen does not start the clip
// at once: for 0.05 s the limbs move from where they are to the clip's first
// frame, with that frame's pictures already on, and the clip starts then.
// One that is off screen starts the clip at once.
// [gdp AnimatedGameObject::getTweenTime :307504-307507 (0.05);
//  playAnimation :307663-307676 (+657); CCAnimatedSprite::tweenToAnimation
//  :30779-30823; tweenToAnimationFinished :30678-30690;
//  CCPartAnimSprite::tweenToFrame :36295-36375; tweenSpriteTo :36238-36279]

import { test } from "node:test";
import assert from "node:assert/strict";
import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import type { AnimEntity, AnimPart } from "../src/assets/anims";
import type { ObjectRecord } from "../src/assets/objectTypes";
import { INSTANCE_FLOATS } from "../src/engine/gl/spriteBatch";
import type { Level, LevelObject } from "../src/level/types";
import {
  SKELETON_TWEEN,
  replaySkeleton,
  skeletonFor,
  skeletonFrame,
  skeletonRewound,
  skeletonTween,
  startSkeleton,
  switchSkeleton,
  type SkeletonClock,
} from "../src/render/anim";
import { ColorTable } from "../src/render/colors";
import { DrawList, type LiveScene } from "../src/render/drawList";
import type { TriggerRuntime } from "../src/triggers/runtime";
import { makeHeader } from "./levelKit";

// 03 is the art the game hangs on limb 1 as its colour child; 04 stands for the attack's picture.
const NAMES = ["GJBeast01_01_001.png", "GJBeast01_02_001.png", "GJBeast01_03_001.png", "GJBeast01_04_001.png"];
const W = 1024;

function atlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: W, h: 64, frames: NAMES.map((n, i) => ({ n, x: i * 48, y: 0, w: 40, h: 40 })) }],
    frames: Object.fromEntries(NAMES.map((n, i) => [n, [0, i]])),
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

const part = (tag: number, tex: string, x: number, rot = 0, sx = 1): AnimPart => ({ tex, tag, x, y: 0, sx, sy: 1, rot, z: tag });

/**
 * The bat in small. Its bite holds limb 0 at x 0 and limb 1 at x 10; the
 * attack's first frame has limb 0 at x 40 with another picture, turned to
 * 350 degrees from the bite's 10 and twice as wide, and no limb 1.
 */
function bat(): AnimEntity {
  const bite = [part(0, NAMES[1], 0, 10), part(1, NAMES[0], 10)];
  const attack = [part(0, NAMES[3], 40, 350, 2)];
  const frames: Record<string, AnimPart[]> = {};
  for (let k = 1; k <= 4; k++) {
    frames[`GJBeast01_bite_00${k}.png`] = bite;
    frames[`GJBeast01_attack01_00${k}.png`] = attack;
    frames[`GJBeast01_attack01_loop_00${k}.png`] = attack;
  }
  return {
    name: "GJBeast01",
    textures: bite,
    frames,
    animations: {
      bite: { delay: 1, frames: 4, looped: 1, prio: 0, usesParts: 1 },
      attack01: { delay: 1, frames: 4, looped: 0, prio: 0, usesParts: 1 },
      attack01_loop: { delay: 1, frames: 4, looped: 1, prio: 0, usesParts: 1 },
    },
    defaultAnimation: "bite",
  };
}

const fresh = (): SkeletonClock => ({ clip: 0, began: 0, rolls: 0, played: false, tweenFrom: -1, tweenAt: 0 });

test("the tween takes a twentieth of a second", () => {
  assert.equal(SKELETON_TWEEN, 0.05);
  assert.equal(new Float32Array(new Uint32Array([0x3d4ccccd]).buffer)[0], Math.fround(0.05));
});

test("off screen the clip starts at once; on screen it starts when the tween ends", () => {
  const plan = skeletonFor(bat(), 918);
  assert.ok(plan);
  const attack = plan.clips.findIndex((c) => c.name === "attack01");
  const away = fresh();
  startSkeleton(plan, away, 5, 3);
  assert.ok(switchSkeleton(plan, away, "attack01", 8, false, 2));
  assert.equal(away.began, 8);
  assert.equal(skeletonTween(away, 8), -1);

  const near = fresh();
  startSkeleton(plan, near, 5, 3);
  assert.ok(switchSkeleton(plan, near, "attack01", 8, true, 2));
  assert.equal(near.clip, attack);
  assert.equal(near.tweenFrom, 2, "from the frame it was showing");
  assert.equal(near.began, 8 + SKELETON_TWEEN);
  assert.equal(skeletonTween(near, 8), 0);
  assert.ok(Math.abs(skeletonTween(near, 8.025) - 0.5) < 1e-9);
  // Nothing plays while it tweens: the clip's first frame is the target.
  assert.equal(skeletonFrame(plan, near, 8.04, 3), plan.clips[attack].start);
  // The clock has not gone back, though the clip begins in the future.
  assert.equal(skeletonRewound(near, 8.01), false);
  assert.equal(skeletonRewound(near, 7.9), true);
  // Then the clip, from its first frame.
  assert.equal(skeletonFrame(plan, near, 8.06, 3), plan.clips[attack].start);
  assert.equal(near.tweenFrom, -1);
  assert.equal(skeletonTween(near, 8.06), -1);
  assert.equal(skeletonFrame(plan, near, 8.05 + 1.5, 3), plan.clips[attack].start + 1);
  assert.equal(switchSkeleton(plan, near, "no such clip", 9, true, 2), false);
});

test("asked again for the clip it is tweening to it carries on; after the tween it starts over", () => {
  const plan = skeletonFor(bat(), 918);
  assert.ok(plan);
  const clock = fresh();
  startSkeleton(plan, clock, 5, 3);
  switchSkeleton(plan, clock, "attack01", 8, true, 1);
  assert.ok(switchSkeleton(plan, clock, "attack01", 8.02, true, plan.clips[clock.clip].start));
  assert.equal(clock.tweenAt, 8, "the same tween");
  assert.equal(clock.tweenFrom, 1);
  // Another clip while it tweens: a new tween.
  assert.ok(switchSkeleton(plan, clock, "bite", 8.03, true, plan.clips[clock.clip].start));
  assert.equal(clock.tweenAt, 8.03);
  assert.equal(plan.clips[clock.clip].name, "bite");
  // The same clip once its tween is over: tweened to again.
  const showing = skeletonFrame(plan, clock, 9.5, 3);
  assert.ok(switchSkeleton(plan, clock, "bite", 9.5, true, showing));
  assert.equal(clock.tweenAt, 9.5);
  assert.equal(clock.began, 9.5 + SKELETON_TWEEN);
});

test("back on screen mid-tween the clip just starts over", () => {
  const plan = skeletonFor(bat(), 918);
  assert.ok(plan);
  const clock = fresh();
  startSkeleton(plan, clock, 5, 3);
  switchSkeleton(plan, clock, "attack01", 8, true, 1);
  replaySkeleton(clock, 8.02);
  assert.equal(skeletonTween(clock, 8.02), -1);
  assert.equal(skeletonFrame(plan, clock, 8.02, 3), plan.clips[clock.clip].start);
  assert.equal(plan.clips[clock.clip].name, "attack01");
});

test("the draw list moves the limbs to the clip's first frame, pictures switched at once", () => {
  const entity = bat();
  const header = makeHeader();
  const table = ColorTable.resolve(header);
  const object: LevelObject = {
    index: 0, id: 918, x: 0, y: 0, rotation: 0, flipX: false, flipY: false, scaleX: 1, scaleY: 1, groups: [],
    zLayer: null, zOrder: null, baseColor: null, detailColor: null, legacyColor: null, baseHsv: null, detailHsv: null,
    editorLayer: null, props: { 1: "918", 2: "0", 3: "0", 96: "1" }, settings: null,
  };
  const level: Level = { header, objects: [object], lengthUnits: 1000 };
  const record: ObjectRecord = { k: "decoration", hb: null, src: "table", p: { hb: "none", art: "manual", z: "none" }, f: NAMES[0], bc: 1010, dc: 1011, ct: "B", ch: [], ent: entity.name };
  const list = DrawList.build(level, () => record, atlas(), table, undefined, new Map([[entity.name, entity]]));
  let cmd: { id: number; gen: number } | null = null;
  const live = { colors: table, triggers: { hasMotion: false, groupAlphaOf: () => 1, skeletonAnimOf: () => cmd } as unknown as TriggerRuntime } as LiveScene;
  const view = { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
  const draw = (seconds: number) => {
    const floats = list.visible(view, live, seconds);
    return Array.from({ length: list.visibleCount }, (_, i) => {
      const f = i * INSTANCE_FLOATS;
      return { name: NAMES[Math.round((floats[f + 6] * W) / 48)], x: floats[f + 4], xa: floats[f], xb: floats[f + 1] };
    });
  };
  const limb = (seconds: number, name: string) => draw(seconds).find((d) => d.name === name);

  // The bite: both limbs and limb 1's colour child, limb 0 at x 0.
  assert.equal(draw(1).length, 3);
  assert.ok(Math.abs(limb(1.01, NAMES[1])!.x) < 1e-4);
  // The trigger reaches it on screen at 1.02.
  cmd = { id: 1, gen: 1 };
  const start = draw(1.02);
  assert.equal(start.length, 1, "the limb the frame has no use for is hidden at once");
  assert.equal(start[0].name, NAMES[3], "the first frame's picture already");
  assert.ok(Math.abs(start[0].x) < 1e-4, "still where it was");
  // Half-way: half-way there, turned -10 degrees (10 to 350 the short way)
  // and one and a half times as wide.
  const mid = limb(1.045, NAMES[3])!;
  assert.ok(Math.abs(mid.x - 20) < 1e-3, `x ${mid.x}`);
  assert.ok(Math.abs(Math.hypot(mid.xa, mid.xb) - 1.5 * 5) < 1e-3, "half the way to twice as wide");
  const turned = (Math.atan2(-mid.xb, mid.xa) * 180) / Math.PI;
  assert.ok(Math.abs(turned - 0) < 1e-3, `turned ${turned}: the short way round passes 0`);
  // There, and the clip plays.
  const end = limb(1.08, NAMES[3])!;
  assert.ok(Math.abs(end.x - 40) < 1e-4);
  assert.ok(Math.abs(Math.hypot(end.xa, end.xb) - 2 * 5) < 1e-3);
});
