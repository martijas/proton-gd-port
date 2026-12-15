// A Custom Particles object that leaves the screen hands its system back at
// once: the particles out finish in it, but the object no longer has a
// system, so coming back it claims another (an empty system, the restart
// clock started again) while the old one's particles are still shown. Quick Start (key 211) steps a fresh system through a particle's
// life at that claim. The emitter is aimed by the object's rotation X.
// [gdp ParticleGameObject::unclaimParticle :302840-302857 ->
//  GJBaseGameLayer::unclaimCustomParticle :416039-416066; deactivateObject
//  :302695-302708; claimParticle :306373-306379; claimCustomParticle
//  :453165-453190; particleWasActivated :302724-302754; setRotationY
//  :306458-306469]

import { test } from "node:test";
import assert from "node:assert/strict";

import { AtlasSet } from "../src/assets/atlas";
import type { AtlasFile } from "../src/assets/atlasTypes";
import { CUSTOM_PARTICLE_ID, ParticleField } from "../src/render/particles";
import { emptyLevel } from "./levelKit";

/** A particle string: `max` particles living `life` seconds, `rate` a second, for `duration` (-1 for ever). */
function customString(max: number, life: number, rate = 1000, duration = -1): string {
  const t = new Array(72).fill(0);
  t[0] = max;
  t[1] = duration;
  t[2] = life;
  t[4] = rate;
  t[7] = 100;
  t[17] = 10;
  t[29] = 10;
  for (const k of [21, 23, 25, 27, 33, 35, 37, 39]) t[k] = 1;
  return t.join("a");
}

function particleAtlas(): AtlasSet {
  const file: AtlasFile = {
    version: 1,
    res: "uhd",
    pxPerUnit: 4,
    atlases: [{ name: "t", image: "t.png", w: 64, h: 64, frames: [{ n: "particle_00_001.png", x: 0, y: 0, w: 32, h: 32 }] }],
    frames: { "particle_00_001.png": [0, 0] },
  };
  return new (AtlasSet as unknown as new (f: AtlasFile) => AtlasSet)(file);
}

const ON = { x0: 0, y0: -400, x1: 900, y1: 400 };
const AWAY = { x0: 5000, y0: -400, x1: 5900, y1: 400 };

function setUp(props: Record<number, string>) {
  const level = emptyLevel([{ id: CUSTOM_PARTICLE_ID, x: 300, y: 100, props }]);
  const index = level.objects.length - 1;
  const field = new ParticleField(level, particleAtlas());
  const scene = { levelTime: 0, colors: null, animationsOf: () => 0 };
  const frame = (dt: number, view = ON) => {
    scene.levelTime += dt;
    return field.update(dt, view, scene);
  };
  return { field, index, frame };
}

test("off screen the object has no system at once, and its particles finish", () => {
  const { field, index, frame } = setUp({ 145: customString(4, 0.5) });
  assert.equal(frame(1 / 10).count, 4);
  assert.equal(field.hasSystem(index), true);
  assert.equal(frame(1 / 10, AWAY).count, 4, "still out the frame it leaves");
  assert.equal(field.hasSystem(index), false, "handed back at once");
  for (let i = 0; i < 6; i++) frame(1 / 10, AWAY);
  assert.equal(frame(1 / 10, AWAY).count, 0);
});

test("back on screen while its particles are out, an endless emitter runs again", () => {
  const { field, index, frame } = setUp({ 145: customString(4, 0.5) });
  frame(1 / 10);
  frame(1 / 10, AWAY);
  // The system it handed back still shows its four beside the new one's.
  assert.equal(frame(1 / 10).count, 8);
  assert.equal(field.hasSystem(index), true);
  // Past the old particles' lives: only a running emitter still has any.
  for (let i = 0; i < 10; i++) frame(1 / 10);
  // (All four can run out on the same frame; the next refills.)
  assert.equal(Math.max(frame(1 / 10).count, frame(1 / 10).count), 4);
});

test("back on screen, an emitter that runs out waits for its first restart again", () => {
  // A burst of 0.2 s every 0.2 + 0.5 s; back on screen it starts stopped and
  // empty, then bursts on its next frame as it did when first shown.
  const { field, index, frame } = setUp({ 145: customString(4, 0.5, 1000, 0.2) });
  /** Frames on screen until more show than `had`. */
  const until = (had = 0) => {
    for (let n = 1; n <= 20; n++) if (frame(1 / 10).count > had) return n;
    return Infinity;
  };
  const first = until();
  assert.ok(first > 1 && first <= 3, `stopped at the claim, then its first restart (${first})`);
  assert.equal(frame(1 / 10, AWAY).count, 4);
  assert.equal(frame(1 / 10).count, 4, "claimed afresh, empty and stopped: only the old system's four show");
  assert.equal(field.hasSystem(index), true);
  // Not a burst and a life (0.7 s) later, as the schedule it left with had
  // it: the new burst comes out on top of the old system's four.
  assert.equal(1 + until(4), first);
});

test("Quick Start shows an emitter a particle's life old the frame it comes on screen", () => {
  // 10 a second for a life of 1 s: a plain one has a single particle after a
  // tenth of a second, a Quick Start one about ten more.
  const plain = setUp({ 145: customString(50, 1, 10) });
  const quick = setUp({ 145: customString(50, 1, 10), 211: "1" });
  const a = plain.frame(0.11).count;
  const b = quick.frame(0.11).count;
  assert.equal(a, 1);
  assert.ok(b >= 9 && b <= 11, `quick start has ${b}`);
});

test("Quick Start does nothing for an emitter that runs out", () => {
  const { frame } = setUp({ 145: customString(50, 1, 10, 0.5), 211: "1" });
  assert.equal(frame(0.001).count, 0);
});

test("a warped particle object aims by its rotation X (key 131), not key 6", () => {
  // Speed 100 at angle 0: to the right. Turned 90 clockwise it goes down.
  const y = (props: Record<number, string>) => {
    const { frame } = setUp({ 145: customString(1, 5, 1000), ...props });
    frame(0.01);
    const out = frame(0.5);
    assert.equal(out.count, 1);
    return out.data[5];
  };
  const plain = y({});
  const warped = y({ 131: "90", 132: "0" });
  assert.ok(warped < plain - 20, `warped ${warped} against ${plain}`);
});
