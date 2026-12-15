// The streaks that fly in from the screen's right edge when a speed portal
// changes the speed: one particle system per change, on the game layer
// itself, so it stands on the screen rather than in the level.
//
// [gdp GJBaseGameLayer::playSpeedParticle :431548-431610, from
//  PlayerObject::updateTimeMod :150529-150534]

import { INSTANCE_FLOATS } from "../engine/gl/spriteBatch";
import type { Speed } from "../level/types";
import { ParticleEmitter, type BakedQuad, type ParticleDef } from "./particles";

/** The effect file for each speed: 0.7, the default, 1.1, 1.3, 1.6. [:431565-431584] */
export const SPEED_EFFECTS: readonly string[] = ["speedEffect_slow", "speedEffect_normal", "speedEffect_fast", "speedEffect_vfast", "speedEffect_vvfast"];

export function speedEffectName(speed: Speed): string {
  return SPEED_EFFECTS[speed] ?? SPEED_EFFECTS[1];
}

/** Where it sits: this far past the screen's right edge, half way up. [:431599-431601] */
export const SPEED_BURST_RIGHT = 10;
/** Its spread: 10 across, half the screen's 320 up and down. [:431605] */
export const SPEED_BURST_VAR_X = 10;
export const SPEED_BURST_VAR_Y = 160;

/** The system's definition as the layer sets it up: grouped, with the spread above. [:431590, :431605] */
export function speedBurstDef(def: ParticleDef): ParticleDef {
  return { ...def, positionType: 2, posVarX: SPEED_BURST_VAR_X, posVarY: SPEED_BURST_VAR_Y };
}

interface LiveBurst {
  emitter: ParticleEmitter;
  quad: BakedQuad;
}

export class SpeedBursts {
  private live: LiveBurst[] = [];
  private seed = 0;
  data = new Float32Array(128 * INSTANCE_FLOATS);
  private bytes = new Uint8Array(this.data.buffer);

  get size(): number {
    return this.live.length;
  }

  /** Starts one from an effect file's system (resetSystem); it removes itself when it has run out. */
  add(def: ParticleDef, quad: BakedQuad): void {
    const emitter = new ParticleEmitter(speedBurstDef(def), 0, 0, 0x40000 + this.seed++);
    emitter.restart();
    this.live.push({ emitter, quad });
  }

  clear(): void {
    this.live.length = 0;
  }

  /**
   * Steps every system by `dt` seconds with its node at level point (x, y),
   * `scale` level units to a screen unit and turned `rotation` degrees, and
   * bakes them. Returns how many instances there are.
   */
  build(dt: number, x: number, y: number, scale: number, rotation: number): number {
    let keep = 0;
    let total = 0;
    for (const b of this.live) {
      b.emitter.follow(x, y, rotation, scale, scale, false);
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
