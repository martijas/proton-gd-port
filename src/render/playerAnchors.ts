// Points the player's effects hang from, in the player's art layer.
//
// The game does not place the thruster fire, the UFO's burst, the dash spray
// or the ship's streak from the centre of the hitbox. It picks a point in the
// player's art layer (+291, a child of the player node), most of them off the
// vehicle sprite (+377), and converts it to the world: so the point turns with
// the player's rotation, scales with the player node, and turns over with the
// art layer's own flip and quarter turn.
// [gdp PlayerObject::setPosition :143980-144031 (+439's point, which +440,
//  +442 and +444 copy); :144187-144262 (the streak +386); init :162168-162172
//  and :162240-162241 (+291 in the player, +377 in +291); updatePlayerScale
//  :147988-147993 (the player node scaled by +2016)]

import type { GameMode } from "../level/types";
import { affine, apply, compose, type Affine } from "../engine/math";
import { artLayer } from "./player";

/** The player's size (+2016): 0.6 mini, 1 otherwise. */
export const MINI_SIZE = 0.6;

/**
 * The art layer's x scale. The game gives it reverseMod (updatePlayerArt
 * :145426-145429), so a reversed player's art faces back; this port draws the
 * player's art unmirrored (player.ts), so the points that ride on the art stay
 * unmirrored with it, as the swing's sparks do (playerParticles.ts). The terms
 * the game adds in world space keep their reverseMod.
 */
export const ART_MIRROR_X = 1;

/**
 * The y scale gravity gives the art layer: flipMod, except for the swing, the
 * ball and the cube (isInNormalMode), whose art layer stays the right way up.
 * Not player.ts's gravitySign, which turns the cube and the ball over as well:
 * that is how the port draws them, not where the game's points are.
 * [gdp PlayerObject::updatePlayerArt :145430-145441 (v5 for +1972, +1963 or
 *  isInNormalMode)]
 */
export function artFlipY(mode: GameMode, flipped: boolean): number {
  return flipped && mode !== "swing" && mode !== "ball" && mode !== "cube" ? -1 : 1;
}

export interface Posed {
  x: number;
  y: number;
  mode: GameMode;
  rotation: number;
  rotated: boolean;
  flipped: boolean;
}

/**
 * The player's art layer as a world transform: the player node at the
 * player's position, turned by its rotation and scaled by `node` (its drawn
 * size, which follows a size portal's bounce), and the art layer inside it
 * with its mirror, its gravity flip and, in rotated gameplay, its quarter turn.
 */
export function artBody(p: Posed, node: number): Affine {
  return compose(
    affine(p.x, p.y, p.rotation, 1, 1),
    artLayer(p.mode, p.rotated, node * ART_MIRROR_X, node * artFlipY(p.mode, p.flipped)),
  );
}

/**
 * The vehicle sprite's (+377) place in the art layer as a mode sets it: (0,-5)
 * in the ship, (0,0) in the jetpack and (0,-7) in the UFO. No other mode moves
 * it, so after a ship or a UFO it stays where that vehicle left it; null for a
 * mode that leaves it alone. [gdp toggleFlyMode :152837-152858 (0xC0A00000 =
 * -5 for the ship, 0 for the jetpack); toggleBirdMode :152949-152951 (-7)]
 */
export function vehicleSpriteY(mode: GameMode, platformer: boolean): number | null {
  if (mode === "ship") return platformer ? 0 : -5;
  if (mode === "ufo") return -7;
  return null;
}

/**
 * +439's point: where the thruster fire (+439, +440), the UFO's burst (+442)
 * and the dash spray (+444) sit. In the art layer it is (-10s, 0) for the
 * swing, with no sprite offset; the sprite's place plus (-10s, -18) for the
 * jetpack, (0, -3) for the UFO and (-12s, -4) for everything else. `s` is the
 * player's size, which the game applies here on top of the node's scale.
 * [gdp PlayerObject::setPosition :143983-144012 (0xC1900000 = -18,
 *  0xC0400000 = -3, 0xC0800000 = -4)]
 */
export function fireAnchor(p: Posed, s: number, node: number, platformer: boolean, spriteY: number): { x: number; y: number } {
  const body = artBody(p, node);
  if (p.mode === "swing") return apply(body, -10 * s, 0);
  if (p.mode === "ship" && platformer) return apply(body, -10 * s, spriteY - 18);
  if (p.mode === "ufo") return apply(body, 0, spriteY - 3);
  return apply(body, -12 * s, spriteY - 4);
}
