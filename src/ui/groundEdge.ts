// What a ground layer puts over its tiles on a menu: the bright line along
// the top and the dark shadow at each end of the screen. The main menu and
// the level select both make the layer with the first line and never scale
// it, so the line is its art's own width about the middle of the screen.
// [gdp MenuGameLayer::init :237819-237826 and LevelSelectLayer::init
//  :339260-339267 (GJGroundLayer::create(ground, 1)); GJGroundLayer::
//  createLine :382009-382053 (floorLine_01, at half the screen's width and
//  0.5 up the layer, anchored by the middle of its top, additive);
//  GJGroundLayer::init :382138-382171 (the shadows)]
import { GROUND_SHADOW_FRAME, GROUND_SHADOW_OPACITY, GROUND_SHADOW_SCALE_X, groundLineFrame } from "../render/scenery";
import type { UiViewport } from "./viewport";
import type { Widget } from "./widgets";

/** How far over the layer the first line's top is. [gdp createLine :382021-382024, :382040] */
export const MENU_LINE_RISE = 0.5;
/** The shadow sprite's own size in units, before the 0.7 across. */
export const GROUND_SHADOW_SIZE = 128;

/**
 * The line and the two shadows of a ground layer whose top is `groundTop` up
 * the screen, in the order they are drawn: the line, then the shadows over
 * it. The left shadow's left edge is a unit off the screen's left edge, the
 * right one is its mirror image a unit off the right; both hang from the
 * layer's top, 0.7 wide, at an opacity of 100, multiplying what is under
 * them.
 */
export function groundEdge(view: UiViewport, groundTop: number): Widget[] {
  const half = (GROUND_SHADOW_SIZE * GROUND_SHADOW_SCALE_X) / 2;
  const y = groundTop - GROUND_SHADOW_SIZE / 2;
  const shadow = { kind: "sprite", y, frame: GROUND_SHADOW_FRAME, scale: GROUND_SHADOW_SCALE_X, scaleY: 1 / GROUND_SHADOW_SCALE_X, tint: { r: 255, g: 255, b: 255, multiply: true }, alpha: GROUND_SHADOW_OPACITY / 255 } as const;
  return [
    { kind: "sprite", x: view.width / 2, y: groundTop + MENU_LINE_RISE, frame: groundLineFrame(1), originX: 0.5, originY: 1, tint: { r: 255, g: 255, b: 255, additive: true } },
    { ...shadow, x: -1 + half },
    { ...shadow, x: view.width + 1 - half, flipX: true },
  ];
}
