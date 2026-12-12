// What a collectible leaves behind when the player picks it up.
//
// GJBaseGameLayer::destroyObject puts the object's own opacity to 0 at once
// (the draw list stops drawing it, Sim.objectDestroyed) and, through
// GameObject::playDestroyObjectAnim, adds a new sprite where it was: a copy
// of it that hops up, arcs off to one side and down, and fades. Which copy
// depends on the object:
//
// - A secret coin (type 22, 142) or a user coin (type 31, 1329): the coin's
//   own spin, secretCoin / secretCoin_2, or the dull _b look when the coin
//   was already owned before this run (hasUniqueCoin), four frames at 0.05 s
//   for ever, scaled by the object's scale x, white for a secret coin and in
//   the object's colour for a user coin, at full opacity whatever the
//   object's. It arcs for 0.75 s and fades over the last quarter. Nothing
//   gates it.
// - The small coin 1614: smallCoin_01 with its colour and highlight
//   children, each spinning through four frames at 0.05 s; the coin and its
//   colour flash pale yellow and tint back over 0.3 s while the highlight
//   fades in, then the colour and the highlight fade out over 0.3–0.6 s. It
//   arcs for 0.6 s, fading from 0.4 s.
// - Every other pickup (type 30: the pixel items, the keys): its own frame
//   at its opacity, with its colour frame in front fading out over
//   0.45–0.6 s; it arcs for 0.6 s, fading from 0.45 s, and tilts up to 40°
//   anticlockwise as it goes. Its two random numbers are kept per place on
//   the layer, so a pickup taken again at the same spot goes the same way.
//
// The last two are made only for an object that is drawn at all (its
// opacity, or its colour sprite's, above 0) and not hidden in play (key
// 135). Each copy goes into the object's own batch node at the object's z
// order and is drawn with that batch's blending; the scene draws the copies
// straight after their batch (batchNodes.drawLayerRuns). They age on the
// simulation's clock, so a pause holds them.
//
// The particles and the circles destroyObject makes beside them are the
// scene's (spawnPickupParticles) and circleWaves.ts's.
//
// [gdp GJBaseGameLayer::destroyObject :463125-463146; GameObject::
//  playDestroyObjectAnim :622230-622823 (1614 :622442-622596, coins
//  :622600-622734, type 30 :622737-622823); playPickupAnimation
//  :621962-622052 and :622057-622079; GJBaseGameLayer::
//  generatePickupAnimRandVal :456427-456470; hasUniqueCoin :420798-420863;
//  CCAnimate::update :775115-775150 (the children kept centred)]

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import { affine, apply } from "../engine/math";
import type { AtlasSet } from "../assets/atlas";
import type { Rgb } from "./colors";
import { frameQuad } from "./frameQuad";
import { slotOfZ, type CountedRuns } from "./batchNodes";
import { LAYER_Z } from "../triggers/shaderState";

/** Seconds a frame of a copy's spin shows. [0x3D4CCCCD, :622575, :622728] */
export const PICKUP_FRAME_SECONDS = 0.05;
/** How long the tilt of a type-30 copy takes. [CCRotateBy 0x3F19999A, :622048] */
export const PICKUP_TURN_SECONDS = 0.6;
/** The small coin. */
export const SMALL_COIN_ID = 1614;
/** The pale yellow the small coin flashes. [(255, 255, 200), :622516-622526] */
const SMALL_COIN_FLASH: Rgb = { r: 255, g: 255, b: 200 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
/** Most copies alive at once. */
const MAX_COPIES = 128;
/** Most sprites a copy is made of. */
const MAX_LAYERS = 3;
const MAX_RUNS = 64;

/**
 * The path playPickupAnimation sends a copy along: a cubic Bézier from where
 * the object was through two control points to its end, at an even pace, the
 * copy removed as it gets there; meanwhile it waits `fadeDelay` and fades to
 * 0 over `fadeDuration`, and turns `turn` degrees clockwise over
 * PICKUP_TURN_SECONDS.
 */
export interface PickupArc {
  x0: number;
  y0: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
  x1: number;
  y1: number;
  duration: number;
  fadeDelay: number;
  fadeDuration: number;
  turn: number;
}

/**
 * playPickupAnimation's long form. `r1` (−1..1) sends it sideways by up to
 * `spreadX`; `r2` (0..1) raises the control points by up to a tenth and, with
 * `rotate`, sets the tilt, up to 40° anticlockwise.
 * [GameObject::playPickupAnimation :621962-622052]
 */
export function pickupArc(
  x0: number,
  y0: number,
  spreadX: number,
  dropY: number,
  cp1Y: number,
  cp2Y: number,
  extraDrop: number,
  duration: number,
  fadeDelay: number,
  fadeDuration: number,
  rotate: boolean,
  r1: number,
  r2: number,
): PickupArc {
  const x1 = x0 + r1 * spreadX;
  const k = r2 * 0.1 + 1;
  return {
    x0,
    y0,
    c1x: x0,
    c1y: y0 + cp1Y * k,
    c2x: x1,
    c2y: y0 + cp2Y * k,
    x1,
    y1: y0 - dropY - extraDrop,
    duration,
    fadeDelay,
    fadeDuration,
    // CCRotateBy(-(r2 · 40)): cocos turns clockwise, so this is anticlockwise.
    turn: rotate ? -(r2 * 40) : 0,
  };
}

/**
 * The short form: every distance times `s`, every time times `t`, no tilt.
 * [GameObject::playPickupAnimation :622057-622079]
 */
export function pickupArcShort(x0: number, y0: number, s: number, t: number, r1: number, r2: number): PickupArc {
  return pickupArc(x0, y0, s * 50, s * 60, s * 90, s * 180, s * 20, t * 0.75, t * 0.5, t * 0.25, false, r1, r2);
}

/** Where a copy is `age` seconds along its arc. [cocos2d::CCBezierTo::update] */
export function arcPoint(arc: PickupArc, age: number): { x: number; y: number } {
  const t = arc.duration > 0 ? Math.min(1, Math.max(0, age / arc.duration)) : 1;
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * arc.x0 + b * arc.c1x + c * arc.c2x + d * arc.x1,
    y: a * arc.y0 + b * arc.c1y + c * arc.c2y + d * arc.y1,
  };
}

/** A CCFadeTo, run at `at` seconds: from whatever the opacity is then to `to` over `duration`. */
export interface PickupFade {
  at: number;
  duration: number;
  to: number;
}

/** One sprite of a copy: the copy itself (z 0) or one of its children. */
export interface PickupLayer {
  /** The frames it plays, PICKUP_FRAME_SECONDS each, round and round; one for a still sprite. */
  frames: string[];
  colour: Rgb;
  /** A colour it is set to first and tints back to `colour` from over `duration` (CCTintTo). */
  flash: { from: Rgb; duration: number } | null;
  /** Its opacity to start, 0 to 255. */
  opacity: number;
  fades: PickupFade[];
  /** Its z among the copy's sprites: under the copy below 0, over it above. */
  z: number;
}

/** One copy a destroyed pickup leaves. */
export interface PickupCopy {
  arc: PickupArc;
  scaleX: number;
  scaleY: number;
  /** The z of the batch node it is added to, and whether that batch blends. */
  nodeZ: number;
  additive: boolean;
  /** The copy and its children, in draw order. */
  layers: PickupLayer[];
}

/** What playDestroyObjectAnim reads off a pickup as it is destroyed. */
export interface PickupObject {
  id: number;
  /** Its kind, as the object table gives it. */
  kind: "secretCoin" | "userCoin" | "item" | "key" | "clock";
  /** Where it is now. */
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  /** Its frame (ObjectToolbox::intKeyToFrame), or null for none. */
  frame: string | null;
  /** Its colour, getColor (+464). */
  colour: Rgb;
  /** Its opacity, 0 to 255, as it was drawn the moment before (v5). */
  opacity: number;
  /** Its colour sprite (+748)'s colour and opacity, or null for none. */
  colourSprite: { colour: Rgb; opacity: number } | null;
  /** Key 135 (+855): hidden in play. */
  hidden: boolean;
  /** hasUniqueCoin: the coin was already owned before this run. */
  owned: boolean;
  /** +909: its colour frame goes in front of it rather than behind. */
  colourInFront: boolean;
  /** The batch node its own sprite is in. */
  node: { z: number; additive: boolean };
  /** Its two random numbers, r1 in −1..1 and r2 in 0..1 (generatePickupAnimRandVal for type 30, rand() for the rest). */
  r1: number;
  r2: number;
  /** Whether the atlas has a frame by this name. */
  hasFrame: (name: string) => boolean;
}

/**
 * The colour frame getColorFrame makes of a frame: its `_001.png` made
 * `_color_001.png`. [GameObject::getColorFrame :166260-166272]
 */
export function colourFrameOf(frame: string): string {
  return frame.endsWith("_001.png") ? `${frame.slice(0, -"_001.png".length)}_color_001.png` : frame;
}

/** The four frames of a spin, `%d` standing for 1 to 4. */
function spin(pattern: string): string[] {
  return [1, 2, 3, 4].map((n) => pattern.replace("%d", String(n)));
}

/** The arc's Delay and FadeTo, on the copy itself after its own fades. [:622040-622044] */
function withArcFade(copy: PickupCopy): PickupCopy {
  const arc = copy.arc;
  for (const layer of copy.layers) {
    if (layer.z === 0) layer.fades.push({ at: arc.fadeDelay, duration: arc.fadeDuration, to: 0 });
  }
  return copy;
}

/**
 * The copy playDestroyObjectAnim makes of a pickup, or null for none.
 * [GameObject::playDestroyObjectAnim :622418-622428 (what counts as shown),
 *  :622442-622823]
 */
export function pickupCopy(p: PickupObject): PickupCopy | null {
  const node = p.node;
  if (p.kind === "secretCoin" || p.kind === "userCoin") {
    // The coins: not gated at all. [:622600-622734]
    const user = p.kind === "userCoin";
    const base = user ? (p.owned ? "secretCoin_2_b" : "secretCoin_2") : p.owned ? "secretCoin_b" : "secretCoin";
    const frames = spin(`${base}_01_00%d.png`);
    return withArcFade({
      arc: pickupArcShort(p.x, p.y, 1, 1, p.r1, p.r2),
      scaleX: p.scaleX,
      scaleY: p.scaleX,
      nodeZ: node.z,
      additive: node.additive,
      layers: [{ frames, colour: user ? p.colour : WHITE, flash: null, opacity: 255, fades: [], z: 0 }],
    });
  }
  const shown = p.opacity > 0 || (p.colourSprite !== null && p.colourSprite.opacity !== 0);
  if (p.hidden || !shown) return null;
  if (p.id === SMALL_COIN_ID) {
    // [:622450-622596]
    const v5 = p.opacity;
    const colourOf = p.colourSprite ? p.colourSprite.colour : WHITE;
    const arc = pickupArcShort(p.x, p.y, 0.6, 0.8, p.r1, p.r2);
    const late = (): PickupFade[] => [{ at: 0.3, duration: 0.3, to: 0 }];
    return withArcFade({
      arc,
      scaleX: p.scaleX,
      scaleY: p.scaleY,
      nodeZ: node.z,
      additive: node.additive,
      layers: [
        { frames: spin("smallCoin_0%d_001.png"), colour: p.colour, flash: { from: SMALL_COIN_FLASH, duration: 0.3 }, opacity: v5, fades: [], z: 0 },
        { frames: spin("smallCoin_0%d_color_001.png"), colour: colourOf, flash: { from: SMALL_COIN_FLASH, duration: 0.3 }, opacity: v5, fades: late(), z: 1 },
        {
          frames: spin("smallCoin_0%d_highlight_001.png"),
          colour: WHITE,
          flash: null,
          opacity: 0,
          fades: [{ at: 0, duration: 0.3, to: v5 }, ...late()],
          z: 2,
        },
      ],
    });
  }
  // Type 30. [:622737-622823]
  if (!p.frame) return null;
  const layers: PickupLayer[] = [{ frames: [p.frame], colour: p.colour, flash: null, opacity: p.opacity, fades: [], z: 0 }];
  const colourFrame = colourFrameOf(p.frame);
  if (p.colourSprite && colourFrame !== p.frame && p.hasFrame(colourFrame)) {
    const child: PickupLayer = {
      frames: [colourFrame],
      colour: p.colourSprite.colour,
      flash: null,
      opacity: Math.max(0, p.colourSprite.opacity),
      fades: [{ at: 0.45, duration: 0.15, to: 0 }],
      z: p.colourInFront ? 1 : -1,
    };
    if (child.z < 0) layers.unshift(child);
    else layers.push(child);
  }
  return withArcFade({
    arc: pickupArc(p.x, p.y, 20, 30, 65, 115, 10, 0.6, 0.45, 0.15, true, p.r1, p.r2),
    scaleX: 1,
    scaleY: 1,
    nodeZ: node.z,
    additive: node.additive,
    layers,
  });
}

/** A layer's opacity, 0 to 255, `age` seconds in: its fades run one after another. */
export function layerOpacity(layer: PickupLayer, age: number): number {
  let v = layer.opacity;
  for (const f of layer.fades) {
    if (age <= f.at) break;
    const t = f.duration > 0 ? Math.min(1, (age - f.at) / f.duration) : 1;
    v += (f.to - v) * t;
  }
  return v;
}

/** A layer's colour `age` seconds in. */
export function layerColour(layer: PickupLayer, age: number): Rgb {
  const flash = layer.flash;
  if (!flash || age >= flash.duration) return layer.colour;
  const t = flash.duration > 0 ? Math.max(0, age / flash.duration) : 1;
  const mix = (a: number, b: number): number => Math.round(a + (b - a) * t);
  return { r: mix(flash.from.r, layer.colour.r), g: mix(flash.from.g, layer.colour.g), b: mix(flash.from.b, layer.colour.b) };
}

/** A layer's frame `age` seconds in. */
export function layerFrame(layer: PickupLayer, age: number): string {
  const n = layer.frames.length;
  if (n <= 1) return layer.frames[0];
  return layer.frames[Math.floor(Math.max(0, age) / PICKUP_FRAME_SECONDS) % n];
}


interface Live {
  copy: PickupCopy;
  born: number;
  order: number;
}

/** The copies alive in the level, drawn straight after their batches. */
export class PickupAnims implements CountedRuns {
  readonly data = new Float32Array(MAX_COPIES * MAX_LAYERS * INSTANCE_FLOATS);
  private readonly bytes = new Uint8Array(this.data.buffer);
  private live: Live[] = [];
  private made = 0;
  readonly runZ = new Int16Array(MAX_RUNS);
  readonly runStart = new Int32Array(MAX_RUNS);
  readonly runCount = new Int32Array(MAX_RUNS);
  readonly layerRunFirst = new Int32Array(LAYER_Z.length);
  readonly layerRuns = new Int32Array(LAYER_Z.length);
  runs = 0;
  /** generatePickupAnimRandVal's map: a type-30 pickup's two numbers, by the whole part of where it was. */
  private readonly randoms = new Map<string, [number, number]>();

  get size(): number {
    return this.live.length;
  }

  /** A copy made `born` seconds into the run, by the simulation's clock. */
  add(copy: PickupCopy, born: number): void {
    if (this.live.length >= MAX_COPIES) this.live.shift();
    this.live.push({ copy, born, order: this.made++ });
  }

  /**
   * A type-30 pickup's two numbers, made once for each whole (x, y) and
   * kept: r1 in −1..1, r2 in 0..1. `random` is C's rand() over 2^31.
   * [GJBaseGameLayer::generatePickupAnimRandVal :456427-456470 (+10632)]
   */
  randomsAt(x: number, y: number, random: () => number = Math.random): [number, number] {
    const key = `${Math.trunc(x)},${Math.trunc(y)}`;
    let got = this.randoms.get(key);
    if (!got) {
      got = [random() * 2 - 1, random()];
      this.randoms.set(key, got);
    }
    return got;
  }

  /** Every copy gone: a restart, or a respawn. */
  clear(): void {
    this.live = [];
    this.runs = 0;
    this.layerRuns.fill(0);
  }

  /** A new level: the copies and the kept random numbers both go. */
  forgetLevel(): void {
    this.clear();
    this.randoms.clear();
  }

  /**
   * Writes the copies alive at `seconds` into `data`, ordered by their
   * batch's z and then by when they were made, and drops the finished ones;
   * how many sprites were written. `runs`, `runZ`... describe them by z as
   * DrawList's do.
   */
  build(seconds: number, atlas: AtlasSet | null): number {
    this.live = this.live.filter((l) => seconds - l.born < l.copy.arc.duration && seconds >= l.born);
    this.runs = 0;
    this.layerRunFirst.fill(0);
    this.layerRuns.fill(0);
    if (!atlas || this.live.length === 0) return 0;
    const order = [...this.live].sort((a, b) => a.copy.nodeZ - b.copy.nodeZ || a.order - b.order);
    let n = 0;
    let runZ = Number.NaN;
    for (const l of order) {
      const copy = l.copy;
      const age = seconds - l.born;
      const at = arcPoint(copy.arc, age);
      const turn = copy.arc.turn * Math.min(1, age / PICKUP_TURN_SECONDS);
      const m = affine(at.x, at.y, turn, copy.scaleX, copy.scaleY);
      for (const layer of copy.layers) {
        const alpha = layerOpacity(layer, age);
        if (alpha <= 0) continue;
        const found = atlas.frame(layerFrame(layer, age));
        if (!found) continue;
        const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
        // Every sprite of a copy sits on the copy's centre: the children are
        // added there and kept there frame by frame.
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
        const colour = layerColour(layer, age);
        const o = n * INSTANCE_BYTES;
        this.bytes[o + 40] = colour.r;
        this.bytes[o + 41] = colour.g;
        this.bytes[o + 42] = colour.b;
        this.bytes[o + 43] = Math.max(0, Math.min(255, Math.round(alpha)));
        this.bytes[o + 44] = found.atlasIndex;
        this.bytes[o + 45] = quad.rotated ? 1 : 0;
        this.bytes[o + 46] = copy.additive ? BLEND.ADD_SPRITE : BLEND.NORMAL;
        this.bytes[o + 47] = 0;
        if (copy.nodeZ !== runZ && this.runs < MAX_RUNS) {
          runZ = copy.nodeZ;
          const r = this.runs++;
          this.runZ[r] = copy.nodeZ;
          this.runStart[r] = n;
          this.runCount[r] = 0;
          const slot = slotOfZ(copy.nodeZ);
          if (this.layerRuns[slot]++ === 0) this.layerRunFirst[slot] = r;
        }
        this.runCount[this.runs - 1]++;
        n++;
      }
    }
    return n;
  }
}
