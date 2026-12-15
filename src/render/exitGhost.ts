// The ghost a dual's leaving player makes as the dual ends.
//
// playExitDualEffect builds a SimplePlayer of the leaving player's icon — the
// cube, or the ball, ship, UFO, wave, robot or spider alone when the player
// was one (a swing is left as the cube) — in that player's two colours, and
// adds it to the game layer at z 100: on the screen, over the whole level and
// over the ring the same call makes (circleWaves.ts, "exitDual").
//
// It starts where the player is on the screen (150 further right in a
// mirrored view), at the player's scale times the zoom and turned as the
// player is; mirrored, its x scale and its turn are negated. Then over 0.4 s,
// each straight: it fades out, slides 124.63 to the left (to the right when
// mirrored), shrinks to a tenth with each axis keeping its sign, and turns
// half a turn. Then it is removed.
// [gdp GJBaseGameLayer::playExitDualEffect :421039-421163 (SimplePlayer and
//  updatePlayerFrame :421040-421097; the scale :421099-421104; +860 the
//  mirrored view :421107-421121; z 100 :421122; the colours :421123-421132,
//  PlayerObject::getSecondColor :145985-145991; the position :421133-421136;
//  CCFadeOut, CCMoveTo, CCScaleTo, CCRotateBy, all 0x3ECCCCCD = 0.4,
//  :421138-421163)]

import type { GameMode } from "../level/types";
import type { Rgb } from "./colors";

/** How long the ghost lasts. */
export const EXIT_GHOST_SECONDS = 0.4;
/** How far it slides, in screen units: to the left, or to the right in a mirrored view. */
export const EXIT_GHOST_SLIDE = 124.63203430175781;
/** The scale each axis ends at, with its sign kept. */
export const EXIT_GHOST_END_SCALE = 0.1;
/** How far it turns, in degrees clockwise. */
export const EXIT_GHOST_TURN = 180;
/** How far right of the player it starts in a mirrored view. */
export const EXIT_GHOST_MIRROR_SHIFT = 150;

/** The leaving player as the effect finds it. */
export interface ExitGhostStart {
  /** The mode whose icon it shows. */
  mode: GameMode;
  /** Where the player is on the screen, in screen units, the mirrored shift included. */
  x: number;
  y: number;
  /** The player's scale times the zoom. */
  scale: number;
  /** The player's turn, in degrees clockwise. */
  rotation: number;
  /** The view is mirrored. */
  mirrored: boolean;
  /** The player's own two colours. */
  colour1: Rgb;
  colour2: Rgb;
}

/** A ghost at one moment. */
export interface ExitGhostPose {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  alpha: number;
}

/** The SimplePlayer's icon for a mode: its own, or the cube for a cube or a swing. [:421043-421097] */
export function exitGhostMode(mode: GameMode): GameMode {
  return mode === "swing" ? "cube" : mode;
}

/** The ghost `elapsed` seconds in, or null once it is gone. */
export function exitGhostPose(g: ExitGhostStart, elapsed: number): ExitGhostPose | null {
  if (!(elapsed < EXIT_GHOST_SECONDS)) return null;
  const t = Math.max(0, elapsed) / EXIT_GHOST_SECONDS;
  const side = g.mirrored ? -1 : 1;
  const fromX = g.scale * side;
  const fromY = g.scale;
  const toX = fromX > 0 ? EXIT_GHOST_END_SCALE : -EXIT_GHOST_END_SCALE;
  const toY = fromY > 0 ? EXIT_GHOST_END_SCALE : -EXIT_GHOST_END_SCALE;
  return {
    x: g.x - side * EXIT_GHOST_SLIDE * t,
    y: g.y,
    scaleX: fromX + (toX - fromX) * t,
    scaleY: fromY + (toY - fromY) * t,
    rotation: g.rotation * side + EXIT_GHOST_TURN * t,
    alpha: 1 - t,
  };
}

interface Live {
  start: ExitGhostStart;
  elapsed: number;
}

/** The ghosts alive in a level, aged with the level's clock as the ring is. */
export class ExitGhosts {
  private readonly live: Live[] = [];

  get size(): number {
    return this.live.length;
  }

  add(start: ExitGhostStart): void {
    this.live.push({ start, elapsed: 0 });
  }

  update(dt: number): void {
    for (const g of this.live) g.elapsed += dt;
    let keep = 0;
    for (const g of this.live) if (g.elapsed < EXIT_GHOST_SECONDS) this.live[keep++] = g;
    this.live.length = keep;
  }

  clear(): void {
    this.live.length = 0;
  }

  /** The mode of the first ghost alive, whose icon page has to be bound; null with none. */
  get mode(): GameMode | null {
    return this.live.length > 0 ? exitGhostMode(this.live[0].start.mode) : null;
  }

  /** Calls `draw` for every ghost alive, oldest first. */
  each(draw: (start: ExitGhostStart, pose: ExitGhostPose) => void): void {
    for (const g of this.live) {
      const pose = exitGhostPose(g.start, g.elapsed);
      if (pose) draw(g.start, pose);
    }
  }
}
