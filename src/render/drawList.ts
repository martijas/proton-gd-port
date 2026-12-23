// Every sprite in a level, baked once into the exact bytes the batcher uploads,
// in the order the game draws them.
//
// Most of a level never changes: it is expanded, sorted and packed at load, and
// a frame costs a merge of the few column buckets the camera overlaps and a
// copy of their instances. Triggers add a second, narrow path on top of that.
// Rather than write back into the baked buffer when something moves or changes
// colour, the per-frame gather recomputes those fields for the sprites it is
// already copying — a few thousand, never the whole level — so the static bake
// stays the single source of truth.
//
// What the game decides per object rather than per sprite — whether it shows
// at all, which frame it is on, how far into its enter effect it is, how far
// it has turned — is settled once per object in a gather and shared by all of
// its sprites, as the game sets it on the object and its children follow. An
// object off screen is not settled at all. Its frame and its turn are
// functions of the clocks; the enter effect it latched, and its memo of where
// its loop walk got to, are the only things a gather carries to the next, and
// a restart or respawn clears them (reset).
//
// The order is the game's batch nodes' (batchNodes.ts). Every z layer has a
// batch per sheet and per blend mode, and a glow batch, at fixed z values in
// the object layer; a sprite goes in the node its object's layer, blending
// and sheet pick, and key 25 orders it only among that node's sprites. So the
// sort key is (node z, z order, arrival, place in the object's own tree). A
// glow goes in its layer's glow batch at z order −1000, under everything else
// in the layer. Inside one object the sprites keep cocos's tree order: a
// child with a negative z before its parent, the rest after, ties in the
// order they were added. [gdp GJBaseGameLayer::setupLayers :434370-435747,
// parentForZLayer :435748-436250; GameObject::addMainSpriteToParent
// :169272-169338, activateObject :169451-169475; cocos2d CCSpriteBatchNode::
// updateAtlasIndex; the comparator qsortAllChildrenWithIndex sorts by,
// sub_599E54 :787378-787388: z order, then order of arrival]
//
// Arrival is taken as the order of the level string. In the game it is the
// order objects were last added to their batch, which is when they come on
// screen: a static order can only stand in for that. [guess]
//
// Where a sprite goes can change in play. A colour trigger that turns a
// channel's blending on or off moves its objects to the other node, and the
// game moves them as it happens (updateVisibility :95946-95958). The bake
// holds a slot for each place such a sprite can be, and a gather draws the
// one its object's halves blend for now, so nothing is sorted again.

import { affine, affineXY, apply, compose, IDENTITY, type Affine } from "../engine/math";
import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS, SHAPE } from "../engine/gl/spriteBatch";
import type { AtlasSet } from "../assets/atlas";
import { frameSourceSize } from "../assets/atlasTypes";
import type { ChildRecord, Cut, ObjectRecord } from "../assets/objectTypes";
import type { ObjectKind } from "../physics/types";
import type { HsvShift, Level, LevelObject } from "../level/types";
import { OBJECT_KEY, objectFlag, objectInt } from "../level/decode";
import { colourGroups, opacityGroups } from "./colourGroups";
import type { TriggerRuntime } from "../triggers/runtime";
import { loadAngles, loadRotation } from "../physics/objects";
import { HAZARD_SLOPE_IDS } from "../physics/collision";
import { GAME_OBJECT_TYPES } from "../physics/gameObjectTypes";
import {
  CHANNEL,
  applyHsv,
  channelOpacityMod,
  colorForPulse,
  isIdentityHsv,
  lighterColor,
  multipliedColorValue,
  multipliedHsv,
  pulseAppliesTo,
  type ColorSource,
  type ColorTable,
  type Rgb,
} from "./colors";
import { frameQuad } from "./frameQuad";
import { pulseScale } from "../audio/pulse";
import {
  animMemo,
  animTimingFor,
  animationForID,
  entityColours,
  glowFrames,
  flashHalves,
  hash01,
  isRingAnimation,
  isSpin16Animation,
  objectAnimationFor,
  randomFrameFor,
  ringChildFrames,
  skeletonFor,
  skeletonFrame,
  replaySkeleton,
  skeletonRewound,
  skeletonTween,
  startSkeleton,
  switchSkeleton,
  syncedFrame,
  type AnimFrame,
  type AnimTiming,
  type SkeletonClock,
  type SkeletonPlan,
  type SkeletonSlot,
} from "./anim";
import {
  ENTER,
  ENTER_GROW_FROM,
  ENTER_SLIDE,
  customEnterProgress,
  enterFades,
  enterPose,
  enterProgress,
} from "./enterEffects";
import type { AnimEntity } from "../assets/anims";
import { LABEL_GLYPHS, labelReach, labelSprites, textKerningOf, textOf, textSprites, type LevelFont } from "./text";
import { effectiveZOrder, LAYER_Z, objectZLayer } from "../triggers/shaderState";
import { areaEase } from "../triggers/area";
import { buildLinkSets, type LinkSets } from "./linkVisible";
import { travelBoxes } from "./glowTravel";
import { colorTriggerBlends, colorTriggerChannel, isColorTrigger, type AreaTint } from "../triggers/runtime";
import {
  batchZ,
  colourSpriteInFront,
  colourSpriteStays,
  GLOW_Z_ORDER,
  legacyLayers,
  NO_NODE,
  PARENT_MODE,
  parentMode,
  PORTAL_BACK_MODE,
  slotOfZ,
} from "./batchNodes";

/** Width of one culling column, in GD units. A screen is about 569 across. */
const COLUMN = 120;
/** A sprite spanning more than this many columns is checked every frame instead. */
const WIDE_COLUMNS = 6;

/** `SpriteMeta.blendChannel` for a sprite that is additive whatever its channel says. */
export const BLEND_ALWAYS = -1;
/** And for one whose channel never makes it additive. */
export const BLEND_NEVER = -2;

/**
 * Objects that never blend by colour: the three rods and one 1.9 block piece.
 * [GameObject::customSetup :180166-180170 (15-17); setupCustomSprites
 *  :612179-612190 (650); +727, read first by shouldBlendColor :166462-166477]
 */
const NO_BLEND_IDS: ReadonlySet<number> = new Set([15, 16, 17, 650]);

/** The rods, each of which PlayLayer::addObject gives a ball (id 37). [:90318] */
const ROD_IDS: ReadonlySet<number> = new Set([15, 16, 17]);
/** The ball's layer and z order. [customSetup 37 :180263-180270] */
const ROD_BALL_LAYER = 3;
const ROD_BALL_ORDER = 10;
/** Where the ball sits above the rod's top. [:90335] */
const ROD_BALL_RISE = 10;

/**
 * The invisible blocks, spikes and slopes, and the three invisible blades:
 * faded by how far they are from the middle of the screen rather than by the
 * enter fade (+928). [GameObject::customSetup :178739, :178876, :179976;
 *  EnhancedGameObject::customSetup :182204; traced for every id by
 *  tools/ref-trace-ida-customsetup.py]
 */
export const INVISIBLE_IDS: ReadonlySet<number> = new Set([
  144, 145, 146, 147, 204, 205, 206, 459, 673, 674, 740, 741, 742, 1340, 1341, 1342, 1343, 1344, 1345,
]);

/**
 * The objects whose glow takes the background every frame rather than their
 * own colour (+929): the orbs, the ice spikes, and the hazard saws, blades
 * and cogwheels but 678-680 and the invisible ones. setObjectColor leaves
 * their glow alone, and updateVisibility gives it the background less
 * saturated and brighter, as the invisible blocks' tint — or the light
 * background (+930, GLOW_LIGHT_BG_IDS) for the black saws and cogwheels and
 * the dark blades. The brick (143) is not one, but updateVisibility gives its
 * glow the same tint by its id. Most orbs' glows are locked (GLOW_LOCKED).
 * [GameObject::customSetup :177765-177768 (1701-1703), :180197-180201
 *  (177-179); EnhancedGameObject::customSetup :182027-182040 (the LABEL_233
 *  blades), :182564-182574; RingObject::init :308156-308167, also
 *  DashRingObject's :308184-308187, for the orbs createWithKey makes as
 *  rings (physics/timeTable.ts); setObjectColor :165358-165364;
 *  updateVisibility :95996-95997 (143), :96010-96018; traced for every id by
 *  tools/ref-trace-ida-customsetup.py]
 */
export const GLOW_BG_IDS: ReadonlySet<number> = new Set([
  36, 84, 88, 89, 98, 141, 143, 177, 178, 179, 183, 184, 185, 186, 187, 188, 397, 398, 399, 675, 676, 677, 1022, 1330, 1333,
  1594, 1619, 1620, 1701, 1702, 1703, 1704, 1705, 1706, 1707, 1708, 1709, 1710, 1734, 1735, 1736, 1751, 3004, 3027,
]);
const GLOW_LIGHT_BG_IDS: ReadonlySet<number> = new Set([
  88, 89, 98, 397, 398, 399, 675, 676, 677, 1705, 1706, 1707, 1708, 1709, 1710, 1734, 1735, 1736,
]);

/**
 * The pads' and orbs' glows, which setupCustomSprites colours once and locks
 * (+931), packed RGB: setGlowColor does nothing to them afterwards, so they
 * keep it whatever their channel or the background does, the +929 orbs
 * included. [setupCustomSprites :614716-614723 (35, 36), :614701-614707
 *  (67; 84 by :614625-614626), :614502-614509 (140, 141), :613125-613129
 *  (1022), :608495-608502 (1332, 1333), :608621-608628 (1704),
 *  :609059-609066 (1751), :611349-611356 (3004, 3005);
 *  GameObject::setGlowColor :164902-164915]
 */
const GLOW_LOCKED: ReadonlyMap<number, number> = new Map([
  [35, 0xffaf00],
  [36, 0xffaf00],
  [67, 0x00ffff],
  [84, 0x00ffff],
  [140, 0xff00ff],
  [141, 0xff00ff],
  [1022, 0x19ff19],
  [1332, 0xff6464],
  [1333, 0xff6464],
  [1704, 0x19ff19],
  [1751, 0xc800ff],
  [3004, 0x6400ff],
  [3005, 0x6400ff],
]);

/**
 * The solid colour blocks, which skip the default enter fade (+889) — some of
 * them only while they do not blend (+892). [GameObject::customSetup :177824,
 *  :178719, :178904-178914, :179455-179469, :179652, :179693-179694,
 *  :180351-180359, :180405, :180434; traced by tools/ref-trace-ida-customsetup.py]
 */
export const FADE_EXEMPT_IDS: ReadonlySet<number> = new Set([
  90, 91, 92, 93, 94, 95, 96, 207, 208, 209, 210, 211, 212, 213, 309, 311, 331, 333, 472, 473, 474, 687, 688, 693, 694, 1747, 1748,
]);
const FADE_EXEMPT_UNLESS_BLENDING_IDS: ReadonlySet<number> = new Set([207, 208, 209, 210, 211, 212, 213, 331, 333, 693, 694]);

/**
 * The editor-only objects, which customSetup makes invisible outside the
 * editor (+855 = !+549) as key 135 does: the triggers, and the start
 * positions, the D/J/S/H/F blocks, collision, force, collision-state and
 * player-touch blocks, and the keyframes. Activating one in play never turns
 * it on, so nothing of it draws. Most are trigger records the build skips
 * anyway; the rest are what this catches. [GameObject::customSetup :177924,
 *  :177972, :177989, :178192, :178380, :178416-178418, :178496, +855 = !+549;
 *  activateObject :169451-169475; traced for every id by
 *  tools/ref-trace-ida-customsetup.py]
 */
export const HIDDEN_IN_PLAY_IDS: ReadonlySet<number> = new Set([
  22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 55, 56, 57, 58, 59, 105, 744, 899, 900, 901, 915, 1006, 1007, 1049,
  1268, 1346, 1347, 1520, 1585, 1595, 1611, 1612, 1613, 1616, 1755, 1811, 1812, 1813, 1814, 1815, 1816, 1817, 1818,
  1819, 1829, 1859, 1912, 1913, 1914, 1915, 1916, 1917, 1931, 1932, 1934, 1935, 2015, 2016, 2062, 2066, 2067, 2068,
  2069, 2866, 2899, 2900, 2901, 2903, 2904, 2905, 2907, 2909, 2910, 2911, 2912, 2913, 2914, 2915, 2916, 2917, 2919,
  2920, 2921, 2922, 2923, 2924, 2925, 2999, 3006, 3007, 3008, 3009, 3010, 3011, 3012, 3013, 3014, 3015, 3016, 3017,
  3018, 3019, 3020, 3021, 3022, 3023, 3024, 3029, 3030, 3031, 3032, 3033, 3600, 3602, 3603, 3604, 3605, 3606, 3607,
  3608, 3609, 3612, 3613, 3614, 3615, 3617, 3618, 3619, 3620, 3640, 3641, 3642, 3643, 3645, 3655, 3660, 3661, 3662,
]);

/**
 * An object whose own art is the icon the editor draws for it (an edit_*
 * frame): nothing of it draws in play. Most such objects are triggers or in
 * HIDDEN_IN_PLAY_IDS already; this catches the rest, whose icon happens to
 * sit on a sheet the game ships: the fire and bubble particle objects (1586,
 * 1700), which show only their particles, the damage square and circle
 * (3610, 3611) and 34. Their hitboxes and particle systems are untouched.
 * [Seen in the game: Fingerdash's lava pools hold 1700s and show bubbles and
 *  no icon. The decompile does not name what hides them: customSetup
 *  :177534-177549 and :177683-177696 set no +855 for 1586 and 1700, and
 *  ObjectToolbox's frame table (sub_41F85C) is not in it, so the frame names
 *  here are gdclone's.]
 */
export function editorArt(record: { f?: string }): boolean {
  return record.f !== undefined && record.f.startsWith("edit_");
}

const EMPTY_FRAME = "emptyFrame.png";
const NO_EDITOR_ART = new WeakMap<ObjectRecord, ObjectRecord>();

/**
 * The record as play draws it: the game's blank frame for the icon, and no
 * child or glow that is an editor frame too. The object stays in the draw
 * list with its place, size, layer and colours, which is what stamps it as
 * on screen and lets a system of its own start (objectFade).
 */
function withoutEditorArt(record: ObjectRecord): ObjectRecord {
  let plain = NO_EDITOR_ART.get(record);
  if (!plain) {
    plain = { ...record, f: EMPTY_FRAME };
    if (record.ch) plain.ch = record.ch.filter((child) => !child.f.startsWith("edit_"));
    if (record.g?.startsWith("edit_")) delete plain.g;
    NO_EDITOR_ART.set(record, plain);
  }
  return plain;
}

/**
 * The gradient objects: one soft-edged sprite each (d_gradient_*), decoration
 * with no hitbox, which levels lay over their blocks as light. With their
 * colour blending they add a soft glow and cover nothing; Performance Mode
 * leaves them out then (DrawDetail.softGlow). The sets that carry a gradient
 * as a child of other art (1758-1763, 1886-1888) are not among them.
 * [assets/objects.json: the 17 records whose own frame is a d_gradient]
 */
export const SOFT_GLOW_IDS: ReadonlySet<number> = new Set([
  503, 504, 505, 1009, 1010, 1011, 1012, 1013, 1269, 1270, 1271, 1272, 1273, 1274, 1291, 1292, 1293,
]);

/**
 * Each portal's back half, which PlayLayer::addObject adds as an object of its
 * own (emitPortalExtras): the gravity, mode, mirror, size and dual portals,
 * both teleports and their exits, and the green gravity toggle. A 2064 is an
 * exit and takes the exit's frame; a 2902 an entry, the entry's.
 * [gdp PlayLayer::addObject :90062-90250, LABEL_135 for 10]
 */
export const PORTAL_BACK: ReadonlyMap<number, string> = new Map([
  [10, "portal_01_back_001.png"],
  [11, "portal_02_back_001.png"],
  [12, "portal_03_back_001.png"],
  [13, "portal_04_back_001.png"],
  [45, "portal_05_back_001.png"],
  [46, "portal_06_back_001.png"],
  [47, "portal_07_back_001.png"],
  [99, "portal_08_back_001.png"],
  [101, "portal_09_back_001.png"],
  [111, "portal_10_back_001.png"],
  [286, "portal_11_back_001.png"],
  [287, "portal_12_back_001.png"],
  [660, "portal_13_back_001.png"],
  [745, "portal_14_back_001.png"],
  [747, "portal_15_back_001.png"],
  [749, "portal_16_back_001.png"],
  [1331, "portal_17_back_001.png"],
  [1933, "portal_18_back_001.png"],
  [2064, "portal_16_back_001.png"],
  [2902, "portal_15_back_001.png"],
  [2926, "portal_19_back_001.png"],
]);
/** The layer a back half goes in: 4, between B1 (3) and T1 (5). [:90146 (+241 = 4)] */
export const PORTAL_BACK_LAYER = 4;
/** A portal's default z order once its back half is added. [:90165] */
export const PORTAL_FRONT_ORDER = 12;
/** A linked teleport's exit: the 749's frame and its default layer. [:89922-89927; customSetup 749] */
const PORTAL_EXIT = { front: "portal_16_front_001.png", zl: 5 } as const;
/** How far left of the 747 its exit stands, before the portal's scale and turn. [getTeleportXOff :310694-310719] */
const TELEPORT_EXIT_X = 10;

/**
 * Where a linked teleport's exit — the 749 PlayLayer::addObject makes beside
 * a 747 — stands from the portal: 10 to its left, scaled and turned with it,
 * and key 54 up. [PlayLayer::addObject :89924-89931; getTeleportXOff
 *  :310694-310719]
 */
export function linkedExitOffset(object: LevelObject): [number, number] {
  const rad = (object.rotation * Math.PI) / 180;
  return [-Math.abs(TELEPORT_EXIT_X * object.scaleX * Math.cos(rad)), parseFloat(String(object.props[54] ?? "0")) || 0];
}

/**
 * The objects with a texture rect of their own (+1040), for which
 * getObjectTextureRect never sets the fade's lead (+704), so it stays 0.
 * [GameObject::getObjectTextureRect :165040-165047; the constructor zeroes it
 *  :165551; set in customSetup, EnhancedGameObject::customSetup and
 *  setupCustomSprites, traced by tools/ref-trace-ida-customsetup.py, and for
 *  1886-1888 in the quadrant loop the trace cannot run :610143-610190]
 */
const CUSTOM_RECT_IDS: ReadonlySet<number> = new Set([
  925, 926, 1019, 1020, 1021, 1049, 1120, 1122, 1123, 1124, 1125, 1126, 1127, 1132, 1133, 1134, 1135, 1136, 1137, 1138,
  1139, 1170, 1241, 1242, 1243, 1244, 1245, 1246, 1304, 1758, 1759, 1760, 1761, 1762, 1763, 1831, 1832, 1833, 1834,
  1835, 1836, 1837, 1838, 1839, 1840, 1841, 1842, 1886, 1887, 1888,
  ...Array.from({ length: 4539 - 4401 + 1 }, (_, k) => 4401 + k),
]);

/**
 * The smart template blocks' other art, shown when the block's reference
 * switch (key 157, +1159) is on.
 * [gdp SmartGameObject::updateSmartFrame :305687-305736]
 */
const SMART_REFERENCE_FRAMES: ReadonlyMap<number, string> = new Map([
  [2895, "smartBlock01b_001.png"],
  [2896, "smartBlock02b_001.png"],
  [2897, "smartBlock03b_001.png"],
]);

/**
 * An object's main frame: its record's, but for a smart template block with
 * its reference switch on, which the game gives the "b" frame as it loads.
 * [gdp SmartGameObject::updateSmartFrame :305687-305736, from
 *  customObjectSetup :305753-305762]
 */
export function smartFrame(object: LevelObject, record: ObjectRecord): string | undefined {
  const other = SMART_REFERENCE_FRAMES.get(object.id);
  return other !== undefined && objectFlag(object, OBJECT_KEY.smartReference) ? other : record.f;
}

/**
 * The objects whose rect is a size of their own rather than their frame's:
 * +1041 with +1044 for the waterfall and the splash and the beasts, and
 * BlackSludge's content size, which its beast sprite stands in for.
 * [setupCustomSprites :608314-608316 (1516), :608344-608346 (1518);
 *  AnimatedGameObject::setupAnimatedSize :307266-307340]
 */
const CUSTOM_RECT_SIZES: ReadonlyMap<number, readonly [number, number]> = new Map<number, readonly [number, number]>([
  [1516, [30, 30]],
  [1518, [30, 15]],
  [918, [80, 80]],
  [919, [25, 6]],
  [1327, [35, 30]],
  [1328, [35, 40]],
  [1584, [60, 80]],
  [2012, [45, 45]],
]);

/**
 * The objects that pulse to the music (+824): the orbs, the pulsing balls and
 * the fireballs. The music scales them, so the enter effects that scale leave
 * them be — unless key 372 (+825) turns the pulse off. [GameObject::customSetup,
 *  traced by tools/ref-trace-ida-customsetup.py; applyEnterEffect
 *  :91256-91278; objectFromVector (372 → +825)]
 */
export const AUDIO_SCALE_IDS: ReadonlySet<number> = new Set([
  36, 37, 50, 51, 52, 53, 54, 60, 84, 132, 133, 136, 141, 148, 149, 150, 236, 405, 460, 494, 495, 496, 497, 1022, 1055, 1056,
  1057, 1330, 1333, 1582, 1583, 1594, 1704, 1751, 3004, 3027,
]);

/** The pulsing decorations customSetup gives a range of their own (+910): 0.8 to 1.2. [customSetup :178766-178771, :179880-179888, :182326-182336] */
const RANGED_PULSE_IDS: ReadonlySet<number> = new Set([132, 133, 136, 150, 236, 460, 494, 495, 496, 497, 1055, 1056, 1057]);

/**
 * How the music pulse scales a sprite: not at all; with its object, about
 * the object's position, as the pulse is (plain), within 0.8-1.2 (ranged) or
 * as an orb's ring; or about its own centre, as the pulse is — the ball a
 * rod carries, an object of its own on another object's sprite list.
 * [pulseScale]
 */
const PULSE_NONE = 0;
const PULSE_PLAIN = 1;
const PULSE_RANGED = 2;
const PULSE_RING = 3;
const PULSE_OWN = 4;

/** The orbs: RingObjects, whose setRScale is their own. [GameObject::createWithKey (RingObject::create)] */
const RING_IDS: ReadonlySet<number> = new Set([36, 84, 141, 1022, 1330, 1333, 1594, 1704, 1751, 3004, 3027]);

/** Key 463 (+1512), which stops a pickup item bobbing. [gdp EffectGameObject::customObjectSetup :298749-298752] */
const NO_HOVER_KEY = 463;

/**
 * How far up a pickup item sits at `seconds` of its bob: down 3 units and
 * back, 0.6 s each way, each eased in and out at rate 1.5, for ever.
 * [gdp GJBaseGameLayer::init :462069-462083 (CCMoveBy 0.6 s (0, -3) then
 *  (0, 3), CCEaseInOut 1.5, CCRepeatForever)]
 */
export function hoverY(seconds: number): number {
  if (!(seconds > 0)) return 0;
  const p = (seconds % 1.2) / 0.6;
  const ease = (t: number): number => ((t *= 2) < 1 ? 0.5 * t ** 1.5 : 1 - 0.5 * (2 - t) ** 1.5);
  return p < 1 ? -3 * ease(p) : -3 + 3 * ease(p - 1);
}

/**
 * Whether a pickup item bobs: the game's item type (30), but not the small
 * coin, nor an item with key 463 set.
 * [gdp PlayLayer::updateVisibility :95991-95995;
 *  EffectGameObject::updateInteractiveHover :310171]
 */
export function itemHovers(object: LevelObject): boolean {
  if (object.id === 1614 || GAME_OBJECT_TYPES.get(object.id)?.t !== 30) return false;
  return (Number.parseInt(object.props[NO_HOVER_KEY] ?? "0", 10) || 0) === 0;
}

/** The toggle block and the trigger orb, which the orb bounce treats on their own. */
const BOUNCE_TOGGLE_BLOCK_ID = 3643;
const BOUNCE_TRIGGER_ORB_ID = 1594;
/** The bounce's two legs, in seconds. [gdp EffectGameObject::playTriggerEffect :308660 (0.15), :308671 (0.25)] */
const BOUNCE_OUT = 0.15;
const BOUNCE_BACK = 0.25;

/**
 * Whether an orb bounces when a player takes it: never the toggle block; the
 * trigger orb unless Disable Trigger Orb Scale (0141) is on, whatever 0140
 * says; any other unless Disable Orb Scale (0140) is on.
 * [gdp EffectGameObject::playTriggerEffect :308610-308619]
 */
export function orbBounces(id: number, orbScale: boolean, triggerOrbScale: boolean): boolean {
  if (id === BOUNCE_TOGGLE_BLOCK_ID) return false;
  return id === BOUNCE_TRIGGER_ORB_ID ? triggerOrbScale : orbScale;
}

/**
 * How big an orb is drawn `t` seconds after a player took it, over its own
 * scale: from what it was drawn at (`from`) out to the peak in 0.15 s
 * (exponential out), then back to rest in 0.25 s (ease in-out, rate 2). The
 * peak is 0.7 over where it started, 1.7 at most (1.1 and 2.1 for the trigger
 * orb); the rest is 0.4, which the music pulse takes over from, or 1 for an
 * orb with No Audio Scale (key 372). Null once it is over.
 * [gdp EffectGameObject::playTriggerEffect :308620-308689;
 *  CCEaseExponentialOut::update :763826-763838; CCEaseInOut::update
 *  :763757-763780]
 */
export function orbBounceScale(from: number, triggerOrb: boolean, noAudioScale: boolean, t: number): number | null {
  if (t >= BOUNCE_OUT + BOUNCE_BACK) return null;
  const peak = Math.min(from + (triggerOrb ? 1.1 : 0.7), triggerOrb ? 2.1 : 1.7);
  if (t < BOUNCE_OUT) {
    const u = Math.max(0, t) / BOUNCE_OUT;
    return from + (peak - from) * (1 - Math.pow(2, -10 * u));
  }
  const rest = noAudioScale ? 1 : 0.4;
  const u2 = ((t - BOUNCE_OUT) / BOUNCE_BACK) * 2;
  const e = u2 < 1 ? 0.5 * u2 * u2 : 1 - 0.5 * (2 - u2) * (2 - u2);
  return peak + (rest - peak) * e;
}

interface OrbBounce {
  from: number;
  triggerOrb: boolean;
  noAudioScale: boolean;
  t: number;
  /** The scale it is drawn at now. */
  k: number;
}

function pulseKindOf(object: LevelObject): number {
  if (!AUDIO_SCALE_IDS.has(object.id) || objectFlag(object, OBJECT_KEY.noAudioScale)) return PULSE_NONE;
  if (RING_IDS.has(object.id)) return PULSE_RING;
  return RANGED_PULSE_IDS.has(object.id) ? PULSE_RANGED : PULSE_PLAIN;
}

/**
 * How fast a rotating object turns before its sign, in degrees a second, from
 * the roll `r` (0..1) customSetup makes for it; 0 for an object that does not
 * turn. [EnhancedGameObject::customSetup :181863-182790 (+1199 and the speed
 *  handed to createRotateAction), traced for every id by
 *  tools/ref-trace-ida-customsetup.py]
 */
export function rotationBase(id: number, r: number): number {
  const wide = 90 + r * 90;
  switch (id) {
    case 85: case 86: case 87: case 97: case 222: case 223: case 224: case 394: case 395: case 396:
    case 997: case 998: case 999: case 1000: case 137: case 138: case 139: case 180: case 181: case 182:
      return wide;
    case 154: case 155: case 156:
      return 1.5 * wide;
    case 375: case 1521: case 1525:
      return 1.4 * wide;
    case 376: case 1522: case 1526:
      return 1.2 * wide;
    case 377: case 1523: case 1527:
      return wide;
    case 378: case 1524: case 1528:
      return 0.8 * wide;
    case 1019: case 1020: case 1021:
      return 45 + r * 135;
    case 1022: case 1330:
      return 270;
    case 1055: case 1056: case 1057: case 1058: case 1059: case 1060: case 1061:
    case 1831: case 1832: case 1833: case 1834: case 1752:
      return 270 + r * 90;
    case 1582:
      return (0.8 + r * 0.4) * 270;
    case 88: case 186: case 397: case 676: case 740: case 1705: case 1708: case 1735:
      return 300;
    case 89: case 98: case 183: case 184: case 185: case 187: case 188: case 398: case 399: case 677:
    case 678: case 679: case 680: case 741: case 742: case 1706: case 1707: case 1709: case 1710: case 1736:
      return 360;
    case 675: case 1734:
      return 240;
    case 1619:
      return 720;
    case 1620:
      return 1080;
    default:
      return 0;
  }
}

/**
 * An object's turning speed in degrees a second: key 97 when it is set, else
 * its base with a random sign; 0 when it does not turn or key 98 stops it.
 * customObjectSetup rolls the sign again whatever customSetup chose, so the
 * sign is always random unless key 97 sets the speed outright.
 * [EnhancedGameObject::customObjectSetup :181779-181798 → createRotateAction
 *  :181692-181720]
 */
export function rotationSpeed(object: LevelObject): number {
  const base = rotationBase(object.id, hash01(object.index, 0x5913));
  if (base === 0 || objectFlag(object, OBJECT_KEY.noRotation)) return 0;
  const fixed = Number.parseFloat(object.props[OBJECT_KEY.rotationSpeed] ?? "0") || 0;
  if (fixed !== 0) return fixed;
  return hash01(object.index, 0x519e) <= 0.5 ? -base : base;
}

/** `ObjectState.flags`. */
const O_KEEP_OPACITY = 1;
const O_KEEP_POSE = 2;
const O_INVISIBLE = 4;
const O_FADE_EXEMPT = 8;
const O_FADE_EXEMPT_UNLESS_BLENDING = 16;
const O_AUDIO_SCALE = 32;
const O_GLOW_BG = 64;
const O_GLOW_LIGHT_BG = 128;

export interface ViewBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface DrawListStats {
  objects: number;
  sprites: number;
  skippedTriggers: number;
  skippedNoArt: number;
  /** Objects hidden in play, by key 135 or as editor-only: they may collide, but draw nothing. */
  hidden: number;
  /** Decoration the level flags high detail (key 103), left out by DrawDetail.highDetail off. */
  lowDetailHidden: number;
  /** Gradient objects left out while they add, by DrawDetail.softGlow off (SOFT_GLOW_IDS). */
  softGlowHidden: number;
  missingFrames: number;
  wide: number;
  columns: number;
  dynamic: number;
  /** Sprites that play a frame animation. */
  animated: number;
  /** Objects that turn by themselves (saws, blades, wheels). */
  spinning: number;
  /** Objects drawn as a skeletal entity rather than as a sprite. */
  skeletons: number;
  /**
   * Places sprites are drawn from (Slots): one each, plus one for each other
   * batch a colour trigger can move a sprite to.
   */
  slots: number;
  /** Text objects drawn, and text objects skipped for want of a font. */
  texts: number;
  skippedNoFont: number;
}

/**
 * How much of a level the draw list carries, for Performance Mode. All are
 * read once, when the list is built. Leaving the whole thing out draws
 * everything.
 */
export interface DrawDetail {
  /**
   * Off leaves out the decoration a level's creator flagged high detail (key
   * 103). Only kind "decoration" goes, which has no hitbox: a flagged hazard,
   * solid, slope, portal, orb, pad, pickup or trigger still draws. The game's
   * own Low Detail option hides flagged objects of every kind, hazards
   * included; this does not copy that.
   */
  highDetail: boolean;
  /**
   * Off drops object glow except on the invisible blocks, spikes, slopes and
   * saws (INVISIBLE_IDS), as the game's low detail box does: their glow is
   * most of what shows of them. Orbs, pads, portals and pickups keep theirs
   * too. [GameObject::addGlow :165828-165831 (+928, the INVISIBLE_IDS flag)]
   */
  glow: boolean;
  /**
   * Off leaves out the gradient objects (SOFT_GLOW_IDS) on the frames their
   * colour blends, when all they do is add light over what is behind them:
   * large, soft and drawn over a good part of the screen, for nothing the
   * player plays against. One that covers (its colour not blending) stays,
   * as does one that lights a hazard, wherever triggers can bring the two
   * together, or rests on a solid, slope or other played-against object
   * that shows nothing of its own (softGlowGuard).
   * Absent is on. The port's own; the game has no such option.
   */
  softGlow?: boolean;
}

const FULL_DETAIL: DrawDetail = { highDetail: true, glow: true, softGlow: true };

/**
 * The kinds that keep their glow with DrawDetail.glow off, on top of the
 * game's own INVISIBLE_IDS: what the player plays with.
 */
const KEEP_GLOW_KINDS: ReadonlySet<ObjectKind> = new Set<ObjectKind>(["orb", "pad", "portal", "collectible"]);

/** What the live simulation contributes to a frame. */
export interface LiveScene {
  colors: ColorTable;
  triggers: TriggerRuntime;
  /** Player 1 has died: the invisible blocks show. [PlayLayer::updateVisibility :96030-96035] */
  playerDead?: () => boolean;
  /** The music pulse the pulsing objects scale with; without one they hold still. [src/audio/pulse.ts] */
  pulse?: () => number;
  /**
   * Whether the object has been destroyed this attempt (Sim.objectDestroyed):
   * a pickup picked up or a block broken. GameObject::destroyObject puts its
   * opacity to 0 at once, so it draws nothing from then on; what is drawn in
   * its place is the copy playDestroyObjectAnim makes (pickupAnims.ts).
   * [gdp GameObject::destroyObject :167783-167790 (+826, +658, setOpacity(0))]
   */
  destroyed?: (o: number) => boolean;
  /**
   * Whether a checkpoint object (2063) is lit (Sim.checkpointLit): it shows
   * its lit sprite in place of the three diamond pieces.
   * [gdp CheckpointGameObject::updateCheckpointSpriteVisibility :312122-312159]
   */
  checkpointLit?: (o: number) => boolean;
  /**
   * Whether player 1 is upside down (+1967): the blue orb's guide arrow
   * points the other way then.
   * [gdp GJBaseGameLayer::updateGuideArt :433117-433122]
   */
  playerFlipped?: () => boolean;
}

/** Per-sprite data the static bake cannot fold into the instance bytes. */
interface SpriteMeta {
  object: Int32Array;
  /** Colour channel the sprite follows; 1012 is derived from `mainChannel`. */
  channel: Int32Array;
  mainChannel: Int32Array;
  /**
   * The channel whose blending flag decides the sprite's, or BLEND_ALWAYS /
   * BLEND_NEVER: its batch's, so the main half's for the object's own sprite
   * and everything hung on it, and the colour sprite's for that sprite and its
   * children. A batch draws all it holds with one blend.
   */
  blendChannel: Int32Array;
  shift: (HsvShift | null)[];
  /**
   * Its alpha with its channel's opacity as the build found it: what a gather
   * with no live scene shows, as the baked colour is the build's too.
   */
  baseAlpha: Float32Array;
  /**
   * Its own alpha, without its channel's: the type's and its tree's. A live
   * gather puts the channel's opacity as it is now on top. [shade]
   */
  ownAlpha: Float32Array;
  /** 1 for a sprite additive in its own right (a glow, additive art), which no channel undoes. */
  baseAdditive: Uint8Array;
  /** 1 when this is the object's main colour rather than its detail one. */
  main: Uint8Array;
  /**
   * 1 when a group pulse counts this as the main colour: `main`, unless the
   * object is a colour object, whose one colour a pulse takes as the detail
   * one. [gdp GameObject::colorForMode :173051-173063 (`+894 ^ 1`)]
   */
  pulseMain: Uint8Array;
  /**
   * 1 for a glow sprite, which an invisible block fades differently and a glow tint recolours;
   * GLOW_BEAST for one of a beast's glow sprites, which the background colours.
   */
  glow: Uint8Array;
  /**
   * 1 for black art: black whatever its channel or a pulse does, which then
   * gives it only its opacity (`channel` is its object's main colour). See
   * Pending.black.
   */
  black: Uint8Array;
  /** How the music pulse scales it: a PULSE_* kind. */
  pulse: Uint8Array;
  /** Index into `flipbooks`, or -1 for a sprite that never changes frame. */
  flip: Int32Array;
  /** Index into `spin` (12 floats each), or -1 for a sprite that does not turn. */
  spin: Int32Array;
  /** A guide icon the layer keeps upright (GUIDE_*); 0 for any other sprite. */
  guide: Uint8Array;
  /** A checkpoint object's sprite: 1 shown only while lit, 2 only while not; 0 for any other. */
  lit: Uint8Array;
}

/**
 * The draw order: one entry per place a sprite can be drawn, sorted. Most
 * sprites have one; a sprite whose batch follows a channel a colour trigger
 * can make blend or stop blending has one per batch it can be in, each
 * drawn only while its object's halves blend that way.
 */
interface Slots {
  /** The sprite each slot draws. */
  sprite: Int32Array;
  /** Which of the object's four blend states (MAIN_BLENDS | COLOUR_BLENDS) the slot is drawn in, a bit each. */
  mask: Uint8Array;
  /** The z of its batch in the object layer (batchNodes.batchZ). */
  z: Int16Array;
  /** Which of the nine draw layers that batch is in (batchNodes.slotOfZ). */
  layer: Uint8Array;
}

/**
 * An Item Counter's label (object 1615): the sprites kept for its letters,
 * which are written again whenever its text changes.
 * [gdp GJBaseGameLayer::updateQueuedLabels :429556-429587 →
 *  LabelGameObject::updateLabelIfDirty :311202-311216 → updateLabel
 *  :310979-310996 (the label's string set)]
 */
interface CounterLabel {
  object: number;
  /** The sprite of each letter, LABEL_GLYPHS of them; -1 for one that is never drawn. */
  sprites: Int32Array;
  /** The object's transform, which the letters are placed through. */
  matrix: Affine;
  /** Key 391: 1 left, 2 right, else centred. Key 488: extra space a letter. */
  align: number;
  kerning: number;
  /** What it reads now. */
  text: string;
}

/** A slot drawn in every blend state. */
const EVERY_STATE = 0b1111;
/** The bits of an object's blend state: its main half blends, its colour sprite blends. [+744, +745] */
const MAIN_BLENDS = 1;
const COLOUR_BLENDS = 2;
/** The most node runs a gather can make: one per batch z there is. */
const MAX_RUNS = 256;

/**
 * One animated sprite's frames, already in instance form.
 *
 * Swapping a frame means new texture coordinates *and* new geometry — frames
 * are trimmed individually, so the second frame of a sequence is rarely the
 * same size or centred in the same place as the first. Baking all of them at
 * load makes a frame change a ten-float copy, and keeps the arithmetic in the
 * build where the transform already is.
 */
interface Flipbook {
  /** Seconds per frame, for a skeletal limb; an object's own frames come from its clock (anim.ts). */
  interval: number;
  frames: number;
  /** `frames` × 10 floats: the transform, the position and the uv. */
  data: Float32Array;
  sheet: Uint8Array;
  rotated: Uint8Array;
  /**
   * Per-frame alpha multiplier. A skeletal limb uses 0 for the frames it is
   * not in; ring children use the special animation's fade.
   */
  alpha: Float32Array;
  /**
   * A skeletal limb's own pose on each frame, for moving it between two:
   * `frames` x 9 floats (x, y, turn, scale x, scale y, then its picture's
   * half size and centre), under `parent`.
   */
  limb?: { parent: Affine; pose: Float32Array };
}

/** An animated object's clock: its settled timing and where its loop walk got to. */
interface AnimState {
  timing: AnimTiming;
  memo: Float64Array;
}

/**
 * What the build settles per object, and what a gather settles per object per
 * frame. Indexed by the object's place in the level.
 */
interface ObjectState {
  /** O_* bits. */
  flags: Uint8Array;
  /** Key 343: which enter channel the object follows. */
  channel: Uint8Array;
  /** How far the fade's leading edge is from the object's position (+704). */
  fadeHalf: Float32Array;
  /**
   * The channels whose blending is the object's (+960: its main half's or its
   * detail half's), for the fade exemption; the detail one is BLEND_NEVER for
   * an object with no detail art.
   */
  blendChannel: Int32Array;
  blendDetail: Int32Array;
  /** Index into `anims`, or -1. */
  anim: Int32Array;
  /** Index into `skeletons`, or -1: a beast, whose clip runs on its own clock. */
  skel: Int32Array;
  skeletons: { plan: SkeletonPlan; clock: SkeletonClock; appliedGen: number }[];
  /** Degrees a second it turns; 0 for none. */
  spinSpeed: Float32Array;
  /**
   * A pickup item's bob: where one unit up in the object's own space goes in
   * the level (its turn, scale and flips); both 0 for an object that does
   * not bob.
   */
  hoverX: Float32Array;
  hoverY: Float32Array;
  /**
   * How far its sprites reach from its position, as a radius, every frame and
   * every turn included: an object further than that outside the view is not
   * settled.
   */
  reach: Float32Array;
  /** Packed RGB its glow is locked to (GLOW_LOCKED), or -1. */
  glowLock: Int32Array;
  /** 1 for a gradient object that is not drawn while it adds (DrawDetail.softGlow off). */
  softGlowOff: Uint8Array;
  /**
   * The channels its two batches follow, the main half's and its colour
   * sprite's (BLEND_NEVER without one), which of them a colour trigger can
   * change the blending of (MAIN_BLENDS | COLOUR_BLENDS), and the blend state
   * the level starts in.
   */
  mainBlend: Int32Array;
  colourBlend: Int32Array;
  varies: Uint8Array;
  startState: Uint8Array;
  // --- per gather ---
  /** Its halves' blend state this gather, which picks the slots it is drawn in. */
  state: Uint8Array;
  stamp: Int32Array;
  hidden: Uint8Array;
  frame: Int32Array;
  flash: Uint8Array;
  alpha: Float32Array;
  glowAlpha: Float32Array;
  /** Packed RGB its glow takes this gather in place of its channel's, or -1. */
  tint: Int32Array;
  dx: Float32Array;
  dy: Float32Array;
  scale: Float32Array;
  /**
   * What Enter Rotate (3018) and Enter Scale (3019) do to it this gather: the
   * extra turn in degrees clockwise (0 for none) and the x and y factors
   * (1 for none), and, when any is set (`enterOn`), the 2×2 its sprites are
   * carried through about its position.
   * [gdp PlayLayer::applyCustomEnterEffect :90861-90895, :90997-91012]
   */
  enterTurn: Float32Array;
  enterKx: Float32Array;
  enterKy: Float32Array;
  enterM: Float32Array;
  enterOn: Uint8Array;
  /**
   * 1 while its channel's enter effect is a custom one (3017-3021) and it is
   * not Don't Enter: the music's scale, set just before, is then replaced
   * each frame by Enter Scale's factors, or by 1 with no Scale, so the
   * object does not scale with the music. The old effects keep the music's
   * scale (+824 and not +825) instead.
   * [gdp PlayLayer::updateVisibility :96000-96008 (vtable +720, the music's
   *  scale), :96069-96071; applyCustomEnterEffect :91002-91012 (+712, +716
   *  with no test of +824); applyEnterEffect :91113-91118 (the test)]
   */
  enterOwnsScale: Uint8Array;
  px: Float32Array;
  py: Float32Array;
  angle: Float64Array;
  /** The gather this object was last settled in, to tell an object that came back on screen. */
  seen: Int32Array;
  /**
   * A beast tweening to a new clip: the plan frame its limbs are coming
   * from (-1 when it is not), and how far through it is, 0 to 1.
   */
  tweenFrom: Int32Array;
  tweenT: Float32Array;
  /** The enter effect latched as it started coming in or going out (+864, +866): 0 for none. */
  latchIn: Uint8Array;
  latchOut: Uint8Array;
  /** Whether it sat above the middle of the screen when it latched. */
  above: Uint8Array;
  /** Enter Tint (3021) effects applied this gather, or null. */
  enterTints: (AreaTint[] | null)[];
  /**
   * The turn and scale its groups give it where it stands this gather, as a
   * 2×2 (4 floats) about its own position, and 1 where there is one: see
   * placeInPlace.
   */
  inPlace: Float32Array;
  inPlaceOn: Uint8Array;
}

/**
 * The objects of the dynamic run grouped by what carries them: the same
 * groups in the same order, and whether they turn with them and keep their x
 * (TriggerRuntime.objectTurns, objectLocksX). Every object of a cluster that
 * nothing moves on its own composes to the same affine, so one test of the
 * cluster's resting box through it tells settle's off-screen test for all of
 * them. What is not in a cluster — UI objects, what an Advanced Follow's
 * leader carries, Link Visible members — is settled every gather, in `always`.
 */
interface Clusters {
  count: number;
  /** An object of each, whose transform stands for them all. */
  rep: Int32Array;
  /** Its objects' resting positions' box: x0, y0, x1, y1 a cluster. */
  box: Float64Array;
  /** The furthest any of its objects reaches (ObjectState.reach). */
  reach: Float64Array;
  /** 1 for a cluster whose objects keep their x (lockX). */
  locksX: Uint8Array;
  /** Its objects and its slots, both ascending: cluster c's objects are members[memberFirst[c] .. memberFirst[c + 1]), its slots likewise. */
  memberFirst: Int32Array;
  members: Int32Array;
  slotFirst: Int32Array;
  slots: Int32Array;
  /** The members whose halves' blending a colour trigger can change (ObjectState.varies). */
  variesFirst: Int32Array;
  varies: Int32Array;
  /** Slots settled every gather, ascending. */
  always: Int32Array;
  /** Of each dynamic slot in order, its cluster, or -1 for `always`. */
  slotCluster: Int32Array;
  /** 1 for a cluster with an object something moves on its own (hasOwnMotion), as of motionGen `taintGen`. */
  tainted: Uint8Array;
  taintGen: number;
  /** Which clusters the last gather merged, and whether that run can be merged again as it is. */
  live: Uint8Array;
  lastLive: Uint8Array;
  runValid: boolean;
  /** TriggerRuntime.uiAnchorGen when it was made. */
  uiGen: number;
  /**
   * The channels the `varies` members' blending follows, and whether each
   * blended on the last gather (2 before the first). `blendGen` goes up when
   * any of them differs from that, and `stateGen` is the blendGen each
   * cluster's off-screen blend states were last written under: a blend state
   * depends on nothing else, so a cluster written under the current one is
   * left alone. `flagGather` is the gather the flags were read on.
   */
  blendChannels: Int32Array;
  blendFlags: Uint8Array;
  blendGen: number;
  stateGen: Int32Array;
  flagGather: number;
}

function objectState(n: number): ObjectState {
  const size = Math.max(1, n);
  return {
    flags: new Uint8Array(size),
    channel: new Uint8Array(size),
    fadeHalf: new Float32Array(size),
    blendChannel: new Int32Array(size).fill(BLEND_NEVER),
    blendDetail: new Int32Array(size).fill(BLEND_NEVER),
    anim: new Int32Array(size).fill(-1),
    skel: new Int32Array(size).fill(-1),
    skeletons: [],
    spinSpeed: new Float32Array(size),
    hoverX: new Float32Array(size),
    hoverY: new Float32Array(size),
    reach: new Float32Array(size),
    glowLock: new Int32Array(size).fill(-1),
    softGlowOff: new Uint8Array(size),
    mainBlend: new Int32Array(size).fill(BLEND_NEVER),
    colourBlend: new Int32Array(size).fill(BLEND_NEVER),
    varies: new Uint8Array(size),
    startState: new Uint8Array(size),
    state: new Uint8Array(size),
    stamp: new Int32Array(size).fill(-1),
    hidden: new Uint8Array(size),
    frame: new Int32Array(size),
    flash: new Uint8Array(size),
    alpha: new Float32Array(size).fill(1),
    glowAlpha: new Float32Array(size).fill(1),
    tint: new Int32Array(size).fill(-1),
    dx: new Float32Array(size),
    dy: new Float32Array(size),
    scale: new Float32Array(size).fill(1),
    enterTurn: new Float32Array(size),
    enterKx: new Float32Array(size).fill(1),
    enterKy: new Float32Array(size).fill(1),
    enterM: new Float32Array(size * 4),
    enterOn: new Uint8Array(size),
    enterOwnsScale: new Uint8Array(size),
    px: new Float32Array(size),
    py: new Float32Array(size),
    angle: new Float64Array(size),
    seen: new Int32Array(size).fill(-2),
    tweenFrom: new Int32Array(size).fill(-1),
    tweenT: new Float32Array(size),
    latchIn: new Uint8Array(size),
    latchOut: new Uint8Array(size),
    above: new Uint8Array(size),
    enterTints: new Array(size).fill(null),
    inPlace: new Float32Array(size * 4),
    inPlaceOn: new Uint8Array(size),
  };
}

/** The tint the invisible blocks' and GLOW_BG_IDS' glows take: the background, less saturated and brighter. [updateVisibility :95846-95847] */
const INVISIBLE_TINT: HsvShift = { h: 0, s: -0.2, v: 0.2, sChecked: true, vChecked: true };
/**
 * The colour a beast's glow sprites are given each frame: the background's,
 * 0.3 less saturated and 0.4 brighter.
 * [gdp PlayLayer::updateVisibility :95835-95838 (transformColor(the
 *  background sprite's colour, 0, -0.3, 0.4)), :95989-95990;
 *  AnimatedGameObject::updateChildSpriteColor :307106-307128]
 */
export const BEAST_GLOW_TINT: HsvShift = { h: 0, s: -0.3, v: 0.4, sChecked: true, vChecked: true };
/** SpriteMeta.glow for a beast's glow sprite: not the object's glow, and coloured by BEAST_GLOW_TINT. */
export const GLOW_BEAST = 2;

/** DrawList.worn's shift id for a shift that is not one of the sprites' own, which goes straight to applyHsv. */
const SHIFT_UNINTERNED = -2;

/**
 * A hue shift by value, for interning: two shifts with the same key give
 * every colour the same answer from applyHsv, which reads these five fields
 * and nothing else (the checkboxes for their truth).
 */
function shiftKey(shift: HsvShift): string {
  const n = (x: number): string => (Object.is(x, -0) ? "-0" : String(x));
  return `${n(shift.h)},${n(shift.s)},${n(shift.v)},${shift.sChecked ? 1 : 0},${shift.vChecked ? 1 : 0}`;
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
/** What black art is set to when it is made, and keeps. [ccBLACK, unk_983E30 / algn_981693] */
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

export class DrawList {
  /** Use `DrawList.build`; buildDrawList below is what lays these out. */
  constructor(
    readonly count: number,
    private readonly data: Float32Array,
    private readonly minX: Float32Array,
    private readonly maxX: Float32Array,
    private readonly minY: Float32Array,
    private readonly maxY: Float32Array,
    /** The column lists, the wide run and the dynamic run hold slots, not sprites. */
    private readonly columns: Int32Array[],
    private readonly wide: Int32Array,
    /** Slots of sprites a movement trigger can carry; culled against their live box. */
    private readonly dynamic: Int32Array,
    private readonly firstColumn: number,
    private readonly slots: Slots,
    private readonly meta: SpriteMeta,
    private readonly flipbooks: readonly Flipbook[],
    private readonly spin: Float32Array,
    private readonly anims: readonly AnimState[],
    private readonly objects: ObjectState,
    private readonly level: Level,
    readonly stats: DrawListStats,
    /** The Link Visible sets, and each set's slots in draw order; null for a level with none. */
    private readonly links: (LinkSets & { readonly slots: readonly Int32Array[] }) | null = null,
    /** The Item Counter labels, and the face they are written in. */
    private readonly labels: readonly CounterLabel[] = [],
    private readonly font: LevelFont | null = null,
    /** 1 for each object the build's movingObjects holds: an Advanced Follow's leader carries it. */
    private readonly carried: Uint8Array = new Uint8Array(level.objects.length),
  ) {
    // A label reads "0" until something says otherwise.
    // [gdp LabelGameObject::setupCustomSprites :311183-311186]
    for (const label of labels) this.writeLabel(label, "0");
    this.scratch = new Float32Array(Math.max(1, count) * INSTANCE_FLOATS);
    this.bytes = new Uint8Array(this.scratch.buffer);
    // The gather copies instances as whole 32-bit words: the packed colour,
    // alpha and blend bytes in floats 10-11 go across bit for bit.
    this.dataWords = new Int32Array(data.buffer, data.byteOffset, data.length);
    this.scratchWords = new Int32Array(this.scratch.buffer);
    const n = links ? level.objects.length : 0;
    this.inView = new Int32Array(n).fill(-1);
    this.linkShown = new Int32Array(n).fill(-1);
    const all = level.objects.length;
    this.carryAt = new Int32Array(all).fill(-1);
    this.carryStamp = new Int32Array(all).fill(-1);
    this.groupsStamp = new Int32Array(all).fill(-1);
    this.groupsOf = new Array<readonly number[]>(all);
    this.alphaOne = new Uint8Array(all);
    this.uiState = new Uint8Array(all);
    this.uiDx = new Float64Array(all);
    this.uiDy = new Float64Array(all);
    this.hidesSoftGlow = stats.softGlowHidden > 0;
    this.restX = new Float64Array(all);
    this.restY = new Float64Array(all);
    this.colourGroupsOf = new Array<readonly number[] | undefined>(all).fill(undefined);
    for (let o = 0; o < all; o++) {
      const object = level.objects[o];
      this.restX[o] = object.x;
      this.restY[o] = object.y;
    }
    // Each sprite's hue shift by value, for the memo in hsvOf.
    const ids = new Map<string, number>();
    this.shiftId = new Int32Array(meta.shift.length).fill(-1);
    for (let i = 0; i < meta.shift.length; i++) {
      const shift = meta.shift[i];
      if (isIdentityHsv(shift)) continue;
      const key = shiftKey(shift as HsvShift);
      let id = ids.get(key);
      if (id === undefined) {
        id = this.shifts.length;
        ids.set(key, id);
        this.shifts.push(shift as HsvShift);
      }
      this.shiftId[i] = id;
    }
    this.hsvIn = new Float64Array(Math.max(1, this.shifts.length) * 3).fill(Number.NaN);
    this.hsvOut = new Array<Rgb | null>(this.shifts.length).fill(null);
  }

  /** The gather each linked object last passed the view test on, switched on. */
  private readonly inView: Int32Array;
  /** The gather each linked object was last shown on by its set, though out of view. */
  private readonly linkShown: Int32Array;

  private readonly scratch: Float32Array;
  private readonly bytes: Uint8Array;
  private readonly dataWords: Int32Array;
  private readonly scratchWords: Int32Array;
  private readonly m9 = new Float64Array(9);

  /**
   * What settle got from objectTransform and carryOnlyScale for an object,
   * kept for its sprites in the same gather, which nothing can change in
   * between: `carryStamp` is the gather it was asked on, `carryAt` where in
   * the packed arrays it lives (a slot an object, made the first time it is
   * asked), then the nine numbers, whether it moved, whether an Only Move
   * scale is on it and that scale's two factors.
   */
  private readonly carryAt: Int32Array;
  private readonly carryStamp: Int32Array;
  private carryM = new Float64Array(0);
  private carryK = new Float64Array(0);
  private carryFlags = new Uint8Array(0);
  private carryUsed = 0;

  /**
   * An object's colour groups (colourGroups, which opacityGroups is too) as
   * settle found them this gather, and whether every one of them is at an
   * alpha of exactly 1, so shade can skip multiplying by them. Good for the
   * gather in `groupsStamp` only: alphas move between gathers.
   */
  private readonly groupsStamp: Int32Array;
  private readonly groupsOf: (readonly number[])[];
  private readonly alphaOne: Uint8Array;

  /**
   * Where a UI trigger pins each object on screen, for the half sizes and the
   * anchors in uiKey: 0 not asked yet, 1 not a UI object, 2 pinned, (uiDx,
   * uiDy) from the screen's centre. Each is a pure function of its anchor
   * and the half sizes, so it holds until one of them changes.
   */
  private readonly uiState: Uint8Array;
  private readonly uiDx: Float64Array;
  private readonly uiDy: Float64Array;
  private uiHalfW = Number.NaN;
  private uiHalfH = Number.NaN;
  private uiGen = -1;
  private uiOwner: TriggerRuntime | null = null;
  private readonly uiOut = new Float64Array(2);

  /**
   * The sprites' hue shifts, each distinct one once (shiftId, -1 for none),
   * and for each the last colour it shifted and what that came to: applyHsv
   * is a pure function, and the sprites that share a shift mostly share a
   * channel too. hsvOut's colours are handed out and never written to.
   */
  private readonly shiftId: Int32Array;
  private readonly shifts: HsvShift[] = [];
  private readonly hsvIn: Float64Array;
  private readonly hsvOut: (Rgb | null)[];
  /** The beast glows' colour, once a gather. */
  private beastGather = -1;
  private beastTint: Rgb = WHITE;

  /** Each object's slots in ascending order, for mainNode: object o's are slotList[slotFirst[o] .. slotFirst[o + 1]). */
  private slotFirst: Int32Array | null = null;
  private slotList: Int32Array | null = null;

  /**
   * The moving objects in clusters, so a gather can pass over a whole
   * cluster that is off screen without settling each object in it (see
   * clusterRun). Made on the first gather with a level in play, for the
   * runtime it was made with.
   */
  private clusters: Clusters | null = null;
  private clusterOwner: TriggerRuntime | null = null;
  /** The dynamic run this gather merges, and how many of `dynRun` it uses. */
  private dynRun = new Int32Array(0);
  private dynLength = 0;
  private dynView = new Int32Array(0);
  private readonly clusterA = new Float64Array(9);
  private readonly clusterM = new Float64Array(9);
  private readonly clusterK = new Float64Array(2);
  private lastVisible = 0;
  /** Which gather this is, so per-object state is settled once per call. */
  private gather = 0;
  /** Set by reset and cleared by the next gather: until then no fade is known. */
  private stale = false;
  /**
   * The background tint the glows take, the light colour an invisible
   * block's washes toward, and the light background, packed where a glow
   * takes them as they are: all follow the background and the player's
   * colour alone, so they are worked out once a gather, on the gather stamped
   * here.
   */
  private tintGather = -1;
  private tintBase: Rgb = WHITE;
  private tintLight: Rgb = WHITE;
  private tintPacked = 0;
  private lightBgPacked = 0;
  /**
   * The last `visible` call's sprites by batch: one run per batch z drawn
   * from, in order — its z, where it starts in the buffer and how long it is
   * — and each of the nine draw layers' (B5 to T4, the slots of
   * shaderState.LAYER_Z) first run and run count. The scene draws a layer at
   * a time, because the player's own pieces and a screen-effect band's edges
   * fall between them, and inside a layer puts the particle systems between
   * batches by their z.
   */
  readonly runZ = new Int16Array(MAX_RUNS);
  readonly runStart = new Int32Array(MAX_RUNS);
  readonly runCount = new Int32Array(MAX_RUNS);
  readonly layerRunFirst = new Int32Array(LAYER_Z.length);
  readonly layerRuns = new Int32Array(LAYER_Z.length);
  /** How many runs the last `visible` call made. */
  runs = 0;

  /**
   * Writes a counter's text into the sprites kept for it: a sprite a letter,
   * the rest drawn as nothing.
   */
  private writeLabel(label: CounterLabel, text: string): void {
    label.text = text;
    const font = this.font;
    const glyphs = font ? labelSprites(text, font.font, font.pxPerUnit, label.align, label.kerning) : [];
    const m = label.matrix;
    const data = this.data;
    for (let k = 0; k < label.sprites.length; k++) {
      const i = label.sprites[k];
      if (i < 0) continue;
      const f = i * INSTANCE_FLOATS;
      const glyph = k < glyphs.length ? glyphs[k] : null;
      if (!glyph) {
        data.fill(0, f, f + 4);
        data.fill(0, f + 6, f + 10);
        continue;
      }
      const centre = apply(m, glyph.cx, glyph.cy);
      data[f] = m.a * glyph.hw;
      data[f + 1] = m.b * glyph.hw;
      data[f + 2] = m.c * glyph.hh;
      data[f + 3] = m.d * glyph.hh;
      data[f + 4] = centre.x;
      data[f + 5] = centre.y;
      data[f + 6] = glyph.u0;
      data[f + 7] = glyph.v0;
      data[f + 8] = glyph.du;
      data[f + 9] = glyph.dv;
    }
  }

  /** What each Item Counter label reads, by object index, for a test or a debug page. */
  labelTexts(): Map<number, string> {
    return new Map(this.labels.map((l) => [l.object, l.text]));
  }

  /** How many letters a counter's label is drawing now. */
  labelGlyphs(object: number): number {
    const label = this.labels.find((l) => l.object === object);
    if (!label) return 0;
    let n = 0;
    for (const i of label.sprites) if (i >= 0 && this.data[i * INSTANCE_FLOATS + 8] !== 0) n++;
    return n;
  }

  /** How many instances the last `visible` call selected. */
  get visibleCount(): number {
    return this.lastVisible;
  }

  /**
   * Forgets what the gathers carried from one to the next — the enter effect
   * each object latched, whether it was on screen, where its loop walk got to
   * — for a restart or a respawn, after which the game starts every object
   * afresh. [PlayLayer::resetLevel :105839-105843 → resetObject]
   */
  reset(): void {
    const os = this.objects;
    // The port's own tidying: a new attempt starts with no orb mid-bounce.
    this.bounces.clear();
    os.stamp.fill(-1);
    os.seen.fill(-2);
    os.latchIn.fill(0);
    os.latchOut.fill(0);
    os.above.fill(0);
    for (const state of this.anims) state.memo.fill(Number.NaN);
    this.tintGather = -1;
    this.stale = true;
  }

  /**
   * objectFade, or null between a reset and the next gather, when every
   * object's stamp is cleared and none has been settled yet. The game's
   * objects keep their opacity through a reset, so a caller then takes the
   * object as fully shown. [GameObject::shouldShowPickupEffects :622095-622109
   *  reads getOpacity (vfunc 440)]
   */
  lastFade(o: number): number | null {
    return this.stale ? null : this.objectFade(o);
  }

  /**
   * What the last `visible` handed an object's setOpacity, 0..1: its fade at
   * the screen's edge or its enter effect's, before its colour's opacity and
   * its groups'. 0 for an object that call did not show — off screen, out of
   * view, switched off, or between the plays of its animation (+658) — which
   * is what the game's edge fade gives one past the edge.
   * [PlayLayer::updateVisibility :96001-96076 (vfunc 448 is setOpacity);
   *  GameObject::setOpacity :167614-167645]
   */
  objectFade(o: number): number {
    const os = this.objects;
    if (o < 0 || o >= os.stamp.length || os.stamp[o] !== this.gather || os.hidden[o] === 1) return 0;
    return os.alpha[o];
  }

  /** Whether any object is flagged softGlowOff, so a list with none never looks. */
  private readonly hidesSoftGlow: boolean;

  /** Whether an object is a gradient that DrawDetail.softGlow off leaves out while it adds: for tests and tools. */
  softGlowLeftOut(objectIndex: number): boolean {
    return this.objects.softGlowOff[objectIndex] === 1;
  }

  /**
   * Set by the scene each frame: nothing this frame reads the alpha the
   * list's sprites leave behind (no partial screen-effect band, whose second
   * pass adds an additive sprite's coverage to the band's alpha whatever its
   * colour: SpriteBatch.bandAlpha). An additive sprite tinted black then
   * changes no pixel, and the gather leaves it out.
   */
  skipBlackAdditive = false;

  /**
   * Each object's resting position and its colour groups (colourGroups), read
   * once here for settle, which asks for them for every object it settles on
   * every gather: the positions as the list is built, the groups the first
   * time an object is settled with a level in play (a list of its own for
   * every object in two groups or more, which most of a large level's
   * objects never need at once). The level's objects are not moved and
   * their groups are not edited once the list is built: what moves them is
   * the runtime's transform, on top of these.
   */
  private readonly restX: Float64Array;
  private readonly restY: Float64Array;
  private readonly colourGroupsOf: (readonly number[] | undefined)[];

  /**
   * objectTransform for settle, into m9, kept with carryOnlyScale's answer
   * for the object's sprites in this gather (transformOf, carryOnly).
   */
  private settleTransform(o: number, live: LiveScene): boolean {
    const moved = live.triggers.objectTransform(o, this.m9);
    let at = this.carryAt[o];
    if (at < 0) {
      at = this.carryUsed++;
      if (at >= this.carryFlags.length) {
        const size = Math.max(64, this.carryFlags.length * 2);
        const m = new Float64Array(size * 9);
        m.set(this.carryM);
        this.carryM = m;
        const k = new Float64Array(size * 2);
        k.set(this.carryK);
        this.carryK = k;
        const flags = new Uint8Array(size);
        flags.set(this.carryFlags);
        this.carryFlags = flags;
      }
      this.carryAt[o] = at;
    }
    const m = this.carryM;
    const m9 = this.m9;
    const f = at * 9;
    for (let k = 0; k < 9; k++) m[f + k] = m9[k];
    let flags = moved ? 1 : 0;
    if (moved && live.triggers.carryOnlyScale?.(o, this.carry2)) {
      flags |= 2;
      this.carryK[at * 2] = this.carry2[0];
      this.carryK[at * 2 + 1] = this.carry2[1];
    }
    this.carryFlags[at] = flags;
    this.carryStamp[o] = this.gather;
    return moved;
  }

  /** objectTransform into m9: what settle was told this gather, or asked again. */
  private transformOf(o: number, live: LiveScene): boolean {
    if (this.carryStamp[o] !== this.gather) return live.triggers.objectTransform(o, this.m9);
    const m = this.carryM;
    const m9 = this.m9;
    const at = this.carryAt[o];
    const f = at * 9;
    for (let k = 0; k < 9; k++) m9[k] = m[f + k];
    return (this.carryFlags[at] & 1) !== 0;
  }

  /** carryOnlyScale into carry2, for an object objectTransform has moved: what settle was told, or asked again. */
  private carryOnly(o: number, live: LiveScene): boolean {
    if (this.carryStamp[o] !== this.gather) return live.triggers.carryOnlyScale?.(o, this.carry2) === true;
    const at = this.carryAt[o];
    if ((this.carryFlags[at] & 2) === 0) return false;
    this.carry2[0] = this.carryK[at * 2];
    this.carry2[1] = this.carryK[at * 2 + 1];
    return true;
  }

  /**
   * Whether a UI trigger pins object `o` on the screen, with its offset from
   * the screen's centre in uiDx and uiDy. [TriggerRuntime.uiOffsetOf]
   */
  private uiPinned(o: number, live: LiveScene, screen: ViewBox): boolean {
    const triggers = live.triggers;
    const halfW = (screen.x1 - screen.x0) / 2;
    const halfH = (screen.y1 - screen.y0) / 2;
    if (triggers.uiOffsetInto === undefined) {
      const ui = triggers.uiOffsetOf?.(o, halfW, halfH);
      if (!ui) return false;
      this.uiDx[o] = ui.dx;
      this.uiDy[o] = ui.dy;
      return true;
    }
    const gen = triggers.uiAnchorGen;
    if (!Object.is(halfW, this.uiHalfW) || !Object.is(halfH, this.uiHalfH) || gen !== this.uiGen || triggers !== this.uiOwner) {
      this.uiState.fill(0);
      this.uiHalfW = halfW;
      this.uiHalfH = halfH;
      this.uiGen = gen;
      this.uiOwner = triggers;
    }
    const known = this.uiState[o];
    if (known !== 0) return known === 2;
    const pinned = triggers.uiOffsetInto(o, halfW, halfH, this.uiOut);
    this.uiState[o] = pinned ? 2 : 1;
    if (pinned) {
      this.uiDx[o] = this.uiOut[0];
      this.uiDy[o] = this.uiOut[1];
    }
    return pinned;
  }

  /**
   * Gathers what the camera can see into one buffer, still in draw order.
   *
   * The column lists are built by walking the sorted array, so each is already
   * ordered; merging a handful of them is a k-way merge on the slot index
   * (the draw order). `live` is what makes a level play: it is
   * consulted per gathered sprite, so only what is on screen pays for a colour
   * that is being pulsed or a block that is being moved.
   *
   * `seconds` is the simulation's clock, which the turning objects and the
   * skeletal limbs run on; an object's frame animation runs on the level time,
   * as the game's does. Both are the sim's, so a frame of a macro draws the
   * same whatever the display rate. [PlayLayer::updateVisibility :95979-95988]
   */
  visible(view: ViewBox, live?: LiveScene | null, seconds = 0, screen: ViewBox = view): Float32Array {
    // The sim never steps inside a gather, so every object with the same
    // groups composes to the same transform: the runtime's batch composes
    // each list once. Its batches do not nest, so one already open (a caller
    // gathering more than once) is left to its owner.
    const triggers = live ? live.triggers : null;
    const batch = triggers !== null && triggers.beginTransformBatch !== undefined && triggers.transformBatchOpen !== true;
    if (!batch) return this.gatherVisible(view, live, seconds, screen);
    triggers.beginTransformBatch();
    try {
      return this.gatherVisible(view, live, seconds, screen);
    } finally {
      triggers.endTransformBatch();
    }
  }

  private gatherVisible(view: ViewBox, live: LiveScene | null | undefined, seconds: number, screen: ViewBox): Float32Array {
    const from = Math.max(this.firstColumn, Math.floor(view.x0 / COLUMN));
    const to = Math.min(this.firstColumn + this.columns.length - 1, Math.floor(view.x1 / COLUMN));
    const runs: Int32Array[] = [];
    const heads: number[] = [];
    for (let c = from; c <= to; c++) {
      const list = this.columns[c - this.firstColumn];
      if (list && list.length > 0) {
        runs.push(list);
        heads.push(0);
      }
    }
    if (this.wide.length > 0) {
      runs.push(this.wide);
      heads.push(0);
    }

    this.gather++;
    this.stale = false;
    if (this.dynamic.length > 0) {
      const run = live ? this.clusterRun(live, view) : this.dynamic;
      if (run.length > 0) {
        runs.push(run);
        heads.push(0);
      }
    }
    // Each counter's label takes its text for this frame, written again only
    // when it has changed. Without a level in play it reads "0".
    // [gdp GJBaseGameLayer::update :469997-470000 → updateQueuedLabels
    //  :429556-429587 → LabelGameObject::updateLabelIfDirty :311202-311216]
    for (const label of this.labels) {
      const text = live?.triggers.labelText?.(label.object) ?? "0";
      if (text !== label.text) this.writeLabel(label, text);
    }
    const levelTime = live && Number.isFinite(live.triggers.levelTime) ? live.triggers.levelTime : seconds;

    // Link Visible: a set with any object in view, switched on, shows every
    // object of the set that is not switched off, wherever it is. Its slots
    // join the merge, as its objects may be in no gathered column.
    // [gdp GJBaseGameLayer::preUpdateVisibility :452794-452798,
    //  :452838-452839, :452878-452879 (the sets seen), :452888-452921 (their
    //  objects shown unless +550)]
    const links = this.links;
    if (links) {
      for (let k = 0; k < links.members.length; k++) {
        const members = links.members[k];
        let seen = false;
        for (let m = 0; m < members.length; m++) {
          const o = members[m];
          if (this.objects.stamp[o] !== this.gather) this.settle(o, levelTime, seconds, live, view, screen);
          if (this.inView[o] === this.gather) seen = true;
        }
        if (!seen) continue;
        let forced = false;
        for (let m = 0; m < members.length; m++) {
          const o = members[m];
          if (this.inView[o] === this.gather) continue;
          this.settle(o, levelTime, seconds, live, view, screen, true);
          forced = true;
        }
        if (forced && links.slots[k].length > 0) {
          runs.push(links.slots[k]);
          heads.push(0);
        }
      }
    }

    let out = 0;
    let lastIndex = -1;
    const scratch = this.scratch;
    const sw = this.scratchWords;
    const dw = this.dataWords;
    const meta = this.meta;
    const slots = this.slots;
    const os = this.objects;
    const moving = live ? live.triggers.hasMotion : false;
    const hidesSoftGlow = this.hidesSoftGlow;
    const skipBlack = this.skipBlackAdditive;
    const pulse = live?.pulse ? live.pulse() : null;
    const bouncing = this.bounces.size > 0;
    const hover = hoverY(seconds);
    this.layerRunFirst.fill(0);
    this.layerRuns.fill(0);
    let nodeRuns = 0;
    let runZ = NO_NODE;
    for (;;) {
      let best = -1;
      let bestIndex = 0x7fffffff;
      for (let r = 0; r < runs.length; r++) {
        const head = heads[r];
        if (head >= runs[r].length) continue;
        const candidate = runs[r][head];
        if (candidate < bestIndex) {
          bestIndex = candidate;
          best = r;
        }
      }
      if (best < 0) break;
      heads[best]++;
      // A sprite wide enough to sit in two of the visible columns is at the
      // head of both runs, and the merge would take it from each in turn. The
      // runs are sorted, so a repeat is always the index just emitted.
      if (bestIndex === lastIndex) continue;
      lastIndex = bestIndex;
      const s = bestIndex;
      const i = slots.sprite[s];
      const o = meta.object[i];
      if (os.stamp[o] !== this.gather) this.settle(o, levelTime, seconds, live, view, screen);
      if (os.hidden[o] === 1) continue;
      // A checkpoint object shows its lit sprite or its unlit pieces, never
      // both. [gdp CheckpointGameObject::updateCheckpointSpriteVisibility
      //  :312136-312150]
      const lit = meta.lit[i];
      if (lit !== 0 && (lit === 1) !== (live?.checkpointLit?.(o) === true)) continue;
      // The batch this slot is for is not where the object's halves put it now.
      const mask = slots.mask[s];
      if (mask !== EVERY_STATE && (mask & (1 << os.state[o])) === 0) continue;
      const at = out * INSTANCE_FLOATS;
      const from = i * INSTANCE_FLOATS;
      sw[at] = dw[from];
      sw[at + 1] = dw[from + 1];
      sw[at + 2] = dw[from + 2];
      sw[at + 3] = dw[from + 3];
      sw[at + 4] = dw[from + 4];
      sw[at + 5] = dw[from + 5];
      sw[at + 6] = dw[from + 6];
      sw[at + 7] = dw[from + 7];
      sw[at + 8] = dw[from + 8];
      sw[at + 9] = dw[from + 9];
      sw[at + 10] = dw[from + 10];
      sw[at + 11] = dw[from + 11];
      // The frame first, because the cull below reads the geometry and an
      // animated sprite's frames are not all the same size.
      const book = meta.flip[i];
      let frameAlpha = 1;
      if (book >= 0) {
        const anim = os.anim[o];
        if (anim >= 0) frameAlpha = this.showLimb(at, this.flipbooks[book], os.frame[o]);
        else if (os.skel[o] >= 0) frameAlpha = this.showLimb(at, this.flipbooks[book], os.frame[o], os.tweenFrom[o], os.tweenT[o]);
        else frameAlpha = this.playFrame(at, this.flipbooks[book], seconds);
      } else if (meta.spin[i] >= 0 && os.angle[o] !== 0) {
        this.turn(at, meta.spin[i] * 12, os.angle[o]);
      }
      if (frameAlpha <= 0) continue;
      // A pickup item bobs: its sprite and the colour sprite inside it, not
      // its glow. [gdp PlayLayer::updateVisibility :95991-95995;
      //  EffectGameObject::updateInteractiveHover :310171-310185]
      if ((os.hoverX[o] !== 0 || os.hoverY[o] !== 0) && meta.glow[i] !== 1) {
        scratch[at + 4] += os.hoverX[o] * hover;
        scratch[at + 5] += os.hoverY[o] * hover;
      }
      // An object its Link Visible set shows is not culled.
      const linked = links !== null && this.linkShown[o] === this.gather;
      if (live && this.uiPinned(o, live, screen)) {
        scratch[at + 4] = (screen.x0 + screen.x1) / 2 + this.uiDx[o];
        scratch[at + 5] = (screen.y0 + screen.y1) / 2 + this.uiDy[o];
      } else if (moving && live && this.transformOf(o, live)) {
        if (this.carryOnly(o, live)) {
          const at0 = this.level.objects[o];
          this.carryMoved(at, this.m9, this.carry2[0], this.carry2[1], at0.x, at0.y);
        } else this.carry(at, this.m9);
        if (os.inPlaceOn[o] === 1) this.placeInPlace(at, o);
        const hx = Math.abs(scratch[at]) + Math.abs(scratch[at + 2]);
        const hy = Math.abs(scratch[at + 1]) + Math.abs(scratch[at + 3]);
        if (!linked && (scratch[at + 4] + hx < view.x0 || scratch[at + 4] - hx > view.x1)) continue;
        if (!linked && (scratch[at + 5] + hy < view.y0 || scratch[at + 5] - hy > view.y1)) continue;
      } else if (book >= 0 || meta.spin[i] >= 0) {
        // An animated sprite's baked box is one frame's, and a turning one's
        // its resting pose; cull against what is actually being drawn, or a
        // tall frame pops in at the screen edge.
        const hx = Math.abs(scratch[at]) + Math.abs(scratch[at + 2]);
        const hy = Math.abs(scratch[at + 1]) + Math.abs(scratch[at + 3]);
        if (!linked && (scratch[at + 4] + hx < view.x0 || scratch[at + 4] - hx > view.x1)) continue;
        if (!linked && (scratch[at + 5] + hy < view.y0 || scratch[at + 5] - hy > view.y1)) continue;
      } else {
        // The column test is on x only, and a wide sprite may be far off screen.
        if (!linked && (this.maxX[i] < view.x0 || this.minX[i] > view.x1)) continue;
        if (!linked && (this.maxY[i] < view.y0 || this.minY[i] > view.y1)) continue;
      }
      if (meta.guide[i] !== GUIDE_NONE && live) this.uprightGuide(at, i, meta.guide[i] === GUIDE_GRAVITY && live.playerFlipped?.() === true);
      let alpha = meta.baseAlpha[i];
      if (live) alpha = this.shade(at, i, o, live);
      alpha *= frameAlpha * (meta.glow[i] === 1 ? os.glowAlpha[o] : os.alpha[o]);
      if (alpha <= 0) continue;
      // Performance Mode: a gradient object that only adds light is left
      // out. Asked each frame of the blend byte shade has just written (the
      // built one without a level in play), as a colour trigger can switch
      // its channel's blending either way. (DrawDetail.softGlow)
      if (hidesSoftGlow && os.softGlowOff[o] === 1 && this.bytes[at * 4 + 46] === BLEND.ADD_SPRITE) continue;
      const pulseKind = meta.pulse[i];
      // An orb mid-bounce is drawn at the bounce's size, every sprite of it,
      // and the music pulse leaves it alone until the bounce is over.
      // [gdp EffectGameObject::playTriggerEffect :308636-308689;
      //  RingObject::setRScaleX / setRScaleY :298027, :298048 (+1272)]
      const bounce = bouncing ? this.bounces.get(o) : undefined;
      if (bounce !== undefined) {
        this.scaleAbout(at, o, bounce.k);
      } else if (pulseKind !== PULSE_NONE && pulse !== null && (os.enterOwnsScale[o] === 0 || pulseKind === PULSE_OWN)) {
        this.pulseSprite(at, o, pulseKind, pulse);
      }
      if (os.dx[o] !== 0 || os.dy[o] !== 0 || os.enterOn[o] === 1 || (os.scale[o] !== 1 && pulseKind !== PULSE_OWN)) {
        this.pose(at, o, pulseKind !== PULSE_OWN);
      }
      // setGlowColor recolours the glow alone; the object's other sprites
      // keep their channels'. [GameObject::setGlowColor :164902-164915]
      if (os.tint[o] >= 0 && meta.glow[i] === 1) {
        const g = at * 4;
        const tint = os.tint[o];
        this.bytes[g + 40] = (tint >> 16) & 255;
        this.bytes[g + 41] = (tint >> 8) & 255;
        this.bytes[g + 42] = tint & 255;
      }
      // A sprite that changes no pixel is not handed over. One whose opacity
      // rounds to nothing writes (0, 0, 0, 0) under either blend the list
      // gives a sprite (NORMAL, ADD_SPRITE: the shader scales its colour by
      // that opacity), which ONE / ONE_MINUS_SRC_ALPHA leaves the picture as
      // it was by, and it adds nothing to a band's alpha either. An additive
      // sprite tinted black adds (0, 0, 0): see skipBlackAdditive.
      const b = at * 4;
      const opacity = Math.round(Math.min(1, alpha) * 255);
      if (opacity === 0) continue;
      if (
        skipBlack &&
        this.bytes[b + 46] === BLEND.ADD_SPRITE &&
        this.bytes[b + 40] === 0 &&
        this.bytes[b + 41] === 0 &&
        this.bytes[b + 42] === 0
      ) {
        continue;
      }
      this.bytes[b + 43] = opacity;
      // The slots are in batch order, so a batch's sprites are one run.
      const z = slots.z[s];
      if (z !== runZ && nodeRuns < MAX_RUNS) {
        runZ = z;
        this.runZ[nodeRuns] = z;
        this.runStart[nodeRuns] = out;
        this.runCount[nodeRuns] = 0;
        const layer = slots.layer[s];
        if (this.layerRuns[layer]++ === 0) this.layerRunFirst[layer] = nodeRuns;
        nodeRuns++;
      }
      this.runCount[nodeRuns - 1]++;
      out++;
    }
    this.lastVisible = out;
    this.runs = nodeRuns;
    return scratch;
  }

  /**
   * Everything about an object that is the same for all its sprites, once per
   * gather: whether it is anywhere near the view, whether a group toggle has
   * it off, its animation frame, its turn, and its enter effect and fade.
   */
  private settle(
    o: number,
    levelTime: number,
    seconds: number,
    live: LiveScene | null | undefined,
    view: ViewBox,
    screen: ViewBox,
    /** Its Link Visible set is on screen: it is shown though it is not in view. */
    linked = false,
  ): void {
    const os = this.objects;
    os.stamp[o] = this.gather;
    os.state[o] = this.blendState(o, live);
    let x = this.restX[o];
    let y = this.restY[o];
    // Its reach about where it is now, carried by its groups' turn and scale
    // and grown by whatever an enter effect can do to it.
    let rx = os.reach[o];
    let ry = rx;
    os.inPlaceOn[o] = 0;
    // The 2×2 its groups have carried it through, for the enter turn and
    // scale, which act along the object's axes as they are now.
    let ca = 1;
    let cb = 0;
    let cc = 0;
    let cd = 1;
    if (live && live.triggers.hasMotion && this.settleTransform(o, live)) {
      const m = this.m9;
      const ox = x;
      x = m[0] * ox + m[2] * y + m[4];
      y = m[1] * ox + m[3] * y + m[5];
      rx *= Math.hypot(m[0], m[2]);
      ry *= Math.hypot(m[1], m[3]);
      ca = m[0];
      cb = m[1];
      cc = m[2];
      cd = m[3];
      // An Only Move scale moved it and left its size alone.
      if (this.carryOnly(o, live)) {
        rx /= Math.abs(this.carry2[0]);
        ry /= Math.abs(this.carry2[1]);
        ca /= this.carry2[0];
        cb /= this.carry2[1];
        cc /= this.carry2[0];
        cd /= this.carry2[1];
      }
      // An untouched 2×2 with a turn or scale on its groups: they turned or
      // scaled it where it stands (TriggerRuntime.groupPose).
      if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && live.triggers.groupPose?.(o, this.m9)) {
        const grow = this.setInPlace(o, this.m9[0], this.m9[1], this.m9[2]);
        rx *= grow;
        ry *= grow;
      }
    }
    if (live && this.uiPinned(o, live, screen)) {
      x = (screen.x0 + screen.x1) / 2 + this.uiDx[o];
      y = (screen.y0 + screen.y1) / 2 + this.uiDy[o];
    }
    rx = rx * ENTER_GROW_FROM + ENTER_SLIDE;
    ry = ry * ENTER_GROW_FROM + ENTER_SLIDE;
    // Off screen, nothing of it shows and nothing it carries moves on: it is
    // not marked seen, so a latched enter effect lapses as the game's does.
    if (x + rx < view.x0 || x - rx > view.x1 || y + ry < view.y0 || y - ry > view.y1) {
      if (!linked) {
        os.hidden[o] = 1;
        return;
      }
      this.linkShown[o] = this.gather;
    }
    // The game only shows an object whose groups are all on: a Toggle trigger
    // hides it as well as stopping it colliding. [GJBaseGameLayer::
    //  preUpdateVisibility :452902 (+550, groupWasDisabled :169906-169913)]
    if (live && live.triggers.hasToggles && live.triggers.objectDisabled(o)) {
      os.hidden[o] = 1;
      os.seen[o] = this.gather;
      return;
    }
    if (this.links !== null && !linked) this.inView[o] = this.gather;
    // An animated object between plays, or waiting on its trigger, is still
    // in the visible list — its enter effect runs on — but shows nothing
    // (+658, opacity 0). [EnhancedGameObject::waitForAnimationTrigger
    //  :620462-620475; GameObject::setOpacity]
    os.hidden[o] = 0;
    if (live) {
      // Its colour groups and whether any of them fades it, once for all its
      // sprites (shade, worn).
      const groups = (this.colourGroupsOf[o] ??= colourGroups(this.level.objects[o]));
      let one = 1;
      for (let k = 0; k < groups.length; k++) {
        if (live.triggers.groupAlphaOf?.(groups[k]) !== 1) {
          one = 0;
          break;
        }
      }
      this.groupsOf[o] = groups;
      this.alphaOne[o] = one;
      this.groupsStamp[o] = this.gather;
    }
    const anim = os.anim[o];
    if (anim >= 0) {
      const state = this.anims[anim];
      const triggered = live?.triggers.animationStartOf?.(o) ?? Number.NaN;
      const frame = syncedFrame(state.timing, levelTime, triggered, state.memo);
      os.frame[o] = frame;
      os.flash[o] = live ? flashHalves(this.level.objects[o], frame) : 0;
    }
    const skel = os.skel[o];
    if (skel >= 0) {
      // A beast starts its clip over, part-way in, each time it comes back on
      // screen, and on a restart. An Animate trigger's key 76 switches it to
      // a named clip once per fire. [AnimatedGameObject::activateObject
      //  :307207-307219; resetObject :307238-307249; playAnimation
      //  :307645-307681]
      const entry = os.skeletons[skel];
      const { plan, clock } = entry;
      // Whether it was on screen a frame ago, which is what an Animate
      // trigger finds it as. [gdp AnimatedGameObject::playAnimation :307663
      //  (+657)]
      const active = os.seen[o] === this.gather - 1;
      if (skeletonRewound(clock, seconds)) {
        // A restart: no clip has been played on it any more.
        // [resetObject :307243-307246]
        clock.played = false;
        startSkeleton(plan, clock, seconds, o);
      } else if (os.seen[o] !== this.gather - 1) {
        // Back on screen. Once an Animate trigger has played on it, the clip
        // it was on when it left starts over from its first frame, with no
        // roll; otherwise its first clip, part-way in.
        // [gdp AnimatedGameObject::deactivateObject :301875-301884 (+1284 =
        //  the manager's current clip); updateObjectAnimation :307163-307176
        //  against :307178-307186]
        if (clock.played) replaySkeleton(clock, seconds);
        else startSkeleton(plan, clock, seconds, o);
      }
      const cmd = live?.triggers.skeletonAnimOf?.(o) ?? null;
      if (cmd && cmd.gen !== entry.appliedGen) {
        const name = animationForID(this.level.objects[o].id, cmd.id);
        // On screen it moves its limbs to the clip's first frame for 0.05 s
        // first. [gdp AnimatedGameObject::getTweenTime :307504-307507;
        //  CCAnimatedSprite::tweenToAnimation :30779-30823]
        if (name && switchSkeleton(plan, clock, name, seconds, active, os.frame[o])) {
          entry.appliedGen = cmd.gen;
          clock.played = true;
        }
      }
      os.frame[o] = skeletonFrame(plan, clock, seconds, o);
      const tween = skeletonTween(clock, seconds);
      os.tweenFrom[o] = tween >= 0 ? clock.tweenFrom : -1;
      os.tweenT[o] = tween;
    }
    // The turn, from the sim's clock. The game turns an object only while it
    // is in the visible part of the level, from 0 at each reset; that pause
    // off screen cannot be seen, as every object's speed and sign are rolls,
    // and a clock of the sim's draws a macro's frame the same at any display
    // rate. [updateVisibility :95987-95988 → EnhancedGameObject::
    //  updateRotateAction :182804-182870 (+1216, zeroed by resetObject
    //  :170043-170067)]
    if (os.spinSpeed[o] !== 0) os.angle[o] = (seconds * os.spinSpeed[o]) % 360;
    os.px[o] = x;
    os.py[o] = y;
    this.enterAndFade(o, x, y, live, screen);
    os.enterOn[o] = 0;
    if (os.enterTurn[o] !== 0 || os.enterKx[o] !== 1 || os.enterKy[o] !== 1) {
      if (os.inPlaceOn[o] === 1) {
        ca = os.inPlace[o * 4];
        cb = os.inPlace[o * 4 + 1];
        cc = os.inPlace[o * 4 + 2];
        cd = os.inPlace[o * 4 + 3];
      }
      this.setEnterPose(o, ca, cb, cc, cd);
    }
    os.seen[o] = this.gather;
    if (anim >= 0 && os.frame[o] < 0) os.hidden[o] = 1;
    if (live?.destroyed?.(o)) os.hidden[o] = 1;
  }

  /**
   * Which batches its halves are in, from whether they blend now: a colour
   * trigger can move them. [updateVisibility :95946-95958 →
   *  addMainSpriteToParent, addColorSpriteToParent]
   */
  private blendState(o: number, live: LiveScene | null | undefined): number {
    const os = this.objects;
    const varies = os.varies[o];
    let state = os.startState[o];
    if (varies !== 0 && live) {
      if ((varies & MAIN_BLENDS) !== 0) state = this.blends(os.mainBlend[o], live) ? state | MAIN_BLENDS : state & ~MAIN_BLENDS;
      if ((varies & COLOUR_BLENDS) !== 0) {
        state = this.blends(os.colourBlend[o], live) ? state | COLOUR_BLENDS : state & ~COLOUR_BLENDS;
      }
    }
    return state;
  }

  /**
   * The dynamic run for this gather: the slots of the moving objects a
   * settle could show. A cluster (Clusters) whose objects nothing moves on
   * its own, and whose resting box carried by the cluster's affine and grown
   * by the furthest reach settle allows any of them is off the view on a
   * side, would have every object of it found off screen by settle, which
   * then draws nothing of it and changes nothing but its stamp, its hidden
   * flag and its blend state — and a stamp from another gather reads as
   * hidden to everything that asks (objectFade). So its slots are left out of
   * the merge, and only the blend state, which mainNode reads, is kept as
   * settle would leave it. The rest keep their order: the run stays
   * ascending.
   */
  private clusterRun(live: LiveScene, view: ViewBox): Int32Array {
    const triggers = live.triggers;
    if (
      triggers.groupListAffine === undefined ||
      triggers.hasOwnMotion === undefined ||
      triggers.objectTurns === undefined ||
      triggers.objectLocksX === undefined
    ) {
      return this.dynamic;
    }
    let cl = this.clusters;
    // A UI trigger that pins an object anew takes it out of its cluster.
    if (cl === null || this.clusterOwner !== triggers || cl.uiGen !== triggers.uiAnchorGen) {
      cl = this.buildClusters(live);
      this.clusters = cl;
      this.clusterOwner = triggers;
    }
    const gen = triggers.motionGen;
    if (gen !== cl.taintGen) {
      // hasOwnMotion only ever turns on, so a tainted cluster stays so.
      for (let c = 0; c < cl.count; c++) {
        if (cl.tainted[c] === 1) continue;
        for (let k = cl.memberFirst[c]; k < cl.memberFirst[c + 1]; k++) {
          if (triggers.hasOwnMotion(cl.members[k])) {
            cl.tainted[c] = 1;
            break;
          }
        }
      }
      cl.taintGen = gen;
    }
    {
      // Whether any channel a member's blending follows blends differently
      // from the last gather. A gather in between that did not come through
      // here (one with no level in play) settled every object its own way,
      // so what was written before it no longer stands.
      const chans = cl.blendChannels;
      const flags = cl.blendFlags;
      let moved = cl.flagGather !== this.gather - 1;
      for (let i = 0; i < chans.length; i++) {
        const f = this.blends(chans[i], live) ? 1 : 0;
        if (f !== flags[i]) {
          flags[i] = f;
          moved = true;
        }
      }
      if (moved) cl.blendGen++;
      cl.flagGather = this.gather;
    }
    const motion = triggers.hasMotion;
    const a = this.clusterA;
    const m = this.clusterM;
    const kk = this.clusterK;
    let changed = !cl.runValid;
    for (let c = 0; c < cl.count; c++) {
      let on = 1;
      if (cl.tainted[c] === 0) {
        const rep = cl.rep[c];
        let a0 = 1;
        let a1 = 0;
        let a2 = 0;
        let a3 = 1;
        let a4 = 0;
        let a5 = 0;
        let rx = cl.reach[c];
        let ry = rx;
        // settle's growth of the reach, from the transform any of them has:
        // the same steps on the largest reach give the largest result.
        if (motion && triggers.objectTransform(rep, m)) {
          triggers.groupListAffine(rep, a);
          a0 = a[0];
          a1 = a[1];
          a2 = a[2];
          a3 = a[3];
          a4 = a[4];
          a5 = a[5];
          rx *= Math.hypot(m[0], m[2]);
          ry *= Math.hypot(m[1], m[3]);
          if (triggers.carryOnlyScale?.(rep, kk)) {
            rx /= Math.abs(kk[0]);
            ry /= Math.abs(kk[1]);
          }
          if (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1) {
            // A classic speed portal and the like keep their x.
            if (cl.locksX[c] === 1) {
              a0 = 1;
              a2 = 0;
              a4 = 0;
            }
            if (triggers.groupPose?.(rep, m)) {
              const grow = Math.max(1, Math.abs(m[1]), Math.abs(m[2]));
              rx *= grow;
              ry *= grow;
            }
          }
        }
        // One unit over for the rounding between the corners and each
        // object's own point.
        rx = rx * ENTER_GROW_FROM + ENTER_SLIDE + 1;
        ry = ry * ENTER_GROW_FROM + ENTER_SLIDE + 1;
        const b = c * 4;
        const x0 = cl.box[b];
        const y0 = cl.box[b + 1];
        const x1 = cl.box[b + 2];
        const y1 = cl.box[b + 3];
        const xa = a0 * x0 + a2 * y0 + a4;
        const xb = a0 * x1 + a2 * y0 + a4;
        const xc = a0 * x0 + a2 * y1 + a4;
        const xd = a0 * x1 + a2 * y1 + a4;
        const ya = a1 * x0 + a3 * y0 + a5;
        const yb = a1 * x1 + a3 * y0 + a5;
        const yc = a1 * x0 + a3 * y1 + a5;
        const yd = a1 * x1 + a3 * y1 + a5;
        // Math.min and max keep a NaN, which no test below passes, as
        // settle's do not: such a cluster is settled.
        const minX = Math.min(xa, xb, xc, xd);
        const maxX = Math.max(xa, xb, xc, xd);
        const minY = Math.min(ya, yb, yc, yd);
        const maxY = Math.max(ya, yb, yc, yd);
        if (maxX + rx < view.x0 || minX - rx > view.x1 || maxY + ry < view.y0 || minY - ry > view.y1) {
          on = 0;
          // Their blend states, unless they were written since a channel
          // last changed its blending: settle, when the cluster is on screen
          // in between, writes the same from the same channels.
          if (cl.stateGen[c] !== cl.blendGen) {
            for (let k = cl.variesFirst[c]; k < cl.variesFirst[c + 1]; k++) {
              const o = cl.varies[k];
              this.objects.state[o] = this.blendState(o, live);
            }
            cl.stateGen[c] = cl.blendGen;
          }
        }
      }
      cl.live[c] = on;
      if (on !== cl.lastLive[c]) changed = true;
    }
    if (changed) {
      const run = this.dynRun;
      let n = 0;
      let wanted = cl.always.length;
      for (let c = 0; c < cl.count; c++) if (cl.live[c] === 1) wanted += cl.slotFirst[c + 1] - cl.slotFirst[c];
      if (wanted * 16 < this.dynamic.length) {
        // Few: the live clusters' slots one after another, then sorted.
        run.set(cl.always, 0);
        n = cl.always.length;
        for (let c = 0; c < cl.count; c++) {
          if (cl.live[c] === 0) continue;
          for (let k = cl.slotFirst[c]; k < cl.slotFirst[c + 1]; k++) run[n++] = cl.slots[k];
        }
        run.subarray(0, n).sort();
      } else {
        const dynamic = this.dynamic;
        const of = cl.slotCluster;
        for (let k = 0; k < dynamic.length; k++) {
          const c = of[k];
          if (c < 0 || cl.live[c] === 1) run[n++] = dynamic[k];
        }
      }
      this.dynLength = n;
      this.dynView = run.subarray(0, n);
      cl.lastLive.set(cl.live);
      cl.runValid = true;
    }
    return this.dynView;
  }

  /** The clusters of the dynamic run's objects (Clusters), for the runtime `live` plays. */
  private buildClusters(live: LiveScene): Clusters {
    const triggers = live.triggers;
    const meta = this.meta;
    const slots = this.slots;
    const os = this.objects;
    const objects = this.level.objects;
    const dynamic = this.dynamic;
    const links = this.links;
    const ids = new Map<string, number>();
    const clusterOf = new Map<number, number>();
    const slotCluster = new Int32Array(dynamic.length);
    const always: number[] = [];
    const memberLists: number[][] = [];
    const slotLists: number[][] = [];
    for (let k = 0; k < dynamic.length; k++) {
      const s = dynamic[k];
      const o = meta.object[slots.sprite[s]];
      let c = clusterOf.get(o);
      if (c === undefined) {
        const groups = objects[o].groups;
        if (
          groups.length === 0 ||
          this.carried[o] === 1 ||
          (links !== null && links.setOf[o] >= 0) ||
          triggers.isUIObject(o)
        ) {
          c = -1;
        } else {
          const key = `${groups.join(",")}|${triggers.objectTurns(o) ? 1 : 0}|${triggers.objectLocksX(o) ? 1 : 0}`;
          c = ids.get(key);
          if (c === undefined) {
            c = memberLists.length;
            ids.set(key, c);
            memberLists.push([]);
            slotLists.push([]);
          }
          memberLists[c].push(o);
          // Its blend state, where it is the same whatever the colours do,
          // is settled here for good: settle would write the same.
          if (os.varies[o] === 0) os.state[o] = os.startState[o];
        }
        clusterOf.set(o, c);
      }
      slotCluster[k] = c;
      if (c < 0) always.push(s);
      else slotLists[c].push(s);
    }
    const count = memberLists.length;
    const rep = new Int32Array(count);
    const box = new Float64Array(count * 4);
    const reach = new Float64Array(count);
    const locksX = new Uint8Array(count);
    const memberFirst = new Int32Array(count + 1);
    const slotFirst = new Int32Array(count + 1);
    const variesFirst = new Int32Array(count + 1);
    const members: number[] = [];
    const clusterSlots: number[] = [];
    const varies: number[] = [];
    for (let c = 0; c < count; c++) {
      const list = memberLists[c].sort((p, q) => p - q);
      rep[c] = list[0];
      locksX[c] = triggers.objectLocksX(list[0]) ? 1 : 0;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      let r = 0;
      for (const o of list) {
        const at = objects[o];
        x0 = Math.min(x0, at.x);
        y0 = Math.min(y0, at.y);
        x1 = Math.max(x1, at.x);
        y1 = Math.max(y1, at.y);
        r = Math.max(r, os.reach[o]);
        members.push(o);
        if (os.varies[o] !== 0) varies.push(o);
      }
      box[c * 4] = x0;
      box[c * 4 + 1] = y0;
      box[c * 4 + 2] = x1;
      box[c * 4 + 3] = y1;
      reach[c] = r;
      for (const s of slotLists[c]) clusterSlots.push(s);
      memberFirst[c + 1] = members.length;
      slotFirst[c + 1] = clusterSlots.length;
      variesFirst[c + 1] = varies.length;
    }
    // Every channel blendState reads for a `varies` member: BLEND_ALWAYS and
    // BLEND_NEVER, below 0, answer the same on every gather.
    const chanSet = new Set<number>();
    for (const o of varies) {
      if ((os.varies[o] & MAIN_BLENDS) !== 0 && os.mainBlend[o] >= 0) chanSet.add(os.mainBlend[o]);
      if ((os.varies[o] & COLOUR_BLENDS) !== 0 && os.colourBlend[o] >= 0) chanSet.add(os.colourBlend[o]);
    }
    const blendChannels = Int32Array.from(chanSet);
    this.dynRun = new Int32Array(Math.max(1, dynamic.length));
    this.dynLength = 0;
    return {
      count,
      rep,
      box,
      reach,
      locksX,
      memberFirst,
      members: Int32Array.from(members),
      slotFirst,
      slots: Int32Array.from(clusterSlots),
      variesFirst,
      varies: Int32Array.from(varies),
      always: Int32Array.from(always),
      slotCluster,
      tainted: new Uint8Array(count),
      taintGen: Number.NaN,
      live: new Uint8Array(count),
      lastLive: new Uint8Array(count),
      runValid: false,
      uiGen: triggers.uiAnchorGen,
      blendChannels,
      blendFlags: new Uint8Array(blendChannels.length).fill(2),
      blendGen: 0,
      stateGen: new Int32Array(count).fill(-1),
      flagGather: -1,
    };
  }

  /**
   * Object `o`'s turn (degrees clockwise) and scale from its groups, kept as
   * the 2×2 its sprites are carried through about its position: the object
   * keeps its own angle r and takes the scale along its own axes, then the
   * turn, as cocos composes a node's rotation and scale —
   * R(spin) · R(r) · S · R(r)⁻¹. Returns how much further it can reach.
   * [cocos2d::CCNode::nodeToParentTransform :788575-788617]
   */
  private setInPlace(o: number, spin: number, sx: number, sy: number): number {
    const os = this.objects;
    const r0 = (-this.level.objects[o].rotation * Math.PI) / 180;
    const r1 = (-(this.level.objects[o].rotation + spin) * Math.PI) / 180;
    const c0 = Math.cos(r0);
    const s0 = Math.sin(r0);
    const c1 = Math.cos(r1);
    const s1 = Math.sin(r1);
    // R(r + spin) · S, then · R(r)⁻¹ (the transpose of R(r)).
    const a = c1 * sx;
    const b = s1 * sx;
    const c = -s1 * sy;
    const d = c1 * sy;
    const at = o * 4;
    os.inPlace[at] = a * c0 + c * -s0;
    os.inPlace[at + 1] = b * c0 + d * -s0;
    os.inPlace[at + 2] = a * s0 + c * c0;
    os.inPlace[at + 3] = b * s0 + d * c0;
    os.inPlaceOn[o] = 1;
    return Math.max(1, Math.abs(sx), Math.abs(sy));
  }

  /**
   * The 2×2 object `o`'s sprites are carried through, about its position, for
   * its Enter Scale factors and Enter Rotate turn. The game sets the node's
   * x and y scale to flip · factor · its own scale and its rotation to its
   * own plus the turn, and a node scales along its own axes before it turns:
   * R(turn) · A · K · A⁻¹, where A is the object's axes as they are now (its
   * own angle, carried by `carried`, what its groups have done to it) and K
   * the two factors.
   * [gdp GameObject::setRRotation :163388-163413; setRScaleX :163470-163481;
   *  setRScaleY :163496-163507; cocos2d::CCNode::nodeToParentTransform
   *  :788575-788617]
   */
  private setEnterPose(o: number, ca: number, cb: number, cc: number, cd: number): void {
    const os = this.objects;
    const r = (-this.level.objects[o].rotation * Math.PI) / 180;
    const c0 = Math.cos(r);
    const s0 = Math.sin(r);
    // A = carried · R(own angle); with nothing left of it, the own angle alone.
    let a = ca * c0 + cc * s0;
    let b = cb * c0 + cd * s0;
    let c = ca * -s0 + cc * c0;
    let d = cb * -s0 + cd * c0;
    let det = a * d - b * c;
    if (det === 0 || !Number.isFinite(det)) {
      a = c0;
      b = s0;
      c = -s0;
      d = c0;
      det = 1;
    }
    const kx = os.enterKx[o];
    const ky = os.enterKy[o];
    // A · K · A⁻¹
    const ma = (a * kx * d - c * ky * b) / det;
    const mb = (b * kx * d - d * ky * b) / det;
    const mc = (-a * kx * c + c * ky * a) / det;
    const md = (-b * kx * c + d * ky * a) / det;
    const t = (-os.enterTurn[o] * Math.PI) / 180;
    const ct = Math.cos(t);
    const st = Math.sin(t);
    const at = o * 4;
    os.enterM[at] = ct * ma - st * mb;
    os.enterM[at + 1] = st * ma + ct * mb;
    os.enterM[at + 2] = ct * mc - st * md;
    os.enterM[at + 3] = st * mc + ct * md;
    os.enterOn[o] = 1;
  }

  /**
   * updateGuideArt: a guide icon's rotation is set each frame to minus its
   * object's, so whatever turn the object has taken since the bake (a Rotate
   * trigger's carry, a spin where it stands) is taken off the sprite again,
   * about its own centre; where it sits still goes round with the object.
   * The blue orb's arrow is at 180 less the rotation while player 1 is upside
   * down (`turned`): a further half turn.
   * [gdp GJBaseGameLayer::updateGuideArt :433095-433133, each frame from
   *  GJBaseGameLayer::update :469736, :470070]
   */
  private uprightGuide(at: number, i: number, turned: boolean): void {
    const s = this.scratch;
    const f = i * INSTANCE_FLOATS;
    const ax0 = this.data[f];
    const bx0 = this.data[f + 1];
    const ax = s[at];
    const bx = s[at + 1];
    // The turn from the baked x axis to the carried one.
    const cross = ax0 * bx - bx0 * ax;
    if (cross === 0 && !turned && ax0 * ax + bx0 * bx >= 0) return;
    const back = -Math.atan2(cross, ax0 * ax + bx0 * bx) + (turned ? Math.PI : 0);
    const cos = Math.cos(back);
    const sin = Math.sin(back);
    const cx = s[at + 2];
    const dx = s[at + 3];
    s[at] = cos * ax - sin * bx;
    s[at + 1] = sin * ax + cos * bx;
    s[at + 2] = cos * cx - sin * dx;
    s[at + 3] = sin * cx + cos * dx;
  }

  /** Carries a gathered sprite through its object's in-place turn and scale, about where the object is. */
  private placeInPlace(at: number, o: number): void {
    const s = this.scratch;
    const os = this.objects;
    const k = o * 4;
    const a = os.inPlace[k];
    const b = os.inPlace[k + 1];
    const c = os.inPlace[k + 2];
    const d = os.inPlace[k + 3];
    const xa = s[at];
    const xb = s[at + 1];
    const xc = s[at + 2];
    const xd = s[at + 3];
    s[at] = a * xa + c * xb;
    s[at + 1] = b * xa + d * xb;
    s[at + 2] = a * xc + c * xd;
    s[at + 3] = b * xc + d * xd;
    const dx = s[at + 4] - os.px[o];
    const dy = s[at + 5] - os.py[o];
    s[at + 4] = os.px[o] + a * dx + c * dy;
    s[at + 5] = os.py[o] + b * dx + d * dy;
  }

  /**
   * The batch node object `o`'s own sprite is in now (its main half, not its
   * glow), as the batch's z in the object layer, and whether that batch
   * blends: where playDestroyObjectAnim adds the copy it makes. Null for an
   * object with no sprite. [GameObject::playDestroyObjectAnim :622690-622695
   *  (the object's parent, +196), :622760-622765 (parentForZLayer)]
   */
  mainNode(o: number, colours?: { get(channel: number): { blending?: boolean } } | null): { z: number; additive: boolean } | null {
    const slots = this.slots;
    const meta = this.meta;
    const state = this.objects.state[o];
    if (this.slotFirst === null || this.slotList === null) {
      // Each object's slots, ascending, so this need not pass over the
      // whole level's.
      const n = this.level.objects.length;
      const first = new Int32Array(n + 1);
      const count = this.stats.slots;
      for (let s = 0; s < count; s++) first[meta.object[slots.sprite[s]] + 1]++;
      for (let k = 0; k < n; k++) first[k + 1] += first[k];
      const fill = first.slice(0, n);
      const list = new Int32Array(Math.max(1, count));
      for (let s = 0; s < count; s++) list[fill[meta.object[slots.sprite[s]]]++] = s;
      this.slotFirst = first;
      this.slotList = list;
    }
    if (o < 0 || o >= this.level.objects.length) return null;
    const list = this.slotList;
    for (let k = this.slotFirst[o]; k < this.slotFirst[o + 1]; k++) {
      const s = list[k];
      const i = slots.sprite[s];
      if (meta.object[i] !== o || meta.main[i] !== 1 || meta.glow[i] !== 0) continue;
      const mask = slots.mask[s];
      if (mask !== EVERY_STATE && (mask & (1 << state)) === 0) continue;
      const bc = meta.blendChannel[i];
      const additive = meta.baseAdditive[i] === 1 || bc === BLEND_ALWAYS || (bc >= 0 && colours?.get(bc).blending === true);
      return { z: slots.z[s], additive };
    }
    return null;
  }

  /**
   * The enter effect and the fade, as PlayLayer::updateVisibility applies them
   * to an object each frame.
   *
   * Which side: an object latches the effect in force as it starts coming in
   * (+864) or going out (+866), and keeps it until it is fully in or fully out
   * again; with neither latched, the left half of the screen is the going-out
   * side. Each side reads its own table, by the object's enter channel (key
   * 343), which the enter triggers fill as they are reached.
   *
   * The fade is measured from the object's position less +704 — half its
   * width beyond one block — over the 70-unit band inside the edge; key 64
   * skips it, and so does the solid colour blocks' exemption while the
   * default effect is in force. The glow fades with the object. The invisible
   * blocks fade by distance from the middle of the screen instead, and set
   * their glow's apart. The motion is applyEnterEffect, measured from the
   * position itself; key 67 holds the object at rest.
   *
   * The glow's colour is settled here too, where the game sets it: the
   * invisible blocks' and GLOW_BG_IDS' take the background, the second
   * sometimes the light background, and a locked one keeps its own.
   * [PlayLayer::updateVisibility :95996-95997, :96001-96076; applyEnterEffect
   *  :91072-91300; getRelativeModNew :91043-91055; GameObject::setOpacity
   *  :167614-167660 → setGlowOpacity; updateInvisibleBlock :91418-91444;
   *  setGlowColor :164902-164915]
   */
  private enterAndFade(o: number, x: number, y: number, live: LiveScene | null | undefined, screen: ViewBox): void {
    const os = this.objects;
    const flags = os.flags[o];
    // An object that was not in the last gather was out of view, where the
    // game's progress is 0 and both latches lapse.
    if (os.seen[o] !== this.gather - 1) {
      os.latchIn[o] = 0;
      os.latchOut[o] = 0;
    }
    const tables = live?.triggers.visual?.enter;
    const channel = os.channel[o];
    const mid = (screen.x0 + screen.x1) / 2;
    const entering = os.latchIn[o] !== 0 || !(os.latchOut[o] !== 0 || x <= mid);
    const code = tables ? (entering ? tables.in[channel] : tables.out[channel]) : ENTER.fade;
    const latched = entering ? os.latchIn[o] : os.latchOut[o];

    os.alpha[o] = 1;
    os.glowAlpha[o] = 1;
    os.tint[o] = -1;
    os.enterTints[o] = null;
    if ((flags & O_INVISIBLE) !== 0) {
      this.invisibleBlock(o, x, live, screen);
    } else {
      if ((flags & O_KEEP_OPACITY) !== 0 || !enterFades(code)) {
        // full opacity: key 64, "none", and the custom effects (their own fade)
      } else if (
        (flags & O_FADE_EXEMPT) !== 0 &&
        ((flags & O_FADE_EXEMPT_UNLESS_BLENDING) === 0 ||
          !(this.blends(os.blendChannel[o], live) || this.blends(os.blendDetail[o], live))) &&
        (latched === 0 || latched === ENTER.fade) &&
        code === ENTER.fade
      ) {
        // full opacity
      } else {
        const h = os.fadeHalf[o];
        os.alpha[o] = enterProgress(entering ? screen.x1 - (x - h) : x + h - screen.x0);
      }
      os.glowAlpha[o] = os.alpha[o];
    }
    if ((flags & O_GLOW_BG) !== 0 && live) {
      this.backdrop(live);
      os.tint[o] = (flags & O_GLOW_LIGHT_BG) !== 0 ? this.lightBgPacked : this.tintPacked;
    }
    if (os.glowLock[o] >= 0) os.tint[o] = os.glowLock[o];

    os.dx[o] = 0;
    os.dy[o] = 0;
    os.scale[o] = 1;
    os.enterTurn[o] = 0;
    os.enterKx[o] = 1;
    os.enterKy[o] = 1;
    os.enterOwnsScale[o] = 0;
    // Custom enter (3017-3021): Fade, Tint, Rotate and Scale from the
    // channel's list; Move is not drawn, so the object stays where it is.
    // [gdp applyCustomEnterEffect :90645-91026]
    if (code === ENTER.custom) {
      if ((flags & O_KEEP_POSE) === 0) {
        os.enterOwnsScale[o] = 1;
        this.applyCustomEnter(o, x, entering, live, screen);
      }
      return;
    }
    const progress = enterProgress(entering ? screen.x1 - x : x - screen.x0);
    const done = (flags & O_KEEP_POSE) !== 0 || progress === 1;
    let use = 0;
    if (latched === 0 || (code === ENTER.none && latched !== ENTER.none)) {
      if (done) return;
      use = code;
      if (entering) os.latchIn[o] = code;
      else os.latchOut[o] = code;
      // The angled and vertical effects pick their side as they latch.
      const above = y > (screen.y0 + screen.y1) / 2 ? 1 : 0;
      os.above[o] = (os.above[o] & (entering ? 2 : 1)) | (above << (entering ? 0 : 1));
    } else if (!done) {
      use = latched;
    } else {
      if (entering) os.latchIn[o] = 0;
      else os.latchOut[o] = 0;
      return;
    }
    if (progress === 0) {
      if (entering) os.latchIn[o] = 0;
      else os.latchOut[o] = 0;
    }
    const above = ((os.above[o] >> (entering ? 0 : 1)) & 1) === 1;
    const pose = enterPose(use, progress, above, o);
    os.dx[o] = pose.dx;
    os.dy[o] = pose.dy;
    os.scale[o] = (flags & O_AUDIO_SCALE) !== 0 ? 1 : pose.scale;
  }

  /**
   * Enter Rotate (3018), Enter Scale (3019), Enter Fade (3020) and Enter Tint
   * (3021) for one object. Progress is the distance inside the screen edge
   * over key 222, eased by keys 242/243; Fade multiplies opacity by that,
   * Tint blends like Area Tint.
   *
   * Rotate adds its angle (key 270, ± key 271) times what is left of the
   * eased progress to a turn that starts at 1.0, not 0: an object any Rotate
   * is turning is drawn a degree further round than the sum, and one none is
   * turning gets no turn at all. No direction sign goes on the angle (only
   * Enter Move takes one). Scale multiplies an x and a y factor by
   * (target − 1) · (1 − eased) + 1, from keys 233 ± 234 and 235 ± 236, and
   * does nothing when both targets are 0; with one of them 0, that axis
   * shrinks to nothing at the edge. The orbs and the other objects that
   * scale with the music take these factors in place of the music's scale
   * (`enterOwnsScale`). Neither touches the hitbox.
   * [gdp PlayLayer::applyCustomEnterEffect :90757 (the turn's 1.0),
   *  :90861-90876 (Rotate), :90878-90895 (Scale), :90899-90958,
   *  :90997-91012 → GameObject::setRRotation :163388-163413, setRScaleX
   *  :163470-163481, setRScaleY :163496-163507]
   */
  private applyCustomEnter(
    o: number,
    x: number,
    entering: boolean,
    live: LiveScene | null | undefined,
    screen: ViewBox,
  ): void {
    const effects = live?.triggers.customEnters(this.objects.channel[o], entering);
    if (!effects || effects.length === 0) return;
    const os = this.objects;
    const edge = entering ? screen.x1 : screen.x0;
    let alpha = 1;
    let tints: AreaTint[] | null = null;
    let turn = 1;
    let turned = false;
    let kx = 1;
    let ky = 1;
    for (const e of effects) {
      const length = e.length + e.lengthPm * (live?.triggers.areaVariance(o, 223) ?? 0);
      const offset = e.offset + e.offsetPm * (live?.triggers.areaVariance(o, 221) ?? 0);
      const at = customEnterProgress(x, entering, edge, offset, length, e.deadzone);
      if (at >= 1) continue;
      if (e.id === 3020) {
        if ((os.flags[o] & O_KEEP_OPACITY) !== 0) continue;
        alpha *= areaEase(at, e.easing, e.rate);
      } else if (e.id === 3021 && e.tint) {
        (tints ??= []).push({ ...e.tint, value: at, percent: e.percent });
      } else if (e.id === 3018) {
        const deg = e.rotation + e.rotationPm * (live?.triggers.areaVariance(o, 271) ?? 0);
        if (deg !== 0) {
          turned = true;
          turn += deg * (1 - areaEase(at, e.easing, e.rate));
        }
      } else if (e.id === 3019) {
        const tx = e.scaleX + e.scaleXPm * (live?.triggers.areaVariance(o, 234) ?? 0);
        const ty = e.scaleY + e.scaleYPm * (live?.triggers.areaVariance(o, 236) ?? 0);
        if (tx !== 0 || ty !== 0) {
          const left = 1 - areaEase(at, e.easing, e.rate);
          kx *= (tx - 1) * left + 1;
          ky *= (ty - 1) * left + 1;
        }
      }
    }
    os.enterTurn[o] = turned ? turn : 0;
    os.enterKx[o] = kx;
    os.enterKy[o] = ky;
    os.alpha[o] *= alpha;
    os.glowAlpha[o] = os.alpha[o];
    os.enterTints[o] = tints;
  }

  /** Works out the background colours the glows take, once a gather. [updateVisibility :95836-95863] */
  private backdrop(live: LiveScene): void {
    if (this.tintGather === this.gather) return;
    this.tintGather = this.gather;
    const bg = live.colors.get(CHANNEL.BG);
    const lightBg = live.colors.get(CHANNEL.LIGHT_BG);
    this.tintBase = applyHsv(bg, INVISIBLE_TINT);
    this.tintLight = bg.r + bg.g + bg.b < 150 ? lightBg : WHITE;
    this.tintPacked = packRgb(this.tintBase);
    this.lightBgPacked = packRgb(lightBg);
  }

  /**
   * An invisible block's opacity: nearly nothing near the middle of the
   * screen, more toward the edges, and faded out at the edges themselves —
   * over 70 units on the left, 50 on the right. Its glow keeps a little more.
   * The glow, not the block, takes the background's colour, washed toward the
   * light background (or white, on a light background) as the block gets
   * solid; the block keeps its own channel's. With player 1 dead it shows in
   * full. The bands are in window points, which this port reads as units:
   * they agree at the default zoom.
   * [PlayLayer::updateInvisibleBlock :91356-91444 (vfunc 744 is
   *  setGlowColor); getRelativeMod :91303-91335; the bands and colours
   *  updateVisibility hands it :95836-95863, :96020-96028]
   */
  private invisibleBlock(o: number, x: number, live: LiveScene | null | undefined, screen: ViewBox): void {
    const os = this.objects;
    if (!live) return;
    this.backdrop(live);
    if (live.playerDead?.()) {
      os.tint[o] = this.tintPacked;
      return;
    }
    const half = (screen.x1 - screen.x0) / 2;
    const centre = screen.x0 + half;
    const h = os.fadeHalf[o];
    const xp = x <= centre ? x + h : x - h;
    const edge = clamp01((half - Math.abs(xp - centre)) * (xp <= centre ? 0.014286 : 0.02));
    let d: number;
    let span: number;
    if (xp <= screen.x0 + half + 35) {
      d = screen.x0 + half - 75 - xp;
      span = half - 105;
    } else {
      d = xp - (screen.x0 + half + 35);
      span = half - 125;
    }
    const t = clamp01(d / Math.max(1, span));
    const opacity = Math.min(Math.trunc((0.05 + 0.95 * t) * 255), Math.trunc(edge * 255));
    os.alpha[o] = opacity / 255;
    os.glowAlpha[o] = Math.min(Math.trunc((0.15 + 0.85 * t) * 255), Math.trunc(edge * 255)) / 255;
    const op = opacity / 255;
    if (op <= 0.8) {
      os.tint[o] = this.tintPacked;
    } else {
      const k = (1 - (op - 0.8) / 0.2) * 0.3 + 0.7;
      os.tint[o] = packMix(this.tintBase, this.tintLight, k);
    }
  }

  private blends(blendChannel: number, live: LiveScene | null | undefined): boolean {
    if (blendChannel === BLEND_ALWAYS) return true;
    return blendChannel >= 0 && live ? live.colors.get(blendChannel).blending : false;
  }

  /**
   * Moves, scales and turns a sprite with its object's enter pose, about the
   * object's position: the scale first, then Enter Rotate's turn, then the
   * move. A sprite that is an object of its own on this one's list
   * (`scales` false) keeps its size and goes round with the turn.
   */
  private pose(at: number, o: number, scales: boolean): void {
    const os = this.objects;
    const s = this.scratch;
    const k = os.scale[o];
    if (k !== 1 && scales) {
      const ox = os.px[o];
      const oy = os.py[o];
      s[at] *= k;
      s[at + 1] *= k;
      s[at + 2] *= k;
      s[at + 3] *= k;
      s[at + 4] = ox + (s[at + 4] - ox) * k;
      s[at + 5] = oy + (s[at + 5] - oy) * k;
    }
    if (os.enterOn[o] === 1) {
      const ox = os.px[o];
      const oy = os.py[o];
      const px = s[at + 4] - ox;
      const py = s[at + 5] - oy;
      if (scales) {
        const m = o * 4;
        const a = os.enterM[m];
        const b = os.enterM[m + 1];
        const c = os.enterM[m + 2];
        const d = os.enterM[m + 3];
        const xa = s[at];
        const xb = s[at + 1];
        const xc = s[at + 2];
        const xd = s[at + 3];
        s[at] = a * xa + c * xb;
        s[at + 1] = b * xa + d * xb;
        s[at + 2] = a * xc + c * xd;
        s[at + 3] = b * xc + d * xd;
        s[at + 4] = ox + a * px + c * py;
        s[at + 5] = oy + b * px + d * py;
      } else if (os.enterTurn[o] !== 0) {
        const t = (-os.enterTurn[o] * Math.PI) / 180;
        const ct = Math.cos(t);
        const st = Math.sin(t);
        s[at + 4] = ox + ct * px - st * py;
        s[at + 5] = oy + st * px + ct * py;
      }
    }
    s[at + 4] += os.dx[o];
    s[at + 5] += os.dy[o];
  }

  /** The orbs mid-bounce, by object index. */
  private readonly bounces = new Map<number, OrbBounce>();

  /**
   * A player took the orb `o`: it bounces, from the size it is drawn at now
   * (a bounce already running, else the music pulse's `pulse`, else 1). The
   * caller has asked orbBounces first.
   * [gdp PlayerObject::ringJump LABEL_153 :159956-159958;
   *  EffectGameObject::playTriggerEffect :308620-308689]
   */
  orbHit(o: number, pulse: number | null): void {
    const object = this.level.objects[o];
    if (!object) return;
    const running = this.bounces.get(o);
    const kind = pulseKindOf(object);
    let from = 1;
    if (running) from = running.k;
    else if (pulse !== null && this.objects.enterOwnsScale[o] === 0) {
      if (kind === PULSE_RING) from = pulseScale("ring", pulse);
      else if (kind === PULSE_RANGED) from = pulseScale("ranged", pulse);
      else if (kind === PULSE_PLAIN) from = pulseScale("plain", pulse);
    }
    from = Math.abs(from);
    this.bounces.set(o, {
      from,
      triggerOrb: object.id === BOUNCE_TRIGGER_ORB_ID,
      noAudioScale: objectFlag(object, OBJECT_KEY.noAudioScale),
      t: 0,
      k: from,
    });
  }

  /** Moves the orb bounces on by `dt` seconds. */
  stepBounces(dt: number): void {
    if (this.bounces.size === 0) return;
    for (const [o, b] of this.bounces) {
      b.t += dt;
      const k = orbBounceScale(b.from, b.triggerOrb, b.noAudioScale, b.t);
      if (k === null) this.bounces.delete(o);
      else b.k = k;
    }
  }

  /** The size the orb `o` is drawn at mid-bounce, over its own scale; null when it is not bouncing. */
  bounceOf(o: number): number | null {
    return this.bounces.get(o)?.k ?? null;
  }

  /** Scales a sprite about its object's position. */
  private scaleAbout(at: number, o: number, k: number): void {
    if (k === 1) return;
    const s = this.scratch;
    s[at] *= k;
    s[at + 1] *= k;
    s[at + 2] *= k;
    s[at + 3] *= k;
    const ox = this.objects.px[o];
    const oy = this.objects.py[o];
    s[at + 4] = ox + (s[at + 4] - ox) * k;
    s[at + 5] = oy + (s[at + 5] - oy) * k;
  }

  /** Scales a sprite with the music pulse, about its object's position or, for PULSE_OWN, its own centre. */
  private pulseSprite(at: number, o: number, kind: number, pulse: number): void {
    const k = pulseScale(kind === PULSE_RING ? "ring" : kind === PULSE_RANGED ? "ranged" : "plain", pulse);
    if (k === 1) return;
    const s = this.scratch;
    s[at] *= k;
    s[at + 1] *= k;
    s[at + 2] *= k;
    s[at + 3] *= k;
    if (kind === PULSE_OWN) return;
    const ox = this.objects.px[o];
    const oy = this.objects.py[o];
    s[at + 4] = ox + (s[at + 4] - ox) * k;
    s[at + 5] = oy + (s[at + 5] - oy) * k;
  }

  /**
   * Turns a sprite of a rotating object by `angle` degrees clockwise in its
   * object's own space, then puts it back through the object's transform.
   */
  private turn(at: number, from: number, angle: number): void {
    const sp = this.spin;
    const s = this.scratch;
    const rad = (-angle * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    // The sprite in object space, turned.
    const lxa = cos * sp[from] - sin * sp[from + 1];
    const lxb = sin * sp[from] + cos * sp[from + 1];
    const lxc = cos * sp[from + 2] - sin * sp[from + 3];
    const lxd = sin * sp[from + 2] + cos * sp[from + 3];
    const lpx = cos * sp[from + 4] - sin * sp[from + 5];
    const lpy = sin * sp[from + 4] + cos * sp[from + 5];
    // Through the object's own transform.
    const a = sp[from + 6];
    const b = sp[from + 7];
    const c = sp[from + 8];
    const d = sp[from + 9];
    s[at] = a * lxa + c * lxb;
    s[at + 1] = b * lxa + d * lxb;
    s[at + 2] = a * lxc + c * lxd;
    s[at + 3] = b * lxc + d * lxd;
    s[at + 4] = a * lpx + c * lpy + sp[from + 10];
    s[at + 5] = b * lpx + d * lpy + sp[from + 11];
  }

  /** Writes frame `k` of a flipbook over the copied instance. */
  private showFrame(at: number, book: Flipbook, k: number): void {
    const from = Math.min(Math.max(0, k), book.frames - 1) * 10;
    const s = this.scratch;
    for (let j = 0; j < 10; j++) s[at + j] = book.data[from + j];
    const b = at * 4;
    const f = from / 10;
    this.bytes[b + 44] = book.sheet[f];
    this.bytes[b + 45] = book.rotated[f];
  }

  /**
   * Writes the frame a skeletal limb is on at `seconds` over the copied
   * instance, and returns that frame's alpha.
   *
   * The clock is the simulation's, not the wall's, so a pause holds every
   * animation still and two runs of the same macro look identical.
   */
  private playFrame(at: number, book: Flipbook, seconds: number): number {
    const k = book.frames > 1 ? Math.floor(seconds / book.interval) % book.frames : 0;
    this.showFrame(at, book, k);
    return book.alpha[k];
  }

  /** Writes frame `k` of a skeletal limb over the copied instance, and returns that frame's alpha. */
  private showLimb(at: number, book: Flipbook, k: number, from = -1, t = 0): number {
    this.showFrame(at, book, k);
    const to = Math.min(Math.max(0, k), book.frames - 1);
    const alpha = book.alpha[to];
    // Tweening to a clip's first frame: the limb has that frame's picture
    // already, and its place, scale and turn go there in a straight line,
    // the turn the short way round. A limb the frame has no use for is
    // hidden at once; one that was not showing is simply there.
    // [gdp CCPartAnimSprite::tweenToFrame :36295-36375 (markAsNotBeingUsed,
    //  hideInactive); tweenSpriteTo :36238-36279 (MoveTo, ScaleTo, RotateTo,
    //  the display frame set at once)]
    const limb = book.limb;
    if (limb && alpha > 0 && from >= 0 && from < book.frames && from !== to && book.alpha[from] > 0) {
      const p = limb.pose;
      const a = from * 9;
      const b = to * 9;
      const start = p[a + 2] % 360;
      let turn = p[b + 2] - start;
      if (turn > 180) turn -= 360;
      if (turn < -180) turn += 360;
      const mix = (j: number): number => p[a + j] + (p[b + j] - p[a + j]) * t;
      const m = compose(limb.parent, affine(mix(0), mix(1), start + turn * t, mix(3), mix(4)));
      const centre = apply(m, p[b + 7], p[b + 8]);
      const s = this.scratch;
      s[at] = m.a * p[b + 5];
      s[at + 1] = m.b * p[b + 5];
      s[at + 2] = m.c * p[b + 6];
      s[at + 3] = m.d * p[b + 6];
      s[at + 4] = centre.x;
      s[at + 5] = centre.y;
    }
    return alpha;
  }

  /** Carries a sprite's baked transform through its group's affine. */
  private carry(at: number, m: Float64Array): void {
    const s = this.scratch;
    const xa = s[at];
    const xb = s[at + 1];
    const xc = s[at + 2];
    const xd = s[at + 3];
    const px = s[at + 4];
    const py = s[at + 5];
    s[at] = m[0] * xa + m[2] * xb;
    s[at + 1] = m[1] * xa + m[3] * xb;
    s[at + 2] = m[0] * xc + m[2] * xd;
    s[at + 3] = m[1] * xc + m[3] * xd;
    s[at + 4] = m[0] * px + m[2] * py + m[4];
    s[at + 5] = m[1] * px + m[3] * py + m[5];
  }

  private readonly carry2 = new Float64Array(2);

  /**
   * carry for an object an Only Move scale has moved: the object's own point
   * goes where the affine takes it, and the sprite keeps the shape it would
   * have without that scale (`kx`, `ky`, what the scale spread the group
   * by). Exact while no turn is mixed in with the scale.
   * [gdp GJBaseGameLayer::processTransformActions :440453-440459: with +288
   *  the object is moved, and its scale is not added to]
   */
  private carryMoved(at: number, m: Float64Array, kx: number, ky: number, ox: number, oy: number): void {
    const s = this.scratch;
    const a = m[0] / kx;
    const b = m[1] / ky;
    const c = m[2] / kx;
    const d = m[3] / ky;
    const xa = s[at];
    const xb = s[at + 1];
    const xc = s[at + 2];
    const xd = s[at + 3];
    const px = s[at + 4] - ox;
    const py = s[at + 5] - oy;
    s[at] = a * xa + c * xb;
    s[at + 1] = b * xa + d * xb;
    s[at + 2] = a * xc + c * xd;
    s[at + 3] = b * xc + d * xd;
    s[at + 4] = m[0] * ox + m[2] * oy + m[4] + a * px + c * py;
    s[at + 5] = m[1] * ox + m[3] * oy + m[5] + b * px + d * py;
  }

  /**
   * One half's colour as the object wears it: its channel, then each pulse on
   * each of its groups that reaches that half, then its own hue shift.
   * [GameObject::colorForMode :173028-173089: groupColor :173063, the shift
   *  after it, transformColor :173079]
   */
  private worn(o: number, base: Rgb, isMain: boolean, shift: HsvShift | null, shiftId: number, colours: ColorSource): Rgb {
    let rgb = base;
    if (colours.pulsesForGroup) {
      // In ascending group id, each once. [gdp PlayLayer::optimizeColorGroups
      //  :96556-96595; GameObject::addToColorGroup :169721-169745]
      const groups = this.groupsStamp[o] === this.gather ? this.groupsOf[o] : colourGroups(this.level.objects[o]);
      for (let k = 0; k < groups.length; k++) {
        const pulses = colours.pulsesForGroup(groups[k]);
        if (!pulses) continue;
        for (const p of pulses) {
          if (pulseAppliesTo(p, isMain)) rgb = colorForPulse(rgb, p, (n) => colours.get(n));
        }
      }
    }
    return shiftId === SHIFT_UNINTERNED ? applyHsv(rgb, shift) : this.hsvOf(rgb, shiftId);
  }

  /**
   * applyHsv(rgb, the sprites' interned shift `id`), or rgb itself for -1 as
   * applyHsv gives for an identity shift: the shift's last answer when it
   * is asked for the same colour again.
   */
  private hsvOf(rgb: Rgb, id: number): Rgb {
    if (id < 0) return rgb;
    const k = id * 3;
    const memo = this.hsvIn;
    // Nothing asked yet is no answer: a colour of NaNs would match the empty key.
    const known = this.hsvOut[id];
    if (known !== null && Object.is(memo[k], rgb.r) && Object.is(memo[k + 1], rgb.g) && Object.is(memo[k + 2], rgb.b)) return known;
    const out = applyHsv(rgb, this.shifts[id]);
    memo[k] = rgb.r;
    memo[k + 1] = rgb.g;
    memo[k + 2] = rgb.b;
    this.hsvOut[id] = out;
    return out;
  }

  /**
   * Re-reads the sprite's colour from the live table. Returns the alpha, which
   * the caller may still cut into for an enter effect.
   *
   * A lighter (1012) detail is the lighter form of the main half as it is worn
   * — pulsed and shifted — with the detail's own shift on top and no pulse of
   * its own. [colorForMode :173059 (no group colour for a 1012 detail);
   *  getActiveColorForMode, the 1012 branch: colorForEffect(getColor())]
   */
  private shade(at: number, i: number, o: number, live: LiveScene): number {
    const meta = this.meta;
    const colours = live.colors;
    const id = meta.channel[i];
    const channel = colours.get(id);
    const object = this.level.objects[o];
    const isMain = meta.main[i] === 1;
    let rgb: Rgb;
    if (meta.black[i] === 1) {
      rgb = BLACK;
    } else if (id === CHANNEL.LIGHTER) {
      const main = this.worn(o, colours.get(meta.mainChannel[i]), true, object.baseHsv, SHIFT_UNINTERNED, colours);
      rgb = this.hsvOf(lighterColor(main), this.shiftId[i]);
    } else {
      // A colour object's one colour is the detail one to a pulse.
      // [gdp GameObject::colorForMode :173051-173063; isColorObject
      //  :172527-172536]
      rgb = this.worn(o, channel, meta.pulseMain[i] === 1, meta.shift[i], this.shiftId[i], colours);
    }
    // The channel's opacity as the game rounds it for the object's sprites.
    // [channelOpacityMod; GameObject::setOpacity :167631-167636, :167683-167687]
    let alpha = meta.ownAlpha[i] * channelOpacityMod(channel.a);
    // Each group once. [gdp GameObject::groupOpacityMod :170163-170182; addToOpacityGroup :169834-169841]
    // A group at exactly 1 leaves the product as it is, so an object none of
    // whose groups fades it skips them.
    if (this.groupsStamp[o] !== this.gather) {
      for (const g of opacityGroups(object)) alpha *= live.triggers.groupAlphaOf(g);
    } else if (this.alphaOne[o] === 0) {
      const groups = this.groupsOf[o];
      for (let k = 0; k < groups.length; k++) alpha *= live.triggers.groupAlphaOf(groups[k]);
    }
    const area = live.triggers.areaVisualOf?.(o);
    if (area) {
      if (area.opacity !== undefined) alpha *= area.opacity;
      if (meta.black[i] !== 1) rgb = areaTinted(rgb, area.tints, isMain, colours);
    }
    const enterTints = this.objects.enterTints[o];
    if (enterTints && meta.black[i] !== 1) rgb = areaTinted(rgb, enterTints, isMain, colours);
    // The special animations' first-frame flash. [flashHalves]
    const flash = this.objects.flash[o];
    if (flash !== 0 && meta.glow[i] === 0 && (flash & (isMain ? 1 : 2)) !== 0) rgb = WHITE;
    // A beast's glow is set to the background's colour, lightened, every
    // frame, after anything else has coloured it.
    // [gdp PlayLayer::updateVisibility :95835-95838, :95989-95990]
    if (meta.glow[i] === GLOW_BEAST) {
      if (this.beastGather !== this.gather) {
        this.beastGather = this.gather;
        this.beastTint = applyHsv(colours.get(CHANNEL.BG), BEAST_GLOW_TINT);
      }
      rgb = this.beastTint;
    }
    const b = at * 4;
    this.bytes[b + 40] = rgb.r;
    this.bytes[b + 41] = rgb.g;
    this.bytes[b + 42] = rgb.b;
    const bc = meta.blendChannel[i];
    const blends = bc === BLEND_ALWAYS || (bc >= 0 && colours.get(bc).blending);
    // Every additive sprite here is in one of the object layer's additive
    // batches. [BLEND.ADD_SPRITE]
    this.bytes[b + 46] = meta.baseAdditive[i] === 1 || blends ? BLEND.ADD_SPRITE : BLEND.NORMAL;
    return alpha;
  }

  static build(
    level: Level,
    render: (id: number) => ObjectRecord | undefined,
    atlas: AtlasSet,
    colors: ColorTable,
    movingGroups?: ReadonlySet<number>,
    entities?: ReadonlyMap<string, AnimEntity>,
    font?: LevelFont | null,
    /** Orb / portal colourblind guides. Defaults match a fresh save: orbs off, portals on. */
    guides?: { orb?: boolean; portal?: boolean },
    /** Objects that move though no moving group holds them (TriggerIndex.carriedObjects). */
    movingObjects?: ReadonlySet<number>,
    /** The coins the player already has, by object index (coins.ts ownedCoins): drawn dull. */
    ownedCoins?: ReadonlySet<number>,
    /** What Performance Mode leaves out. Defaults to everything drawn. */
    detail?: DrawDetail,
  ): DrawList {
    return buildDrawList(level, render, atlas, colors, movingGroups, entities, font, guides, movingObjects, ownedCoins, detail);
  }
}

/**
 * The Area Tints on one half of an object, in order: with an HSV, the shift
 * scaled by how near the centre it is; else that much of the tint's share of
 * its channel mixed in. [gdp processAreaTintGroupAction :427199-427208
 * (getMultipliedHSV by 1 − value, transformColor), :427325-427383
 * (multipliedColorValue by 1 − percent + value × percent)]
 */
export function areaTinted(rgb: Rgb, tints: readonly AreaTint[], isMain: boolean, colours: { get(channel: number): Rgb }): Rgb {
  let out = rgb;
  for (const t of tints) {
    if (!(isMain ? t.main : t.detail)) continue;
    if (t.hsv) out = applyHsv(out, multipliedHsv(t.hsv, 1 - t.value));
    else out = multipliedColorValue(colours.get(t.channel), out, 1 - t.percent + t.value * t.percent);
  }
  return out;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function packRgb(c: Rgb): number {
  return ((c.r & 255) << 16) | ((c.g & 255) << 8) | (c.b & 255);
}

/** GJEffectManager::getMixedColor, packed: `a` by k and `b` by 1 − k, truncated. [:474965-475000] */
function packMix(a: Rgb, b: Rgb, k: number): number {
  return (mixChannel(a.r, b.r, k) << 16) | (mixChannel(a.g, b.g, k) << 8) | mixChannel(a.b, b.b, k);
}

function mixChannel(x: number, y: number, k: number): number {
  return Math.max(0, Math.min(255, Math.trunc((1 - k) * y + x * k)));
}

// --- building ----------------------------------------------------------------

/**
 * What picks an object's batches: the game's object, or the extra object
 * PlayLayer::addObject makes beside a portal, which has its own.
 */
interface NodeInfo {
  /** Its place in the level string: the arrival order its batches tie-break on. */
  order: number;
  /** Key 24 as getObjectZLayer reads it, and key 25 as getObjectZOrder does. */
  zl: number;
  zo: number;
  /** getParentMode. */
  mode: number;
  /** It has a colour sprite (+187), and that sits in front of the object (+909, colourSpriteInFront). */
  hasColour: boolean;
  inFront: boolean;
  /** +552: the colour sprite stays on the object whatever the halves' blending. */
  stays: boolean;
  /** The channels the two halves' blending follows (blendChannelOf). */
  mainBlend: number;
  colourBlend: number;
  /** Which halves a colour trigger can change the blending of, and the state the build sees. */
  varies: number;
  startState: number;
}

/** Which part of the object a sprite is: its own sprite and what hangs on it, its colour sprite's, its glow. */
const PART_MAIN = 0;
const PART_COLOUR = 1;
const PART_GLOW = 2;

/**
 * The z of the batch a sprite is in, for its object's halves blending as
 * `state` says. The object's own sprite goes in the batch of its main half's
 * blending, one layer up when that half blends and the colour sprite does
 * not (unless the colour sprite is the one in front). The colour sprite goes
 * with it when the two blend alike, or when the object keeps it (+552);
 * otherwise in a batch of its own blending, one layer up when it blends and
 * sits in front. A glow goes in its layer's glow batch. NO_NODE for the one
 * batch the game never made. `legacy` is the level's legacyLayers.
 * [GameObject::addMainSpriteToParent :169272-169338, addColorSpriteToParent
 *  :169340-169420, addColorSpriteToSelf :168641-168670, activateObject
 *  :169462-169471]
 */
function nodeZFor(n: NodeInfo, part: number, state: number, legacy: boolean): number {
  if (part === PART_GLOW) return batchZ(n.zl, true, PARENT_MODE.GLOW);
  const main = (state & MAIN_BLENDS) !== 0;
  const colour = n.hasColour ? (state & COLOUR_BLENDS) !== 0 : main;
  if (part === PART_COLOUR && !n.stays && main !== colour) {
    return batchZ(n.zl + (colour && n.inFront ? 1 : 0), colour, n.mode, legacy);
  }
  return batchZ(n.zl + (n.hasColour && main && !colour && !n.inFront ? 1 : 0), main, n.mode, legacy);
}

interface Pending {
  /** What picks its batch, which part of the object it is, and its place in the object's tree. */
  node: NodeInfo;
  part: number;
  intra: number;
  /** Baked instance fields. */
  xa: number;
  xb: number;
  xc: number;
  xd: number;
  px: number;
  py: number;
  u0: number;
  v0: number;
  du: number;
  dv: number;
  r: number;
  g: number;
  b: number;
  /** Its alpha with its channel's opacity as the build finds it; `own` without. */
  a: number;
  own: number;
  sheet: number;
  rotated: number;
  additive: number;
  /** `additive` without the channel's part: see SpriteMeta.baseAdditive. */
  ownAdditive: number;
  /** The transform the frame was baked through, for re-baking its other frames. */
  matrix: Affine;
  /** Frames this sprite plays on its object's clock, or null when it holds one frame for ever. */
  anim: readonly AnimFrame[] | null;
  /**
   * World point a frame's scale/turn acts about when the sprite is anchored
   * (ring children); null means the sprite centre (2892/2893's spin).
   */
  animAbout: { x: number; y: number } | null;
  /** A flipbook built by the caller, for a skeletal limb. */
  book: Flipbook | null;
  /** The sprite in its object's own space and the object's transform, for one that turns. */
  spin: Float32Array | null;
  /** Per-sprite metadata the live path needs. */
  object: number;
  channel: number;
  mainChannel: number;
  blendChannel: number;
  shift: HsvShift | null;
  main: number;
  /** See SpriteMeta.pulseMain. */
  pulseMain: number;
  glow: number;
  /**
   * 1 for black art (a "K" sprite): set black when it is made and never
   * coloured again, so neither its channel nor a pulse reaches its colour.
   * Its opacity is still its object's main colour's, which `channel` names.
   * The object's own sprite is black art when the object keeps it out of
   * setObjectColor (+541); a black child is one addCustomBlackChild made,
   * kept out by +540, and its opacity is the object's (setOpacity hands the
   * children the main half's).
   * [setupCustomSprites :614660-614800 (setObjectColor(ccBLACK), +540, +541)
   *  and :606565-606820, :609096-609097; customSetup :178915-178916,
   *  :180361-180362; setObjectColor :165359-165362 (+541), :165397-165400
   *  (+540); addCustomBlackChild :166918-166944; setOpacity :167631-167700]
   */
  black: number;
  /** How the music pulse scales it: a PULSE_* kind, none when unset. */
  pulse?: number;
  /** What its corners make (SHAPE): a piece of a cut sprite can be a triangle. */
  shape?: number;
  /** A guide icon the layer keeps upright (GUIDE_*). */
  guide?: number;
  /** A checkpoint object's sprite: 1 shown only while lit, 2 only while not. */
  lit?: number;
  /** Which letter of its object's counter label this is kept for (pushLabel). */
  label?: { slot: number; matrix: Affine; align: number; kerning: number };
}

/**
 * How far an object's fade is measured ahead of its position (+704): half its
 * width beyond a block, from its main frame's untrimmed size (or the size of
 * its own the object carries), scaled, and turned. A quarter turn of key 6
 * (±90 or ±270 exactly, +760) swaps the sides; otherwise any rotation X that
 * is neither 0 nor ±180 takes the diagonal. An object with a texture rect of
 * its own never gets one. [GameObject::getObjectTextureRect :165040-165097;
 *  setRotation sets +760 :164488; objectFromVector :184214-184237]
 */
function fadeHalfOf(object: LevelObject, record: ObjectRecord, atlas: AtlasSet): number {
  if (CUSTOM_RECT_IDS.has(object.id)) return 0;
  let w: number;
  let h: number;
  const size = CUSTOM_RECT_SIZES.get(object.id);
  if (size) {
    [w, h] = size;
  } else {
    // A smart block's rect is its shown frame's. [gdp SmartGameObject::updateSmartFrame :305727-305733]
    const f = smartFrame(object, record);
    const found = f ? atlas.frame(f) : undefined;
    if (!found) return 0;
    const src = frameSourceSize(found.frame);
    w = src.w / atlas.pxPerUnit;
    h = src.h / atlas.pxPerUnit;
  }
  w *= Math.abs(object.scaleX);
  h *= Math.abs(object.scaleY);
  const r = loadRotation(object);
  const rx = loadAngles(object).x;
  if (r === 90 || r === -90 || r === 270 || r === -270) w = h;
  else if (rx !== 0 && Math.abs(rx) !== 180) w = Math.hypot(w, h);
  return w > 30 ? w / 2 - 15 : 0;
}

/** The side of softGlowGuard's cells: a third of a block. */
const GUARD_CELL = 10;
/** How far past an unseen object's box its cells reach: half a block. */
const GUARD_MARGIN = 15;
/** The most cells the guard's grid may have: a larger level takes them twice the side until it fits. */
const GUARD_MAX_CELLS = 1 << 21;
/**
 * What the player plays against, for softGlowGuard: what kills or carries,
 * and what is pressed, passed through or picked up, each of which a level
 * can hide (key 135) to dress in art of its own.
 */
const GUARD_KINDS: ReadonlySet<ObjectKind> = new Set<ObjectKind>(["hazard", "solid", "slope", "orb", "pad", "portal", "collectible"]);

/**
 * Half the width and height of the upright box about an object where it
 * rests, into `out`: the larger of its main frame and its hitbox, scaled,
 * and a block for an object with neither. A quarter turn takes the larger of
 * the two both ways and any other turn their diagonal, so the box is never
 * too small. The hitbox is sized as the sim sizes it: a scale of 0 counts as
 * 1, and a circle grows by the larger of the two scales, both ways.
 * [collision.ts ObjectSet, the circle and box branches]
 */
function restHalfSize(object: LevelObject, record: ObjectRecord, atlas: AtlasSet, out: Float64Array): void {
  const ax = Math.abs(object.scaleX);
  const ay = Math.abs(object.scaleY);
  let hw = 0;
  let hh = 0;
  const f = smartFrame(object, record);
  const found = f ? atlas.frame(f) : undefined;
  if (found) {
    const src = frameSourceSize(found.frame);
    hw = src.w / atlas.pxPerUnit / 2;
    hh = src.h / atlas.pxPerUnit / 2;
  }
  const hb = record.hb;
  if (hw === 0 && hh === 0 && (!hb || (hb.type === "circle" ? hb.r === 0 && hb.ox === 0 && hb.oy === 0 : hb.w === 0 && hb.h === 0 && (hb.type !== "box" || (hb.ox === 0 && hb.oy === 0))))) {
    hw = hh = 15;
  }
  hw *= ax;
  hh *= ay;
  if (hb) {
    const sx = ax || 1;
    const sy = ay || 1;
    if (hb.type === "circle") {
      const r = hb.r * Math.max(sx, sy);
      hw = Math.max(hw, Math.abs(hb.ox) * sx + r);
      hh = Math.max(hh, Math.abs(hb.oy) * sy + r);
    } else {
      hw = Math.max(hw, ((hb.type === "box" ? Math.abs(hb.ox) : 0) + hb.w / 2) * sx);
      hh = Math.max(hh, ((hb.type === "box" ? Math.abs(hb.oy) : 0) + hb.h / 2) * sy);
    }
  }
  const angles = loadAngles(object);
  if (angles.x % 180 !== 0 || angles.y % 180 !== 0) {
    hw = hh = angles.x % 90 === 0 && angles.y % 90 === 0 ? Math.max(hw, hh) : Math.hypot(hw, hh);
  }
  out[0] = hw;
  out[1] = hh;
}

/**
 * The last cell a span from `a` to `b` reaches into: one that only touches a
 * cell's near edge stops at the cell before, so two boxes side by side on
 * the grid share none. A span with no length keeps the cell it is in.
 */
function lastCell(a: number, b: number, cell: number): number {
  return Math.max(Math.floor(a / cell), Math.ceil(b / cell) - 1);
}

/**
 * For DrawDetail.softGlow off: whether a gradient object lights something
 * that must stay readable, and so is kept.
 *
 * That is, first, a hazard: any object the sim kills on (kind "hazard": the
 * spikes, saws, monsters and the rest of its table; and the slopes whose
 * face kills, HAZARD_SLOPE_IDS), drawn or not. Black
 * blades on dark rock are told apart by the light behind them. A gradient is
 * kept when the box of its sprite can meet the box of a hazard (the larger
 * of its art and its collision box), each taken over everywhere a trigger
 * can carry it (glowTravel.ts): where both rest when nothing moves them,
 * along a Move's offsets, about a Rotate's centre, and anywhere at all when
 * the triggers do not say, which keeps the glow. So a gradient that can go
 * anywhere is kept in any level with a hazard, and one hazard that can go
 * anywhere keeps every gradient.
 *
 * And, as before, something the player plays against that shows nothing of
 * its own, where the light may be the only thing that marks it: a hazard,
 * solid, slope, orb, pad, portal or pickup (GUARD_KINDS) that is one of the
 * invisible ones (INVISIBLE_IDS), hidden in play (key 135,
 * HIDDEN_IN_PLAY_IDS) or without art, with half a block to spare around it.
 * Those other than hazards are taken where they rest: light a trigger later
 * carries onto one, or one under the light, is not seen here, and neither is
 * an object a trigger or its colour's opacity fades out.
 *
 * Worked out once, as the list is built, on a grid of 10-unit cells over
 * where the gradients can be: every box marks the cells it reaches, and a
 * gradient is kept when a cell its own box reaches is marked. Coarser cells
 * (a long level) only keep a gradient that could have gone.
 */
function softGlowGuard(
  level: Level,
  render: (id: number) => ObjectRecord | undefined,
  atlas: AtlasSet,
  movingGroups: ReadonlySet<number> | undefined,
  movingObjects: ReadonlySet<number> | undefined,
): (object: LevelObject, record: ObjectRecord) => boolean {
  const travel = travelBoxes(level, movingGroups, movingObjects);
  const half = new Float64Array(2);
  const at = new Float64Array(5);
  const box = new Float64Array(4);
  /**
   * Where an object's box can be, into `box` (x0, x1, y0, y1): its travel,
   * or where it rests with `still`, widened by its half size (the diagonal
   * of it when a trigger turns the object) and `margin`.
   */
  const reach = (object: LevelObject, record: ObjectRecord, margin: number, still: boolean): void => {
    restHalfSize(object, record, atlas, half);
    let hw = half[0];
    let hh = half[1];
    if (still) {
      at[0] = at[1] = object.x;
      at[2] = at[3] = object.y;
    } else {
      travel(object, at);
      if (at[4] === 1) hw = hh = Math.hypot(hw, hh);
    }
    box[0] = at[0] - hw - margin;
    box[1] = at[1] + hw + margin;
    box[2] = at[2] - hh - margin;
    box[3] = at[3] + hh + margin;
  };
  const bounded = (): boolean => Number.isFinite(box[0]) && Number.isFinite(box[1]) && Number.isFinite(box[2]) && Number.isFinite(box[3]);
  const broken = (): boolean => Number.isNaN(box[0]) || Number.isNaN(box[1]) || Number.isNaN(box[2]) || Number.isNaN(box[3]);

  // The grid covers where the gradients can be, those that can go anywhere
  // aside: nothing is asked about any other place.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const object of level.objects) {
    if (!SOFT_GLOW_IDS.has(object.id)) continue;
    const record = render(object.id);
    if (!record || record.k !== "decoration") continue;
    reach(object, record, 0, false);
    if (!bounded()) continue;
    if (box[0] < minX) minX = box[0];
    if (box[1] > maxX) maxX = box[1];
    if (box[2] < minY) minY = box[2];
    if (box[3] > maxY) maxY = box[3];
  }
  let cell = GUARD_CELL;
  let cols = 0;
  let rows = 0;
  let col0 = 0;
  let row0 = 0;
  if (minX <= maxX && minY <= maxY) {
    for (;;) {
      col0 = Math.floor(minX / cell);
      row0 = Math.floor(minY / cell);
      cols = lastCell(minX, maxX, cell) - col0 + 1;
      rows = lastCell(minY, maxY, cell) - row0 + 1;
      if (cols * rows <= GUARD_MAX_CELLS) break;
      cell *= 2;
    }
  }
  // One more column and row than cells: a box is entered as its four corners
  // and the sums below spread it, so a box of any size costs the same.
  const stride = cols + 1;
  const grid = new Int32Array(cols > 0 ? stride * (rows + 1) : 0);
  /** Whether anything marks at all: what keeps a gradient that can go anywhere. */
  let marks = false;
  /** A box that is not a number: its object is taken as reaching everywhere. */
  let everywhere = false;
  for (const object of level.objects) {
    const record = render(object.id);
    if (!record || !GUARD_KINDS.has(record.k)) continue;
    const hazard = record.k === "hazard" || HAZARD_SLOPE_IDS.has(object.id);
    const unseen =
      INVISIBLE_IDS.has(object.id) ||
      HIDDEN_IN_PLAY_IDS.has(object.id) ||
      editorArt(record) ||
      objectFlag(object, OBJECT_KEY.hide) ||
      !smartFrame(object, record);
    if (!hazard && !unseen) continue;
    marks = true;
    if (cols === 0) break;
    reach(object, record, unseen ? GUARD_MARGIN : 0, !hazard);
    if (broken()) {
      everywhere = true;
      break;
    }
    const x0 = Math.max(0, Math.floor(box[0] / cell) - col0);
    const x1 = Math.min(cols - 1, lastCell(box[0], box[1], cell) - col0);
    const y0 = Math.max(0, Math.floor(box[2] / cell) - row0);
    const y1 = Math.min(rows - 1, lastCell(box[2], box[3], cell) - row0);
    if (x0 > x1 || y0 > y1) continue;
    grid[y0 * stride + x0]++;
    grid[y0 * stride + x1 + 1]--;
    grid[(y1 + 1) * stride + x0]--;
    grid[(y1 + 1) * stride + x1 + 1]++;
  }
  if (marks && !everywhere && cols > 0) {
    // The corners summed give how many boxes reach each cell; that, turned
    // into how many marked cells lie left of and below each one, answers any
    // box of cells with four reads.
    for (let y = 0; y < rows; y++) {
      const row = y * stride;
      for (let x = 0; x < cols; x++) {
        const k = row + x;
        grid[k] += (x > 0 ? grid[k - 1] : 0) + (y > 0 ? grid[k - stride] : 0) - (x > 0 && y > 0 ? grid[k - stride - 1] : 0);
      }
    }
    for (let y = 0; y < rows; y++) {
      const row = y * stride;
      let run = 0;
      for (let x = 0; x < cols; x++) {
        const k = row + x;
        if (grid[k] > 0) run++;
        grid[k] = run + (y > 0 ? grid[k - stride] : 0);
      }
    }
  }
  const marked = (x: number, y: number): number => (x < 0 || y < 0 ? 0 : grid[y * stride + x]);
  return (object, record) => {
    if (!marks) return false;
    if (everywhere) return true;
    reach(object, record, 0, false);
    // A gradient that can go anywhere, or one with a broken position or
    // scale, is kept: something is marked somewhere.
    if (!bounded() || cols === 0) return true;
    const x0 = Math.max(0, Math.floor(box[0] / cell) - col0);
    const x1 = Math.min(cols - 1, lastCell(box[0], box[1], cell) - col0);
    const y0 = Math.max(0, Math.floor(box[2] / cell) - row0);
    const y1 = Math.min(rows - 1, lastCell(box[2], box[3], cell) - row0);
    if (x0 > x1 || y0 > y1) return false;
    return marked(x1, y1) - marked(x0 - 1, y1) - marked(x1, y0 - 1) + marked(x0 - 1, y0 - 1) > 0;
  };
}

function buildDrawList(
  level: Level,
  render: (id: number) => ObjectRecord | undefined,
  atlas: AtlasSet,
  colors: ColorTable,
  movingGroups?: ReadonlySet<number>,
  entities?: ReadonlyMap<string, AnimEntity>,
  font?: LevelFont | null,
  guides?: { orb?: boolean; portal?: boolean },
  movingObjects?: ReadonlySet<number>,
  ownedCoins?: ReadonlySet<number>,
  detail: DrawDetail = FULL_DETAIL,
): DrawList {
  const orbGuide = guides?.orb === true;
  const portalGuide = guides?.portal !== false;
  const pending: Pending[] = [];
  const stats: DrawListStats = {
    objects: 0,
    sprites: 0,
    skippedTriggers: 0,
    skippedNoArt: 0,
    hidden: 0,
    lowDetailHidden: 0,
    softGlowHidden: 0,
    missingFrames: 0,
    wide: 0,
    columns: 0,
    dynamic: 0,
    animated: 0,
    spinning: 0,
    skeletons: 0,
    slots: 0,
    texts: 0,
    skippedNoFont: 0,
  };
  const objects = objectState(level.objects.length);
  const anims: AnimState[] = [];
  // Made only for a list that leaves soft glow out, and only when the level
  // has a gradient object to ask about.
  const guard =
    detail.softGlow === false && level.objects.some((o) => SOFT_GLOW_IDS.has(o.id))
      ? softGlowGuard(level, render, atlas, movingGroups, movingObjects)
      : null;
  const variable = blendVariableChannels(level);
  const legacy = legacyLayers(level.capacity);
  const rodBall = rodBallFrame(Math.random());

  for (const object of level.objects) {
    const shipped = render(object.id);
    if (!shipped) {
      stats.skippedNoArt++;
      continue;
    }
    // An editor icon never draws in play; the object keeps its place in the
    // list, so its particle system still runs (editorArt, withoutEditorArt).
    const record = editorArt(shipped) ? withoutEditorArt(shipped) : shipped;
    // A trigger is invisible in play. Its only art is the editor's palette icon,
    // which this build does not ship — 131 of the 133 trigger records point at
    // an edit_* frame, and the levels place 10,426 of them.
    if (record.k === "trigger") {
      stats.skippedTriggers++;
      continue;
    }
    // Hide (key 135), and the editor-only objects: shown nowhere in play. The
    // game makes them invisible outside the editor, and activating one then
    // never turns it on or parents its colour sprite, so nothing of it draws
    // — art, detail, children, glow — while it may still collide. The editor
    // keeps them visible; an editor draw list would pass these through.
    // [objectFromVector :184143-184146 (+1106); saveActiveColors
    //  :173315-173322 (+855 unless +549, the editor flag); customSetup
    //  :177924…:178496 (+855 = !+549, HIDDEN_IN_PLAY_IDS); activateObject
    //  :169451-169475; addGlow :165833]
    if (objectFlag(object, OBJECT_KEY.hide) || HIDDEN_IN_PLAY_IDS.has(object.id)) {
      stats.hidden++;
      continue;
    }
    // High detail (key 103) decoration, with Performance Mode: left out the
    // way a hidden object is, art, detail, children and glow together. Only
    // decoration, which has no hitbox (its kind is the sim table's, from the
    // same records); the object stays in level.objects, so its groups and
    // what triggers do with it are unchanged. (DrawDetail.highDetail)
    if (!detail.highDetail && record.k === "decoration" && objectFlag(object, OBJECT_KEY.highDetail)) {
      stats.lowDetailHidden++;
      continue;
    }
    stats.objects++;
    const i = object.index;
    // A gradient object, with Performance Mode: built as ever, and left out
    // by the gather on the frames it adds. It has no hitbox and stays in
    // level.objects, so nothing the sim or a trigger does with it changes.
    // (DrawDetail.softGlow)
    if (guard !== null && record.k === "decoration" && SOFT_GLOW_IDS.has(object.id) && !guard(object, record)) {
      objects.softGlowOff[i] = 1;
      stats.softGlowHidden++;
    }
    const angles = loadAngles(object);
    const sx = object.scaleX * (object.flipX ? -1 : 1);
    const sy = object.scaleY * (object.flipY ? -1 : 1);
    const root =
      angles.x === angles.y
        ? affine(object.x, object.y, angles.x, sx, sy)
        : affineXY(object.x, object.y, angles.x, angles.y, sx, sy);
    // Keys 64 and 67 set the object's ignore-fade and ignore-enter flags.
    // [objectFromVector :184114-184122; saveActiveColors :173306-173309]
    objects.flags[i] =
      (objectFlag(object, OBJECT_KEY.dontFade) ? O_KEEP_OPACITY : 0) |
      (objectFlag(object, OBJECT_KEY.dontEnter) ? O_KEEP_POSE : 0) |
      (INVISIBLE_IDS.has(object.id) ? O_INVISIBLE : 0) |
      (FADE_EXEMPT_IDS.has(object.id) ? O_FADE_EXEMPT : 0) |
      (FADE_EXEMPT_UNLESS_BLENDING_IDS.has(object.id) ? O_FADE_EXEMPT_UNLESS_BLENDING : 0) |
      (AUDIO_SCALE_IDS.has(object.id) && !objectFlag(object, OBJECT_KEY.noAudioScale) ? O_AUDIO_SCALE : 0) |
      (GLOW_BG_IDS.has(object.id) ? O_GLOW_BG : 0) |
      (GLOW_LIGHT_BG_IDS.has(object.id) ? O_GLOW_LIGHT_BG : 0);
    objects.glowLock[i] = GLOW_LOCKED.get(object.id) ?? -1;
    // Key 343, clamped to the hundred and one channels. [objectFromVector :184028-184040]
    const channel = objectInt(object, OBJECT_KEY.enterChannel);
    objects.channel[i] = channel <= 0 ? 0 : Math.min(100, channel);
    objects.fadeHalf[i] = fadeHalfOf(object, record, atlas);
    // +960 is the main half's blending, else the detail half's; an object
    // with no detail art has no detail half. [addMainSpriteToParent
    //  :169316-169320]
    const channels = objectChannels(object, record);
    objects.blendChannel[i] = blendChannelOf(channels.base, channels.base, object.id);
    if (hasDetail(record)) objects.blendDetail[i] = blendChannelOf(channels.detail, channels.base, object.id);
    const speed = rotationSpeed(object);
    if (speed !== 0) {
      objects.spinSpeed[i] = speed;
      stats.spinning++;
    }
    if (itemHovers(object)) {
      objects.hoverX[i] = root.c;
      objects.hoverY[i] = root.d;
    }
    const first = pending.length;
    emit(object, record, root, pending, stats, atlas, colors, i, objects, anims, variable, rodBall, entities, font, orbGuide, portalGuide, ownedCoins?.has(i) === true, detail.glow);
    const pulse = pulseKindOf(object);
    for (let p = first; p < pending.length; p++) pending[p].pulse ??= pulse;
  }

  // --- the draw order ---
  // Every place each sprite can be drawn, sorted by batch, then z order, then
  // arrival, then its place in its object's tree. The key is two exact
  // doubles: (batch z, z order) and (arrival, place).
  const slotSprite: number[] = [];
  const slotZ: number[] = [];
  const slotMask: number[] = [];
  const keyHi: number[] = [];
  const keyLo: number[] = [];
  const zs: number[] = [];
  const masks: number[] = [];
  for (let p = 0; p < pending.length; p++) {
    const sprite = pending[p];
    const n = sprite.node;
    zs.length = 0;
    masks.length = 0;
    let reachable = 0;
    for (let state = 0; state < 4; state++) {
      // Only the states the level can put the object's halves in.
      if (((state ^ n.startState) & ~n.varies & 3) !== 0) continue;
      reachable |= 1 << state;
      const z = nodeZFor(n, sprite.part, state, legacy);
      if (z === NO_NODE) continue;
      const at = zs.indexOf(z);
      if (at >= 0) masks[at] |= 1 << state;
      else {
        zs.push(z);
        masks.push(1 << state);
      }
    }
    const zo = sprite.part === PART_GLOW ? GLOW_Z_ORDER : n.zo;
    for (let k = 0; k < zs.length; k++) {
      slotSprite.push(p);
      slotZ.push(zs[k]);
      slotMask.push(masks[k] === reachable ? EVERY_STATE : masks[k]);
      keyHi.push((zs[k] + 4096) * 4294967296 + (zo + 2147483648));
      keyLo.push(n.order * 2097152 + sprite.intra);
    }
  }
  const major = Float64Array.from(keyHi);
  const minor = Float64Array.from(keyLo);
  const sorted = new Uint32Array(slotSprite.length);
  for (let s = 0; s < sorted.length; s++) sorted[s] = s;
  sorted.sort((a, b) => major[a] - major[b] || minor[a] - minor[b] || slotSprite[a] - slotSprite[b]);
  // The sprites are baked in the order they are first drawn in, so a gather
  // reads the buffer mostly front to back.
  const spriteOf = new Int32Array(Math.max(1, pending.length)).fill(-1);
  const baked: Pending[] = [];
  for (const s of sorted) {
    const p = slotSprite[s];
    if (spriteOf[p] < 0) {
      spriteOf[p] = baked.length;
      baked.push(pending[p]);
    }
  }
  // A sprite whose every batch the game never made is never drawn.
  for (let k = 0; k < baked.length; k++) pending[k] = baked[k];
  pending.length = baked.length;
  const slotCount = sorted.length;
  const slots: Slots = {
    sprite: new Int32Array(Math.max(1, slotCount)),
    mask: new Uint8Array(Math.max(1, slotCount)),
    z: new Int16Array(Math.max(1, slotCount)),
    layer: new Uint8Array(Math.max(1, slotCount)),
  };
  for (let s = 0; s < slotCount; s++) {
    const from = sorted[s];
    slots.sprite[s] = spriteOf[slotSprite[from]];
    slots.mask[s] = slotMask[from];
    slots.z[s] = slotZ[from];
    slots.layer[s] = slotOfZ(slotZ[from]);
  }

  const count = pending.length;
  stats.sprites = count;
  stats.slots = slotCount;
  const buffer = new ArrayBuffer(Math.max(1, count) * INSTANCE_BYTES);
  const floats = new Float32Array(buffer);
  const bytes = new Uint8Array(buffer);
  const minX = new Float32Array(Math.max(1, count));
  const maxX = new Float32Array(Math.max(1, count));
  const minY = new Float32Array(Math.max(1, count));
  const maxY = new Float32Array(Math.max(1, count));
  const meta: SpriteMeta = {
    object: new Int32Array(Math.max(1, count)),
    channel: new Int32Array(Math.max(1, count)),
    mainChannel: new Int32Array(Math.max(1, count)),
    blendChannel: new Int32Array(Math.max(1, count)),
    shift: new Array<HsvShift | null>(Math.max(1, count)).fill(null),
    baseAlpha: new Float32Array(Math.max(1, count)),
    ownAlpha: new Float32Array(Math.max(1, count)),
    baseAdditive: new Uint8Array(Math.max(1, count)),
    main: new Uint8Array(Math.max(1, count)),
    pulseMain: new Uint8Array(Math.max(1, count)),
    glow: new Uint8Array(Math.max(1, count)),
    black: new Uint8Array(Math.max(1, count)),
    pulse: new Uint8Array(Math.max(1, count)),
    flip: new Int32Array(Math.max(1, count)).fill(-1),
    spin: new Int32Array(Math.max(1, count)).fill(-1),
    guide: new Uint8Array(Math.max(1, count)),
    lit: new Uint8Array(Math.max(1, count)),
  };
  const flipbooks: Flipbook[] = [];
  const spinning = pending.filter((p) => p.spin !== null).length;
  const spin = new Float32Array(Math.max(1, spinning) * 12);
  let spins = 0;

  for (let i = 0; i < count; i++) {
    const p = pending[i];
    const f = i * INSTANCE_FLOATS;
    floats[f] = p.xa;
    floats[f + 1] = p.xb;
    floats[f + 2] = p.xc;
    floats[f + 3] = p.xd;
    floats[f + 4] = p.px;
    floats[f + 5] = p.py;
    floats[f + 6] = p.u0;
    floats[f + 7] = p.v0;
    floats[f + 8] = p.du;
    floats[f + 9] = p.dv;
    const o = i * INSTANCE_BYTES;
    bytes[o + 40] = p.r;
    bytes[o + 41] = p.g;
    bytes[o + 42] = p.b;
    bytes[o + 43] = Math.round(p.a * 255);
    bytes[o + 44] = p.sheet;
    bytes[o + 45] = p.rotated;
    bytes[o + 46] = p.additive ? BLEND.ADD_SPRITE : BLEND.NORMAL;
    bytes[o + 47] = p.shape ?? SHAPE.QUAD;
    meta.object[i] = p.object;
    meta.channel[i] = p.channel;
    meta.mainChannel[i] = p.mainChannel;
    meta.blendChannel[i] = p.blendChannel;
    meta.shift[i] = p.shift;
    meta.baseAlpha[i] = p.a;
    meta.ownAlpha[i] = p.own;
    meta.baseAdditive[i] = p.ownAdditive;
    meta.main[i] = p.main;
    meta.pulseMain[i] = p.pulseMain;
    meta.glow[i] = p.glow;
    meta.black[i] = p.black;
    meta.pulse[i] = p.pulse ?? PULSE_NONE;
    meta.guide[i] = p.guide ?? GUIDE_NONE;
    meta.lit[i] = p.lit ?? 0;
    if (p.book || p.anim) {
      const book = p.book ?? bakeFlipbook(p, atlas);
      if (book) {
        meta.flip[i] = flipbooks.length;
        flipbooks.push(book);
        stats.animated++;
      }
    }
    if (p.spin && meta.flip[i] < 0) {
      meta.spin[i] = spins;
      spin.set(p.spin, spins * 12);
      spins++;
    }
    const hx = Math.abs(p.xa) + Math.abs(p.xc);
    const hy = Math.abs(p.xb) + Math.abs(p.xd);
    if (meta.spin[i] >= 0) {
      // A turning sprite is bucketed by the circle it sweeps about its object.
      const ox = level.objects[p.object].x;
      const oy = level.objects[p.object].y;
      const reach = Math.hypot(p.px - ox, p.py - oy) + Math.hypot(hx, hy);
      minX[i] = ox - reach;
      maxX[i] = ox + reach;
      minY[i] = oy - reach;
      maxY[i] = oy + reach;
    } else {
      minX[i] = p.px - hx;
      maxX[i] = p.px + hx;
      minY[i] = p.py - hy;
      maxY[i] = p.py + hy;
    }
    // An animated sprite is bucketed by every frame it can be on, not by the
    // one it rests on: the column lists are what the camera queries, and a
    // frame that reaches further would be dropped before it is ever drawn.
    const book = meta.flip[i] >= 0 ? flipbooks[meta.flip[i]] : null;
    if (book) {
      for (let k = 0; k < book.frames; k++) {
        const f = k * 10;
        const fx = Math.abs(book.data[f]) + Math.abs(book.data[f + 2]);
        const fy = Math.abs(book.data[f + 1]) + Math.abs(book.data[f + 3]);
        minX[i] = Math.min(minX[i], book.data[f + 4] - fx);
        maxX[i] = Math.max(maxX[i], book.data[f + 4] + fx);
        minY[i] = Math.min(minY[i], book.data[f + 5] - fy);
        maxY[i] = Math.max(maxY[i], book.data[f + 5] + fy);
      }
    }
    // The object's reach is its furthest sprite's box, every frame and the
    // whole turn included, about its own position: the box's far corner, so
    // it stays a bound when a group turns the object.
    const homeX = level.objects[p.object].x;
    const homeY = level.objects[p.object].y;
    const reach = Math.hypot(Math.max(homeX - minX[i], maxX[i] - homeX), Math.max(homeY - minY[i], maxY[i] - homeY));
    if (reach > objects.reach[p.object]) objects.reach[p.object] = reach;
  }

  // --- column buckets ---
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < count; i++) {
    if (minX[i] < lo) lo = minX[i];
    if (maxX[i] > hi) hi = maxX[i];
  }
  if (!Number.isFinite(lo)) {
    lo = 0;
    hi = 0;
  }
  const firstColumn = Math.floor(lo / COLUMN);
  const lastColumn = Math.floor(hi / COLUMN);
  const columnCount = Math.max(1, lastColumn - firstColumn + 1);
  stats.columns = columnCount;

  // A sprite a trigger can move cannot live in a column bucket: the bucket is
  // its position at load, and it is about to be somewhere else. Those go in
  // their own run and are culled against where they actually are.
  const isDynamic = new Uint8Array(Math.max(1, count));
  let dynamicSprites = 0;
  if (movingGroups && movingGroups.size > 0) {
    for (let i = 0; i < count; i++) {
      const groups = level.objects[meta.object[i]].groups;
      for (const g of groups) {
        if (!movingGroups.has(g)) continue;
        isDynamic[i] = 1;
        dynamicSprites++;
        break;
      }
    }
  }
  // What an Advanced Follow's leader carries moves with it, in a moving
  // group or not.
  if (movingObjects && movingObjects.size > 0) {
    for (let i = 0; i < count; i++) {
      if (isDynamic[i] === 1 || !movingObjects.has(meta.object[i])) continue;
      isDynamic[i] = 1;
      dynamicSprites++;
    }
  }
  stats.dynamic = dynamicSprites;

  // The buckets hold slots, by their sprite's box, in draw order.
  const sizes = new Int32Array(columnCount);
  const wideSlots: number[] = [];
  const dynamicSlots: number[] = [];
  const spanOf = (i: number): { a: number; b: number } => ({
    a: Math.max(firstColumn, Math.floor(minX[i] / COLUMN)),
    b: Math.min(lastColumn, Math.floor(maxX[i] / COLUMN)),
  });
  for (let s = 0; s < slotCount; s++) {
    const i = slots.sprite[s];
    if (isDynamic[i] === 1) {
      dynamicSlots.push(s);
      continue;
    }
    const { a, b } = spanOf(i);
    if (b - a + 1 > WIDE_COLUMNS) {
      wideSlots.push(s);
      continue;
    }
    for (let c = a; c <= b; c++) sizes[c - firstColumn]++;
  }
  stats.wide = wideSlots.length;

  const columns: Int32Array[] = new Array(columnCount);
  for (let c = 0; c < columnCount; c++) columns[c] = new Int32Array(sizes[c]);
  const fill = new Int32Array(columnCount);
  for (let s = 0; s < slotCount; s++) {
    const i = slots.sprite[s];
    if (isDynamic[i] === 1) continue;
    const { a, b } = spanOf(i);
    if (b - a + 1 > WIDE_COLUMNS) continue;
    for (let c = a; c <= b; c++) {
      const at = c - firstColumn;
      columns[at][fill[at]++] = s;
    }
  }

  const carried = new Uint8Array(level.objects.length);
  if (movingObjects) for (const o of movingObjects) if (o >= 0 && o < carried.length) carried[o] = 1;

  // The Item Counter labels: which sprite holds each letter.
  const labels: CounterLabel[] = [];
  const labelOf = new Map<number, CounterLabel>();
  for (let i = 0; i < count; i++) {
    const kept = pending[i].label;
    if (!kept) continue;
    let label = labelOf.get(meta.object[i]);
    if (!label) {
      label = {
        object: meta.object[i],
        sprites: new Int32Array(LABEL_GLYPHS).fill(-1),
        matrix: kept.matrix,
        align: kept.align,
        kerning: kept.kerning,
        text: "",
      };
      labelOf.set(label.object, label);
      labels.push(label);
    }
    label.sprites[kept.slot] = i;
  }

  // Link Visible: each set's slots, in draw order, for the gather to merge.
  const linkSets = buildLinkSets(level);
  let links: (LinkSets & { slots: Int32Array[] }) | null = null;
  if (linkSets) {
    const perSet: number[][] = linkSets.members.map(() => []);
    for (let s = 0; s < slotCount; s++) {
      const k = linkSets.setOf[meta.object[slots.sprite[s]]];
      if (k >= 0) perSet[k].push(s);
    }
    links = { ...linkSets, slots: perSet.map((list) => Int32Array.from(list)) };
  }

  return new DrawList(
    count,
    floats,
    minX,
    maxX,
    minY,
    maxY,
    columns,
    Int32Array.from(wideSlots),
    Int32Array.from(dynamicSlots),
    firstColumn,
    slots,
    meta,
    flipbooks,
    spin,
    anims,
    objects,
    level,
    stats,
    links,
    labels,
    font ?? null,
    carried,
  );
}

/** A texture flip about the sprite's own box, as CCSprite::setFlipX does it. */
const FLIP_X = affine(0, 0, 0, -1, 1);

/**
 * Puts every frame of one animated sprite through the transform its resting
 * frame went through, so playing it is a copy. A frame the game shows
 * mirrored (setFlipX) is mirrored in its own box.
 *
 * Returns null when a frame name does not resolve. That should not happen —
 * anim.ts only hands out sequences whose every frame is in the atlas — but it
 * is checked here as well rather than trusted.
 */
function bakeFlipbook(p: Pending, atlas: AtlasSet): Flipbook | null {
  const frames = p.anim;
  if (!frames) return null;
  const data = new Float32Array(frames.length * 10);
  const sheet = new Uint8Array(frames.length);
  const rotated = new Uint8Array(frames.length);
  const alpha = new Float32Array(frames.length);
  for (let k = 0; k < frames.length; k++) {
    const found = atlas.frame(frames[k].f);
    if (!found) return null;
    let matrix = frames[k].flip ? compose(p.matrix, FLIP_X) : p.matrix;
    const s = frames[k].scale ?? 1;
    const rot = frames[k].rot ?? 0;
    if (s !== 1 || rot !== 0) {
      if (p.animAbout) {
        // Scale/turn about the child's position (cocos setScale / setRotation
        // on an anchored sprite). [1839-1842 :621557-621560]
        const { x: ox, y: oy } = p.animAbout;
        const about = compose(affine(ox, oy, 0, 1, 1), compose(affine(0, 0, rot, s, s), affine(-ox, -oy, 0, 1, 1)));
        matrix = compose(about, matrix);
      } else {
        // About the sprite centre: local origin of a centre-based bake.
        // [2892/2893 :620942-620946]
        matrix = compose(matrix, affine(0, 0, rot, s, s));
      }
    }
    const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
    const centre = apply(matrix, quad.cx, quad.cy);
    const at = k * 10;
    data[at] = matrix.a * quad.hw;
    data[at + 1] = matrix.b * quad.hw;
    data[at + 2] = matrix.c * quad.hh;
    data[at + 3] = matrix.d * quad.hh;
    data[at + 4] = centre.x;
    data[at + 5] = centre.y;
    data[at + 6] = quad.u0;
    data[at + 7] = quad.v0;
    data[at + 8] = quad.du;
    data[at + 9] = quad.dv;
    sheet[k] = found.atlasIndex;
    rotated[k] = quad.rotated ? 1 : 0;
    alpha[k] = frames[k].alpha ?? 1;
  }
  return {
    interval: 0,
    frames: frames.length,
    data,
    sheet,
    rotated,
    alpha,
  };
}

/**
 * Whether an object has a detail colour, which key 19 lands on if so. In the
 * game one exists only when the object has art that follows it, so both
 * halves are asked for: a default detail channel and a sprite on it. The
 * table carries a default for some objects with no such art (the 1.x
 * decoration spikes 18 and 19, which have no colour frame at all), and could
 * carry a detail sprite on one with no default.
 * [GameObject::createSpriteColor :166652-166680, called for a colour sprite
 *  or colour child only (addColorSprite :171326ff, addCustomColorChild
 *  :166893)]
 */
function hasDetail(record: ObjectRecord): boolean {
  if (record.dc === undefined) return false;
  let known = detailArt.get(record);
  if (known === undefined) {
    const walk = (children: ChildRecord[] | undefined): boolean =>
      (children ?? []).some((c) => (c.f !== undefined && slotOf(record, c.ct) === "D") || walk(c.ch));
    known = slotOf(record, record.ct) === "D" || walk(record.ch);
    detailArt.set(record, known);
  }
  return known;
}
const detailArt = new WeakMap<ObjectRecord, boolean>();

/**
 * The colour objects the table's swap flag does not cover: it stops short of
 * the later objects. By the game's own test, each of these has a default main
 * channel that is neither the Object colour nor none (1, 2 or 1011), no
 * colour sprite, and the type flag +1104 off. The pixel art would pass too,
 * and customSetup sets +1104 on it to keep it out, bar the three it leaves
 * the flag off for (2635, 3542, 3543).
 * [gdp GameObject::isColorObject :172527-172536; +1104 set at customSetup
 *  :177504, :178447, :178517, :179801 and written 0 for 3542-3543 at
 *  :178571-178577; the default
 *  main channel, the colour sprite and +1104 traced for every id through
 *  customSetup, addColorSprite and setupCustomSprites by
 *  tools/ref-trace-ida-customsetup.py]
 */
const LATER_COLOUR_OBJECTS: ReadonlyArray<readonly [number, number]> = [
  [1615, 1615], [1927, 1927], [1964, 1964], [2041, 2042], [2635, 2635], [2708, 2731], [2733, 2734], [2736, 2737],
  [2739, 2740], [2742, 2743], [2753, 2754], [2756, 2757], [2759, 2760], [2762, 2763], [2777, 2778], [2780, 2781],
  [2783, 2784], [2786, 2795], [2797, 2798], [2800, 2801], [2803, 2804], [2806, 2807], [2850, 2863], [2868, 2868],
  [2870, 2870], [2895, 2897], [2927, 2943], [2952, 2952], [2961, 2972], [2987, 2998], [3038, 3049], [3051, 3051],
  [3053, 3053], [3067, 3079], [3087, 3087], [3089, 3089], [3091, 3091], [3542, 3543], [3610, 3611], [3621, 3639],
  [3646, 3654], [3656, 3659], [3801, 3999],
];

function isLaterColourObject(id: number): boolean {
  if (id < 1615 || id > 3999) return false;
  for (const [from, to] of LATER_COLOUR_OBJECTS) if (id >= from && id <= to) return true;
  return false;
}

/**
 * Whether the object is a colour object (+894): one colour, on art that is
 * the detail kind. A group pulse takes its main colour as the detail one, so
 * a Main Only pulse misses it and a Detail Only one reaches it.
 *
 * Key 497 (+896) decides first: 1 is never one; any other value set is one
 * when the object has no colour sprite and its default main channel is
 * neither the Object colour nor none. With no key 497 the type's own flag
 * (+1104) joins that test, and the table's swap flag `sw` is its outcome
 * for the objects the table covers, LATER_COLOUR_OBJECTS for the rest. A
 * beast's table entry describes its still frame, so it is never one.
 * [gdp GameObject::isColorObject :172527-172536; getRelativeSpriteColor
 *  :172553-172569; +894 set by setupCustomSprites :614811-614812 and
 *  updateCustomColorType :172875-172881; key 497 objectFromVector
 *  :184183-184186; used by colorForMode :173051-173063]
 */
export function isColourObject(object: LevelObject, record: ObjectRecord): boolean {
  if (record.ent) return false;
  // atoi into 16 bits. [:184183-184186]
  const forced = (Number.parseInt(object.props[497] ?? "0", 10) || 0) & 0xffff;
  if (forced === 1) return false;
  if (forced !== 0) return !hasDetail(record) && record.bc !== undefined && record.bc !== 0 && record.bc !== CHANNEL.OBJECT;
  return record.sw === 1 || isLaterColourObject(object.id);
}

/**
 * The channels an object's base and detail art follow: keys 21 and 22 over
 * the object's defaults, or key 19's channel on the detail colour if it has
 * one and on the base if not. [GameObject::objectFromVector :184334-184378]
 */
export function objectChannels(object: LevelObject, record: ObjectRecord): { base: number; detail: number } {
  const own = levelChannels(object, record);
  // A rod hands its colour to its ball and is left with none: white.
  // [PlayLayer::addObject :90325-90327 (setDefaultMainColorMode clears the
  //  custom colour too, :171218-171232)]
  return ROD_IDS.has(object.id) ? { base: 0, detail: own.detail } : own;
}

function levelChannels(object: LevelObject, record: ObjectRecord): { base: number; detail: number } {
  const base = object.baseColor ?? record.bc ?? 0;
  const detail = object.detailColor ?? record.dc ?? 0;
  if (object.legacyColor === null) return { base, detail };
  return hasDetail(record) ? { base, detail: object.legacyColor } : { base: object.legacyColor, detail };
}

/** The ball's colour: P1, unless the rod's level colour is something other than its default. [PlayLayer::addObject :90323-90324; customSetup 37 :180263-180270] */
function rodBallChannel(object: LevelObject, record: ObjectRecord): number {
  const own = levelChannels(object, record).base;
  return own !== CHANNEL.OBJECT ? own : CHANNEL.P1;
}

/**
 * Which ball the level's rods carry, from a roll 0..1 made once a level
 * load: rod_ball_01 (a disc) a quarter of the time, 02 (a ring) half, 03
 * (a face) a quarter. [PlayLayer::init :107006-107008 (+11824 =
 *  roundf(r * 2) + 1); GameObject::getBallFrame]
 */
export function rodBallFrame(roll: number): string {
  const n = Math.min(3, Math.max(1, Math.round(roll * 2) + 1));
  return `rod_ball_0${n}_001.png`;
}

/**
 * Which channel's blending decides a sprite's in play. P1, P2 and the light
 * background always blend, whatever the table says, and a lighter (1012)
 * sprite blends as its object's base does; the rods never do. A glow or a
 * sprite additive in its own right is additive anyway (Pending.ownAdditive,
 * kept as SpriteMeta.baseAdditive).
 * [GameObject::shouldBlendColor :166462-166495, per object half by
 *  updateBlendMode :168564-168582]
 */
export function blendChannelOf(channel: number, base: number, objectId: number): number {
  if (NO_BLEND_IDS.has(objectId)) return BLEND_NEVER;
  const ch = channel === CHANNEL.LIGHTER ? base : channel;
  if (ch === CHANNEL.P1 || ch === CHANNEL.P2 || ch === CHANNEL.LIGHT_BG) return BLEND_ALWAYS;
  return ch > 0 && ch !== CHANNEL.LIGHTER ? ch : BLEND_NEVER;
}

/** Which colour slot a sprite follows, once the object's swap flag is applied. */
/**
 * A beast's slots. Its animated sprite is the object's main sprite, tinted by
 * the main colour (key 21 over its default), and its colour limbs by the
 * colour sprite's; the table's colour type and swap flag describe the still
 * frame, not the animation, so neither applies. BlackSludge (919) is the one
 * beast the table marks Detail with the swap set: run through slotOf, its body
 * took the detail slot, which it has no colour for, and was drawn white.
 * [GameObject::updateMainColor :173105-173113 (the main sprite, the main
 *  mode); objectFromVector :184352-184363 (key 21 → +952, whatever the
 *  sprite); customSetup 919 :179229 (default main 1010)]
 */
const ENTITY_BODY_SLOT = "B";
const ENTITY_COLOUR_SLOT = "D";

export function slotOf(record: ObjectRecord, type: ChildRecord["ct"] | undefined): "B" | "D" | "K" {
  const base = type ?? "B";
  if (base === "K") return "K";
  // `sw` inverts which of the two channels the sprite follows. It is set on 473
  // objects and on every one of them the main sprite is already the detail one,
  // so in practice this turns those back into base. [meas: assets/objects.json]
  if (record.sw) return base === "B" ? "D" : "B";
  return base;
}

/**
 * A sprite with its top corners lowered (Cut), as the pieces the batcher can
 * draw: the full-width rectangle under the lower of the two corners, and the
 * right triangle between that and the cut. The cut crops the texture with
 * the corners, so each piece is a part of the sprite with its own part of the
 * frame and the art is not distorted. Each piece is given as where its
 * corner (0, 0) sits in the sprite's corners, top-left (0, 0) to bottom-right
 * (1, 1), and how far its corners (1, 0) and (0, 1) reach from there. A share
 * below zero would raise the corner past the art and stretch it; it is drawn
 * as none (only 1779, which no official level places).
 * [CCSprite::setTextureCoords :862782-862827, updateTransform :864326-864367]
 */
function cutPieces(cut: Cut): { x: number; y: number; ex: number; ey: number; triangle: boolean }[] {
  const left = Math.min(1, Math.max(0, cut[0]));
  const right = Math.min(1, Math.max(0, cut[1]));
  const low = Math.max(left, right);
  const pieces: { x: number; y: number; ex: number; ey: number; triangle: boolean }[] = [];
  if (low < 1) pieces.push({ x: 0, y: low, ex: 1, ey: 1 - low, triangle: false });
  if (left < right) pieces.push({ x: 0, y: right, ex: 1, ey: left - right, triangle: true });
  else if (right < left) pieces.push({ x: 1, y: left, ex: -1, ey: right - left, triangle: true });
  return pieces;
}

/**
 * One piece of a baked sprite (cutPieces): its half-axes, centre and frame
 * rectangle narrowed to the piece, and the same for its turning copy. The
 * frame corner follows the sprite corner, swapped for a frame the packer
 * turned, as the shader reads it.
 */
function cutPiece(p: Pending, piece: { x: number; y: number; ex: number; ey: number; triangle: boolean }): Pending {
  const sx = 2 * piece.x - 1 + piece.ex;
  const sy = 1 - 2 * piece.y - piece.ey;
  const [tx, ty, tex, tey] = p.rotated ? [piece.y, piece.x, piece.ey, piece.ex] : [piece.x, piece.y, piece.ex, piece.ey];
  let spin: Float32Array | null = null;
  if (p.spin) {
    spin = Float32Array.from(p.spin);
    spin[4] = p.spin[4] + p.spin[0] * sx + p.spin[2] * sy;
    spin[5] = p.spin[5] + p.spin[1] * sx + p.spin[3] * sy;
    spin[0] = p.spin[0] * piece.ex;
    spin[1] = p.spin[1] * piece.ex;
    spin[2] = p.spin[2] * piece.ey;
    spin[3] = p.spin[3] * piece.ey;
  }
  return {
    ...p,
    xa: p.xa * piece.ex,
    xb: p.xb * piece.ex,
    xc: p.xc * piece.ey,
    xd: p.xd * piece.ey,
    px: p.px + p.xa * sx + p.xc * sy,
    py: p.py + p.xb * sx + p.xd * sy,
    u0: p.u0 + tx * p.du,
    v0: p.v0 + ty * p.dv,
    du: tex * p.du,
    dv: tey * p.dv,
    spin,
    shape: piece.triangle ? SHAPE.TRIANGLE : SHAPE.QUAD,
  };
}

/**
 * The colour sprite among a record's sprites (+187): the top-level sprite the
 * game makes the object's colour sprite and hangs on the object at z 100, or
 * −100 when it goes behind. That is its one top-level sprite in the detail
 * slot, or one at ±100 whatever its own slot: the perspective blocks (980,
 * 982-988, 1552, 1554-1560) make an empty frame their colour sprite and hang
 * their *_color frames on it. With several, the one at ±100.
 * [GameObject::addColorSprite :171326ff, addCustomColorChild :166874-166906,
 *  addColorSpriteToSelf :168641-168670; setupCustomSprites :611785-611795 →
 *  addInternalCustomColorChild :166960-166985, which hangs them on +187]
 */
function colourSpriteOf(record: ObjectRecord): ChildRecord | null {
  let found: ChildRecord | null = null;
  for (const c of record.ch ?? []) {
    const atColourPlace = Math.abs(c.z) === 100;
    if (!atColourPlace && slotOf(record, c.ct) !== "D") continue;
    if (!found || (atColourPlace && Math.abs(found.z) !== 100)) found = c;
  }
  return found;
}

/**
 * The channels a colour trigger in the level can turn blending on or off for:
 * the ones some colour trigger leaves blending differently from how the level
 * starts. Every other channel's blending is the same all level, so its
 * objects' batches are too. [the triggers as TriggerRuntime.runColor reads
 *  them; the legacy background trigger's ground, key 14]
 */
export function blendVariableChannels(level: Level): Set<number> {
  const starts = (channel: number): boolean => level.header.colors.get(channel)?.blending ?? false;
  const out = new Set<number>();
  for (const o of level.objects) {
    if (!isColorTrigger(o.id)) continue;
    const channel = colorTriggerChannel(o.id, objectInt(o, 23));
    if (channel <= 0) continue;
    if (colorTriggerBlends(o.id, objectInt(o, 17)) !== starts(channel)) out.add(channel);
    if (o.id === 29 && objectInt(o, 14) !== 0 && starts(CHANNEL.GROUND)) out.add(CHANNEL.GROUND);
  }
  return out;
}

/** A child's anchor, as the push below takes it. */
interface ChildAnchor {
  ax: number;
  ay: number;
  fx: number;
  fy: number;
}

/** Guide icons the game hangs on orbs/portals when the matching option is on (`*_extra*`). */
function isGuideFrame(frame: string | undefined): boolean {
  return frame !== undefined && frame.includes("_extra");
}

/**
 * The guide icons the layer keeps in its guide array (+11168) and turns
 * upright every frame: an orb's `_extra` child and a portal's `_extra_2`
 * child; a portal's plain `_extra` bubble turns with the portal. The blue
 * gravity orb's (id 84) points the other way while player 1 is upside down.
 * [gdp GJBaseGameLayer::addGuideArt :432887-433064; updateGuideArt
 *  :433081-433135]
 */
export const GUIDE_NONE = 0;
export const GUIDE_UPRIGHT = 1;
export const GUIDE_GRAVITY = 2;
const GRAVITY_ORB_ID = 84;

export function guideKind(kind: string | undefined, objectId: number, frame: string | undefined): number {
  if (!isGuideFrame(frame)) return GUIDE_NONE;
  if (kind === "orb") return objectId === GRAVITY_ORB_ID ? GUIDE_GRAVITY : GUIDE_UPRIGHT;
  if (kind === "portal" && (frame as string).includes("_extra_2")) return GUIDE_UPRIGHT;
  return GUIDE_NONE;
}

function emit(
  object: LevelObject,
  record: ObjectRecord,
  transform: Affine,
  out: Pending[],
  stats: DrawListStats,
  atlas: AtlasSet,
  colors: ColorTable,
  order: number,
  objects: ObjectState,
  anims: AnimState[],
  variable: ReadonlySet<number>,
  rodBall: string,
  entities?: ReadonlyMap<string, AnimEntity>,
  font?: LevelFont | null,
  orbGuide = false,
  portalGuide = true,
  /** A coin the player already has. */
  owned = false,
  /** Off keeps glow only on INVISIBLE_IDS and KEEP_GLOW_KINDS. (DrawDetail.glow) */
  allGlow = true,
): void {
  // What push draws with. A portal's back half and a linked teleport's exit
  // are objects of their own in the game, with batches, a place and a colour
  // of their own; emitPortalExtras swaps these for theirs.
  let placed = transform;
  let ownColour: number | null = null;
  const channels = objectChannels(object, record);
  const mainChannel = channels.base;
  // Black art ("K") follows the main colour in everything but its colour,
  // which stays black: its opacity is the main half's, and so is its blend.
  // (Pending.black)
  const channelFor = (slot: "B" | "D" | "K"): number => ownColour ?? (slot === "D" ? channels.detail : mainChannel);
  // The game settles blending per object half, main and colour sprite
  // (updateBlendMode :168564-168582 → shouldBlendColor :166462-166495), and a
  // half's batch draws everything in it with that blend. A black main sprite
  // blends as its main colour says, whatever its own colour, as the object's
  // main GJSpriteColor is what shouldBlendColor reads; black art hung on a
  // sprite goes with its batch.
  const blendFor = (channelId: number): number => blendChannelOf(channelId, mainChannel, object.id);
  /**
   * What a sprite in `slot` is coloured with: its channel, its hue shift, and
   * whether it is black art. A glow is never black: setObjectColor hands the
   * glow the main colour even where it leaves the object's own sprite black.
   * [setObjectColor :165358-165364]
   */
  const toneOf = (slot: "B" | "D" | "K", glow: boolean): { channelId: number; shift: HsvShift | null; black: boolean } => {
    const black = slot === "K" && !glow && ownColour === null;
    return {
      channelId: channelFor(slot),
      shift: black || ownColour !== null ? null : slot === "D" ? object.detailHsv : object.baseHsv,
      black,
    };
  };
  /** The colour a sprite is baked with: black art's own, or its channel's with its shift. */
  const bakedRgb = (tone: { channelId: number; shift: HsvShift | null; black: boolean }): Rgb => {
    if (tone.black) return BLACK;
    const tinted = tone.channelId === CHANNEL.LIGHTER ? lighterNow() : colors.get(tone.channelId);
    return applyHsv(tinted, tone.shift);
  };
  const blendsNow = (blendChannel: number): boolean =>
    blendChannel === BLEND_ALWAYS || (blendChannel >= 0 && colors.get(blendChannel).blending);
  // The lighter colour as the build sees it: of the main half with its shift.
  // [getActiveColorForMode, the 1012 branch]
  const lighterNow = (): Rgb => lighterColor(applyHsv(colors.get(mainChannel), object.baseHsv));

  // The object's own animation, from the game's table, on a clock of its own.
  // A text object or a beast draws something else, and has none.
  const animation = record.txt || record.ent ? null : objectAnimationFor(object.id, (name) => atlas.has(name), owned);
  let animTiming: AnimTiming | null = null;
  if (animation) {
    animTiming = animTimingFor(object, animation);
    objects.anim[order] = anims.length;
    anims.push({ timing: animTiming, memo: animMemo() });
  }
  // Key 96 hides the object's glow. [objectFromVector :184210-184213 (+876);
  //  GameObject::setVisible :164695-164705] With DrawDetail.glow off only
  // the invisible objects (whose glow is most of what shows of them), orbs,
  // pads, portals and pickups keep theirs. [addGlow :165828-165831 (+928)]
  const glows =
    !objectFlag(object, OBJECT_KEY.noGlow) &&
    (allGlow || INVISIBLE_IDS.has(object.id) || KEEP_GLOW_KINDS.has(record.k));
  const spins = objects.spinSpeed[order] !== 0;
  // 2892/2893 hide the object's own sprite (+471) and animate a tagged copy;
  // the tables still carry both, so the main one is skipped here.
  // [setupCustomSprites :610842-610846; updateSyncedAnimation :620919]
  const hideMain = !!record.dd || isSpin16Animation(object.id);

  /** Frames a sprite plays: rings rebuild to the object's stepped cycle length. */
  const framesOf = (resting: string | undefined, detail: boolean): readonly AnimFrame[] | null => {
    if (!resting || !animation) return null;
    if (isRingAnimation(object.id) && animTiming) {
      if (!resting.startsWith("d_scaleFadeRing_01_")) return null;
      const list = ringChildFrames(resting, animTiming.frames);
      return list.every((a) => atlas.has(a.f)) ? list : null;
    }
    return animation.framesFor(resting, detail);
  };

  // A skeletal entity replaces the object's own art rather than joining it: the
  // still frames in the table are what the object falls back to when the
  // animation is not loaded, not a layer underneath it.
  const entity = record.ent ? entities?.get(record.ent) : undefined;
  const plan = entity ? skeletonFor(entity, object.id) : null;
  const entityColour = plan && entity ? entityColours(object.id, entity) : null;

  // Its batches. The whole animated sprite of a beast takes the main colour,
  // and the limb the game makes its colour sprite the detail colour.
  const mainSlot = plan ? ENTITY_BODY_SLOT : slotOf(record, record.ct);
  const colourSprite = record.txt || plan ? null : colourSpriteOf(record);
  const hasColour =
    colourSprite !== null || (entityColour !== null && (entityColour.detailTags.size > 0 || entityColour.child !== null));
  // A beast's colour limbs take the slot the record's swap gives the detail.
  const colourSlot = plan ? ENTITY_COLOUR_SLOT : "D";
  const mainBlend = blendFor(channelFor(mainSlot));
  const colourBlend = hasColour ? blendFor(channelFor(colourSlot)) : BLEND_NEVER;
  const varies = (channel: number): boolean => channel >= 0 && variable.has(channel);
  const stays = colourSpriteStays(object.id);
  const inFront = colourSpriteInFront(object.id);
  // A colour sprite the object keeps (+552) in front of it (+909) goes where
  // the main half goes whatever it blends, so its blending moves nothing.
  const colourMoves = hasColour && !(stays && inFront);
  const node: NodeInfo = {
    order,
    zl: objectZLayer(object, record.zl),
    zo: effectiveZOrder(object.zOrder, PORTAL_BACK.has(object.id) ? PORTAL_FRONT_ORDER : record.zo),
    mode: parentMode(object.id),
    hasColour,
    inFront,
    stays,
    mainBlend,
    colourBlend,
    varies: (varies(mainBlend) ? MAIN_BLENDS : 0) | (colourMoves && varies(colourBlend) ? COLOUR_BLENDS : 0),
    startState: (blendsNow(mainBlend) ? MAIN_BLENDS : 0) | (hasColour && blendsNow(colourBlend) ? COLOUR_BLENDS : 0),
  };
  objects.mainBlend[order] = node.mainBlend;
  objects.colourBlend[order] = node.colourBlend;
  objects.varies[order] = node.varies;
  objects.startState[order] = node.startState;
  let current = node;
  /** Each sprite's place in its object's tree, in the order cocos draws them. */
  let rank = 0;
  // A sprite blends as the batch it is in does, and a batch draws all it
  // holds with one blend: the colour sprite's own, unless the object keeps it
  // (+552), when it is in the main half's batch. [addColorSpriteToParent
  //  :169343 (+552 returns); setupLayers, one setBlendFunc(770, 1) or none
  //  per batch]
  const blendOf = (part: number): number =>
    part === PART_GLOW ? BLEND_ALWAYS : part === PART_COLOUR && !current.stays ? current.colourBlend : current.mainBlend;
  // Where the colour sprite hangs on the object when it is there:
  // addColorSpriteToSelf puts it at 100 in front (+909), −100 behind. One
  // the object keeps never goes through it and stays where customSetup put
  // it. [addColorSpriteToSelf :168655-168660]
  const placeZ = (c: ChildRecord): number => (c === colourSprite && !stays ? (inFront ? 100 : -100) : c.z);

  /**
   * One sprite. `local` is where it sits in the object's own space; the
   * object's transform is applied here, so a turning object can keep the two
   * apart. `anchor` is a child's anchor point, baked in once the frame's size
   * is known. Called in draw order: each call is the next place in the
   * object's tree.
   */
  /** The guide kind of the child being pushed (GUIDE_*). */
  let guideNow = GUIDE_NONE;
  /** Whether the child being pushed shows only while its checkpoint is lit (1) or unlit (2). */
  let litNow = 0;
  const push = (
    frame: string | undefined,
    slot: "B" | "D" | "K",
    alpha: number,
    additive: boolean,
    local: Affine,
    part: number,
    anim: readonly AnimFrame[] | null = null,
    anchor: ChildAnchor | null = null,
    glow = false,
    cut: Cut | undefined = undefined,
  ): void => {
    if (!frame) return;
    const found = atlas.frame(frame);
    if (!found) {
      stats.missingFrames++;
      return;
    }
    // The anchor is a share of the untrimmed frame: the sprite's centre sits
    // that far back from the child's position, and a texture flip mirrors it
    // in place. [cocos2d CCNode anchorPoint; CCSprite::setFlipX]
    let inner = local;
    if (anchor) {
      const src = frameSourceSize(found.frame);
      inner = compose(local, affine((-anchor.ax * src.w) / atlas.pxPerUnit, (-anchor.ay * src.h) / atlas.pxPerUnit, 0, anchor.fx, anchor.fy));
    }
    const matrix = inner === IDENTITY ? placed : compose(placed, inner);
    const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
    const centre = apply(matrix, quad.cx, quad.cy);
    const tone = toneOf(slot, glow);
    const channelId = tone.channelId;
    const blendChannel = blendOf(part);
    const channel = colors.get(channelId);
    const shift = tone.shift;
    const final = bakedRgb(tone);
    let spin: Float32Array | null = null;
    if (spins) {
      const c = apply(inner, quad.cx, quad.cy);
      spin = Float32Array.of(
        inner.a * quad.hw,
        inner.b * quad.hw,
        inner.c * quad.hh,
        inner.d * quad.hh,
        c.x,
        c.y,
        placed.a,
        placed.b,
        placed.c,
        placed.d,
        placed.tx,
        placed.ty,
      );
    }
    const book = anim && anim.length > 1 ? anim : null;
    // Anchored children (rings) scale about the child's position; others about
    // the sprite centre.
    const animAbout =
      book && anchor && book.some((a) => (a.scale ?? 1) !== 1 || (a.rot ?? 0) !== 0)
        ? apply(compose(placed, local), 0, 0)
        : null;
    const entry: Pending = {
      node: current,
      part,
      intra: rank++,
      xa: matrix.a * quad.hw,
      xb: matrix.b * quad.hw,
      xc: matrix.c * quad.hh,
      xd: matrix.d * quad.hh,
      px: centre.x,
      py: centre.y,
      u0: quad.u0,
      v0: quad.v0,
      du: quad.du,
      dv: quad.dv,
      r: final.r,
      g: final.g,
      b: final.b,
      a: Math.min(1, Math.max(0, channelOpacityMod(channel.a) * alpha)),
      own: Math.min(1, Math.max(0, alpha)),
      sheet: found.atlasIndex,
      rotated: quad.rotated ? 1 : 0,
      additive: additive || blendsNow(blendChannel) ? 1 : 0,
      ownAdditive: additive ? 1 : 0,
      matrix,
      anim: book,
      animAbout,
      book: null,
      spin,
      object: object.index,
      channel: channelId,
      mainChannel,
      blendChannel,
      shift,
      main: slot === "D" ? 0 : 1,
      pulseMain: slot === "D" || isColourObject(object, record) ? 0 : 1,
      glow: glow ? 1 : 0,
      black: tone.black ? 1 : 0,
    };
    if (guideNow !== GUIDE_NONE) entry.guide = guideNow;
    if (litNow !== 0) entry.lit = litNow;
    // An animated sprite's frames replace its geometry each gather, so a cut
    // would not hold; none of the cut sprites animates.
    if (!cut || entry.anim) {
      out.push(entry);
      return;
    }
    const pieces = cutPieces(cut);
    for (let k = 0; k < pieces.length; k++) {
      const piece = cutPiece(entry, pieces[k]);
      if (k > 0) piece.intra = rank++;
      out.push(piece);
    }
  };

  const objectAlpha = record.a ?? 1;

  // A text object's art is its string. Without a font in hand it draws nothing
  // — the record has no frame to fall back to — so the count is reported.
  if (record.txt) {
    const text = textOf(object);
    if (!text) return;
    if (!font) {
      stats.skippedNoFont++;
      return;
    }
    stats.texts++;
    // Key 488 spaces its letters out. [gdp TextGameObject::customObjectSetup
    //  :184527-184531; updateTextObject :184465]
    pushText(text, font, slotOf(record, record.ct), objectAlpha, transform, textKerningOf(object));
    return;
  }

  // An Item Counter draws its number in the level's face, in the object's
  // main colour, and no art of its own. The sprites for its letters are kept
  // here and written when the text is known.
  // [gdp LabelGameObject::setupCustomSprites :311178-311186 → createLabel
  //  :311102-311140; setObjectColor :298176-298186 (the label takes the
  //  object's colour); customObjectSetup :310946-310956 (keys 488, 391)]
  if (record.cnt) {
    if (!font) {
      stats.skippedNoFont++;
      return;
    }
    stats.texts++;
    pushLabel(font, objectAlpha, transform);
    return;
  }

  if (plan && entityColour) {
    stats.skeletons++;
    objects.skel[order] = objects.skeletons.length;
    objects.skeletons.push({ plan, clock: { clip: 0, began: 0, rolls: 0, played: false, tweenFrom: -1, tweenAt: 0 }, appliedGen: 0 });
    // A beast is black because its main colour defaults to 1010, which key 21
    // overrides like any other object's; its art is not black art, whatever
    // colour type the table gives it. [customSetup setDefaultMainColorMode
    //  (1010) for 918, 919, 1327, 1328, 1584 and 2012, e.g. :177567 (1584),
    //  :179229 (919), traced for every id; setObjectColor colours them]
    const body = ENTITY_BODY_SLOT;
    const detail = ENTITY_COLOUR_SLOT;
    // The glows first: their container is under every limb. With the
    // object's no-glow flag they are there at no opacity, so not drawn.
    // [gdp AnimatedGameObject::setupChildSprites :306876-307090 (z -1);
    //  setOpacity :301992-302008 (+876); displayFrameChanged :303416-303446]
    if (glows) {
      for (const glow of entityColour.glows) {
        const limb = plan.slots.find((s) => s.tag === glow.tag);
        if (!limb) continue;
        const under: SkeletonSlot = { ...limb, frames: glowFrames(limb.frames, glow, (f) => atlas.has(f)) };
        pushSkeletonSlot(under, plan.clips[0].interval, plan.frames, body, objectAlpha, transform, PART_MAIN, true);
      }
    }
    for (let i = 0; i < plan.slots.length; i++) {
      const limb = plan.slots[i];
      const isColour = entityColour.detailTags.has(limb.tag);
      pushSkeletonSlot(limb, plan.clips[0].interval, plan.frames, isColour ? detail : body, objectAlpha, transform, isColour ? PART_COLOUR : PART_MAIN);
      if (entityColour.child && entityColour.child.tag === limb.tag) {
        const tex = entityColour.child.tex;
        const child: SkeletonSlot = { ...limb, frames: limb.frames.map((f) => (f ? { ...f, tex } : null)) };
        pushSkeletonSlot(child, plan.clips[0].interval, plan.frames, detail, objectAlpha, transform, PART_COLOUR);
      }
    }
    return;
  }

  // `rnd` picks one frame for good when the object is placed: the spike
  // variants (id 9) are the only user, and a row of them looks wrong if they
  // all pick the same one.
  const mainFrame = record.rnd && record.rnd.length > 0 ? randomFrameFor(record.rnd, object.index) : smartFrame(object, record);
  const mainFrames = framesOf(mainFrame, mainSlot === "D");
  // The object's own sprite with everything hung on it, in tree order. A
  // don't-draw main sprite still carries its glow and children. [ObjectRecord.dd]
  // Orb/portal `*_extra*` children are addGuideArt's icons: only with the
  // matching option. [gdp GJBaseGameLayer::addGuideArt :432889; +11164/+11165]
  const rod = ROD_IDS.has(object.id);
  let children = record.ch ?? [];
  if (rod) children = children.filter((c) => !c.f?.startsWith("rod_ball_"));
  const showGuides = record.k === "orb" ? orbGuide : record.k === "portal" ? portalGuide : true;
  if (!showGuides) children = children.filter((c) => !isGuideFrame(c.f));
  tree(children, IDENTITY, objectAlpha, PART_MAIN, () => {
    if (!hideMain) push(mainFrame, mainSlot, objectAlpha, record.bl === 1, IDENTITY, PART_MAIN, mainFrames, null, false, record.cut);
  });
  // The glow goes in its layer's glow batch and always adds rather than covers.
  if (glows) push(record.g, mainSlot, objectAlpha, true, IDENTITY, PART_GLOW, null, null, true);
  emitPortalExtras();
  if (rod) emitRodBall();

  /**
   * The ball PlayLayer::addObject hangs over a rod: an object of its own (id
   * 37) with this level's ball frame, at the rod's top centre and 10 up,
   * carried by the rod's turn and scale to get there but not turned or
   * scaled itself, in the rod's groups. It is in P1 or the rod's own colour
   * and blends as that colour does, on layer 3 at order 10, and pulses with
   * the music from a tenth of its size. [gdp PlayLayer::addObject
   *  :90318-90345; customSetup 37 :180263-180270]
   */
  function emitRodBall(): void {
    const found = record.f ? atlas.frame(record.f) : null;
    if (!found) return;
    const top = frameSourceSize(found.frame).h / atlas.pxPerUnit / 2 + ROD_BALL_RISE;
    const at = apply(transform, 0, top);
    const channel = rodBallChannel(object, record);
    const blend = blendChannelOf(channel, channel, 37);
    current = {
      order,
      zl: ROD_BALL_LAYER,
      zo: ROD_BALL_ORDER,
      mode: parentMode(37),
      hasColour: false,
      inFront: false,
      stays: false,
      mainBlend: blend,
      colourBlend: BLEND_NEVER,
      varies: 0,
      startState: blendsNow(blend) ? MAIN_BLENDS : 0,
    };
    placed = affine(at.x, at.y, 0, 1, 1);
    ownColour = channel;
    const first = out.length;
    push(rodBall, "B", 1, false, IDENTITY, PART_MAIN);
    for (let p = first; p < out.length; p++) out[p].pulse = PULSE_OWN;
    ownColour = null;
    placed = transform;
    current = node;
  }

  /**
   * What PlayLayer::addObject adds beside a portal. Every portal (and the
   * green gravity toggle) gets a back half: an object of its own (id 38) with
   * the portal's `_back_` frame, at the portal's place, turn, flips and
   * scale, in its groups, on layer 4 — GJ_GameSheet02's batch for it sits on
   * top of B1, under the player — at the portal's z order less 100, in no
   * colour of its own. The portal's own default order then becomes 12. A
   * linked teleport (747) first gets its exit, a 749 10 units to the left
   * (scaled and turned with it) and key 54 up, turned the same way and
   * flipped the other, with the portal's order and groups but its own
   * default layer; the exit is a portal too, so it gets a back half of its
   * own. A hidden portal (key 135) gets neither, and its exit is hidden with
   * it — emit never sees a hidden object. The game's portal-guide option adds
   * one to both orders; it is off.
   * [gdp PlayLayer::addObject: the exit :89924-89965 (getTeleportXOff
   *  :310694-310719); the back halves :90062-90250 (LABEL_88, :90064 for key
   *  135; the frame by id; +241 = 4, +908 = 1, +226 = order − 100 + guide,
   *  the portal +226 = 12 + guide, :90137-90179); addGuideArt :89981ff
   *  returns the guide option, off by default]
   */
  function emitPortalExtras(): void {
    const back = PORTAL_BACK.get(object.id);
    if (!back) return;
    const ownOrder = effectiveZOrder(object.zOrder, record.zo);
    const extra = (zl: number, zo: number, mode: number): NodeInfo => ({
      order,
      zl,
      zo,
      mode,
      hasColour: false,
      inFront: false,
      stays: false,
      mainBlend: BLEND_NEVER,
      colourBlend: BLEND_NEVER,
      varies: 0,
      startState: 0,
    });
    ownColour = 0;
    if (object.id === 747) {
      const exit = PORTAL_EXIT;
      const [dx, dy] = linkedExitOffset(object);
      const sx = object.scaleX * (object.flipX ? 1 : -1);
      const sy = object.scaleY;
      placed = affine(object.x + dx, object.y + dy, object.rotation, sx, sy);
      current = extra(exit.zl, effectiveZOrder(object.zOrder, PORTAL_FRONT_ORDER), parentMode(749));
      push(exit.front, "B", objectAlpha, false, IDENTITY, PART_MAIN);
      current = extra(PORTAL_BACK_LAYER, ownOrder - 100, PORTAL_BACK_MODE);
      push(PORTAL_BACK.get(749), "B", objectAlpha, false, IDENTITY, PART_MAIN);
      placed = transform;
    }
    current = extra(PORTAL_BACK_LAYER, ownOrder - 100, PORTAL_BACK_MODE);
    push(back, "B", objectAlpha, false, IDENTITY, PART_MAIN);
    ownColour = null;
    current = node;
  }

  /** A text object's glyphs, each an ordinary sprite on the font's own unit. */
  function pushText(text: string, levelFont: LevelFont, colourSlot: "B" | "D" | "K", alpha: number, matrix: Affine, kerning = 0): void {
    const tone = toneOf(colourSlot, false);
    const channelId = tone.channelId;
    const blendChannel = blendOf(PART_MAIN);
    const channel = colors.get(channelId);
    const shift = tone.shift;
    const final = bakedRgb(tone);
    const glyphs = textSprites(text, levelFont.font, levelFont.pxPerUnit, kerning);
    for (let i = 0; i < glyphs.length; i++) {
      const glyph = glyphs[i];
      const centre = apply(matrix, glyph.cx, glyph.cy);
      out.push({
        node: current,
        part: PART_MAIN,
        // Glyphs of one string keep their order, so a later letter never draws
        // behind an earlier one where they overlap.
        intra: rank++,
        xa: matrix.a * glyph.hw,
        xb: matrix.b * glyph.hw,
        xc: matrix.c * glyph.hh,
        xd: matrix.d * glyph.hh,
        px: centre.x,
        py: centre.y,
        u0: glyph.u0,
        v0: glyph.v0,
        du: glyph.du,
        dv: glyph.dv,
        r: final.r,
        g: final.g,
        b: final.b,
        a: Math.min(1, Math.max(0, channelOpacityMod(channel.a) * alpha)),
        own: Math.min(1, Math.max(0, alpha)),
        sheet: levelFont.unit,
        rotated: 0,
        additive: record.bl === 1 || blendsNow(blendChannel) ? 1 : 0,
        ownAdditive: record.bl === 1 ? 1 : 0,
        matrix,
        anim: null,
        animAbout: null,
        book: null,
        spin: null,
        object: object.index,
        channel: channelId,
        mainChannel,
        blendChannel,
        shift,
        main: colourSlot === "D" ? 0 : 1,
        pulseMain: colourSlot === "D" || isColourObject(object, record) ? 0 : 1,
        glow: 0,
        black: tone.black ? 1 : 0,
      });
    }
  }

  /**
   * The sprites kept for an Item Counter's letters. Each is baked as the box
   * the whole label can reach, which is what it is culled by; DrawList.
   * writeLabel gives it its letter.
   */
  function pushLabel(levelFont: LevelFont, alpha: number, matrix: Affine): void {
    const tone = toneOf("B", false);
    const channelId = tone.channelId;
    const blendChannel = blendOf(PART_MAIN);
    const channel = colors.get(channelId);
    const final = bakedRgb(tone);
    const align = Math.trunc(Number(object.props[391] ?? 0)) || 0;
    const kerning = Math.trunc(Number(object.props[488] ?? 0)) || 0;
    const reach = labelReach(levelFont.font, levelFont.pxPerUnit, kerning);
    const centre = apply(matrix, 0, 0);
    for (let slot = 0; slot < LABEL_GLYPHS; slot++) {
      out.push({
        node: current,
        part: PART_MAIN,
        intra: rank++,
        xa: matrix.a * reach.hw,
        xb: matrix.b * reach.hw,
        xc: matrix.c * reach.hh,
        xd: matrix.d * reach.hh,
        px: centre.x,
        py: centre.y,
        u0: 0,
        v0: 0,
        du: 0,
        dv: 0,
        r: final.r,
        g: final.g,
        b: final.b,
        a: Math.min(1, Math.max(0, channelOpacityMod(channel.a) * alpha)),
        own: Math.min(1, Math.max(0, alpha)),
        sheet: levelFont.unit,
        rotated: 0,
        additive: record.bl === 1 || blendsNow(blendChannel) ? 1 : 0,
        ownAdditive: record.bl === 1 ? 1 : 0,
        matrix,
        anim: null,
        animAbout: null,
        book: null,
        spin: null,
        object: object.index,
        channel: channelId,
        mainChannel,
        blendChannel,
        shift: tone.shift,
        main: 1,
        pulseMain: isColourObject(object, record) ? 0 : 1,
        glow: 0,
        black: 0,
        label: { slot, matrix, align, kerning },
      });
    }
  }

  /**
   * One limb of a skeletal entity: a sprite whose transform and frame both come
   * from the animation, baked for every frame of the clip so playing it is the
   * same copy a sprite animation is.
   */
  function pushSkeletonSlot(
    slot: SkeletonSlot,
    interval: number,
    frames: number,
    colourSlot: "B" | "D" | "K",
    alpha: number,
    parent: Affine,
    part: number,
    beastGlow = false,
  ): void {
    const data = new Float32Array(frames * 10);
    const sheet = new Uint8Array(frames);
    const rotated = new Uint8Array(frames);
    const frameAlpha = new Float32Array(frames);
    const pose = new Float32Array(frames * 9);
    let resting = -1;
    for (let k = 0; k < frames; k++) {
      const piece = slot.frames[k];
      if (!piece) continue;
      const found = atlas.frame(piece.tex);
      if (!found) {
        stats.missingFrames++;
        continue;
      }
      const matrix = compose(parent, affine(piece.x, piece.y, piece.rot, piece.sx, piece.sy));
      const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
      const centre = apply(matrix, quad.cx, quad.cy);
      const at = k * 10;
      data[at] = matrix.a * quad.hw;
      data[at + 1] = matrix.b * quad.hw;
      data[at + 2] = matrix.c * quad.hh;
      data[at + 3] = matrix.d * quad.hh;
      data[at + 4] = centre.x;
      data[at + 5] = centre.y;
      data[at + 6] = quad.u0;
      data[at + 7] = quad.v0;
      data[at + 8] = quad.du;
      data[at + 9] = quad.dv;
      sheet[k] = found.atlasIndex;
      rotated[k] = quad.rotated ? 1 : 0;
      frameAlpha[k] = 1;
      pose.set([piece.x, piece.y, piece.rot, piece.sx, piece.sy, quad.hw, quad.hh, quad.cx, quad.cy], k * 9);
      if (resting < 0) resting = k;
    }
    if (resting < 0) return;
    const book: Flipbook = { interval, frames, data, sheet, rotated, alpha: frameAlpha, limb: { parent, pose } };
    // The instance the sort and the cull see is the first frame the limb is in;
    // the gather replaces it before either reads the geometry.
    const at = resting * 10;
    // A beast's glow is a sprite of its own, not one of a batch: it never
    // adds, and its colour is the background's, lightened, whatever its
    // object's is; its opacity is the object's own sprite's.
    // [gdp PlayLayer::updateVisibility :95835-95838, :95989-95990;
    //  AnimatedGameObject::updateChildSpriteColor :307106-307128; setOpacity
    //  :301992-302008]
    const tone = toneOf(colourSlot, false);
    const channelId = tone.channelId;
    const blendChannel = beastGlow ? BLEND_NEVER : blendOf(part);
    const channel = colors.get(channelId);
    const shift = tone.shift;
    const final = beastGlow ? applyHsv(colors.get(CHANNEL.BG), BEAST_GLOW_TINT) : bakedRgb(tone);
    const adds = !beastGlow && (record.bl === 1 || blendsNow(blendChannel));
    out.push({
      node: current,
      part,
      intra: rank++,
      xa: data[at],
      xb: data[at + 1],
      xc: data[at + 2],
      xd: data[at + 3],
      px: data[at + 4],
      py: data[at + 5],
      u0: data[at + 6],
      v0: data[at + 7],
      du: data[at + 8],
      dv: data[at + 9],
      r: final.r,
      g: final.g,
      b: final.b,
      a: Math.min(1, Math.max(0, channelOpacityMod(channel.a) * alpha)),
      own: Math.min(1, Math.max(0, alpha)),
      sheet: sheet[resting],
      rotated: rotated[resting],
      additive: adds ? 1 : 0,
      ownAdditive: !beastGlow && record.bl === 1 ? 1 : 0,
      matrix: parent,
      anim: null,
      animAbout: null,
      book,
      spin: null,
      object: object.index,
      channel: channelId,
      mainChannel,
      blendChannel,
      shift,
      main: colourSlot === "D" ? 0 : 1,
      pulseMain: colourSlot === "D" || isColourObject(object, record) ? 0 : 1,
      glow: beastGlow ? GLOW_BEAST : 0,
      black: beastGlow ? 0 : tone.black ? 1 : 0,
    });
  }

  /**
   * A sprite and what hangs on it, in the order a batch draws them: the
   * children with a negative z (lowest first), then the sprite (`self`), then
   * the rest; children with the same z in the order they were added. The
   * colour sprite and everything on it are the colour sprite's part, and it
   * sits at the z its object hangs it at (placeZ).
   * [cocos2d CCSpriteBatchNode::updateAtlasIndex; CCNode::sortAllChildren]
   */
  function tree(children: ChildRecord[], parent: Affine, alpha: number, part: number, self: () => void): void {
    const sorted = children.length > 1 ? [...children].sort((a, b) => placeZ(a) - placeZ(b)) : children;
    for (const c of sorted) if (placeZ(c) < 0) child(c, parent, alpha, part);
    self();
    for (const c of sorted) if (placeZ(c) >= 0) child(c, parent, alpha, part);
  }

  function child(c: ChildRecord, parent: Affine, alpha: number, part: number): void {
    // A guide icon's own rotation is minus its object's, so it stands
    // upright; the gather keeps it so as the object turns (uprightGuide).
    // [gdp GJBaseGameLayer::updateGuideArt :433113-433130]
    const guide = guideKind(record.k, object.id, c.f);
    const local = compose(parent, affine(c.dx, c.dy, guide !== GUIDE_NONE ? -object.rotation : (c.rot ?? 0), c.sx ?? 1, c.sy ?? 1));
    const anchor: ChildAnchor | null =
      c.ax || c.ay || c.fx || c.fy ? { ax: c.ax ?? 0, ay: c.ay ?? 0, fx: c.fx ? -1 : 1, fy: c.fy ? -1 : 1 } : null;
    const childAlpha = alpha * (c.a ?? 1);
    const slot = slotOf(record, c.ct);
    const own = part === PART_MAIN && c === colourSprite ? PART_COLOUR : part;
    // A don't-draw sprite still carries its children. [ChildRecord.dd]
    tree(c.ch ?? [], local, childAlpha, own, () => {
      if (c.dd) return;
      guideNow = guide;
      // A checkpoint object's lit sprite, or one of its unlit pieces.
      // [gdp CheckpointGameObject::updateCheckpointSpriteVisibility
      //  :312136-312150]
      litNow = c.lit === 1 ? 1 : c.lit === 0 ? 2 : 0;
      push(c.f, slot, childAlpha, c.bl === 1, local, own, framesOf(c.f, slot === "D"), anchor, false, c.cut);
      guideNow = GUIDE_NONE;
      litNow = 0;
    });
    if (glows && c.g) push(c.g, slot, childAlpha, true, local, PART_GLOW, null, anchor, true);
  }
}
