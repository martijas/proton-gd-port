// The level's glitter: faint squares in player 1's colour that fill the
// screen while a player flies.
//
// The play layer makes one particle system from glitterEffect.plist as the
// level loads, stopped, in the object layer at z 0. Its position type is 1,
// so a square stays where it was born in the level and scrolls with it; only
// new ones appear around the system, which is put at the middle of the view
// every frame. Its spread is the window's width over 1.8 and half its
// height, whatever the zoom. Once the level is set up its start colour
// becomes player 1's strengthened first colour at full alpha and its end
// colour black at alpha 1, which under the plist's additive blend fades each
// square out to nothing.
//
// PlayLayer::toggleGlitter turns it on and off, and does nothing in Low
// Detail Mode: it keeps whether the glitter is wanted (+12028), and the
// system runs while that is set and BG Effect Off (+12029) has not hidden
// it. Stopping only ends the emitting; what is out finishes its life.
//
// [gdp PlayLayer::init :107009-107025 (the plist, vtable +776 the position
//  type, +627 the object layer, +472 the spread); setupHasCompleted
//  :106251-106262 (the colours; sub_3036BC :86519-86536 gives alpha 1);
//  updateEffectPositions :91821-91835; toggleGlitter :87773-87788;
//  toggleBGEffectVisibility :92292-92303]

import type { ParticleFile } from "../assets/miscTypes";
import { INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import type { Rgb } from "./colors";
import type { EffectQuad } from "./effects";
import { ParticleEmitter, type BakedQuad } from "./particles";
import { defFromPlist } from "./playerParticles";

/** The effect's name in `particles.json`. [:107009] */
export const GLITTER_EFFECT = "glitterEffect";
/** The spread across is the window's width over this. [:107023] */
export const GLITTER_SPREAD_WIDE = 1.8;
/** The spread up and down is this much of the window's height. [:107023] */
export const GLITTER_SPREAD_HIGH = 0.5;

/**
 * Whether the glitter emits: wanted, not hidden by BG Effect Off, and not in
 * Low Detail Mode, where toggleGlitter never sets it wanted.
 * [gdp PlayLayer::toggleGlitter :87779-87786; toggleBGEffectVisibility :92298-92302]
 */
export function glitterEmits(wanted: boolean, bgEffectHidden: boolean, lowDetail: boolean): boolean {
  return wanted && !bgEffectHidden && !lowDetail;
}

/** What one frame hands the glitter. */
export interface GlitterFrame {
  /** Seconds since the last frame; 0 holds it. */
  dt: number;
  /** The middle of the view, in level units. [:91825-91835] */
  x: number;
  y: number;
  /** The window, in the game's units at no zoom. */
  screenWide: number;
  screenHigh: number;
  emitting: boolean;
  /** Player 1's strengthened first colour (+2122). */
  colour: Rgb;
}

export class Glitter {
  private emitter: ParticleEmitter | null = null;
  private quad: BakedQuad | null = null;
  private count = 0;
  data = new Float32Array(1);
  private bytes = new Uint8Array(this.data.buffer);
  /** The colours handed to setColours, which copies them: refilled each frame. */
  private readonly startScratch = [0, 0, 0, 1];
  private readonly endScratch = [0, 0, 0, 1];

  /** Builds the system. `quad` is the flat square it is drawn with. */
  load(file: ParticleFile, quad: EffectQuad): void {
    const effect = file.effects[GLITTER_EFFECT];
    if (!effect) return;
    const emitter = new ParticleEmitter(defFromPlist(effect), 0, 0, 11);
    // Made stopped. [:107025]
    emitter.setEmitting(false);
    this.emitter = emitter;
    this.quad = { u0: quad.u0, v0: quad.v0, du: quad.du, dv: quad.dv, sheet: quad.unit, rotated: 0 };
    this.data = new Float32Array(emitter.capacity * INSTANCE_FLOATS);
    this.bytes = new Uint8Array(this.data.buffer);
    this.count = 0;
  }

  get ready(): boolean {
    return this.emitter !== null;
  }

  /** The system, for a test to look at. */
  get system(): ParticleEmitter | null {
    return this.emitter;
  }

  /** How many squares the last frame baked. */
  get size(): number {
    return this.count;
  }

  /** A new level: nothing out, and stopped. */
  clear(): void {
    const e = this.emitter;
    if (e) {
      e.reset();
      e.setEmitting(false);
    }
    this.count = 0;
  }

  /** Steps and bakes one frame; returns how many squares to draw. */
  frame(f: GlitterFrame): number {
    const e = this.emitter;
    const quad = this.quad;
    this.count = 0;
    if (!e || !quad) return 0;
    if (!f.emitting && e.count === 0) {
      e.setEmitting(false);
      return 0;
    }
    // [gdp setupHasCompleted :106251-106262]
    const start = this.startScratch;
    start[0] = f.colour.r / 255;
    start[1] = f.colour.g / 255;
    start[2] = f.colour.b / 255;
    e.setColours(start, this.endScratch);
    // [gdp PlayLayer::init :107019-107024]
    e.def.posVarX = f.screenWide / GLITTER_SPREAD_WIDE;
    e.def.posVarY = f.screenHigh * GLITTER_SPREAD_HIGH;
    // [gdp updateEffectPositions :91825-91835]
    e.x = f.x;
    e.y = f.y;
    e.setEmitting(f.emitting);
    e.step(f.dt, e.capacity, true);
    this.count = e.count > 0 ? e.bake(this.data, this.bytes, 0, quad) : 0;
    return this.count;
  }
}
