// A platformer's slide down a steep slope: performSlideCheck's two flags and
// everything that reads them.
// [gdp PlayerObject::performSlideCheck, gd-ida-decomp.cpp:142631-142674;
//  updateMove :149030-149457; updateJump :155439-155447, :155741-155811;
//  preCollision :154036-154043; collidedWithSlopeInternal :157837-157846;
//  collidedWithObjectInternal :152333-152358; updateSlopeRotation
//  :144816-144828; objectFromVector :184171-184178 (keys 137 and 193)]

import { test } from "node:test";
import assert from "node:assert/strict";
import { Player, type PlayerWorld } from "../src/physics/player";
import { xSpeedFor } from "../src/physics/constants";
import { NO_INPUT, type PlayerInput, type Sim } from "../src/physics/types";
import { buildLevel, floor, makeHeader, simOn, type Placed } from "./levelKit";

const SLOPE = 289;
const LEFT: PlayerInput = { jump: false, left: true, right: false };
const RIGHT: PlayerInput = { jump: false, left: false, right: true };
const JUMP: PlayerInput = { jump: true, left: false, right: false };
/** updateMove's step at 240 a second: update's 0.25 × the float 0.9. */
const A2 = Math.fround(0.25 * Math.fround(0.9));
const TOP = xSpeedFor(1);

const near = (a: number, b: number, what: string, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${what}: expected ${b}, got ${a}`);
const body = (sim: Sim) => sim.state as Player;

/** A 45° staircase of six slopes rising to the right from the floor, or to the left with `mirror`. */
function hill(platformer = true, props: Record<number, string> = {}, mirror = false, extra: Placed[] = []): Sim {
  const placed: Placed[] = [...floor(-600, 3000), ...extra];
  for (let k = 0; k < 6; k++) {
    placed.push(mirror ? { id: SLOPE, x: 255 - 30 * k, y: 45 + 30 * k, flipX: true, props } : { id: SLOPE, x: 105 + 30 * k, y: 45 + 30 * k, props });
  }
  const sim = simOn(buildLevel(placed, makeHeader({ platformer })), { x: mirror ? 210 : 150, y: 110 });
  return sim;
}

/** One slope 30 wide and 30 × `scale` tall on the floor, rising to the right, or to the left with `mirror`. */
function steep(scale: number, mirror = false): Sim {
  const placed: Placed[] = [...floor(0, 3000), { id: SLOPE, x: 315, y: 30 + 15 * scale, scaleY: scale, flipX: mirror }];
  return simOn(buildLevel(placed, makeHeader({ platformer: true })), { x: 315, y: 60 + 30 * scale });
}

function step(sim: Sim, input: PlayerInput, n: number): void {
  for (let i = 0; i < n; i++) sim.step(input);
}

test("a platformer player slides down a slope steeper than 40°, the way it falls", () => {
  const sim = hill();
  step(sim, NO_INPUT, 10);
  const p = body(sim);
  assert.deepEqual([p.onSlope, p.slideLeft, p.slideRight, p.slideMoving], [true, true, false, true], "a slope rising to the right slides left");
  near(p.slideAngle, 45, "the angle in degrees", 1e-3);
  // The push at 45°: half the step × (t × 0.5 + 0.5) × 0.4, t = (45 − 40) / 40.
  const t = (p.slideAngle - 40) / 40;
  const push = A2 * 0.5 * (t * 0.5 + 0.5) * Math.fround(0.4);
  const from = p.xVel;
  step(sim, NO_INPUT, 20);
  near(p.xVel, from - 20 * push, "twenty steps of the push", 1e-9);
  assert.equal(p.slideLeftLast, true);

  const other = hill(true, {}, true);
  step(other, NO_INPUT, 30);
  const q = body(other);
  assert.deepEqual([q.onSlope, q.slideLeft, q.slideRight], [true, false, true], "a slope falling to the right slides right");
  assert.ok(q.xVel > 0.5, `and pushes right, ${q.xVel}`);
  assert.equal(q.slideLeftLast, false);
});

test("a Grip Slope does not slide, and neither does a classic level's slope", () => {
  const grip = hill(true, { 193: "1" });
  step(grip, NO_INPUT, 60);
  assert.deepEqual([body(grip).onSlope, body(grip).slideLeft, body(grip).slideRight, body(grip).xVel], [true, false, false, 0]);
  const classic = hill(false);
  for (let i = 0; i < 60; i++) {
    classic.step(NO_INPUT);
    assert.equal(body(classic).slideLeft || body(classic).slideRight || body(classic).slideMoving, false);
  }
});

test("a slope of 40° or less is no slide", () => {
  // Half as tall as it is wide: 26.6°.
  const placed: Placed[] = [...floor(0, 3000), { id: SLOPE, x: 315, y: 37.5, scaleY: 0.5 }];
  const sim = simOn(buildLevel(placed, makeHeader({ platformer: true })), { x: 315, y: 80 });
  step(sim, NO_INPUT, 80);
  const p = body(sim);
  assert.deepEqual([p.onSlope, p.slideLeft, p.slideRight, p.xVel], [true, false, false, 0]);
});

test("nothing walks up a slide from a standstill, and the downhill button runs faster than the top speed", () => {
  const up = hill();
  step(up, NO_INPUT, 4);
  const x0 = up.state.x;
  let highest = x0;
  for (let i = 0; i < 240; i++) {
    up.step(RIGHT);
    highest = Math.max(highest, up.state.x);
  }
  assert.ok(highest - x0 < 1, `held uphill it gains nothing, ${highest - x0}`);
  assert.ok(up.state.x < x0 - 30, `and slides back, ${up.state.x} from ${x0}`);

  const down = hill();
  step(down, NO_INPUT, 4);
  let fastest = 0;
  let bonus = 0;
  for (let i = 0; i < 70 && body(down).onSlope; i++) {
    down.step(LEFT);
    fastest = Math.max(fastest, -body(down).xVel);
    bonus = Math.max(bonus, body(down).slopeRunSpeed);
  }
  assert.ok(bonus > 0, "the run earns a bonus");
  assert.ok(fastest > TOP + 0.5, `which lifts the top speed, ${fastest} against ${TOP}`);
});

test("off the slope the slide eases out at 0.1 a 60th of the step", () => {
  const sim = hill();
  const p = body(sim);
  for (let i = 0; i < 400 && (p.onSlope || p.wasOnSlope || !p.onGround2 || i < 5); i++) sim.step(NO_INPUT);
  assert.deepEqual([p.onSlope, p.slideLeft, p.slideMoving], [false, false, true], "on the floor, the slide's mark still on");
  const from = p.xVel;
  assert.ok(from < -1, `still moving, ${from}`);
  sim.step(NO_INPUT);
  near(p.xVel, from + -(Math.fround(0.1) * from) * A2, "one step of the ease", 1e-12);
  step(sim, NO_INPUT, 2000);
  assert.deepEqual([p.xVel, p.slideMoving], [0, false], "and it stops");
});

test("moving against the last slide ends its mark", () => {
  const sim = hill();
  const p = body(sim);
  for (let i = 0; i < 400 && (p.onSlope || p.wasOnSlope || i < 5); i++) sim.step(NO_INPUT);
  assert.equal(p.slideMoving, true);
  // Away from the hill would be left; right turns it round.
  for (let i = 0; i < 200 && p.slideMoving && !p.onSlope; i++) sim.step(RIGHT);
  assert.equal(p.slideMoving && !p.onSlope, false, "the mark is gone before the slope is met again");
});

test("a slide jump is allowed twice, the second lower, and the floor gives them back", () => {
  const sim = hill();
  const p = body(sim);
  step(sim, NO_INPUT, 20);
  sim.step(JUMP);
  const first = p.yVel;
  assert.equal(p.slideJumps, 1);
  assert.ok(first > 10, `the first is a whole jump, ${first}`);
  sim.step(NO_INPUT);
  // Back onto the slope.
  for (let i = 0; i < 400 && !p.onSlope; i++) sim.step(NO_INPUT);
  assert.equal(p.onSlope, true);
  step(sim, NO_INPUT, 3);
  sim.step(JUMP);
  assert.equal(p.slideJumps, 2);
  near(p.yVel / first, 0.7, "the second is 0.7 of it", 0.02);
  sim.step(NO_INPUT);
  for (let i = 0; i < 400 && !p.onSlope; i++) sim.step(NO_INPUT);
  step(sim, NO_INPUT, 3);
  const y = p.y;
  sim.step(JUMP);
  assert.equal(p.slideJumps, 2, "no third");
  assert.ok(p.y < y && p.yVel === 0, "it stays on the slope");
  // Down to the floor: standing on ground that is no slide starts the count again.
  for (let i = 0; i < 600 && (p.onSlope || p.wasOnSlope || p.slideLeft); i++) sim.step(NO_INPUT);
  step(sim, NO_INPUT, 2);
  assert.equal(p.slideJumps, 0);
  assert.ok(p.slideJumpTick > 0, "and stamps when");
});

test("with the slide's own button held the jump is a plain one", () => {
  const sim = hill();
  const p = body(sim);
  step(sim, NO_INPUT, 20);
  step(sim, LEFT, 2);
  sim.step({ jump: true, left: true, right: false });
  assert.ok(p.yVel > 10, "it jumps");
  assert.equal(p.slideJumps, 0, "and no slide jump is counted");
});

test("in the air after a slide jump, steering against the slide gets a fifth of the step", () => {
  const sim = hill();
  const p = body(sim);
  step(sim, NO_INPUT, 20);
  sim.step(JUMP);
  step(sim, NO_INPUT, 3);
  assert.deepEqual([p.onGround2, p.slideJumps, p.slideLeftLast, p.slideMoving], [false, 1, true, true]);
  const from = p.xVel;
  assert.ok(from < 0);
  sim.step(RIGHT);
  // Half the step × 0.2, and one and a half times that against the way it moves.
  near(p.xVel - from, A2 * 0.5 * Math.fround(0.2) * 1.5, "against the slide");
  const left = hill();
  const q = body(left);
  step(left, NO_INPUT, 20);
  left.step(JUMP);
  step(left, NO_INPUT, 3);
  const before = q.xVel;
  left.step(LEFT);
  near(q.xVel - before, -(A2 * 0.5), "with the slide");
});

test("landing on a slope of a radian or more that rises to the right leaves no slide jump", () => {
  // atan(3) is 71.6°. [gdp collidedWithSlopeInternal :157845-157846]
  const sim = steep(3);
  const p = body(sim);
  for (let i = 0; i < 300 && !p.onSlope; i++) sim.step(NO_INPUT);
  assert.deepEqual([p.onSlope, p.groundSlopeUphill, p.slideLeft, p.slideJumps], [true, true, true, 3]);
  near(p.slideAngle, Math.atan(3) * 57.296, "the angle", 1e-2);
  step(sim, NO_INPUT, 2);
  sim.step(JUMP);
  assert.equal(p.yVel, 0, "so the jump is refused");
  sim.step(NO_INPUT);
  const other = steep(3, true);
  const q = body(other);
  for (let i = 0; i < 300 && !q.onSlope; i++) other.step(NO_INPUT);
  assert.deepEqual([q.onSlope, q.groundSlopeUphill, q.slideRight, q.slideJumps], [true, false, true, 0], "one that falls to the right keeps them");
  step(other, NO_INPUT, 2);
  other.step(JUMP);
  assert.ok(q.yVel > 10, "and jumps");
});

test("a wall on the side it slides to gives the slide jumps back", () => {
  // A wall at the foot of the hill, in the slide's way.
  const wall: Placed[] = [45, 75, 105, 135].map((y) => ({ id: 1, x: 75, y }));
  const sim = hill(true, {}, false, wall);
  const p = body(sim);
  step(sim, NO_INPUT, 20);
  sim.step(JUMP);
  sim.step(NO_INPUT);
  for (let i = 0; i < 400 && !p.onSlope; i++) sim.step(NO_INPUT);
  assert.equal(p.slideJumps, 1);
  let reset = false;
  for (let i = 0; i < 600 && !reset; i++) {
    sim.step(NO_INPUT);
    reset = (p.slideJumps as number) === 0 && p.slideLeft;
  }
  assert.ok(reset, "the count is 0 again while it still slides");
  assert.ok(p.x >= 105 - 1e-6, `held by the wall, x ${p.x}`);
});

function world(over: Partial<PlayerWorld> = {}): PlayerWorld {
  return { emit: () => {}, spiderJump: () => {}, platformer: true, dual: false, fixGravityBug: false, boostSlide: false, ...over };
}

test("a platformer slope of 80° or more has no jump, and an Ice Block slope from 40°", () => {
  // [gdp updateJump :155439-155447]
  const tryJump = (degrees: number, ice: boolean, platformer = true): boolean => {
    const p = new Player(world({ platformer }), 1);
    p.onSlope = true;
    p.wasOnSlope = true;
    p.onGround = true;
    p.onGround2 = true;
    p.slopeAngle = (degrees * Math.PI) / 180;
    p.slopeIce = ice;
    p.pressButton();
    p.updateJump(A2);
    return p.yVel > 5;
  };
  assert.equal(tryJump(79, false), true);
  assert.equal(tryJump(81, false), false);
  assert.equal(tryJump(45, true), false);
  assert.equal(tryJump(39, true), true);
  assert.equal(tryJump(85, false, false), true, "a classic level's slope always has one");
});

test("sliding down a slope steeper than 80°, the player stands upright", () => {
  // [gdp updateSlopeRotation :144816-144828]
  const turn = (sliding: boolean): number => {
    const p = new Player(world(), 1);
    p.onSlope = true;
    p.slopeRotation = -1.45;
    p.slideAngle = 83;
    p.slideLeft = sliding;
    p.rotation = 0;
    for (let i = 0; i < 20; i++) p.updateSlopeRotation(0.25);
    return p.rotation;
  };
  assert.equal(turn(true), 0);
  assert.notEqual(turn(false), 0);
});

test("leaving a slope with a run bonus and the slide's button held turns the bonus into momentum", () => {
  // [gdp postCollision :158505-158520; switchedDirTo :159474; releaseButton :159540]
  const leave = (over: Partial<Player>): Player => {
    const p = new Player(world(), 1);
    p.wasOnSlope = true;
    p.onSlope = false;
    p.slopeRunSpeed = 0.5;
    p.slopeRun = true;
    Object.assign(p, over);
    p.leaveSlope();
    return p;
  };
  const kept = leave({ leftHeld: true, slideLeftLast: true });
  assert.deepEqual([kept.slideMomentum, kept.slopeRun, kept.slopeRunSpeed], [true, false, 0]);
  const other = leave({ rightHeld: true, slideLeftLast: true });
  assert.deepEqual([other.slideMomentum, other.slopeRunSpeed], [false, 0.5], "not with the other button");
  const none = leave({ slideLeftLast: true });
  assert.equal(none.slideMomentum, false, "nor with none");
});

test("the slide rides a snapshot and the state hash", () => {
  const sim = hill();
  const p = body(sim);
  step(sim, NO_INPUT, 20);
  sim.step(JUMP);
  step(sim, NO_INPUT, 5);
  const snap = sim.snapshot();
  const hash = sim.stateHash();
  const kept = [p.slideLeftLast, p.slideMoving, p.slideJumps, p.groundSlopeUphill, p.slideAngle, p.xVel];
  step(sim, NO_INPUT, 300);
  sim.restore(snap);
  const q = body(sim);
  assert.deepEqual([q.slideLeftLast, q.slideMoving, q.slideJumps, q.groundSlopeUphill, q.slideAngle, q.xVel], kept);
  assert.equal(sim.stateHash(), hash);
  q.slideJumps = 0;
  assert.notEqual(sim.stateHash(), hash, "the hash tells the slide jumps apart");
});
