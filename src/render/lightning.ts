// The game's lightning (cocos2d::CCLightning) and the flash that goes with
// it: a jagged line between two level points, drawn additive and faded out,
// and for a teleport a brief brightening of the background and ground.
//
// [gdp GJBaseGameLayer::lightningFlash :433247-433306; cocos2d::CCLightning
//  getNextRandom :34072-34079, drawLightning :34095-34140, draw :34158-34207,
//  strike :34269-34280, initWithStrikePoint :34296-34331;
//  GJBaseGameLayer::visitWithColorFlash :433457-433523]

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS, SHAPE, SHAPE_BYTE } from "../engine/gl/spriteBatch";
import type { HsvShift } from "../level/types";
import { applyHsv, type Rgb } from "./colors";
import type { EffectQuad } from "./effects";

/** A bolt's displacement unless the caller gives one, and where the halving stops. [:34314, :34316] */
export const BOLT_DISPLACE = 160;
const BOLT_MIN_DISPLACE = 8;
/** The most points a bolt draws: the game's buffer holds 200. [:34317] */
const BOLT_MAX_POINTS = 200;

/** A teleport's bolt: 4 wide, 0.2 s, displaced by 100, with the flash. [gdp teleportPlayer :462447] */
export const TELEPORT_BOLT = { width: 4, duration: 0.2, displace: 100, flash: true } as const;
/** A checkpoint's: 5 wide, 0.5 s, the default displacement, no flash. [gdp checkpointActivated :433361] */
export const CHECKPOINT_BOLT = { width: 5, duration: 0.5, displace: 0, flash: false } as const;
/**
 * A size portal's: 5 wide, 0.5 s, the default displacement, with the flash,
 * which blinks as no displacement is given. It starts above the screen as a
 * checkpoint's does. [gdp lightningFlash (3 arguments) :433394-433403]
 */
export const SIZE_BOLT = { width: 5, duration: 0.5, displace: 0, flash: true } as const;
/** Its colour: green back to full size, pink to mini. [gdp PlayerObject::togglePlayerScale :150483-150487] */
export const SIZE_BOLT_NORMAL: Rgb = { r: 0, g: 255, b: 150 };
export const SIZE_BOLT_MINI: Rgb = { r: 255, g: 0, b: 150 };
/** How far above the screen's top a checkpoint's bolt starts, in screen units. [:433354] */
export const CHECKPOINT_BOLT_ABOVE = 50;
/** How far left and right of the checkpoint it can start. [:433351] */
export const CHECKPOINT_BOLT_LEFT = 50;
export const CHECKPOINT_BOLT_RIGHT = 100;

/** The flash: shown for 0.08 s, then, when the bolt had no displacement given, one blink over 0.12 s. [:433291-433303] */
export const FLASH_SECONDS = 0.08;
export const FLASH_BLINK_SECONDS = 0.12;

/** getNextRandom: the next state, of which bits 16 to 30 are the number. */
function nextState(s: number): number {
  return (Math.imul(1103515245, s) + 12345) >>> 0;
}

/**
 * drawLightning: the line pairs of a bolt from (ax, ay) to (bx, by), pushed
 * onto `out` as x, y of each segment's two ends. The midpoint is thrown off
 * by up to half the displacement either way on each axis, and both halves
 * are split again with half the displacement (whole numbers) until it falls
 * under 8. The seed goes down by value, so both halves draw the same numbers.
 */
export function boltSegments(ax: number, ay: number, bx: number, by: number, displace: number, seed: number, out: number[]): void {
  if (displace < BOLT_MIN_DISPLACE) {
    if (out.length + 4 > BOLT_MAX_POINTS * 2) return;
    out.push(ax, ay, bx, by);
    return;
  }
  let s = nextState(seed >>> 0);
  const mx = Math.fround((ax + bx) * 0.5 + ((((s >>> 16) & 0x7fff) % 101) / 100 - 0.5) * displace);
  s = nextState(s);
  const my = Math.fround((ay + by) * 0.5 + ((((s >>> 16) & 0x7fff) % 101) / 100 - 0.5) * displace);
  const half = Math.trunc(displace / 2);
  boltSegments(ax, ay, mx, my, half, s, out);
  boltSegments(bx, by, mx, my, half, s, out);
}

/** A bolt's opacity `elapsed` seconds in: 255 to 0 over its time (CCFadeOut). */
export function boltOpacity(elapsed: number, duration: number): number {
  if (!(duration > 0) || elapsed >= duration) return 0;
  return Math.trunc(255 * (1 - Math.max(0, elapsed) / duration));
}

/**
 * Whether the flash shows `elapsed` seconds after it began. With `blink` the
 * 0.08 s is followed by CCBlink once over 0.12 s, which hides for its first
 * half and shows for its second.
 */
export function flashShown(elapsed: number, blink: boolean): boolean {
  if (elapsed < 0) return false;
  if (elapsed < FLASH_SECONDS) return true;
  if (!blink) return false;
  const t = (elapsed - FLASH_SECONDS) / FLASH_BLINK_SECONDS;
  return t < 1 && t > 0.5;
}

const FLASH_SHIFT: HsvShift = { h: 0, s: -0.2, v: 0.2, sChecked: true, vChecked: true };

/**
 * A colour as the flash draws it: 0.2 less saturated and 0.2 brighter. The
 * background always; a ground colour only when it is not black.
 * [gdp visitWithColorFlash :433492-433512]
 */
export function flashColour<T extends Rgb>(c: T, ground: boolean): T {
  if (ground && c.r === 0 && c.g === 0 && c.b === 0) return c;
  return { ...c, ...applyHsv({ r: c.r, g: c.g, b: c.b }, FLASH_SHIFT) };
}

export interface BoltSpawn {
  /** From and to, in level space. */
  x: number;
  y: number;
  x2: number;
  y2: number;
  colour: Rgb;
  /** glLineWidth. */
  width: number;
  /** Seconds it takes to fade out. */
  duration: number;
  /** The displacement, or 0 for the default 160. */
  displace: number;
  /** The bolt's own seed, kept for its life, so it does not flicker. */
  seed: number;
}

interface LiveBolt {
  spec: BoltSpawn;
  elapsed: number;
  points: number[];
}

/** The bolts alive in the level and the flash. */
export class Lightning {
  private live: LiveBolt[] = [];
  private data = new Float32Array(64 * INSTANCE_FLOATS);
  private bytes = new Uint8Array(this.data.buffer);
  private flashAt = -1;
  private flashBlink = false;

  get size(): number {
    return this.live.length;
  }

  get buffer(): Float32Array {
    return this.data;
  }

  add(spec: BoltSpawn): void {
    const points: number[] = [];
    boltSegments(0, 0, spec.x2 - spec.x, spec.y2 - spec.y, spec.displace > 0 ? Math.trunc(spec.displace) : BOLT_DISPLACE, spec.seed, points);
    this.live.push({ spec, elapsed: 0, points });
  }

  /** Shows the flash from now; `blink` for a bolt with no displacement given. */
  flash(blink: boolean): void {
    this.flashAt = 0;
    this.flashBlink = blink;
  }

  /** Whether the background and ground are drawn in their flash colours now. */
  get flashing(): boolean {
    return this.flashAt >= 0 && flashShown(this.flashAt, this.flashBlink);
  }

  clear(): void {
    this.live.length = 0;
    this.flashAt = -1;
  }

  /** Steps the fades by `dt` seconds; 0 is a frozen frame. */
  update(dt: number): void {
    if (!(dt > 0)) return;
    if (this.flashAt >= 0) {
      this.flashAt += dt;
      if (this.flashAt >= FLASH_SECONDS + (this.flashBlink ? FLASH_BLINK_SECONDS : 0)) this.flashAt = -1;
    }
    let keep = 0;
    for (const b of this.live) {
      b.elapsed += dt;
      if (b.elapsed < b.spec.duration) this.live[keep++] = b;
    }
    this.live.length = keep;
  }

  /**
   * Bakes the bolts as bands on the flat white square, additive
   * (GL_SRC_ALPHA / GL_ONE), each line `width` pixels of the target wide.
   * Returns how many instances there are.
   */
  build(quad: EffectQuad, unitsPerPixel: number): number {
    let n = 0;
    const u = quad.u0 + quad.du / 2;
    const v = quad.v0 + quad.dv / 2;
    for (const b of this.live) {
      const alpha = boltOpacity(b.elapsed, b.spec.duration);
      if (alpha <= 0) continue;
      const half = (b.spec.width * unitsPerPixel) / 2;
      const p = b.points;
      for (let i = 0; i + 3 < p.length; i += 4) {
        const px = b.spec.x + p[i];
        const py = b.spec.y + p[i + 1];
        const qx = b.spec.x + p[i + 2];
        const qy = b.spec.y + p[i + 3];
        const len = Math.hypot(qx - px, qy - py);
        if (!(len > 0)) continue;
        if ((n + 1) * INSTANCE_FLOATS > this.data.length) {
          const grown = new Float32Array(this.data.length * 2);
          grown.set(this.data);
          this.data = grown;
          this.bytes = new Uint8Array(grown.buffer);
        }
        const f = n * INSTANCE_FLOATS;
        const d = this.data;
        d[f] = (qx - px) / 2;
        d[f + 1] = (qy - py) / 2;
        d[f + 2] = (-(qy - py) / len) * half;
        d[f + 3] = ((qx - px) / len) * half;
        d[f + 4] = (px + qx) / 2;
        d[f + 5] = (py + qy) / 2;
        d[f + 6] = u;
        d[f + 7] = v;
        d[f + 8] = 0;
        d[f + 9] = 0;
        const o = n * INSTANCE_BYTES;
        const bytes = this.bytes;
        bytes[o + 40] = b.spec.colour.r;
        bytes[o + 41] = b.spec.colour.g;
        bytes[o + 42] = b.spec.colour.b;
        bytes[o + 43] = alpha;
        bytes[o + 44] = quad.unit;
        bytes[o + 45] = 0;
        bytes[o + 46] = BLEND.ADD;
        bytes[o + SHAPE_BYTE] = SHAPE.QUAD;
        n++;
      }
    }
    return n;
  }
}
