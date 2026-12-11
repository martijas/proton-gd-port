// The spider's dash: the gust of air a spider leaves when it jumps.
//
// Beside its circles (circleWaves.ts), playSpiderDashEffect lays one sprite
// between where the jump began and where it landed: spiderDash_002, swapped
// at once for an eight-frame animation, spiderDash_001 to _008 at 0.04 s
// each, after which the sprite takes itself away. The art is a streak with
// its thick end on the left and its tail running right, shrinking back into
// that end frame by frame; the sprite is turned so the thick end is on the
// landing and the tail reaches back to where the jump began. Its width is
// stretched to the jump's length plus 30 over the art's own width, its height
// left as it is; it is laid on the jump's middle, drawn added (770 / 1), in
// the player's colour 2 (colour 1 with option 0061, which the port does not
// offer), and goes into the object layer at z 40, between the particles under
// the player and the Ghost Trail (OBJECT_Z.SPIDER_DASH). Low Detail Mode does
// not stop it, only the circles; a hidden player has none.
//
// The sprites age on the simulation's clock, as the Ghost Trail's copies do,
// so a pause holds them and they look the same at any frame rate.
// [gdp PlayerObject::playSpiderDashEffect :145700-145965 (the sprite
//  :145886-145962); spiderTestJumpY :156486-156543 and spiderTestJumpX, the
//  spider pad's and orb's copies of it]

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import { affine, apply, type Affine } from "../engine/math";
import type { AtlasSet } from "../assets/atlas";
import { frameSourceSize } from "../assets/atlasTypes";
import type { Rgb } from "./colors";
import { frameQuad } from "./frameQuad";

/** How long each frame shows. [:145958 (0x3D23D70A)] */
export const SPIDER_DASH_FRAME_SECONDS = 0.04;
/** spiderDash_001 to _008. [:145947-145956] */
export const SPIDER_DASH_FRAMES = 8;
/** The whole animation; the sprite is gone after it. [:145959-145962 (the CCCallFunc)] */
export const SPIDER_DASH_LIFE = SPIDER_DASH_FRAME_SECONDS * SPIDER_DASH_FRAMES;
/** What the stretch adds to the jump's length. [:145918 (+ 30.0)] */
export const SPIDER_DASH_EXTRA = 30;
/** How far both ends move the way the player travels. [:145787-145789 (× 7.5)] */
export const SPIDER_DASH_AHEAD = 7.5;
/** What the landing moves right, outside Low Detail Mode. [:145793 (+ 6.0)] */
export const SPIDER_DASH_LANDING_RIGHT = 6;
/** Most sprites alive at once: one jump a tick for both players, for longer than one lives. */
const MAX_DASHES = 64;

/** One jump, in level space. */
export interface SpiderDashJump {
  /** Where the jump began. */
  x: number;
  y: number;
  /** Where it landed. */
  x2: number;
  y2: number;
  /** The player travels leftwards. */
  reversed: boolean;
  /** The game's Low Detail Mode, which keeps the landing where it is. */
  lowDetail: boolean;
}

/** Where the sprite goes: its centre, its turn in degrees clockwise, and its stretch across. */
export interface SpiderDashPlace {
  x: number;
  y: number;
  rotation: number;
  length: number;
}

/**
 * The sprite's place for a jump. Both ends move 7.5 the way the player
 * travels and, outside Low Detail Mode, the landing 6 more to the right.
 * Upright the sprite stands on the start's x, halfway up the jump, turned
 * 90° clockwise when it went up (the gravity it has after the jump is upside
 * down) and 90° the other way when it went down. Sideways it lies on the
 * start's y, halfway across, turned 180° when it went right and not at all
 * when it went left. Which way it lies goes by which way it moved: the game
 * reads it from the sideways flag, and a jump only ever moves along one axis.
 * [:145785-145794; :145890-145903 (the turn: 1971 sideways, 1967 upside
 *  down); :145915-145931 (the stretch and the place)]
 */
export function spiderDashPlace(jump: SpiderDashJump): SpiderDashPlace {
  const ahead = jump.reversed ? -SPIDER_DASH_AHEAD : SPIDER_DASH_AHEAD;
  const fx = jump.x + ahead;
  const fy = jump.y;
  const tx = jump.x2 + ahead + (jump.lowDetail ? 0 : SPIDER_DASH_LANDING_RIGHT);
  const ty = jump.y2;
  const sideways = Math.abs(jump.x2 - jump.x) > Math.abs(jump.y2 - jump.y);
  if (sideways) {
    return { x: fx + (tx - fx) * 0.5, y: fy, rotation: tx >= fx ? 180 : 0, length: Math.abs(fx - tx) + SPIDER_DASH_EXTRA };
  }
  return { x: fx, y: fy + (ty - fy) * 0.5, rotation: ty >= fy ? 90 : -90, length: Math.abs(fy - ty) + SPIDER_DASH_EXTRA };
}

/** The frame (1 to 8) a sprite shows `age` seconds after it was made, or 0 once it is gone. */
export function spiderDashFrame(age: number): number {
  if (age < 0 || age >= SPIDER_DASH_LIFE) return 0;
  return Math.min(SPIDER_DASH_FRAMES, Math.floor(age / SPIDER_DASH_FRAME_SECONDS) + 1);
}

interface Dash {
  born: number;
  matrix: Affine;
  tint: Rgb;
}

/** The dash sprites alive in the level. */
export class SpiderDashes {
  readonly data = new Float32Array(MAX_DASHES * INSTANCE_FLOATS);
  private readonly bytes = new Uint8Array(this.data.buffer);
  private dashes: Dash[] = [];
  /** The art's width, in units: what the stretch is measured against. [:145917 (getContentSize)] */
  private width = 0;

  get size(): number {
    return this.dashes.length;
  }

  /** A jump `born` seconds into the run, by the simulation's clock, in `tint`. */
  add(jump: SpiderDashJump, born: number, tint: Rgb, atlas: AtlasSet | null): void {
    if (!atlas) return;
    if (this.width <= 0) {
      const first = atlas.frame("spiderDash_002.png");
      if (!first) return;
      this.width = frameSourceSize(first.frame).w / atlas.pxPerUnit;
    }
    const place = spiderDashPlace(jump);
    if (this.dashes.length >= MAX_DASHES) this.dashes.shift();
    this.dashes.push({ born, matrix: affine(place.x, place.y, place.rotation, place.length / this.width, 1), tint: { ...tint } });
  }

  /** Writes the sprites alive at `seconds` and drops the finished ones; how many were written. */
  build(seconds: number, atlas: AtlasSet | null): number {
    this.dashes = this.dashes.filter((d) => seconds - d.born < SPIDER_DASH_LIFE);
    if (!atlas) return 0;
    let n = 0;
    for (const d of this.dashes) {
      const frame = spiderDashFrame(seconds - d.born);
      if (frame === 0) continue;
      const found = atlas.frame(`spiderDash_${String(frame).padStart(3, "0")}.png`);
      if (!found) continue;
      const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
      const m = d.matrix;
      const centre = apply(m, quad.cx, quad.cy);
      const f = n * INSTANCE_FLOATS;
      this.data[f] = m.a * quad.hw;
      this.data[f + 1] = m.b * quad.hw;
      this.data[f + 2] = m.c * quad.hh;
      this.data[f + 3] = m.d * quad.hh;
      this.data[f + 4] = centre.x;
      this.data[f + 5] = centre.y;
      this.data[f + 6] = quad.u0;
      this.data[f + 7] = quad.v0;
      this.data[f + 8] = quad.du;
      this.data[f + 9] = quad.dv;
      const o = n * INSTANCE_BYTES;
      this.bytes[o + 40] = d.tint.r;
      this.bytes[o + 41] = d.tint.g;
      this.bytes[o + 42] = d.tint.b;
      this.bytes[o + 43] = 255;
      this.bytes[o + 44] = found.atlasIndex;
      this.bytes[o + 45] = quad.rotated ? 1 : 0;
      this.bytes[o + 46] = BLEND.ADD_SPRITE;
      this.bytes[o + 47] = 0;
      n++;
    }
    return n;
  }

  clear(): void {
    this.dashes = [];
  }
}
