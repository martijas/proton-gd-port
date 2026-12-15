// The lines that sweep the screen when a player's gravity turns: yellow and
// going up for upside down, cyan and coming down for the right way up.
//
// The play layer keeps four GravityEffectSprites, made once as the level
// loads. Each is a bare sprite holding one additive batch of 22 copies of
// gravityLine_001.png, spread across the screen's width, each with a width,
// height, height offset and opacity rolled when it was made. Playing one
// puts it on the play layer itself at z 0 — on the screen, over the whole
// level — and slides it in a straight line from 95 past one edge to 95 past
// the other in 0.4 s, when it takes itself off again. At most four run at
// once: the layer counts them, and a call 0.4 s after each start
// (PlayLayer::gravityEffectFinished) counts one back off, never below 0.
// Both are the layer's actions, so its pause holds them.
//
// The image is a loose one with no high-definition copy, so the game scales
// it by the content scale factor to keep its size; here it is packed at one
// pixel per unit, which comes to the same.
//
// The sweep that is not upside down also calls setFlipY on the bare sprite,
// which has no picture of its own to flip: the lines are its batch's
// children and are drawn as they are either way.
//
// [gdp PlayLayer::gravityEffectFinished :86766-86770; playGravityEffect
//  :94065-94135; setupHasCompleted :106964-106976 (the four, +11860 the
//  most, +11864 the count, +11868 the next, +11872 the array);
//  GravityEffectSprite::init :107712-107756]

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS, SHAPE, SHAPE_BYTE } from "../engine/gl/spriteBatch";
import type { Rgb } from "./colors";
import type { EffectQuad } from "./effects";

/** The loose image, as the effects page names it. */
export const GRAVITY_LINE_FRAME = "gravityLine_001";
/** How many sweeps can run at once (+11860). [:106964] */
export const GRAVITY_EFFECT_MAX = 4;
/** Seconds a sweep takes, and after which its place is free again. [:94124, :94129] */
export const GRAVITY_EFFECT_SECONDS = 0.4;
/** Lines in one sweep. [GravityEffectSprite::init :107755] */
export const GRAVITY_LINES = 22;
/** How far past the screen's edge a sweep starts and ends. [:94089-94090] */
export const GRAVITY_EFFECT_PAST = 95;
/** The tint going upside down, and going back. [:94108, :94116; updateSpritesColor] */
export const GRAVITY_COLOUR_FLIPPED: Rgb = { r: 255, g: 255, b: 0 };
export const GRAVITY_COLOUR_NORMAL: Rgb = { r: 0, g: 255, b: 255 };

/** One line of a sweep, about the sweep's own centre, in screen units. */
export interface GravityLine {
  x: number;
  y: number;
  /** The image's scale across and up, the content scale factor left out. */
  scaleX: number;
  scaleY: number;
  /** 0 to 255. */
  opacity: number;
}

/**
 * The 22 lines of one GravityEffectSprite for a screen `wide` units across
 * (getScreenRight): spaced (wide - 60) / 22 apart from 30 in, each nudged
 * right by up to one space and up or down by up to 10, 2 to 6 wide (at a
 * screen 480 across) and 2 to 3 high, at an opacity of 50 to 180. Five rolls
 * a line, in the game's order. [gdp GravityEffectSprite::init :107730-107755]
 */
export function gravityLines(wide: number, random: () => number = Math.random): GravityLine[] {
  const step = (wide - 60) / GRAVITY_LINES;
  const out: GravityLine[] = [];
  for (let i = 0; i < GRAVITY_LINES; i++) {
    const x = 30 - wide * 0.5 + i * step + random() * step;
    const y = (random() * 2 - 1) * 10;
    const scaleX = ((random() * 4 + 2) * 480) / wide;
    const scaleY = random() + 2;
    const opacity = Math.trunc(random() * 130 + 50) & 255;
    out.push({ x, y, scaleX, scaleY, opacity });
  }
  return out;
}

/** Where a sweep starts and ends on the screen, how it is turned and its tint. */
export interface GravitySweep {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** Degrees clockwise. */
  rotation: number;
  colour: Rgb;
}

/**
 * A sweep's path on a screen `wide` by `high`: from under the screen to over
 * it for upside down, the other way for the right way up; with player 1's
 * gameplay turned, from past the right edge to past the left one (and back),
 * the sprite turned a quarter. [gdp PlayLayer::playGravityEffect :94089-94121]
 */
export function gravitySweep(flipped: boolean, turned: boolean, wide: number, high: number): GravitySweep {
  let topX = wide * 0.5;
  let topY = high + GRAVITY_EFFECT_PAST;
  let bottomX = wide * 0.5;
  let bottomY = -GRAVITY_EFFECT_PAST;
  if (turned) {
    bottomX = wide + GRAVITY_EFFECT_PAST;
    bottomY = high * 0.5;
    topX = -GRAVITY_EFFECT_PAST;
    topY = high * 0.5;
  }
  return flipped
    ? { fromX: bottomX, fromY: bottomY, toX: topX, toY: topY, rotation: turned ? 90 : 0, colour: GRAVITY_COLOUR_FLIPPED }
    : { fromX: topX, fromY: topY, toX: bottomX, toY: bottomY, rotation: turned ? 90 : 0, colour: GRAVITY_COLOUR_NORMAL };
}

interface LiveSweep {
  /** Which of the four sprites it is. */
  slot: number;
  flipped: boolean;
  turned: boolean;
  /** Seconds of its slide gone by. */
  elapsed: number;
  /** Its slide has yet to take its first step, which moves nothing. */
  fresh: boolean;
}

interface FinishTimer {
  left: number;
  fresh: boolean;
}

const POINT: number[] = [0, 0];
const POINT_X: number[] = [0, 0];
const POINT_Y: number[] = [0, 0];

export class GravityEffect {
  /** How many sweeps the layer counts as running (+11864). */
  active = 0;
  /** The sprite the next sweep takes (+11868). */
  next = 0;
  /** The four sprites' lines, made when the first frame knows the screen's width. */
  private pool: GravityLine[][] | null = null;
  private readonly live: LiveSweep[] = [];
  private readonly timers: FinishTimer[] = [];
  data = new Float32Array(GRAVITY_EFFECT_MAX * GRAVITY_LINES * INSTANCE_FLOATS);
  private bytes = new Uint8Array(this.data.buffer);

  constructor(private readonly random: () => number = Math.random) {}

  /** How many sweeps are on the screen. */
  get size(): number {
    return this.live.length;
  }

  /**
   * PlayLayer::playGravityEffect past its two switches: nothing while four
   * are counted; else one more is counted, the next sprite is taken (round
   * the four), and it starts its slide. Returns whether a sweep started.
   * [gdp :94073-94087, :94124-94135]
   */
  play(flipped: boolean, turned: boolean): boolean {
    if (this.active >= GRAVITY_EFFECT_MAX) return false;
    this.active++;
    const slot = this.next;
    this.next = slot >= GRAVITY_EFFECT_MAX - 1 ? 0 : slot + 1;
    // The sprite is one node: taken again, it is the same lines on a new path.
    for (let i = this.live.length - 1; i >= 0; i--) if (this.live[i].slot === slot) this.live.splice(i, 1);
    this.live.push({ slot, flipped, turned, elapsed: 0, fresh: true });
    this.timers.push({ left: GRAVITY_EFFECT_SECONDS, fresh: true });
    return true;
  }

  /**
   * Steps the slides and the layer's 0.4 s calls by `dt` seconds of the
   * level's clock; 0 is a frozen frame. A slide that has run out takes its
   * sprite off; a call that has run out is gravityEffectFinished.
   * [gdp PlayLayer::gravityEffectFinished :86766-86770]
   */
  update(dt: number): void {
    if (!(dt > 0)) return;
    let keep = 0;
    for (const s of this.live) {
      // An action's first step only starts its clock.
      // [cocos2d::CCActionInterval::step]
      if (s.fresh) s.fresh = false;
      else s.elapsed += dt;
      if (s.elapsed >= GRAVITY_EFFECT_SECONDS) continue;
      this.live[keep++] = s;
    }
    this.live.length = keep;
    keep = 0;
    for (const t of this.timers) {
      if (t.fresh) t.fresh = false;
      else t.left -= dt;
      if (t.left <= 0) {
        this.finished();
        continue;
      }
      this.timers[keep++] = t;
    }
    this.timers.length = keep;
  }

  /** PlayLayer::gravityEffectFinished: one fewer counted, never below 0. [gdp :86768] */
  finished(): void {
    this.active = Math.max(0, this.active - 1);
  }

  /** Takes every sweep off and forgets the count, for a level that is left or started over. */
  clear(): void {
    this.live.length = 0;
    this.timers.length = 0;
    this.active = 0;
    this.next = 0;
  }

  /** Forgets the sprites, so the next level makes its own. [gdp setupHasCompleted :106968-106976] */
  forget(): void {
    this.clear();
    this.pool = null;
  }

  /** Sprite `slot`'s lines, making the four on a screen `wide` across the first time. */
  lines(slot: number, wide: number): readonly GravityLine[] {
    if (!this.pool) {
      this.pool = [];
      for (let i = 0; i < GRAVITY_EFFECT_MAX; i++) this.pool.push(gravityLines(wide, this.random));
    }
    return this.pool[slot];
  }

  /** Where sweep `i` is now on a screen `wide` by `high`: its centre, turn and tint. For tests and the bake. */
  pose(i: number, wide: number, high: number): { x: number; y: number; rotation: number; colour: Rgb; slot: number } | null {
    const s = this.live[i];
    if (!s) return null;
    const path = gravitySweep(s.flipped, s.turned, wide, high);
    const t = Math.min(1, s.elapsed / GRAVITY_EFFECT_SECONDS);
    return {
      x: path.fromX + (path.toX - path.fromX) * t,
      y: path.fromY + (path.toY - path.fromY) * t,
      rotation: path.rotation,
      colour: path.colour,
      slot: s.slot,
    };
  }

  /**
   * Bakes the sweeps on a screen `wide` by `high` game-layer units, each
   * line an additive sprite of `quad`. `toLevel` takes a place on the screen
   * (from the bottom left) to the level point drawn there this frame, as
   * WaveScene.screenToLevel does. Returns how many instances there are.
   */
  build(quad: EffectQuad, wide: number, high: number, toLevel: (sx: number, sy: number, out: number[]) => void): number {
    const d = this.data;
    const b = this.bytes;
    // One column of the image: it is one pixel wide, and the page's
    // neighbours must not bleed into a line stretched to several.
    const u = quad.u0 + quad.du / 2;
    let n = 0;
    for (let i = 0; i < this.live.length; i++) {
      const pose = this.pose(i, wide, high);
      if (!pose) continue;
      // Turned clockwise: the sprite's own x runs down the screen.
      const r = (pose.rotation * Math.PI) / 180;
      const c = Math.cos(r);
      const sn = Math.sin(r);
      for (const line of this.lines(pose.slot, wide)) {
        const hw = (quad.w * line.scaleX) / 2;
        const hh = (quad.h * line.scaleY) / 2;
        const sx = pose.x + line.x * c + line.y * sn;
        const sy = pose.y - line.x * sn + line.y * c;
        toLevel(sx, sy, POINT);
        toLevel(sx + hw * c, sy - hw * sn, POINT_X);
        toLevel(sx + hh * sn, sy + hh * c, POINT_Y);
        const f = n * INSTANCE_FLOATS;
        d[f] = POINT_X[0] - POINT[0];
        d[f + 1] = POINT_X[1] - POINT[1];
        d[f + 2] = POINT_Y[0] - POINT[0];
        d[f + 3] = POINT_Y[1] - POINT[1];
        d[f + 4] = POINT[0];
        d[f + 5] = POINT[1];
        d[f + 6] = u;
        d[f + 7] = quad.v0;
        d[f + 8] = 0;
        d[f + 9] = quad.dv;
        const o = n * INSTANCE_BYTES;
        b[o + 40] = pose.colour.r;
        b[o + 41] = pose.colour.g;
        b[o + 42] = pose.colour.b;
        b[o + 43] = line.opacity;
        b[o + 44] = quad.unit;
        b[o + 45] = 0;
        // The batch is GL_SRC_ALPHA / GL_ONE over a sprite's own colour.
        // [gdp GravityEffectSprite::init :107725 (770, 1)]
        b[o + 46] = BLEND.ADD_SPRITE;
        b[o + SHAPE_BYTE] = SHAPE.QUAD;
        n++;
      }
    }
    return n;
  }
}
