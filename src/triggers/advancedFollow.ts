// Advanced Follow (3016) and its Edit / Re-Target triggers: per-object velocity
// steering at 240 Hz. See data/ref/gd-advanced-follow.md.

import type { AreaRandom } from "./area";
import type { Lcg } from "./rng";
import { flag, int, num, type TriggerSpec } from "./spec";
import { clampGroupId } from "../level/decode";

/** Random-bank slot offsets for Advanced Follow mod keys. */
export const ADV_FOLLOW_SLOT = {
  delay: 0,
  maxSpeed: 1,
  accel: 2,
  maxRange: 3,
  smooth: 6,
  nearDist: 6,
  drag: 7,
  nearAccel: 8,
  turnRate: 9,
  nearDrag: 9,
  slowTurn: 10,
  fastTurn: 11,
  slowThr: 12,
  fastThr: 13,
  brake: 14,
  brakeAng: 15,
  brakeTurn: 16,
  brakeThr: 16,
} as const;

const PI = 3.1416;
const DEG = 0.017453;

export interface GameObjectPhysics {
  owner: number;
  velX: number;
  velY: number;
  dirX: number;
  dirY: number;
  aimAngle: number;
  turnRate: number;
  stamp: number;
  lastMoveFrame: number;
  lastStepFrame: number;
}

export interface AdvFollowInstance {
  triggerIndex: number;
  followerGroup: number;
  followedTarget: number;
  controlId: number;
  rangeRefObject: number;
  actionOrdinal: number;
  paused: boolean;
  runOneSettlePass: boolean;
  removeMe: boolean;
  hasStarted: boolean;
}

export interface AdvFollowSnapshot {
  instances: AdvFollowInstance[];
  physics: Map<number, GameObjectPhysics>;
  dirtySort: boolean;
  nextOrdinal: number;
  history: PositionHistorySnapshot;
}

export interface AdvFollowHost {
  grp(id: number): number;
  groupMembers(group: number): readonly number[];
  mainObject(group: number): number;
  targetObject(group: number): number;
  objectPosition(index: number): [number, number];
  /**
   * GameObject's lastPosition (+1052): where the object stood before the
   * first move of the latest step that moved it, or where the level placed
   * it. Absent, the object is taken never to have moved.
   * [gdp GameObject::getLastPosition :173378-173381; resetObject :170022-170023]
   */
  objectLastPosition?(index: number): [number, number];
  /**
   * What the area triggers are pushing the object by this step (+568/+572),
   * which objectPosition includes. Absent, nothing.
   * [gdp GameObject::getUnmodifiedPosition :167217]
   */
  objectAreaOffset?(index: number): [number, number];
  objectRotation(index: number): number;
  objectId(index: number): number;
  objectGroups(index: number): readonly number[];
  specOf(index: number): TriggerSpec | undefined;
  player1(): [number, number];
  player2(): [number, number] | null;
  /** Point for followed target -3 (layer+852); absent → (0,0). */
  followPoint?(): [number, number];
  /**
   * Enter-effect group-copy slot for `getSpecialKey(group, key280, key281)`,
   * or 0 when the map has no entry (one plain-group pass).
   * [gdp processAdvancedFollowAction :453786-453818]
   */
  enterCopySlot?(specialKey: number): number;
  /**
   * Members of enter-effect copy `slot` for pass `pass` (0 or 1). Absent or
   * empty falls back to the plain follower group on pass 0.
   */
  copyGroupMembers?(slot: number, pass: number): readonly number[];
  /**
   * What a pass 1 member — a leader — carries: every object that moves and
   * turns with it, itself among them. Absent, a leader carries only itself.
   * [gdp processAdvancedFollowAction :453832-453836, :454385-454396 →
   *  getTargetGroup :425821-425827]
   */
  carriedBy?(slot: number, leader: number): readonly number[];
  noteMoved(group: number): void;
  markDirty(group: number): void;
  setMotion(index: number, dx: number, dy: number, drot: number): void;
}

/** Physics ticks per second for the position-history ring. */
const HISTORY_HZ = 240;
/** Default ring length: two seconds of 240 Hz samples. */
const DEFAULT_HISTORY_LEN = HISTORY_HZ * 2;

/**
 * `getSpecialKey(group, b1, b2)` for enter-effect / AdvFollow copy lookup.
 * [gdp GJBaseGameLayer::getSpecialKey :425770-425774]
 */
export function getSpecialKey(group: number, b1: boolean, b2: boolean): number {
  return 100000000 + (b1 ? 10000000 : 0) + (b2 ? 1000000 : 0) + group;
}

export interface PositionHistorySnapshot {
  samples: number;
  clock: number;
  lastSample: number;
  rings: Map<number, { len: number; base: number; xy: Float32Array }>;
  ring: Float32Array;
  nextBase: number;
  groupLast?: Map<number, Float32Array>;
}

/**
 * Per-target delayed positions for AdvFollow key 292.
 *
 * The layer keeps a clock that every physics step moves on by the time warp
 * in thousandths, and at the end of a step, once the clock is 1000 past the
 * last sample (or there has been none), writes each target's last position
 * into its ring: for a player where it stood as the step began, for the
 * camera where the last step left it. The samples are counted whether or not
 * anything is followed, from the first step of the attempt, and a read
 * allows for the part of a sample the clock is past the last one.
 * [gdp GJBaseGameLayer::updateSavePositionObjects :442920-442991 (the gate
 *  :442943, +828 and +964 :442945-442946, the slot :442985), called every
 *  step from update :469966; the clock +832, processCommands :464109;
 *  getSavedPosition :453471-453611 (the clock term :453503)]
 */
export class PositionHistory {
  private samples = 0;
  /** The layer's +832: the warp-scaled clock, in thousandths of a step. */
  private clock = 0;
  /** The layer's +828: the clock at the last sample, 0 before the first. */
  private lastSample = 0;
  /** Each ring's position as this step began, in the rings' order. */
  private pending = new Float32Array(0);
  private readonly rings = new Map<number, { len: number; base: number; xy: Float32Array }>();
  private ring = new Float32Array(0);
  private nextBase = 0;
  /**
   * A group target's main object as the history last saw it and its
   * lastPosition: x, y, last x, last y. The game samples a group by
   * GameObject::getLastPosition, which a step that moves the object stamps
   * with where it started that step, and which keeps that place once the
   * object stops. [gdp updateSavePositionObjects :442952-442956;
   *  getLastPosition :173378-173381; the stamp, moveObjects :427729-427740]
   */
  private groupLast = new Map<number, Float32Array>();

  capture(): PositionHistorySnapshot {
    return {
      samples: this.samples,
      clock: this.clock,
      lastSample: this.lastSample,
      rings: new Map([...this.rings.entries()].map(([k, v]) => [k, { len: v.len, base: v.base, xy: v.xy }])),
      ring: this.ring.slice(),
      nextBase: this.nextBase,
      groupLast: new Map([...this.groupLast].map(([k, v]) => [k, v.slice()])),
    };
  }

  restore(s: PositionHistorySnapshot): void {
    this.samples = s.samples;
    this.clock = s.clock ?? 0;
    this.lastSample = s.lastSample ?? 0;
    this.rings.clear();
    for (const [k, v] of s.rings) this.rings.set(k, { len: v.len, base: v.base, xy: v.xy });
    this.ring = s.ring.slice();
    this.nextBase = s.nextBase;
    this.groupLast = new Map([...(s.groupLast ?? [])].map(([k, v]) => [k, v.slice()]));
  }

  /** Whether target `id` has a ring. */
  has(id: number): boolean {
    return this.rings.has(id);
  }

  /** Samples of target `id`'s ring, 0 with none. */
  lengthOf(id: number): number {
    return this.rings.get(id)?.len ?? 0;
  }

  /** Ensures target `id` (-1/-2/-3 or group) has a ring of at least `len` samples. */
  ensure(id: number, len: number): void {
    const need = Math.max(2, Math.ceil(len));
    let r = this.rings.get(id);
    if (r && r.len >= need) return;
    const base = this.nextBase;
    this.nextBase += need;
    if (this.ring.length < this.nextBase * 2) {
      const grown = new Float32Array(Math.max(this.nextBase * 2, this.ring.length * 2 || 64));
      grown.set(this.ring);
      this.ring = grown;
    }
    if (r) {
      // Keep existing samples in the new longer slot.
      for (let i = 0; i < r.len; i++) {
        this.ring[(base + i) * 2] = this.ring[(r.base + i) * 2];
        this.ring[(base + i) * 2 + 1] = this.ring[(r.base + i) * 2 + 1];
      }
    }
    this.rings.set(id, { len: need, base, xy: this.ring });
  }

  /**
   * Before the follows move, once the step's Move triggers have: the clock
   * moves on by the time warp, and where every target stands is kept for the
   * sample the end of the step may take. That is the game's last position
   * for a player, which has not moved yet this step, its stored camera
   * point, and for a group its main object's lastPosition (see groupLast;
   * a group moved by a follow itself shows it a step later).
   * [gdp processCommands :464109 (lroundf into +832); getLastPosition and
   *  the layer's +1028 at updateSavePositionObjects :442957-442976]
   */
  begin(host: AdvFollowHost, timeWarp = 1): void {
    this.clock += Math.round(Math.fround(Math.fround(timeWarp) * 1000));
    if (this.pending.length < this.rings.size * 2) this.pending = new Float32Array(this.rings.size * 2);
    let k = 0;
    for (const id of this.rings.keys()) {
      let [x, y] = this.live(host, id);
      if (id > 0) [x, y] = this.lastOf(id, x, y);
      this.pending[k++] = x;
      this.pending[k++] = y;
    }
  }

  /**
   * A group's lastPosition, from where its main object stands after this
   * step's moves: a move this step makes it where the step started; with no
   * move it stays what it was. See groupLast.
   */
  private lastOf(id: number, x: number, y: number): [number, number] {
    const fx = Math.fround(x);
    const fy = Math.fround(y);
    let g = this.groupLast.get(id);
    if (!g) {
      g = Float32Array.of(fx, fy, fx, fy);
      this.groupLast.set(id, g);
    } else if (g[0] !== fx || g[1] !== fy) {
      g[2] = g[0];
      g[3] = g[1];
      g[0] = fx;
      g[1] = fy;
    }
    return [g[2], g[3]];
  }

  /**
   * The end of the step: a sample, when the clock is 1000 past the last one
   * or there has been none. The count goes up with no ring to write.
   * [gdp updateSavePositionObjects :442943-442946, :442985-442987]
   */
  commit(): void {
    if (this.lastSample !== 0 && this.lastSample + 1000 > this.clock) return;
    this.lastSample = this.clock;
    this.samples++;
    let k = 0;
    for (const r of this.rings.values()) {
      const slot = r.base + (this.samples % r.len);
      this.ring[slot * 2] = this.pending[k++];
      this.ring[slot * 2 + 1] = this.pending[k++];
    }
  }

  /** One whole step with nothing reading in between. */
  record(host: AdvFollowHost, timeWarp = 1): void {
    this.begin(host, timeWarp);
    this.commit();
  }

  /** What tells two histories with the same samples apart: how far the clock is past the last one. */
  get phase(): number {
    return this.clock - this.lastSample;
  }

  private live(host: AdvFollowHost, id: number): [number, number] {
    if (id === -1) return host.player1();
    if (id === -2) return host.player2() ?? [0, 0];
    if (id === -3) return host.followPoint?.() ?? [0, 0];
    const main = host.mainObject(id);
    if (main < 0) return [0, 0];
    return host.objectPosition(main);
  }

  /**
   * Position of `id` `delay` seconds ago. Live when delay ≤ 0; (0,0) when the
   * sample is older than the recorded history. The delay in steps is less
   * what the clock is past the last sample, so a delay under that reads the
   * newest sample as it is.
   * [gdp getSavedPosition :453503-453508]
   */
  get(host: AdvFollowHost, id: number, delay: number): [number, number] {
    if (!(delay > 0)) return this.live(host, id);
    const past = Math.fround(Math.fround((this.clock - this.lastSample) >>> 0) / 1000);
    const frames = Math.fround(Math.max(0, Math.fround(delay) / 0.00416666667 - past));
    const n = Math.ceil(frames);
    if (n >= this.samples) return [0, 0];
    const r = this.rings.get(id);
    if (!r) return [0, 0];
    let j = (this.samples % r.len) - n;
    if (j < 0) j += r.len;
    let k = j + 1;
    if (k >= r.len) k = 0;
    const t = n - frames;
    const i0 = (r.base + j) * 2;
    const i1 = (r.base + k) * 2;
    const x0 = this.ring[i0];
    const y0 = this.ring[i0 + 1];
    const x1 = this.ring[i1];
    const y1 = this.ring[i1 + 1];
    return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
  }
}

export function closestDirectionMod(x: number, m: number): number {
  if (x < -m) {
    const n = Math.ceil(Math.floor(Math.abs(x) / m) * 0.5);
    return x + n * (m + m);
  }
  if (x > m) {
    const n = Math.ceil(Math.floor(Math.abs(x) / m) * 0.5);
    return x - n * (m + m);
  }
  return x;
}

export function advVariance(rand: AreaRandom, object: number, slot: number): number {
  return rand.table[rand.index[object] + slot];
}

export function advModded(base: number, mod: number, object: number, slot: number, rand: AreaRandom): number {
  if (mod === 0) return base;
  return Math.fround(base + mod * advVariance(rand, object, slot));
}

export function pointAngle(p: [number, number]): number {
  return Math.atan2(p[1], p[0]);
}

export function ccpForAngle(a: number): [number, number] {
  return [Math.cos(a), Math.sin(a)];
}

export function normalize(p: [number, number]): [number, number] {
  const len = Math.hypot(p[0], p[1]);
  if (len <= 0) return [0, 0];
  return [p[0] / len, p[1] / len];
}

/**
 * The velocity an Advanced Follow starts an object with: `magnitude` along
 * `angleDeg`, measured from the way the first reference group's object last
 * moved (its lastPosition less its position), or, only when that group has
 * no object, from the second reference's object towards the follower. The
 * result is left as it comes: an angle of 0 is a hair off straight up.
 * [gdp GJBaseGameLayer::getFollowSpeedVal, gd-ida-decomp.cpp:428158-428216:
 *  the angle :428177, the first reference :428180-428191 (LABEL_7 skips the
 *  second), the second :428194-428202, :428206-428214]
 */
export function followSpeedVal(
  host: AdvFollowHost,
  objectIndex: number,
  refA: number,
  refB: number,
  angleDeg: number,
  magnitude: number,
): [number, number] {
  let a = Math.fround((90 - angleDeg) * DEG);
  let dx = 0;
  let dy = 0;
  let found = false;
  if (refA > 0) {
    const o = host.targetObject(refA);
    if (o >= 0) {
      found = true;
      const pos = host.objectPosition(o);
      const last = host.objectLastPosition?.(o) ?? pos;
      dx = Math.fround(Math.fround(last[0]) - Math.fround(pos[0]));
      dy = Math.fround(Math.fround(last[1]) - Math.fround(pos[1]));
    }
  }
  if (!found && refB > 0) {
    const o = host.targetObject(refB);
    if (o >= 0) {
      const pos = host.objectPosition(o);
      const here = host.objectPosition(objectIndex);
      dx = here[0] - pos[0];
      dy = here[1] - pos[1];
    }
  }
  if (dx !== 0 || dy !== 0) a = Math.fround(a + Math.fround(Math.atan2(dy, dx) + 1.57079633));
  const [cx, cy] = ccpForAngle(a);
  return [Math.fround(cx * magnitude), Math.fround(cy * magnitude)];
}

export function newPhysics(owner: number): GameObjectPhysics {
  return {
    owner,
    velX: 0,
    velY: 0,
    dirX: 0,
    dirY: 0,
    aimAngle: 0,
    turnRate: 0,
    stamp: 0,
    lastMoveFrame: 0,
    lastStepFrame: 0,
  };
}

export function clonePhysics(p: GameObjectPhysics): GameObjectPhysics {
  return { ...p };
}

export function cloneAdvFollow(s: AdvFollowSnapshot): AdvFollowSnapshot {
  return {
    instances: s.instances.map((i) => ({ ...i })),
    physics: new Map([...s.physics.entries()].map(([k, v]) => [k, clonePhysics(v)])),
    dirtySort: s.dirtySort,
    nextOrdinal: s.nextOrdinal,
    history: {
      samples: s.history.samples,
      clock: s.history.clock,
      lastSample: s.history.lastSample,
      rings: new Map([...s.history.rings.entries()].map(([k, v]) => [k, { len: v.len, base: v.base, xy: v.xy }])),
      ring: s.history.ring.slice(),
      nextBase: s.history.nextBase,
    },
  };
}

function emptyHistory(): PositionHistorySnapshot {
  return { samples: 0, clock: 0, lastSample: 0, rings: new Map(), ring: new Float32Array(0), nextBase: 0 };
}

/**
 * What an Advanced Follow or a Re-Target follows: -1 player 1, -2 player 2,
 * -3 the camera point, else the group of key 71.
 * [gdp AdvancedFollowTriggerObject::getAdvancedFollowID :305588-305601]
 */
export function followedTargetOf(spec: TriggerSpec): number {
  if (flag(spec, 138)) return -1;
  if (flag(spec, 200)) return -2;
  if (flag(spec, 201)) return -3;
  // +1280, kept within 0 to 9999. [gdp EffectGameObject::setTargetID2 :308772-308782]
  return clampGroupId(int(spec, 71));
}

function sortPriority(spec: TriggerSpec): number {
  return int(spec, 365);
}

function instanceKey(inst: AdvFollowInstance): string {
  return `${inst.triggerIndex}:${inst.followerGroup}:${inst.followedTarget}:${inst.controlId}`;
}

function mag(x: number, y: number): number {
  return Math.hypot(x, y);
}

function clampTurn(w: number, err: number): number {
  if (err === 0) return 0;
  return Math.sign(err) * Math.min(Math.abs(w), Math.abs(err));
}

export class AdvancedFollowSystem {
  private instances: AdvFollowInstance[] = [];
  private readonly physics = new Map<number, GameObjectPhysics>();
  private dirtySort = false;
  private nextOrdinal = 0;
  readonly history = new PositionHistory();

  /**
   * Something is running or has yet to be cleared: an action, or a velocity
   * record the next step's purge has not dropped.
   * [gdp GJBaseGameLayer::processAdvancedFollowActions :466117-466164]
   */
  get active(): boolean {
    return this.instances.length > 0 || this.physics.size > 0;
  }

  capture(): AdvFollowSnapshot {
    return cloneAdvFollow({
      instances: this.instances,
      physics: this.physics,
      dirtySort: this.dirtySort,
      nextOrdinal: this.nextOrdinal,
      history: this.history.capture(),
    });
  }

  restore(s: AdvFollowSnapshot): void {
    this.instances = s.instances.map((i) => ({ ...i }));
    this.physics.clear();
    for (const [k, v] of s.physics) this.physics.set(k, clonePhysics(v));
    this.dirtySort = s.dirtySort;
    this.nextOrdinal = s.nextOrdinal;
    this.history.restore(s.history ?? emptyHistory());
  }

  hash(): number {
    let h = 0x9e3779b9;
    h = Math.imul(h ^ this.instances.length, 0x01000193);
    for (const inst of this.instances) {
      h = Math.imul(h ^ inst.triggerIndex, 0x01000193);
      h = Math.imul(h ^ inst.followerGroup, 0x01000193);
      h = Math.imul(h ^ inst.followedTarget, 0x01000193);
      h = Math.imul(h ^ (inst.paused ? 1 : 0) ^ (inst.removeMe ? 2 : 0), 0x01000193);
    }
    for (const [id, ph] of this.physics) {
      h = Math.imul(h ^ id, 0x01000193);
      h = Math.imul(h ^ (ph.velX * 1000), 0x01000193);
      h = Math.imul(h ^ (ph.velY * 1000), 0x01000193);
    }
    h = Math.imul(h ^ this.history.phase, 0x01000193);
    return h >>> 0;
  }

  trigger(spec: TriggerSpec, host: AdvFollowHost): void {
    const followerGroup = host.grp(clampGroupId(int(spec, 51)));
    const followedTarget = followedTargetOf(spec);
    const controlId = int(spec, 534);
    const key = `${spec.index}:${followerGroup}:${followedTarget}:${controlId}`;
    this.ensureHistory(followedTarget);
    for (const inst of this.instances) {
      if (instanceKey(inst) !== key) continue;
      inst.paused = false;
      inst.runOneSettlePass = false;
      inst.actionOrdinal = ++this.nextOrdinal;
      this.dirtySort = true;
      return;
    }
    this.instances.push({
      triggerIndex: spec.index,
      followerGroup,
      followedTarget,
      controlId,
      rangeRefObject: 0,
      actionOrdinal: ++this.nextOrdinal,
      paused: false,
      runOneSettlePass: false,
      removeMe: false,
      hasStarted: false,
    });
    this.dirtySort = true;
  }

  /**
   * As the level loads: a ring for everything an Advanced Follow or a
   * Re-Target can come to follow, so each is sampled from the first step.
   * [gdp updateSpecialGroupData :467057 (the ring list is made at set-up)]
   */
  register(spec: TriggerSpec): void {
    this.prepare([spec]);
  }

  /**
   * The rings of the whole level, made once as it loads. Each Advanced
   * Follow asks for ceil((delay + its random part) / (1/240)) + 1 samples of
   * what it follows; a Re-Target adds what it follows to every Advanced
   * Follow it can reach (by control id with key 535, else by the trigger's
   * own groups); ids a Spawn remap joins share their sets and their lengths;
   * and each target keeps the longest length asked of it. `links` are the
   * (from, to) pairs of every Spawn remap in the level.
   * [gdp GJBaseGameLayer::prepareSavePositionObjects :466589-467035:
   *  saveAdvFollowSetup :466333-466395 (the length :466345-466348), the
   *  remap spread :466729-466782, the Re-Targets :466783-466802, the longest
   *  per target :466809-466829, the lengths' spread :466830-466864]
   * Not ported: a group target is the object that was its main object at
   * load (:466871-466879); here it is looked up again at every sample.
   */
  prepare(specs: Iterable<TriggerSpec>, links: Iterable<readonly [number, number]> = []): void {
    interface Setup {
      targets: Set<number>;
      groups: Set<number>;
      controls: Set<number>;
      frames: number;
    }
    const setups: Setup[] = [];
    const edits: TriggerSpec[] = [];
    const seen = new Set<number>();
    for (const spec of specs) {
      if (spec.id === 3661) edits.push(spec);
      if (spec.id !== 3016) continue;
      const frames = Math.trunc(
        Math.fround(Math.ceil(Math.fround(Math.fround(num(spec, 292) + num(spec, 293)) / 0.00416666667)) + 1),
      );
      const setup: Setup = { targets: new Set(), groups: new Set(spec.groups), controls: new Set(), frames };
      for (const g of spec.groups) seen.add(g);
      const control = int(spec, 534);
      if (control > 0) {
        setup.controls.add(control);
        seen.add(control);
      }
      const target = followedTargetOf(spec);
      if (target !== 0) {
        setup.targets.add(target);
        seen.add(target);
      }
      setups.push(setup);
    }
    if (setups.length === 0) return;
    const linked = new Map<number, Set<number>>();
    const link = (a: number, b: number): void => {
      let set = linked.get(a);
      if (!set) linked.set(a, (set = new Set()));
      set.add(b);
    };
    for (const [from, to] of links) {
      link(from, to);
      link(to, from);
    }
    const queue = [...seen];
    for (let q = 0; q < queue.length; q++) {
      const id = queue[q];
      for (const other of linked.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        queue.push(other);
        for (const s of setups) {
          if (s.groups.has(id)) s.groups.add(other);
          if (s.controls.has(id)) s.controls.add(other);
          if (s.targets.has(id)) s.targets.add(other);
        }
      }
    }
    for (const e of edits) {
      const sel = clampGroupId(int(e, 51));
      for (const s of setups) {
        if ((flag(e, 535) ? s.controls : s.groups).has(sel)) s.targets.add(followedTargetOf(e));
      }
    }
    const frames = new Map<number, number>();
    for (const s of setups) for (const t of s.targets) frames.set(t, Math.max(s.frames, frames.get(t) ?? 0));
    const spread = [...frames.keys()];
    const queued = new Set(spread);
    for (let q = 0; q < spread.length; q++) {
      const len = frames.get(spread[q]) ?? 0;
      for (const other of linked.get(spread[q]) ?? []) {
        if (!queued.has(other)) {
          queued.add(other);
          spread.push(other);
        }
        frames.set(other, Math.max(len, frames.get(other) ?? 0));
      }
    }
    for (const [target, len] of frames) {
      if (target !== 0 && len > 0) this.history.ensure(target, len);
    }
  }

  /**
   * A ring for a target the load did not give one, which only a level this
   * was not prepared for can need. One that has a ring keeps it as it is:
   * the game makes them all at load and never grows one.
   * [gdp prepareSavePositionObjects :466589, called once from
   *  updateSpecialGroupData :467057]
   */
  private ensureHistory(followedTarget: number): void {
    if (followedTarget === 0 || this.history.has(followedTarget)) return;
    this.history.ensure(followedTarget, DEFAULT_HISTORY_LEN);
  }

  /**
   * Stop (0), pause (1) or resume (2) the instances of one trigger, or of
   * one control id. Any other mode changes nothing.
   * [gdp GJBaseGameLayer::controlAdvancedFollowCommand :422158-422186]
   */
  control(triggerIndex: number, controlId: number, mode: number): void {
    for (const inst of this.instances) {
      const hit = triggerIndex >= 0 ? inst.triggerIndex === triggerIndex : inst.controlId === controlId;
      if (!hit) continue;
      if (mode === 1) {
        inst.paused = true;
        inst.runOneSettlePass = true;
      } else if (mode === 2) {
        inst.paused = false;
        inst.runOneSettlePass = false;
      } else if (mode === 0) {
        inst.paused = false;
        inst.runOneSettlePass = false;
        inst.removeMe = true;
      }
    }
  }

  /**
   * Edit Advanced Follow (3660): a one-time change to the velocity of the
   * objects that already have one. By control id (key 535) it is the
   * followers of every running action with that id; otherwise the objects
   * of group key 51. Key 51 is the remapped value either way.
   * [gdp GJBaseGameLayer::triggerAdvancedFollowEditCommand :442315-442370;
   *  applyRemap rewrites +1276 :455315-455338]
   */
  edit(spec: TriggerSpec, host: AdvFollowHost, rng: Lcg): void {
    const byControl = flag(spec, 535);
    const group = host.grp(clampGroupId(int(spec, 51)));
    if (byControl) {
      for (const inst of this.instances) {
        if (inst.controlId !== group) continue;
        this.editFollowerGroup(inst, spec, host, rng);
      }
      return;
    }
    for (const idx of host.groupMembers(group)) this.modifyObjectPhysics(idx, spec, host, rng);
  }

  /**
   * Re-Target Advanced Follow (3661): by control id (key 535) every action
   * with that id; otherwise every action started by an Advanced Follow
   * trigger that is a member of group key 51. The followers' own group is
   * never what selects.
   * [gdp GJBaseGameLayer::triggerAdvancedFollowEditCommand :442373-442434]
   */
  retarget(spec: TriggerSpec, host: AdvFollowHost): void {
    const newTarget = followedTargetOf(spec);
    if (newTarget === 0 && !flag(spec, 138) && !flag(spec, 200) && !flag(spec, 201)) return;
    this.ensureHistory(newTarget);
    const sel = host.grp(clampGroupId(int(spec, 51)));
    if (flag(spec, 535)) {
      for (const inst of this.instances) if (inst.controlId === sel) inst.followedTarget = newTarget;
      return;
    }
    for (const idx of host.groupMembers(sel)) {
      if (host.objectId(idx) !== 3016) continue;
      for (const inst of this.instances) if (inst.triggerIndex === idx) inst.followedTarget = newTarget;
    }
  }

  /**
   * One physics step. The history's clock and sample run on every step of
   * the attempt, followed or not; `loading` is a step of a start position's
   * warm-up, which has neither.
   * [gdp GJBaseGameLayer::update :469850 (processCommands), :469966
   *  (updateSavePositionObjects); loadUpToPosition :469465-469503 has
   *  neither]
   */
  step(
    dt240: number,
    frame: number,
    host: AdvFollowHost,
    rand: AreaRandom,
    rng: Lcg,
    timeWarp = 1,
    loading = false,
  ): void {
    if (!loading) this.history.begin(host, timeWarp);
    if (this.instances.length > 0) this.stepInstances(dt240, frame, host, rand, rng);
    // Every velocity record not stamped this step goes, with or without an
    // action running: one stamped as its last action ended lasts one step more.
    // [gdp GJBaseGameLayer::processAdvancedFollowActions :466124-466164]
    if (this.physics.size > 0) {
      for (const [id, ph] of [...this.physics.entries()]) {
        if (ph.lastMoveFrame < frame) this.physics.delete(id);
      }
    }
    if (!loading) this.history.commit();
  }

  private stepInstances(dt240: number, frame: number, host: AdvFollowHost, rand: AreaRandom, rng: Lcg): void {
    if (this.dirtySort) {
      // By priority (key 365), highest first. The tie-break is a trigger
      // field nothing ever sets, so equals keep the order they stand in; a
      // re-triggered action is not moved behind its peers. (The game's sort
      // is only stable up to 16 actions; past that its order is not ported.)
      // [gdp processAdvancedFollowActions :465995-466027; compAdvFollowSort
      //  :415111-415126; +1860 only ever 0 :305382]
      this.instances.sort((a, b) => {
        const sa = host.specOf(a.triggerIndex);
        const sb = host.specOf(b.triggerIndex);
        const pa = sa ? sortPriority(sa) : 0;
        const pb = sb ? sortPriority(sb) : 0;
        return pb - pa;
      });
      this.dirtySort = false;
    }
    for (const inst of this.instances) {
      if (inst.paused) {
        if (!inst.runOneSettlePass) continue;
        inst.runOneSettlePass = false;
        this.processInstance(inst, true, dt240, frame, host, rand, rng);
      } else {
        this.processInstance(inst, inst.removeMe, dt240, frame, host, rand, rng);
      }
    }
    this.instances = this.instances.filter((i) => !i.removeMe);
  }

  /**
   * The followers of one action, chosen as the action itself chooses them:
   * the plain group, or the two lists of its target group when it has one.
   * [gdp triggerAdvancedFollowEditCommand :442329-442360]
   */
  private editFollowerGroup(inst: AdvFollowInstance, spec: TriggerSpec, host: AdvFollowHost, rng: Lcg): void {
    const tspec = host.specOf(inst.triggerIndex);
    const special = getSpecialKey(inst.followerGroup, !!tspec && flag(tspec, 280), !!tspec && flag(tspec, 281));
    const slot = host.enterCopySlot?.(special) ?? 0;
    if (slot <= 0) {
      for (const idx of host.groupMembers(inst.followerGroup)) this.modifyObjectPhysics(idx, spec, host, rng);
      return;
    }
    for (let pass = 0; pass < 2; pass++) {
      for (const idx of host.copyGroupMembers?.(slot, pass) ?? []) this.modifyObjectPhysics(idx, spec, host, rng);
    }
  }

  /**
   * Scales the velocity an object has, once, and adds a start speed. An
   * object with no velocity record is left alone and draws nothing; one
   * with a record always draws for x, y and the speed, and for the angle
   * only when the speed is not 0.
   * [gdp GJBaseGameLayer::modifyGroupPhysics :439520-439545 (only objects
   *  found in the layer's +920 map); modifyObjectPhysics :428247-428282]
   */
  private modifyObjectPhysics(objectIndex: number, spec: TriggerSpec, host: AdvFollowHost, rng: Lcg): void {
    const ph = this.physics.get(objectIndex);
    if (!ph) return;
    const sx = Math.fround(num(spec, 566) + Math.fround(num(spec, 567) * rng.next01()));
    const sy = Math.fround(num(spec, 568) + Math.fround(num(spec, 569) * rng.next01()));
    ph.velX = Math.fround(ph.velX * sx);
    ph.velY = Math.fround(ph.velY * sy);
    const speed = Math.fround(num(spec, 300) + num(spec, 301) * rng.next01());
    if (speed !== 0) {
      const angle = Math.fround(num(spec, 563) + num(spec, 564) * rng.next01());
      const [kx, ky] = followSpeedVal(host, objectIndex, int(spec, 560), int(spec, 565), angle, speed);
      if (!flag(spec, 306)) ph.velY = Math.fround(ph.velY + ky);
      if (!flag(spec, 307)) ph.velX = Math.fround(ph.velX + kx);
    }
  }

  private getPhysics(objectIndex: number, frame: number): GameObjectPhysics {
    let ph = this.physics.get(objectIndex);
    if (!ph) {
      ph = newPhysics(objectIndex);
      this.physics.set(objectIndex, ph);
    }
    ph.stamp = frame;
    return ph;
  }

  private savedPosition(host: AdvFollowHost, followedTarget: number, delay: number): [number, number] {
    return this.history.get(host, followedTarget, delay);
  }

  private skipTarget(followedTarget: number, delay: number, target: [number, number]): boolean {
    if (target[0] !== 0 || target[1] !== 0) return false;
    if (followedTarget < 0) return false;
    if (delay > 0) return true;
    if (followedTarget > 0) return true;
    return false;
  }

  private processInstance(
    inst: AdvFollowInstance,
    settlePass: boolean,
    dt240: number,
    frame: number,
    host: AdvFollowHost,
    rand: AreaRandom,
    rng: Lcg,
  ): void {
    const spec = host.specOf(inst.triggerIndex);
    if (!spec) return;
    // Enter-effect group copies: when the special-key map has an entry, walk
    // the copy array over one or two passes instead of the plain group.
    // [gdp processAdvancedFollowAction :453786-453818]
    const special = getSpecialKey(inst.followerGroup, flag(spec, 280), flag(spec, 281));
    const copySlot = host.enterCopySlot?.(special) ?? 0;
    const passes = copySlot <= 0 ? 1 : 2;
    for (let pass = 0; pass < passes; pass++) {
      const members =
        copySlot > 0 ? (host.copyGroupMembers?.(copySlot, pass) ?? []) : host.groupMembers(inst.followerGroup);
      if (members.length === 0 && copySlot <= 0) continue;
      for (const obj of members) {
        const ph = this.getPhysics(obj, frame);
        if (ph.lastStepFrame >= frame) continue;
        // A leader's move is its whole piece's. [:453830-453846]
        const carried = pass === 1 ? (host.carriedBy?.(copySlot, obj) ?? [obj]) : null;
        if (settlePass) {
          if (ph.lastMoveFrame < frame) {
            ph.lastMoveFrame = frame;
            if (carried) for (const c of carried) host.setMotion(c, 0, 0, 0);
            else host.setMotion(obj, 0, 0, 0);
          }
          continue;
        }
        this.processObject(inst, spec, obj, ph, dt240, frame, host, rand, rng, carried);
      }
    }
  }

  private processObject(
    inst: AdvFollowInstance,
    spec: TriggerSpec,
    obj: number,
    ph: GameObjectPhysics,
    dt: number,
    frame: number,
    host: AdvFollowHost,
    rand: AreaRandom,
    rng: Lcg,
    carried: readonly number[] | null = null,
  ): void {
    const delay = advModded(num(spec, 292), num(spec, 293), obj, ADV_FOLLOW_SLOT.delay, rand);
    const pos = host.objectPosition(obj);
    let target = this.savedPosition(host, inst.followedTarget, delay);
    if (inst.followedTarget < 0) target = [target[0], pos[1]];
    if (this.skipTarget(inst.followedTarget, delay, target)) return;
    let dx = target[0] - pos[0];
    let dy = target[1] - pos[1];
    const dist = mag(dx, dy);
    const xOnly = flag(spec, 306);
    const yOnly = flag(spec, 307);
    const maxSpeed = advModded(num(spec, 298), num(spec, 299), obj, ADV_FOLLOW_SLOT.maxSpeed, rand);
    let accel = advModded(num(spec, 334), num(spec, 335), obj, ADV_FOLLOW_SLOT.accel, rand) * 0.01;
    const maxRange = advModded(num(spec, 308), num(spec, 309), obj, ADV_FOLLOW_SLOT.maxRange, rand);
    if (xOnly) dy = 0;
    else if (yOnly) dx = 0;
    const rangeDist = dist;
    if (maxRange !== 0 && rangeDist > maxRange) return;

    if (!inst.hasStarted) {
      const speed = Math.fround(num(spec, 300) + num(spec, 301) * rng.next01());
      if (speed !== 0) {
        const angle = Math.fround(num(spec, 563) + num(spec, 564) * rng.next01());
        const [kx, ky] = followSpeedVal(host, obj, int(spec, 560), int(spec, 565), angle, speed);
        const mode572 = int(spec, 572);
        if (ph.lastMoveFrame !== 0 && mode572 === 1) {
          // leave velocity
        } else if (ph.lastMoveFrame !== 0 && mode572 === 2) {
          if (!xOnly) ph.velY = Math.fround(ph.velY + ky);
          if (!yOnly) ph.velX = Math.fround(ph.velX + kx);
        } else {
          if (!xOnly) ph.velY = ky;
          if (!yOnly) ph.velX = kx;
        }
      }
    }
    inst.hasStarted = true;
    ph.lastMoveFrame = frame;
    if (flag(spec, 571)) ph.lastStepFrame = frame;

    const mode = int(spec, 367);
    if (mode === 2) this.integrateMode2(spec, obj, ph, dx, dy, dist, dt, rand, xOnly, yOnly, accel);
    else if (mode === 1) this.integrateMode1(spec, obj, ph, dx, dy, dist, dt, rand, xOnly, yOnly, accel);
    else this.integrateMode0(spec, obj, ph, dx, dy, dt, rand, xOnly, yOnly);

    if (mode !== 2) {
      if (dist >= num(spec, 364)) ph.aimAngle = pointAngle([ph.velX, ph.velY]);
      const turnDiv = Math.max(1, num(spec, 363));
      const step = closestDirectionMod(ph.aimAngle - pointAngle([ph.dirX, ph.dirY]), PI) / turnDiv;
      const [nx, ny] = ccpForAngle(pointAngle([ph.dirX, ph.dirY]) + step);
      ph.dirX = nx;
      ph.dirY = ny;
    }

    let rot = 0;
    if (flag(spec, 339)) {
      const want = Math.fround(90 - pointAngle([ph.dirX, ph.dirY]) * 57.296 + num(spec, 340));
      rot = closestDirectionMod(want - host.objectRotation(obj), 180) * 0.25;
    }

    const vmag = xOnly ? Math.abs(ph.velX) : yOnly ? Math.abs(ph.velY) : mag(ph.velX, ph.velY);
    if (vmag > maxSpeed && maxSpeed > 0) {
      const s = maxSpeed / vmag;
      if (xOnly) ph.velX *= s;
      else if (yOnly) ph.velY *= s;
      else {
        ph.velX *= s;
        ph.velY *= s;
      }
    }

    let stepX = ph.velX * dt;
    let stepY = ph.velY * dt;
    if (xOnly) stepY = 0;
    else if (yOnly) stepX = 0;
    if (!carried) {
      if (stepX !== 0 || stepY !== 0 || rot !== 0) host.setMotion(obj, stepX, stepY, rot);
      return;
    }
    // A leader: the step moves everything it carries, and the turn swings
    // the piece about the leader where the step has just put it. The game
    // then adds the step once more to each of them, so a led piece that is
    // turning covers twice the ground. The swing is worked out on where the
    // leader and each object stand without the area triggers' push, and the
    // change it makes is added to where they are.
    // [gdp processAdvancedFollowAction :454378-454397 (moveObjects, then
    //  rotateObjects about the leader's getUnmodifiedPosition with the step
    //  as its offset); GJBaseGameLayer::rotateObjects :427487-427607 (the
    //  position less +568/+572 :427553-427563, the swing and the offset
    //  :427583-427588, rotateObject :427589); 2.209 the same at
    //  GJBaseGameLayer::processAdvancedFollowAction LAB_00ae329c-LAB_00ae32d0]
    const moved = stepX !== 0 || stepY !== 0;
    if (moved) for (const c of carried) host.setMotion(c, stepX, stepY, 0);
    if (rot === 0) return;
    const unmodified = (i: number): [number, number] => {
      const at = host.objectPosition(i);
      const push = host.objectAreaOffset?.(i);
      return push ? [at[0] - push[0], at[1] - push[1]] : at;
    };
    const [lx, ly] = unmodified(obj);
    const rad = (-rot * Math.PI) / 180; // clockwise positive, like key 6
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const offX = moved ? stepX : 0;
    const offY = moved ? stepY : 0;
    const turns: [number, number, number][] = [];
    for (const c of carried) {
      const [px, py] = unmodified(c);
      const tx = px - lx;
      const ty = py - ly;
      turns.push([c, lx + tx * cos - ty * sin + offX - px, ly + tx * sin + ty * cos + offY - py]);
    }
    for (const [c, mx, my] of turns) host.setMotion(c, mx, my, rot);
  }

  private integrateMode0(
    spec: TriggerSpec,
    obj: number,
    ph: GameObjectPhysics,
    dx: number,
    dy: number,
    dt: number,
    rand: AreaRandom,
    xOnly: boolean,
    yOnly: boolean,
  ): void {
    let smooth = advModded(num(spec, 361), num(spec, 362), obj, ADV_FOLLOW_SLOT.smooth, rand);
    if (smooth <= 1) smooth = 1;
    const vx = dx / smooth;
    const vy = dy / smooth;
    if (!xOnly) ph.velY = vy;
    if (!yOnly) ph.velX = vx;
  }

  private integrateMode1(
    spec: TriggerSpec,
    obj: number,
    ph: GameObjectPhysics,
    dx: number,
    dy: number,
    dist: number,
    dt: number,
    rand: AreaRandom,
    xOnly: boolean,
    yOnly: boolean,
    accel: number,
  ): void {
    const nearDist = advModded(num(spec, 359), num(spec, 360), obj, ADV_FOLLOW_SLOT.nearDist, rand);
    let drag = advModded(num(spec, 558), num(spec, 559), obj, ADV_FOLLOW_SLOT.drag, rand) * 0.01;
    const [dirX, dirY] = normalize([dx, dy]);
    if (nearDist > 0 && dist < nearDist) {
      const t = 1 - dist / nearDist;
      const nearAcc = advModded(num(spec, 357), num(spec, 358), obj, ADV_FOLLOW_SLOT.nearAccel, rand) * 0.01;
      const nearDrag = advModded(num(spec, 561), num(spec, 562), obj, ADV_FOLLOW_SLOT.nearDrag, rand) * 0.01;
      accel = Math.fround(accel + t * (nearAcc - accel));
      drag = Math.fround(drag + t * (nearDrag - drag));
    }
    if (drag !== 0) {
      const fx = ph.velX - ph.velX * (drag * dt);
      const fy = ph.velY - ph.velY * (drag * dt);
      if (!xOnly) ph.velY = fy;
      if (!yOnly) ph.velX = fx;
    }
    const ax = dirX * (accel * dt);
    const ay = dirY * (accel * dt);
    if (!xOnly) ph.velY = Math.fround(ph.velY + ay);
    if (!yOnly) ph.velX = Math.fround(ph.velX + ax);
  }

  private integrateMode2(
    spec: TriggerSpec,
    obj: number,
    ph: GameObjectPhysics,
    dx: number,
    dy: number,
    dist: number,
    dt: number,
    rand: AreaRandom,
    xOnly: boolean,
    yOnly: boolean,
    accel: number,
  ): void {
    const [dirX, dirY] = normalize([dx, dy]);
    if (ph.dirX === 0 && ph.dirY === 0) {
      ph.dirX = dirX;
      ph.dirY = dirY;
    }
    let turn = advModded(num(spec, 316), num(spec, 317), obj, ADV_FOLLOW_SLOT.turnRate, rand) * 0.01;
    const slowTurn = advModded(num(spec, 318), num(spec, 319), obj, ADV_FOLLOW_SLOT.slowTurn, rand) * 0.01;
    const fastTurn = advModded(num(spec, 320), num(spec, 321), obj, ADV_FOLLOW_SLOT.fastTurn, rand) * 0.01;
    const slowThr = advModded(num(spec, 322), num(spec, 323), obj, ADV_FOLLOW_SLOT.slowThr, rand);
    const fastThr = advModded(num(spec, 324), num(spec, 325), obj, ADV_FOLLOW_SLOT.fastThr, rand);
    let brake = advModded(num(spec, 326), num(spec, 327), obj, ADV_FOLLOW_SLOT.brake, rand) * 0.01;
    const brakeAng = advModded(num(spec, 328), num(spec, 329), obj, ADV_FOLLOW_SLOT.brakeAng, rand) * DEG;
    const brakeTurn = advModded(num(spec, 330), num(spec, 331), obj, ADV_FOLLOW_SLOT.brakeTurn, rand) * 0.01;
    const brakeThr = advModded(num(spec, 332), num(spec, 333), obj, ADV_FOLLOW_SLOT.brakeThr, rand);
    const speed = mag(ph.velX, ph.velY);
    if (flag(spec, 337) && speed <= slowThr) turn = slowTurn;
    else if (flag(spec, 338) && speed >= fastThr && fastThr > 0) turn = fastTurn;
    const err = closestDirectionMod(pointAngle([dirX, dirY]) - pointAngle([ph.dirX, ph.dirY]), PI);
    if (brake > 0 && Math.abs(err) > brakeAng && speed > brakeThr) turn = brakeTurn;
    ph.turnRate = Math.fround(ph.turnRate + (turn - ph.turnRate) / 10);
    let w = clampTurn(ph.turnRate, err);
    if (w !== 0) {
      const c = Math.cos(w * dt);
      const s = Math.sin(w * dt);
      const vx0 = ph.velX;
      const vy0 = ph.velY;
      if (!xOnly) ph.velY = Math.fround(vx0 * s + vy0 * c);
      if (!yOnly) ph.velX = Math.fround(vx0 * c - vy0 * s);
      const [nx, ny] = ccpForAngle(pointAngle([ph.dirX, ph.dirY]) + w * dt);
      ph.dirX = nx;
      ph.dirY = ny;
    }
    if (brake > 0 && Math.abs(err - w) - brakeAng > 0) {
      const bx = Math.min(Math.abs(brake * ph.dirX * dt), Math.abs(ph.velX)) * Math.sign(ph.velX || 1);
      const by = Math.min(Math.abs(brake * ph.dirY * dt), Math.abs(ph.velY)) * Math.sign(ph.velY || 1);
      if (!xOnly) ph.velY = Math.fround(ph.velY - by);
      if (!yOnly) ph.velX = Math.fround(ph.velX - bx);
      accel = 0;
    }
    const pushAlong = flag(spec, 305);
    const pushX = pushAlong ? dirX : ph.dirX;
    const pushY = pushAlong ? dirY : ph.dirY;
    if (!xOnly) ph.velY = Math.fround(ph.velY + accel * pushY * dt);
    if (!yOnly) ph.velX = Math.fround(ph.velX + accel * pushX * dt);
  }
}
