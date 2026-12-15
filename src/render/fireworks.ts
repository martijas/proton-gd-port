// The fireworks a finished level sets off: ten of them over about a second
// and a half, each a circle and a burst of sparks somewhere on the screen.
//
// PlayLayer::showCompleteText schedules PlayLayer::spawnFirework ten times
// on the play layer, the i-th after (2r - 1) × 0.08 + i × 0.15 seconds with
// one roll r — not in practice, and not when the End trigger's key 460 turns
// the end effects off. Each call picks a point (50 + r × (W - 50),
// 50 + r × (H - 50)) on the screen and adds there, to the play layer itself:
// a CCCircleWave at z 10, from 10 to 35 + r × 15 in 0.5 s, fading in and
// back out, in player 1's second colour; and the firework.plist particle
// system at z 13 with both its start and its end colour set to player 1's
// first colour at full alpha.
//
// The circle's line width (+296) is set to 4 but its outline switch (+292)
// is left as baseSetup made it, 0: it is drawn filled, a disc. PlayLayer::
// spawnCircle, by contrast, sets +292 after adding its circle.
//
// The delays are the layer's actions, so its pause holds them.
//
// [gdp PlayLayer::spawnFirework :87191-87270; showCompleteText :88660,
//  :88708-88727; CCCircleWave::baseSetup :59911-59925, draw :59698-59699,
//  :59743-59746; PlayLayer::spawnCircle :88772-88790; 2209
//  PlayLayer::spawnFirework]

import { INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import type { Rgb } from "./colors";
import type { WaveSpawn } from "./circleWaves";
import { ParticleEmitter, type BakedQuad, type ParticleDef } from "./particles";

/** How many a finished level sets off. [gdp showCompleteText :88727] */
export const FIREWORK_COUNT = 10;
/** The effect file's name. [gdp spawnFirework :87257] */
export const FIREWORK_EFFECT = "firework";
/** The z of the circle and of the sparks on the play layer. [gdp :87256, :87259] */
export const FIREWORK_RING_Z = 10;
export const FIREWORK_SPARKS_Z = 13;

/**
 * Seconds until each of the ten goes off: (2r - 1) × 0.08 + i × 0.15, one
 * roll each. A delay under 0 is no delay. [gdp showCompleteText :88708-88727]
 */
export function fireworkDelays(random: () => number = Math.random): number[] {
  const out: number[] = [];
  for (let i = 0; i < FIREWORK_COUNT; i++) out.push(Math.max(0, (random() * 2 - 1) * 0.08 + i * 0.15));
  return out;
}

/** One firework: where on the screen, from the bottom left, and how far its circle grows. */
export interface FireworkPlace {
  x: number;
  y: number;
  radius: number;
}

/** Three rolls, in the game's order: across, up, the circle's size. [gdp spawnFirework :87233-87249] */
export function fireworkPlace(wide: number, high: number, random: () => number = Math.random): FireworkPlace {
  const x = (wide - 50) * random() + 50;
  const y = (high - 50) * random() + 50;
  return { x, y, radius: random() * 15 + 35 };
}

/**
 * A firework's circle: a disc on the play layer, standing on the screen,
 * from 10 to `radius` in 0.5 s, fading in and back out, in `colour` (player
 * 1's second colour). [gdp spawnFirework :87243-87256]
 */
export function fireworkWave(place: FireworkPlace, colour: Rgb): WaveSpawn {
  return {
    spec: {
      from: 10,
      to: place.radius,
      duration: 0.5,
      fadeIn: true,
      easeOut: true,
      colour,
      outline: false,
      lineWidth: 4,
      opacityMod: 1,
      z: FIREWORK_RING_Z,
      layer: "game",
      scheduled: false,
      delay: 0,
    },
    x: place.x,
    y: place.y,
    follow: { kind: "none" },
  };
}

/**
 * The sparks' system as the layer sets it up: moving with its node, which
 * stands on the screen. [gdp spawnFirework :87257-87261]
 */
export function fireworkDef(def: ParticleDef): ParticleDef {
  return { ...def, positionType: 2 };
}

interface Pending {
  wait: number;
  /** Its delay has yet to take its first step, which moves nothing. */
  fresh: boolean;
}

interface LiveSparks {
  emitter: ParticleEmitter;
  quad: BakedQuad;
  x: number;
  y: number;
}

export class Fireworks {
  private readonly pending: Pending[] = [];
  private readonly live: LiveSparks[] = [];
  private seed = 0;
  data = new Float32Array(128 * INSTANCE_FLOATS);
  private bytes = new Uint8Array(this.data.buffer);

  /** How many have yet to go off. */
  get waiting(): number {
    return this.pending.length;
  }

  /** How many spark systems are out. */
  get size(): number {
    return this.live.length;
  }

  /** showCompleteText's ten delayed calls. */
  schedule(random: () => number = Math.random): void {
    for (const wait of fireworkDelays(random)) this.pending.push({ wait, fresh: true });
  }

  /**
   * Steps the delays by `dt` seconds of the level's clock (0 is a frozen
   * frame) and returns how many fireworks go off now.
   */
  update(dt: number): number {
    if (!(dt > 0)) return 0;
    let due = 0;
    let keep = 0;
    for (const p of this.pending) {
      if (p.fresh) p.fresh = false;
      else p.wait -= dt;
      if (p.wait <= 0) {
        due++;
        continue;
      }
      this.pending[keep++] = p;
    }
    this.pending.length = keep;
    return due;
  }

  /** The sparks of one firework at screen point (x, y), both colours `colour` at full alpha. */
  addSparks(def: ParticleDef, quad: BakedQuad, x: number, y: number, colour: Rgb): void {
    const emitter = new ParticleEmitter(fireworkDef(def), 0, 0, 0x50000 + this.seed++);
    const c = [colour.r / 255, colour.g / 255, colour.b / 255, 1];
    emitter.setColours(c, c);
    emitter.restart();
    this.live.push({ emitter, quad, x, y });
  }

  clear(): void {
    this.pending.length = 0;
    this.live.length = 0;
  }

  /**
   * Steps every system by `dt` seconds and bakes them. `toLevel` takes a
   * place on the screen to the level point drawn there this frame; `scale`
   * is level units to a screen unit and `rotation` the turn that undoes the
   * view's. Returns how many instances there are.
   */
  build(dt: number, toLevel: (sx: number, sy: number, out: number[]) => void, scale: number, rotation: number): number {
    let keep = 0;
    let total = 0;
    const at = [0, 0];
    for (const b of this.live) {
      toLevel(b.x, b.y, at);
      b.emitter.follow(at[0], at[1], rotation, scale, scale, false);
      b.emitter.step(dt, 1000);
      if (!b.emitter.running && b.emitter.count === 0) continue;
      this.live[keep++] = b;
      total += b.emitter.count;
    }
    this.live.length = keep;
    if (total * INSTANCE_FLOATS > this.data.length) {
      this.data = new Float32Array(Math.max(total, (this.data.length / INSTANCE_FLOATS) * 2) * INSTANCE_FLOATS);
      this.bytes = new Uint8Array(this.data.buffer);
    }
    let n = 0;
    for (const b of this.live) if (b.emitter.count > 0) n = b.emitter.bake(this.data, this.bytes, n, b.quad);
    return n;
  }
}
