// The game's own Show Hitboxes view: what GJBaseGameLayer::updateDebugDraw
// outlines, and in which colour. It runs in practice mode with the Show
// Hitboxes option on; Disable Player Hitbox leaves the players out.
// [gdp GJBaseGameLayer::updateDebugDraw :415512-415860; called from
//  PlayLayer::updateVisibility :96094-96095 (+11616, option 0166, and
//  +10908, practice); +11617 is option 0171 :107037-107038]

import type { LevelObject } from "../level/types";
import { GOT } from "../physics/gameObjectTypes";
import { gameObjectType } from "../physics/objects";
import type { PlayerState, Sim, WorldShape } from "../physics/types";
import { gvOn, type Settings } from "../save/schema";

/** A colour as the game gives it to its draw node: red, green, blue, each 0 to 1. */
export type OutlineColour = readonly [number, number, number];

export const OUTLINE_SOLID: OutlineColour = [0, 0.25, 1];
export const OUTLINE_HAZARD: OutlineColour = [1, 0, 0];
export const OUTLINE_SPECIAL: OutlineColour = [0, 1, 0];
export const OUTLINE_PASSABLE: OutlineColour = [0, 1, 1];
export const OUTLINE_GRIP_SLOPE: OutlineColour = [1, 0, 1];
export const OUTLINE_PLAYER: OutlineColour = [1, 1, 0];

/** The line's width, in the game's screen units (320 high). [gdp updateDebugDraw :415589 (0.25 over the zoom)] */
export const OUTLINE_WIDTH = 0.25;

export interface Outline {
  shape: WorldShape;
  colour: OutlineColour;
}

/**
 * The objects outlined in green (+1158): pads, orbs and portals, by id. Any
 * other object that is not a solid, a hazard or a slope is not outlined.
 * [gdp GameObject::customSetup :181392-181479]
 */
const SPECIAL_IDS: ReadonlySet<number> = new Set([
  10, 11, 12, 13, 35, 36, 45, 46, 47, 67, 84, 99, 101, 111, 140, 141, 200, 201, 202, 203, 286, 287, 660, 745, 747, 1022,
  1330, 1331, 1332, 1333, 1334, 1594, 1704, 1751, 1933, 2063, 2902, 2926, 3004, 3005, 3027,
]);

/** Whether the game's view is to be drawn: the option on, in practice mode. [gdp PlayLayer::updateVisibility :96094-96095] */
export function gameHitboxesShown(settings: Settings, practice: boolean): boolean {
  return practice && gvOn(settings, "0166");
}

/**
 * The colour updateDebugDraw outlines an object in, or null for none.
 * `shape` is the box the object collides with. A round object is outlined
 * only if it is a hazard; a slope is blue, or magenta with Grip Slope; a box
 * is blue for a solid, cyan for a passable one, red for a hazard, green for
 * the ids above, and not drawn for anything else.
 * [gdp updateDebugDraw :415641-415755 (the radius +756 first, then type 25,
 *  then the box: types 2 and 47, other types by +1158, type 0 by +1105)]
 */
export function outlineColour(o: LevelObject, shape: WorldShape["type"], passable: boolean): OutlineColour | null {
  const type = gameObjectType(o.id);
  if (type === GOT.Decoration) return null;
  if (shape === "circle") return type === GOT.Hazard ? OUTLINE_HAZARD : null;
  if (type === GOT.Slope) return (parseInt(o.props[193] ?? "0", 10) || 0) !== 0 ? OUTLINE_GRIP_SLOPE : OUTLINE_SOLID;
  if (type === GOT.Hazard || type === GOT.AnimatedHazard) return OUTLINE_HAZARD;
  if (type !== GOT.Solid) return SPECIAL_IDS.has(o.id) ? OUTLINE_SPECIAL : null;
  return passable ? OUTLINE_PASSABLE : OUTLINE_SOLID;
}

/**
 * A player's outline: its box as it stands for a ball, and turned with the
 * player for every other mode.
 * [gdp updateDebugDraw :415798-415853 (+1963 the rect, else the oriented
 *  box's corners); GameObject::updateOrientedBox :170865-170900]
 */
function playerOutline(sim: Sim, which: 1 | 2, state: PlayerState): Outline {
  return { shape: { type: "rect", rect: sim.playerRect(which), rotation: state.mode === "ball" ? 0 : state.rotation }, colour: OUTLINE_PLAYER };
}

/**
 * Everything the view outlines inside (x0, y0)–(x1, y1), in the game's
 * order: the objects there that are shown, then player 1 and, in a dual,
 * player 2, unless `players` is off (option 0171).
 */
export function gameHitboxOutlines(sim: Sim, x0: number, y0: number, x1: number, y1: number, players: boolean): Outline[] {
  const out: Outline[] = [];
  for (const o of sim.query(x0, y0, x1, y1)) {
    // An object a toggle switched off, or one destroyed, has no box here.
    const shape = sim.hitboxOf(o.index);
    if (!shape) continue;
    // Passable is the object's own key 134 and nothing else. [gdp objectFromVector :184139-184142 (+1105)]
    const passable = (parseInt(o.props[134] ?? "0", 10) || 0) !== 0;
    const colour = outlineColour(o, shape.type, passable);
    if (colour) out.push({ shape, colour });
  }
  if (players) {
    out.push(playerOutline(sim, 1, sim.state));
    if (sim.state2) out.push(playerOutline(sim, 2, sim.state2));
  }
  return out;
}
