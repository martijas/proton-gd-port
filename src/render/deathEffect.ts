// The default death effect: what a player who dies leaves behind besides
// its circle.
//
// PlayerObject::playDeathEffect's default case (effect 1, which every player
// has, since the port keeps no other choice), in its order:
//
// a) The player fades to nothing: a CCFadeTo of 0.05 s to opacity 0, which
//    setOpacity hands to every part of the icon (iconFade).
// b) explodeEffect.plist, grouped, a child of the player's parent at z 100,
//    at the player, its start colour the player's colour 1 (alpha 1), the
//    whole system scaled by the death's size `s` — a full-size player counts
//    as 0.9, a mini one 0.6. All 100 squares come out at once and about half
//    of them die on their first step (a life of 0 ± 0.8).
// c) The circle, from 10s to 90s in 0.5 s at z 99 (circleWaves.ts, "death").
// d) Unless gv 0153 (the icon kit's Explode toggle, which the port does not
//    offer and is off on a fresh save) is set, the shatter: the player is
//    drawn into an N × N render texture (N = (int)(s × 40)) as it stands —
//    turned, at full opacity, anything outside the square cut off — and an
//    ExplodeItemNode at the player, at z 101, cuts it into 2-4 by 2-4 pieces
//    (a 5% chance of one column, 5% of one row) that fly off, fall, bounce
//    on the floor (game y 90, the port's y 0), spin, and fade out over the
//    last 0.5 s of their 1.4 s. Every second piece trails a fireballEffect
//    in the player's colour 1, behind the pieces.
//
// There is no screen flash. PlayLayer::destroyPlayer also shakes the camera,
// 0.15 s at strength 1 re-rolled each frame, always to a corner (±1, ±1)
// because +10976 is set straight after, unless in practice mode or with gv
// 0014 (Disable Explosion Shake, which the port does not store yet).
// Neither function asks for Low Detail Mode. In a dual only the player that
// died explodes; the other just vanishes (playerDestroyed with its second
// argument set). A hidden player (+1483) makes nothing.
//
// Everything is visual and runs on cocos's actions and scheduler, so in the
// port it ages on the simulation's clock plus the time since the death
// (Scene.afterlife): a pause holds it, a reset clears it.
// [gdp PlayLayer::destroyPlayer :93159-93197 (shakeCamera(0.15, 1, 0) unless
//  practice +10908 or gv 0014; +10976 = 1; playerDestroyed(p, 0), then the
//  other player's playerDestroyed(other, 1)); PlayerObject::playerDestroyed
//  :149938-149963; playDeathEffect :683087-683104 (the id, the size),
//  default :685500-685531, the shatter :685536-685592; ExplodeItemNode::
//  createSprites :681730-681937, update :681170-681298, init :681544-681556
//  (the floor, 90.0); GJBaseGameLayer::shakeCamera :430753-430774,
//  applyShake :431250-431295 (the corner when +10976); the Windows exe's
//  default case VA 0x140383b85-0x140383d0f (z 0x64 and 0x63) and shatter
//  0x140383d15-0x140383f55 (z 0x65)]

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS, UPLOAD_UNIT } from "../engine/gl/spriteBatch";
import { FLOOR_Y } from "../physics/constants";
import { LAYER_Z } from "../triggers/shaderState";
import { slotOfZ } from "./batchNodes";
import type { Rgb } from "./colors";
import { ParticleEmitter, type BakedQuad, type ParticleDef } from "./particles";

/** The icon's CCFadeTo. [:685501 (0x3D4CCCCD)] */
export const DEATH_FADE_SECONDS = Math.fround(0.05);
/** The explosion's z in the player's parent. [exe 0x140383bdb (0x64)] */
export const DEATH_EXPLOSION_Z = 100;
/** The ExplodeItemNode's. [exe 0x140383df8 (0x65)] */
export const DEATH_PIECES_Z = 101;
/** The render texture's side per unit of size. [:685538 (40.0)] */
const CAPTURE_PER_SIZE = 40;
/** getCurrentXVelocity's two factors. [:685556 (0.899999976, 0.800000012)] */
const VELOCITY_A = 0.8999999761581421;
const VELOCITY_B = 0.800000011920929;
/** createSprites' fixed arguments: vy base and spread, life and its spread. [:685570-685574] */
const PIECE_VY = 6;
const PIECE_VY_VAR = 3;
const PIECE_LIFE = Math.fround(1.4);
const PIECE_LIFE_VAR = 0;
/** The longest fade a piece has. [:681893-681895] */
const PIECE_FADE_MAX = 0.5;
/** A piece's spin, per step of 1/54 s… [:681898-681900 (360, 60)] */
const PIECE_SPIN = 360;
const PIECE_SPIN_DIV = 60;
/** …the step itself, and its friction and bounce. [:681207-681248 (54, 0.02, 0.98, −0.8, 1.5)] */
const STEP_RATE = 54;
const BOUNCE = -0.8;
const MIN_BOUNCE = 1.5;
/** Column and row widths, as a share of a cell: 0.55 to 1.45. [:681772-681790 (0.45, 0.55)] */
const CELL_SPREAD = Math.fround(0.45);
const CELL_MIN = Math.fround(0.55);
/** The fire's changes to fireballEffect. [:681905-681926 (10, × 0.4, × 0.8, × 0.2, life 0.2 + 0.2r)] */
const FIRE_PARTICLES = 10;
const FIRE_RATE = Math.fround(0.4);
const FIRE_START_SIZE = Math.fround(0.8);
const FIRE_END_SIZE = Math.fround(0.2);
const FIRE_LIFE = Math.fround(0.2);
/** destroyPlayer's shake. [:93162 (0.15, 1.0, 0.0)] */
export const DEATH_SHAKE_SECONDS = Math.fround(0.15);
export const DEATH_SHAKE_STRENGTH = 1;
/** The longest a frame's step is cut to, so a stall does not throw the pieces through the floor. */
const MAX_STEP = 1 / 30;
/** Instances: the explosion's 100, ten fire squares for each of up to eight fires, sixteen pieces. */
const MAX_INSTANCES = 100 + FIRE_PARTICLES * 8 + 16;

/** A uniform roll in [0, 1). */
export type Random = () => number;

/** cocos's CCRANDOM_MINUS1_1 times `x`. */
function spread(random: Random, x: number): number {
  return (random() * 2 - 1) * x;
}

/**
 * The death's size: the player's scale (+2016), a full-size one's times 0.9.
 * [:683100-683102 (0x3F666666)]
 */
export function deathScale(size: number): number {
  return size >= 1 ? Math.fround(size * Math.fround(0.9)) : Math.fround(size);
}

/** The render texture's side, in units: 36 for a full-size player, 24 for a mini one. [:685537-685540] */
export function captureSize(s: number): number {
  return Math.trunc(Math.fround(s * CAPTURE_PER_SIZE));
}

/**
 * The icon's opacity, 0 to 1, `age` seconds after the death: CCFadeTo from
 * full to 0 over 0.05 s, cut to a whole byte as cocos does.
 */
export function iconFade(age: number): number {
  if (age <= 0) return 1;
  if (age >= DEATH_FADE_SECONDS) return 0;
  return Math.trunc(255 - 255 * (age / DEATH_FADE_SECONDS)) / 255;
}

/**
 * The speed the pieces are thrown with: getCurrentXVelocity — the player's
 * speed times its multiplier, never signed, or a platformer's own x
 * velocity — times 0.9 times 0.8. [:685556; getCurrentXVelocity
 * :142060-142072]
 */
export function pieceSpeed(xVelocity: number): number {
  return Math.fround(xVelocity * VELOCITY_A * VELOCITY_B);
}

/**
 * How many columns and rows: 2 + round(2r) each, then one more roll, over
 * 0.95 one column, else over 0.9 one row. [:685557-685568]
 */
export function pieceGrid(random: Random): { cols: number; rows: number } {
  random();
  let cols = Math.trunc(Math.round(2 * random()) + 2);
  random();
  let rows = Math.trunc(Math.round(2 * random()) + 2);
  const q = Math.fround(random());
  if (q > Math.fround(0.95)) cols = 1;
  else if (q > Math.fround(0.9)) rows = 1;
  return { cols, rows };
}

/**
 * The widths of `count` columns (or rows) across `size`: each but the last
 * 0.55 to 1.45 of a cell, rounded, and the last whatever is left, which
 * can be small or even below 0 as in the game. roundf is open-coded: one
 * roll for the sign, one for the value. [:681768-681797]
 */
export function splitSizes(count: number, size: number, random: Random): number[] {
  const cell = Math.fround(size / count);
  const out: number[] = [];
  let sum = 0;
  for (let i = 0; i < count - 1; i++) {
    random();
    const w = Math.round(Math.fround(Math.fround(Math.fround(random() * CELL_SPREAD) * 2 + CELL_MIN) * cell));
    out.push(w);
    sum += w;
  }
  out.push(size - sum);
  return out;
}

/** One ExplodeItemSprite. */
export interface Piece {
  /** Its centre, in the node's space (the death's place), y up. */
  x: number;
  y: number;
  /** Its part of the render texture, from the bottom left, in units. */
  rx: number;
  ry: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  /** Seconds left (+516) and the fade at the end (+520). */
  life: number;
  fade: number;
  /** Degrees per step (+524), and its turn now, clockwise. */
  spin: number;
  rotation: number;
  /** 0 to 255. */
  opacity: number;
  /** Its trail (+528), for every second piece. */
  fire: ParticleEmitter | null;
}

/** What createSprites is given. */
export interface PieceArgs {
  cols: number;
  rows: number;
  /** The render texture's side. */
  size: number;
  /** pieceSpeed: x velocity is v/2 ± v. */
  speed: number;
}

/**
 * ExplodeItemNode::createSprites: the columns then the rows, then a piece
 * for each column and, inside that, each row, placed so they put the icon
 * back together, each with its rolls in the game's order — vy, vx, life,
 * spin. `fire` makes the trail of every second piece; it gets the roll for
 * the trail's life. [:681768-681935]
 */
export function makePieces(args: PieceArgs, random: Random, fire: ((life: number) => ParticleEmitter | null) | null): Piece[] {
  const { cols, rows, size, speed } = args;
  const widths = splitSizes(cols, size, random);
  const heights = splitSizes(rows, size, random);
  const out: Piece[] = [];
  let k = 0;
  let x0 = 0;
  for (let i = 0; i < cols; i++) {
    const w = widths[i];
    let y0 = 0;
    for (let j = 0; j < rows; j++) {
      const h = heights[j];
      k++;
      const vy = Math.fround(PIECE_VY + spread(random, PIECE_VY_VAR));
      const vx = Math.fround(speed * 0.5 + spread(random, speed));
      const life = Math.fround(PIECE_LIFE + spread(random, PIECE_LIFE_VAR));
      const spin = Math.fround(spread(random, PIECE_SPIN) / PIECE_SPIN_DIV);
      const piece: Piece = {
        x: x0 + w * 0.5 - size * 0.5,
        y: y0 + h * 0.5 - size * 0.5,
        rx: x0,
        ry: y0,
        w,
        h,
        vx,
        vy,
        life,
        fade: Math.min(life, PIECE_FADE_MAX),
        spin,
        rotation: 0,
        opacity: 255,
        fire: null,
      };
      if (k % 2 === 0 && fire) piece.fire = fire(Math.fround(Math.fround(random() * FIRE_LIFE) + FIRE_LIFE));
      out.push(piece);
      y0 += h;
    }
    x0 += w;
  }
  return out;
}

/**
 * One ExplodeItemNode::update: `dt` seconds for the pieces of a node whose
 * floor is `floor` below it (the floor less the node's y), dropping the
 * spent ones in place. Gravity is on (+280 is never set for a death). The
 * friction is the game's own, which leans on the frame's length.
 * [:681207-681291]
 */
export function stepPieces(pieces: Piece[], dt: number, floor: number): void {
  const k = Math.fround(dt * STEP_RATE);
  const g = Math.fround(k * 0.5);
  const friction = Math.fround(Math.fround(Math.fround(1 - k) * Math.fround(0.02)) + Math.fround(0.98));
  for (let i = 0; i < pieces.length; ) {
    const p = pieces[i];
    p.life = Math.fround(p.life - dt);
    if (p.life <= 0) {
      // The trail goes with it, its squares and all.
      p.fire = null;
      pieces.splice(i, 1);
      continue;
    }
    p.vy = Math.fround(p.vy - g);
    p.vx = Math.fround(friction * p.vx);
    p.x += p.vx * k;
    let y = p.y + p.vy * k;
    const rest = floor + Math.min(p.w, p.h) * 0.5;
    if (y < rest && p.vy < 0) {
      y = rest;
      p.vy = Math.max(Math.fround(p.vy * BOUNCE), MIN_BOUNCE);
    }
    p.y = y;
    p.rotation += k * p.spin;
    if (p.life < p.fade) {
      p.opacity = Math.trunc(Math.fround(Math.fround(p.life / p.fade) * 255)) & 0xff;
      p.fire?.setSystemOpacity(p.opacity / 255);
    }
    i++;
  }
}

/**
 * applyShake with +10976 set: a corner, each axis ±strength on its own
 * coin. [:431266-431277]
 */
export function deathShakeOffset(random: Random): [number, number] {
  const x = random() > 0.5 ? 1 : -1;
  const y = random() <= 0.5 ? -1 : 1;
  return [x * DEATH_SHAKE_STRENGTH, y * DEATH_SHAKE_STRENGTH];
}

/** A particle system from an effect file, as the scene keeps them. */
export interface EffectSystem {
  def: ParticleDef;
  quad: BakedQuad;
}

/** What a death needs to know. */
export interface DeathStart {
  which: 1 | 2;
  /** The player's place, in level space. */
  x: number;
  y: number;
  /** Its scale (+2016): 1, or 0.6 mini. */
  size: number;
  /** Its colour 1 (+2122). */
  colour: Rgb;
  /** getCurrentXVelocity. */
  xVelocity: number;
  /** When, on the effects' clock. */
  born: number;
  /** explodeEffect, or null to leave out the squares (particles off). */
  explosion: EffectSystem | null;
  /** fireballEffect for the trails, or null to leave them out. */
  fire: EffectSystem | null;
  /** The shatter: off with gv 0153. */
  shatter: boolean;
}

interface Death {
  which: 1 | 2;
  x: number;
  y: number;
  born: number;
  /** The clock the pieces and the particles have been stepped to. */
  at: number;
  explosion: ParticleEmitter | null;
  explosionQuad: BakedQuad | null;
  fireQuad: BakedQuad | null;
  pieces: Piece[];
  /** The render texture's side, 0 for no shatter. */
  size: number;
  /** Whether the render texture holds the player yet. */
  captured: boolean;
}

/** The death effect alive in the level: one at a time, as a new one only follows a reset. */
export class DeathEffects {
  readonly data = new Float32Array(MAX_INSTANCES * INSTANCE_FLOATS);
  private readonly bytes = new Uint8Array(this.data.buffer);
  /** The two runs, the explosion's at z 100 and the pieces' at 101, for batchNodes. */
  readonly runZ = new Int16Array(2);
  readonly runStart = new Int32Array(2);
  readonly runCount = new Int32Array(2);
  readonly layerRunFirst = new Int32Array(LAYER_Z.length);
  readonly layerRuns = new Int32Array(LAYER_Z.length);
  runs = 0;
  private death: Death | null = null;
  private seed = 1;

  constructor(private readonly random: Random = Math.random) {}

  get active(): boolean {
    return this.death !== null;
  }

  /** Which player is exploding, 0 for none. */
  get which(): 0 | 1 | 2 {
    return this.death ? this.death.which : 0;
  }

  /** playDeathEffect's default case for one player. */
  start(d: DeathStart): void {
    const s = deathScale(d.size);
    let explosion: ParticleEmitter | null = null;
    if (d.explosion) {
      const def = d.explosion.def;
      explosion = new ParticleEmitter({ ...def, positionType: 2 }, d.x, d.y, 0x30000 + this.seed++);
      explosion.setColours([d.colour.r / 255, d.colour.g / 255, d.colour.b / 255, 1], def.endColor);
      explosion.restart();
      explosion.follow(d.x, d.y, 0, s, s, false);
    }
    const size = d.shatter ? captureSize(s) : 0;
    let pieces: Piece[] = [];
    if (size > 0) {
      const { cols, rows } = pieceGrid(this.random);
      const fire = d.fire;
      const colour = [d.colour.r / 255, d.colour.g / 255, d.colour.b / 255, 1];
      pieces = makePieces(
        { cols, rows, size, speed: pieceSpeed(d.xVelocity) },
        this.random,
        fire
          ? (life) => {
              const base = fire.def;
              const def: ParticleDef = {
                ...base,
                maxParticles: FIRE_PARTICLES,
                emissionRate: Math.fround(base.emissionRate * FIRE_RATE),
                startSize: Math.fround(base.startSize * FIRE_START_SIZE),
                endSize: Math.fround(base.endSize * FIRE_END_SIZE),
                startSizeVar: 0,
                endSizeVar: 0,
                startColorVar: [0, 0, 0, 0],
                endColorVar: [0, 0, 0, 0],
                life,
                lifeVar: 0,
                positionType: 1,
              };
              const e = new ParticleEmitter(def, d.x, d.y, 0x30000 + this.seed++);
              e.setColours(colour, colour);
              e.restart();
              return e;
            }
          : null,
      );
      for (const p of pieces) {
        if (!p.fire) continue;
        p.fire.x = d.x + p.x;
        p.fire.y = d.y + p.y;
      }
    }
    this.death = {
      which: d.which,
      x: d.x,
      y: d.y,
      born: d.born,
      at: d.born,
      explosion,
      explosionQuad: d.explosion?.quad ?? null,
      fireQuad: d.fire?.quad ?? null,
      pieces,
      size,
      captured: false,
    };
  }

  /**
   * How much of player `which`'s icon shows at `seconds`: the dying one
   * fading over 0.05 s; 0 for one that is not exploding.
   */
  iconOpacity(which: 1 | 2, seconds: number): number {
    const d = this.death;
    if (!d || d.which !== which) return 0;
    return iconFade(seconds - d.born);
  }

  /** The render texture the pieces want, while nothing is in it yet: its side in units and where. */
  wantsCapture(): { which: 1 | 2; size: number } | null {
    const d = this.death;
    if (!d || d.captured || d.size <= 0 || d.pieces.length === 0) return null;
    return { which: d.which, size: d.size };
  }

  /** The render texture now holds the player (or never will): the pieces can be drawn. */
  captured(): void {
    if (this.death) this.death.captured = true;
  }

  /** No render texture can be had: the pieces are left out. */
  abandonCapture(): void {
    if (!this.death) return;
    this.death.pieces = [];
    this.death.captured = true;
  }

  /**
   * Steps everything to `seconds` and writes what is alive: the explosion,
   * then the trails and then the pieces, which sample the render texture on
   * `captureSheet`. Returns how many instances were written; the runs say
   * where each z starts.
   */
  build(seconds: number, captureSheet = UPLOAD_UNIT): number {
    this.runs = 0;
    this.layerRuns.fill(0);
    const d = this.death;
    if (!d) return 0;
    let dt = seconds - d.at;
    if (dt > 0) {
      d.at = seconds;
      while (dt > 0) {
        const step = Math.min(dt, MAX_STEP);
        dt -= step;
        this.step(d, step);
      }
    }
    if (!d.explosion && d.pieces.length === 0) {
      this.death = null;
      return 0;
    }
    let n = 0;
    if (d.explosion && d.explosionQuad) {
      const from = n;
      n = d.explosion.bake(this.data, this.bytes, n, d.explosionQuad);
      if (n > from) this.addRun(DEATH_EXPLOSION_Z, from, n - from);
    }
    const from = n;
    if (d.captured) {
      if (d.fireQuad) {
        for (const p of d.pieces) if (p.fire) n = p.fire.bake(this.data, this.bytes, n, d.fireQuad);
      }
      for (const p of d.pieces) n = this.writePiece(n, d, p, captureSheet);
    }
    if (n > from) this.addRun(DEATH_PIECES_Z, from, n - from);
    return n;
  }

  private step(d: Death, dt: number): void {
    if (d.explosion) {
      d.explosion.step(dt, 1000);
      if (!d.explosion.running && d.explosion.count === 0) d.explosion = null;
    }
    if (!d.captured) return;
    stepPieces(d.pieces, dt, FLOOR_Y - d.y);
    for (const p of d.pieces) {
      if (!p.fire) continue;
      p.fire.x = d.x + p.x;
      p.fire.y = d.y + p.y;
      p.fire.step(dt, 1000);
    }
  }

  private addRun(z: number, start: number, count: number): void {
    const r = this.runs++;
    this.runZ[r] = z;
    this.runStart[r] = start;
    this.runCount[r] = count;
    const slot = slotOfZ(z);
    if (this.layerRuns[slot] === 0) this.layerRunFirst[slot] = r;
    this.layerRuns[slot]++;
  }

  /** One piece: its part of the render texture, which is stored bottom row first, the right way up. */
  private writePiece(n: number, d: Death, p: Piece, sheet: number): number {
    if (n >= MAX_INSTANCES || p.opacity <= 0) return n;
    // affine(0, 0, p.rotation, 1, 1)'s linear part, without the object: a
    // scale of 1 leaves each term as it is.
    const r = (-p.rotation * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    const hw = p.w * 0.5;
    const hh = p.h * 0.5;
    const f = n * INSTANCE_FLOATS;
    this.data[f] = cos * hw;
    this.data[f + 1] = sin * hw;
    this.data[f + 2] = -sin * hh;
    this.data[f + 3] = cos * hh;
    this.data[f + 4] = d.x + p.x;
    this.data[f + 5] = d.y + p.y;
    // The sprite's top samples the higher row (setFlipY on the upside-down
    // render texture comes to the same).
    this.data[f + 6] = p.rx / d.size;
    this.data[f + 7] = (p.ry + p.h) / d.size;
    this.data[f + 8] = p.w / d.size;
    this.data[f + 9] = -p.h / d.size;
    const o = n * INSTANCE_BYTES;
    this.bytes[o + 40] = 255;
    this.bytes[o + 41] = 255;
    this.bytes[o + 42] = 255;
    this.bytes[o + 43] = p.opacity;
    this.bytes[o + 44] = sheet;
    this.bytes[o + 45] = 0;
    this.bytes[o + 46] = BLEND.NORMAL;
    this.bytes[o + 47] = 0;
    return n + 1;
  }

  /** The pieces alive now, for a test. */
  get pieces(): readonly Piece[] {
    return this.death?.pieces ?? [];
  }

  clear(): void {
    this.death = null;
    this.runs = 0;
    this.layerRuns.fill(0);
  }
}
