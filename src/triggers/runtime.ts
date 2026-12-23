// The trigger engine: what fires, in what order, and what it changes.
//
// Three separate things live here because the game keeps them in one place too,
// and because they have to agree tick for tick:
//
//   * scheduling — which triggers the player has passed or touched, the spawn
//     queue and its delays, and the toggles that decide whether a group exists
//     at all;
//   * group state — the transform a moving group carries, which the collision
//     geometry and the draw list both read;
//   * effects — colours, pulses, the camera, and the visual flags the renderer
//     acts on.
//
// Everything a trigger can change is either in a typed array here or in the
// ColorTable, and both are captured whole by `capture()`. That is what keeps
// the autoplayer's snapshot/restore honest: a trigger that moves a block into
// the player's path has to fail the bot, and it can only do that if restoring a
// branch puts the block back.
//
// Rule citations point into data/ref/trigger-semantics.md, which in turn cites
// line numbers in the 2.206 decompile.

import type { HsvShift, Level, LevelHeader, LevelObject } from "../level/types";
import { K_SLOPE, K_SOLID, type ObjectSet } from "../physics/collision";
import { obbsTouch } from "../physics/geometry";
import { GAME_OBJECT_TYPES, GOT } from "../physics/gameObjectTypes";
import { COLLISION_SECTION_SCALE, GAME_GROUND_Y, maxGameplayYFor, usesYSections } from "../physics/constants";
import { OBJECT_KEY, clampGroupId, objectFlag, parseHsv } from "../level/decode";
import {
  GAMEPLAY_OFFSET_X,
  LEVEL_END_MARGIN,
  LEVEL_START_LEFT,
  LEVEL_TOP_MARGIN,
  levelEndStop,
  newStaticCameraAxis,
  VIEW_FLOOR,
  VIEW_UNITS_HIGH,
  type StaticCameraAxis,
} from "../render/camera";
import { CHANNEL, ColorTable, type ColorSnapshot, type PulseAction, type Rgb } from "../render/colors";
import { animateSwitchesClip, animationForID } from "../render/anim";
import { groundArtId } from "../assets/scenery";
import { wrapDegrees } from "../engine/math";
import { ENTER, ENTER_TRIGGER_IDS, enterCode } from "../render/enterEffects";
import { type Command, commandProgress, newCommand, stepCommand } from "./commands";
import { Lcg } from "./rng";
import {
  applyShaderTrigger,
  carriedShaderState,
  cloneShaderState,
  createShaderState,
  effectiveZOrder,
  SHADER_TRIGGER_IDS,
  stepShaderState,
  type ShaderState,
} from "./shaderState";
import { type CameraTween, cameraTweenDone, stepCameraTween } from "./easing";
import {
  AREA_EDITABLE,
  AREA_FIELDS,
  AREA_UNSET,
  areaEase,
  areaRandom,
  areaRate,
  areaValue,
  type AreaRandom,
  variance,
} from "./area";
import {
  AdvancedFollowSystem,
  cloneAdvFollow,
  closestDirectionMod,
  type AdvFollowHost,
  type AdvFollowSnapshot,
} from "./advancedFollow";
import {
  applyPersistentTrigger,
  transferPersistent,
  persistentSpecOf,
  type PersistentCarry,
} from "./persistent";
import { uiKeysOf, uiOffsetFromCentre, uiOffsetFromCentreInto, type UiAnchor } from "./uiLayout";
import { flag, hsvOf, idList, int, isSettingsObject, isSpawnableTrigger, isStoppableTrigger, num, type TargetGroup, type TriggerIndex, type TriggerSpec } from "./spec";
import { CowRows, type CowRowsSnapshot } from "./cowRows";
import {
  buildKeyframePath,
  KEYFRAME_OBJECT_ID,
  KEYFRAME_TRIGGER_ID,
  keyframeAnimId,
  keyframeMods,
  keyframePose,
  type KeyframePose,
  readKeyframe,
} from "./keyframes";

/** 1x scroll speed, which is what an ordered spawn staggers by. [gdp :421771] */
export const SPAWN_SPEED = 311.580109;
/** The same speed as the float a platformer's pass-by point moves at. [gdp LevelTools::posForTimeInternal :122165-122166, 122342] */
const PLATFORMER_TRIGGER_SPEED = Math.fround(SPAWN_SPEED);

/** How an End trigger ends the level: see TriggerRuntime.activateEndTrigger. */
export interface LevelEnd {
  /** Where the players are flown, in the port's frame. */
  x: number;
  y: number;
  /** Key 487: levelComplete at once rather than after the one-second flight. */
  instant: boolean;
  /** Not key 460: the ghost trail and the end circles play. */
  effects: boolean;
  /** Not key 461: the end sound (endStart_02.ogg) plays. [gdp PlayLayer::showCompleteEffect :88846-88870] */
  sound: boolean;
}
/** A spawn chain may not re-enter the same group inside one tick. [gdp :443163-443230] */
const MAX_SPAWN_DEPTH = 32;
/**
 * Item, timer and counter ids run 0..9999; anything outside is clamped onto
 * the nearest end before it is read or written.
 * [gdp GJEffectManager::countForItem :474905-474925, updateCountForItem
 *  :487384-487397, addCountToItem :487546-487563, timeForItem :477546-477560]
 */
const MAX_ITEM_ID = 9999;
/** A timer holds at most this much either way. [gdp GJEffectManager::updateTimer :486873-486895] */
const MAX_TIMER_VALUE = 9999999;
/**
 * The player's y is kept for the last two seconds, one slot every hundredth,
 * for a Follow Player Y trigger's delay. [gdp PlayerObject::updateSpecial
 * :142088-142110, getOldPosition :142151-142165]
 */
const Y_HISTORY_SLOTS = 200;
const Y_HISTORY_STEP = 0.01;

/**
 * What a Rotate Gameplay trigger (id 2900) asks of the players.
 *
 * The editor does not let anyone type keys 166 and 167. It works them out from
 * how the trigger itself is turned and flipped, so a level only ever carries
 * the eight combinations that make sense: `orientation` 2 is upright, 1 is
 * upright with gravity flipped, 3 is a quarter turn and 4 a quarter turn with
 * gravity flipped; `direction` 4 is right, 3 left, 1 up and 2 down, and only
 * left and down reverse the player.
 * [gdp RotateGameplayGameObject::customObjectSetup :301401-301468 for the keys,
 *  GJBaseGameLayer::rotateGameplay :442808-442862 for how they are used,
 *  RotateGameplayGameObject::updateGameplayRotation :313495-313546 for 166/167]
 */
export interface GameplayRotation {
  /** Key 166. */
  orientation: number;
  /** Key 167. */
  direction: number;
  /** Key 169: replace the velocity the turn hands over. */
  editVelocity: boolean;
  /** Keys 582 and 583: the two components, as values or as multipliers. */
  velocityX: number;
  velocityY: number;
  /** Key 584: `velocityX/Y` are the values rather than multipliers. */
  overrideVelocity: boolean;
  /** Key 172: switch the channel and leave the players alone. */
  channelOnly: boolean;
  /**
   * Key 585, "Dont Slide": a turn that hands the velocity over takes the
   * accelerating flag straight back, so a flying player is held to its caps
   * again from the next tick. [PlayerObject::rotateGameplay :152534-152535]
   */
  dontSlide: boolean;
}

function gameplayRotationOf(spec: TriggerSpec): GameplayRotation {
  return {
    orientation: int(spec, 166),
    direction: int(spec, 167),
    editVelocity: flag(spec, 169),
    velocityX: num(spec, 582),
    velocityY: num(spec, 583),
    overrideVelocity: flag(spec, 584),
    channelOnly: flag(spec, 172),
    dontSlide: flag(spec, 585),
  };
}

/**
 * The channel a colour trigger changes when key 23 does not name one above 1.
 * Every object starts aimed at channel 1, so a Color Trigger (899) without
 * key 23 recolours channel 1; the older ids are given theirs as they are made.
 * The 1.x Line trigger (104) is made as a 915.
 * [GameObject::GameObject :165584 (+880 = 1); EffectGameObject::customSetup
 *  :302332-302449 (29, 30, 105, 744, 900 → 1009, 915 → 1002); key 23 read
 *  only above 1, customObjectSetup :299793-299800; objectFromVector
 *  :183928-183930 (104 made as 915)]
 */
const COLOR_TRIGGER_CHANNEL: Record<number, number> = {
  29: CHANNEL.BG,
  30: CHANNEL.GROUND,
  104: CHANNEL.LINE,
  105: CHANNEL.OBJECT,
  744: CHANNEL.THREE_D,
  899: 1,
  900: CHANNEL.GROUND_2,
  915: CHANNEL.LINE,
};
/**
 * The 1.x channel triggers, made as 899s and pointed at their channel after
 * key 23 has been read, so key 23 does nothing on them.
 * [objectFromVector :183934-183945 (made as 899), :184244-184275 (+880)]
 */
const FIXED_COLOR_CHANNEL: Record<number, number> = { 221: 1, 717: 2, 718: 3, 743: 4 };
/**
 * These four never blend and never fade their opacity: customObjectSetup
 * clears both after reading keys 17, 35 and 36.
 * [EffectGameObject::customObjectSetup :299835-299847]
 */
const OPAQUE_LEGACY = new Set([29, 30, 105, 900]);

const COLOR_TRIGGERS = new Set([29, 30, 104, 105, 221, 717, 718, 743, 744, 899, 900, 915]);

/** Whether an id is one of the colour triggers. */
export function isColorTrigger(id: number): boolean {
  return COLOR_TRIGGERS.has(id);
}

/** The channel a colour trigger recolours, from its id and key 23; 0 for none. */
export function colorTriggerChannel(id: number, key23: number): number {
  return FIXED_COLOR_CHANNEL[id] ?? (key23 > 1 ? key23 : (COLOR_TRIGGER_CHANNEL[id] ?? 0));
}

/**
 * Whether a colour trigger leaves its channel blending, from its id and key
 * 17. A 1.x Line trigger is additive whatever key 17 says; the four opaque
 * ones never are. [gdp objectFromVector :184267-184270, after key 17 at
 *  :299786-299789; EffectGameObject::customObjectSetup :299835-299847]
 */
export function colorTriggerBlends(id: number, key17: number): boolean {
  return OPAQUE_LEGACY.has(id) ? false : id === 104 || key17 !== 0;
}

/** Six floats of affine per group: a, b, c, d, tx, ty. */
const M = 6;
/** groupM keeps 64 groups a chunk, followDy and advMotion 1024 objects (see CowRows). */
const GROUP_CHUNK_SHIFT = 6;
/** A row of listM: the affine, then 1 once the list is kept (see TriggerRuntime.listM). */
const LIST_ROW = 7;
const LIST_CHUNK_SHIFT = 6;
const OBJECT_CHUNK_SHIFT = 10;
/** The typed arrays `own` copies on write, one bit each. */
const OWN_SPIN = 1;
const OWN_SCALE = 2;
const OWN_POSE = 4;
const OWN_ALPHA = 8;
const OWN_ENABLED = 16;
const OWN_FIRED = 32;
const OWN_TOUCHING = 64;
const OWN_CARRY = 256;
const OWN_ALL = 511;
/** composeBatched's memo: the nine numbers of a composition, then whether any group had moved. */
const COMPOSE_SLOT = 10;
/** composeBatched's id for an object in no group. */
const NO_GROUPS_SIG = -2;
/** groupPose's memo: the turn and the two scale factors. */
const POSE_SLOT = 3;
/** A trigger has no art and no hitbox; the game treats it as one grid square. */
/** The collision block object, and its half-size before the object's own scale. */
const COLLISION_BLOCK_ID = 1816;
/** The State Block: see TriggerRuntime.touchStateBlocks. */
const STATE_BLOCK_ID = 3640;
const COLLISION_BLOCK_HALF = 15;

/**
 * The block ids of the two hidden blocks that follow the players, and the
 * highest id the table of touching pairs takes.
 * [gdp GJBaseGameLayer::createPlayerCollisionBlock :421560-421569;
 *  GJEffectManager::objectsCollided :482467]
 */
const PLAYER_BLOCK_1 = 10000;
const PLAYER_BLOCK_2 = 10001;
const MAX_BLOCK_ID = 10001;

/**
 * One question a Collision trigger asks: two block ids, the larger first as
 * the game keys them. A player is its own block's id.
 * [gdp GJEffectManager::objectsCollided :482469-482476]
 */
interface CollisionPair {
  hi: number;
  lo: number;
}

/**
 * A Collision trigger that has been activated: what it does when its pair
 * starts or stops touching. [gdp GJEffectManager::registerCollisionTrigger
 *  :485517-485588 (CollisionTriggerAction)]
 */
interface CollisionReg {
  /** Index into the pair list, or -1 for a pair that can never touch. */
  pair: number;
  /** Key 51, already read through the remap in force when it was activated. */
  group: number;
  /** Key 56. */
  activate: boolean;
  /** Key 93: answers the pair parting rather than meeting. */
  onExit: boolean;
  /** The trigger itself, for the spawn guard and for Stop. */
  spawner: number;
  /** The trigger's control id, for Stop with key 535. */
  controlId: number;
  /** Paused by a Stop trigger. */
  paused: boolean;
  /** The remap chain in force when it was activated, as flat pairs. */
  remap: readonly number[];
}

/**
 * A spawn remap: group ids a spawned trigger should read as something else.
 *
 * This is what makes one copy of a mechanism serve a dozen places in a level.
 * A Spawn trigger can carry a list of (original, replacement) pairs, and every
 * trigger it fires reads its group ids through them — so the same five triggers
 * can drive group 100 in one section and group 200 in the next without being
 * duplicated. Chains compose: a remapped Spawn trigger merges its own pairs
 * over the ones it inherited, and the newer pair wins.
 * [gdp SpawnTriggerGameObject::updateRemapKeys :325395-325520, applied in
 *  GJBaseGameLayer::spawnObject :456065-456085; key 442 is a flat list of pairs
 *  — Geode 2.2074 bindings, gd::vector<ChanceObject> m_remapObjects]
 */
export type Remap = ReadonlyMap<number, number> | null;

/** Reads key 442's flat `a.b.c.d` list as the pairs (a→b), (c→d). */
export function ownRemap(spec: TriggerSpec): Remap {
  const flat = idList(spec, 442);
  if (flat.length < 2) return null;
  const out = new Map<number, number>();
  // A later pair for the same original wins, which is the game's own rule.
  for (let i = 0; i + 1 < flat.length; i += 2) out.set(flat[i], flat[i + 1]);
  return out.size > 0 ? out : null;
}

/** `own` layered over `inherited`, with `own` winning where they disagree. */
export function mergeRemap(inherited: Remap, own: Remap): Remap {
  if (!own) return inherited;
  if (!inherited) return own;
  const out = new Map(inherited);
  for (const [from, to] of own) out.set(from, to);
  return out;
}

/** A chain as flat pairs, which is what a queued spawn stores and a snapshot copies. */
function flatten(remap: Remap): readonly number[] {
  if (!remap) return [];
  const out: number[] = [];
  for (const [from, to] of remap) out.push(from, to);
  return out;
}

function unflatten(flat: readonly number[]): Remap {
  if (flat.length < 2) return null;
  const out = new Map<number, number>();
  for (let i = 0; i + 1 < flat.length; i += 2) out.set(flat[i], flat[i + 1]);
  return out;
}

/** How far apart a Sequence trigger's per-remap step counters sit in `items`. */
const SEQUENCE_KEY_SPAN = 0x400000;

/**
 * Under this key, which is no group id, a chain names the Spawn trigger it
 * started at (its object index + 1): the first one with pairs of its own
 * that was handed no chain, or that reset the chain (key 581). GD ends the
 * chain with that trigger's id, and a Sequence trigger with key 505 keeps a
 * step for each.
 * [gdp SpawnTriggerGameObject::updateRemapKeys :325395-325600 (its own table
 *  first, then the chain it was handed :325520-325565; -(+772) at the end
 *  when it was handed none or resets :325567-325590); read by
 *  SequenceTriggerGameObject::triggerObject :315998-316006]
 */
const REMAP_ROOT = 0.5;

/**
 * A Sequence trigger's key 435 as (group, count) pairs, flat. Each part is
 * read as a whole number, 0 when it is not one, so a bad part does not shift
 * the pairs, and a group with no count has count 0.
 * [gdp SequenceTriggerGameObject::customObjectSetup :314405-314412]
 */
function sequenceEntries(raw: string | undefined): number[] {
  if (!raw) return [];
  const out: number[] = [];
  for (const part of raw.split(".")) out.push(parseInt(part, 10) | 0);
  if (out.length % 2 === 1) out.push(0);
  return out;
}

/**
 * Where `stateTouch` keeps the step a State Block was last powered on. Its
 * other keys are 0 or more: an object index times 4, plus 0 to 2 for who
 * touched it, or plus 3 for a State Block without key 87 that has been
 * activated.
 */
function statePowerKey(index: number): number {
  return -index - 1;
}

/** A small stable number for a chain, so the spawn guard can tell two apart. */
function remapKey(remap: Remap): number {
  if (!remap) return 0;
  let h = 0x811c9dc5;
  for (const [from, to] of remap) {
    h = Math.imul(h ^ from, 0x01000193);
    h = Math.imul(h ^ to, 0x01000193);
  }
  return h >>> 0;
}

export interface TriggerEvent {
  tick: number;
  kind: "sfx" | "sfxEdit" | "sfxStop" | "song" | "songEdit" | "shader" | "ui" | "particle";
  id: number;
  /**
   * An audio trigger's object index: the sound reads its settings from the
   * level object, as the game reads them from the trigger it was handed.
   * [gdp EffectGameObject::triggerObject :314935-314937, 314972-314996]
   */
  object?: number;
  /**
   * The music clock (+800) when an audio trigger fired, which a checkpoint
   * keeps with the rest. [gdp activatedAudioTrigger :448038-448043]
   */
  at?: number;
  /**
   * A Spawn Particle trigger's particle group and the object its key 71 group
   * places them at (-1 for none), both read through the remap it ran with.
   */
  group?: number;
  anchor?: number;
}

/** The trigger events that are sound: Song, Edit Song, SFX and Edit SFX, and an SFX trigger stopped by a Stop trigger. */
export const AUDIO_EVENT_KINDS: ReadonlySet<TriggerEvent["kind"]> = new Set(["song", "songEdit", "sfx", "sfxEdit", "sfxStop"]);

/** What the renderer needs that is not a colour or a transform. */
export interface VisualState {
  /** Background and ground art indices, which a Change Background trigger swaps. */
  background: number;
  ground: number;
  middleground: number;
  /**
   * Whether the ground shown was last put there by a Change Ground trigger
   * rather than by the level's start or a checkpoint: a trigger's ground is
   * made with the thin first line, the others with the header's.
   * [gdp GJBaseGameLayer::asyncGLoaded :418864-418868 (createGroundLayer(id,
   *  0)); syncBGTextures :430724-430726 (the header's line, only when the
   *  ground differs)]
   */
  groundSwapped: boolean;
  /** Camera shake, in units; the renderer offsets by a wobble of this size. */
  shakeStrength: number;
  shakeInterval: number;
  shakeRemaining: number;
  /**
   * The Ghost Trail on player 1, which the Enable and Disable Ghost Trail
   * triggers (32 and 33) start and stop: copies of the icon fading behind
   * the player (render/ghostTrail.ts), not a streak. Player 2's is
   * `ghostTrail2`, set only while a dual is on — a trail turned on before
   * the dual starts gives player 2 none. [gdp trigger dispatch
   *  :315129-315140 → PlayLayer::toggleGhostEffect :92269-92276]
   */
  ghostTrail: boolean;
  /** Player 2's Ghost Trail; only written while a dual is on. */
  ghostTrail2: boolean;
  /**
   * Each player's own hidden flag (+1483). Hide/Show Player (1612/1613) and
   * the Options trigger's keys 162/163 write the same flag; player 2's is
   * only written while a dual is on, and a dual starting copies player 1's.
   * [gdp GJBaseGameLayer::togglePlayerVisibility :429684-429699, :429715-429719;
   *  PlayerObject::toggleVisibility :148214-148219; spawnFromPlayer
   *  :153371-153374; resetObject :153614]
   */
  hidden1: boolean;
  hidden2: boolean;
  /**
   * BG Effect Off/On (1819/1818): stops the level's glitter while it is set
   * (+12029). The players' own dust and exhaust are not its to hide.
   * [gdp PlayLayer::toggleBGEffectVisibility :92292-92303]
   */
  bgEffectHidden: boolean;
  /**
   * Whether the level's glitter is wanted (+12028): on when a player is put
   * in a flying mode, off at a mode portal of any other kind and at every
   * reset. It shows while this is set and bgEffectHidden is not
   * (render/glitter.ts). The sim writes it (Sim.setGlitter).
   * [gdp PlayLayer::toggleGlitter :87773-87788; GJBaseGameLayer::
   *  switchToFlyMode :420245; playerWillSwitchMode :462532-462533;
   *  PlayLayer::resetLevel :105838]
   */
  glitter: boolean;
  /**
   * The screen effects: one value per parameter, eased by the shader
   * triggers, and the draw layers they reach.
   */
  shader: ShaderState;
  /** The Gradient triggers' layers, by key 209, oldest first (render/gradients.ts draws them). */
  gradients: GradientState[];
  /** What the Options trigger has switched on or off. */
  options: LevelOptions;
  /**
   * How many Animate triggers have reached each object that waits for one
   * (key 123), by object index. Replaced, never changed in place, so a
   * snapshot can share it. The particle field starts an emitter again when
   * its count goes up.
   */
  animations: ReadonlyMap<number, number>;
  /**
   * The level time each of those objects' animation started from frame 1
   * after the last Animate trigger to reach it: the first step that ended
   * with the object active (TriggerRuntime.objectActive), NaN while it waits
   * for that. Replaced like `animations`. [EnhancedGameObject::triggerAnimation
   *  :620430-620445 (+1164 cleared); updateSyncedAnimation sets it to minus
   *  the level time on its next call :620687-620690, which only
   *  PlayLayer::updateVisibility makes, for an active object :95979-95983]
   */
  animationStarts: ReadonlyMap<number, number>;
  /**
   * The latest Animate trigger's key 76 (animation id) for each beast it
   * reached, with a generation that bumps each fire so the renderer can
   * switch the clip once. Replaced like `animations`. [playAnimationCommand
   *  :422977-423004 → AnimatedGameObject::playAnimation :307645-307681]
   */
  skeletonAnims: ReadonlyMap<number, { id: number; gen: number }>;
  /**
   * The enter effect in force on each of the 101 enter channels, coming in and
   * going out, as render/enterEffects.ts ENTER codes. Replaced, never changed
   * in place. [GJBaseGameLayer::updateActiveEnterEffect :467525-467625]
   */
  enter: EnterTables;
  /**
   * Custom enter instances (3017-3021) per enter channel, coming in and going
   * out. Replaced like `enter`. [gdp addCustomEnterEffect :467370-467508]
   */
  customEnterIn: ReadonlyMap<number, readonly CustomEnterEffect[]>;
  customEnterOut: ReadonlyMap<number, readonly CustomEnterEffect[]>;
}

/** The two enter-effect tables, by enter channel 0-100. */
export interface EnterTables {
  readonly in: Uint8Array;
  readonly out: Uint8Array;
}

/** Every channel on the default, the fade: what resetActiveEnterEffects leaves. [:448610-448625] */
function defaultEnterTables(): EnterTables {
  return { in: new Uint8Array(101).fill(ENTER.fade), out: new Uint8Array(101).fill(ENTER.fade) };
}

/**
 * The switches the Options trigger flips. Each is a tri-state in the game — on,
 * off, or "leave whatever it was" — which the level writes as 1, -1 or nothing
 * at all, so these are booleans with a separate "never touched" default rather
 * than plain flags.
 * [gdp GameOptionsTrigger's property list, cross-checked against
 *  flowvix's gd-info-explorer and the Geode 2.2074 bindings; the two agree on
 *  all fourteen keys]
 */
export interface LevelOptions {
  streakAdditive: boolean;
  unlinkDualGravity: boolean;
  hideGround: boolean;
  hideMiddleground: boolean;
  disableControlsPlayer1: boolean;
  disableControlsPlayer2: boolean;
  hideAttempts: boolean;
  /** Seconds; only meaningful when the level said to edit it. */
  respawnTime: number;
  editRespawnTime: boolean;
  audioOnDeath: boolean;
  noDeathSfx: boolean;
  /**
   * Both players' +2072 (see PlayerWorld.boostSlide): !kA45 at the start,
   * then key 593. A checkpoint keeps it, as the snapshot keeps this.
   */
  boostSlide: boolean;
}

function defaultOptions(header: LevelHeader): LevelOptions {
  return {
    // The layer's streak blend flag, which every reset sets back to additive;
    // key 159 = -1 makes it normal. The streaks follow it only when it
    // changes, which render/scene.ts tracks. [gdp resetLevelVariables
    //  :463029 → togglePlayerStreakBlend(1) :429735-429746;
    //  processOptionsTrigger :429820-429822]
    streakAdditive: true,
    unlinkDualGravity: false,
    hideGround: false,
    hideMiddleground: false,
    disableControlsPlayer1: false,
    disableControlsPlayer2: false,
    hideAttempts: false,
    respawnTime: 1,
    editRespawnTime: false,
    // The game's +1038 starts at zero: a death stops the sound unless a level
    // asks otherwise. [gdp PlayLayer::destroyPlayer :93283-93292]
    audioOnDeath: false,
    noDeathSfx: false,
    // +2072 is !kA45 at every reset. [gdp resetPlayer :425077-425078]
    boostSlide: !header.decreaseBoostSlide,
  };
}

const NO_GROUPS: ReadonlySet<number> = new Set();
const NO_DIRTY: readonly number[] = [];

/** Level key to the option it sets. Everything here is tri-state but 574. */
const OPTION_KEYS: readonly [number, keyof LevelOptions][] = [
  [159, "streakAdditive"],
  [160, "unlinkDualGravity"],
  [161, "hideGround"],
  [195, "hideMiddleground"],
  [165, "disableControlsPlayer1"],
  [199, "disableControlsPlayer2"],
  [532, "hideAttempts"],
  [573, "editRespawnTime"],
  [575, "audioOnDeath"],
  [576, "noDeathSfx"],
  [593, "boostSlide"],
];

/**
 * One gradient layer, as the layer keeps it by its id: the Gradient trigger
 * that last set it, whose position, turn, colours and group opacity the
 * layer reads again every frame. [gdp GradientTriggerObject::customObjectSetup
 *  :300278-300349; GJBaseGameLayer::triggerGradientCommand :436326-436500;
 *  updateGradientLayers :423485-424305]
 */
export interface GradientState {
  /** Key 209, at most 999. */
  id: number;
  /** The trigger object that set it. */
  object: number;
  /** Key 202: the draw layer, numbered as the shader range is (1 BG to 15 Max), at least 1. */
  layer: number;
  /**
   * Key 25 as getObjectZOrder reads it: with the layer's max z, held to ±5,
   * it is where the gradient sits among the object layer's children.
   * [gdp triggerGradientCommand :436467-436474]
   */
  zOrder: number;
  /** Key 174: 0 normal, 1 additive, 2 the multiplying one, 3 the inverting one. */
  blend: number;
  /** Key 207: the four groups are the quad's corners rather than its sides. */
  vertexMode: boolean;
  /**
   * Keys 203 to 206. As sides: the top's y, the bottom's y, the left's x and
   * the right's x, each from its group's main object; as corners: the bottom
   * left, bottom right, top left and top right. 0 for none.
   */
  groups: readonly [number, number, number, number];
  /** Keys 21 and 22: the channels the start and the end of the gradient take. */
  start: number;
  end: number;
}

export interface TriggerOptions {
  /** Colours, pulses, the shake and shaders; the camera always runs. The autoplayer turns them off. */
  visuals?: boolean;
  /** The attempt's random seed. The game stores this in its replay strings too. */
  seed?: number;
  player1?: Rgb;
  player2?: Rgb;
  /** The attempt number an Item Compare on attempts reads; 1 is the first. */
  attempt?: number;
  /** kA40 "Enable 2.2 Changes", including where the game forces it on: Dash and its own platformer levels. */
  changes22?: boolean;
  /**
   * The previous attempt's screen effects, for a restart from the start. The
   * game resets the one layer it has rather than making a new one, and the
   * values the reset leaves alone carry into the next attempt; they are
   * copied, then reset, as resetShaderState says.
   * [gdp resetLevelVariables :462991-462996 → ShaderLayer::resetAllShaders]
   */
  shader?: ShaderState;
  /**
   * The level's top (maxGameplayYFor), when the caller has already worked it
   * out: the sim has, for its own out-of-bounds test, which reads the same
   * value. [gdp updateMaxGameplayY :430608-430651]
   */
  levelTop?: number;
  /**
   * The run starts from a start position, or from a debug jump, which stands
   * in for one: then the view has no left stop at x 15 unless the level asks
   * for it with kA23. [gdp updateCamera :449613-449619; +10956 set by
   * PlayLayer::addObject :90313-90314]
   */
  fromStartPosition?: boolean;
  /**
   * Persistent item/timer values from the previous attempt of this visit.
   * [gdp GJEffectManager::transferPersistentItems]
   */
  persistent?: PersistentCarry;
  /**
   * Whether the previous attempt of this visit left the middleground hidden
   * (keepMiddleground).
   */
  middleground?: MiddlegroundCarry;
  /**
   * Whether the previous attempt of this visit left the attempt label hidden
   * (keepHideAttempts).
   */
  hideAttempts?: boolean;
  /** The checkpoint objects the previous attempt of this visit left lit (litCheckpoints). */
  litCheckpoints?: Iterable<number>;
}

/**
 * The number of the last clip command given to any beast. The draw list
 * remembers the last one it applied to each beast for as long as the level is
 * loaded, across attempts and checkpoints, so a number is never used twice:
 * it is in no snapshot and no reset starts it again.
 */
let skeletonGen = 0;
function nextSkeletonGen(): number {
  return ++skeletonGen;
}

/** A middleground's shown-or-hidden flag and the id it was built for (TriggerRuntime.keepMiddleground). */
export interface MiddlegroundCarry {
  hidden: boolean;
  id: number;
}

/**
 * The id the middleground layer is built with: none at 0 or under, and 3 for
 * anything past it. [gdp GJBaseGameLayer::createMiddleground :418222-418230]
 */
export function middlegroundLayerId(id: number): number {
  return id > 0 ? Math.min(id, 3) : 0;
}

interface SpawnAction {
  group: number;
  /** An ordered spawn staggers single objects, not whole groups; -1 otherwise. */
  object: number;
  /**
   * The wait in seconds, held as a float, and the clock that counts up to it
   * by the float step: it fires on the step the clock reaches the wait, and
   * what the clock ran past it is handed on as time already spent.
   * [gdp SpawnTriggerAction::step :472755-472767 (+8 the wait, +16 the
   *  clock); GJEffectManager::updateSpawnTriggers :484081]
   */
  delay: number;
  elapsed: number;
  /** Where in the chain it came from, for the re-entrancy guard. */
  spawner: number;
  /**
   * The control id of what queued it, for Stop with key 535.
   * [gdp GJEffectManager::spawnGroup :485988 and spawnObject :485895 (+32)]
   */
  controlId: number;
  /** Spawn the group's members staggered by their x rather than all at once. */
  ordered: boolean;
  /**
   * Its clock has reached the wait and it has fired; it leaves the queue at
   * the end of the walk. [gdp SpawnTriggerAction::isFinished :472784-472787]
   */
  done?: boolean;
  /** The remap chain in force when this was queued, as flat pairs. */
  remap: readonly number[];
  /** Paused by a Stop trigger: its clock holds. */
  paused?: boolean;
}

/**
 * A Count trigger (1611) that has been activated and is waiting for its item
 * to reach its number. It fires nothing when it is armed: it fires the first
 * time a change to the item reaches or crosses the number, from either side,
 * and is dropped then unless it is multi-activate.
 * [gdp GJEffectManager::runCountTrigger :487736-487880 (the listener, holding
 *  the count as it stood), updateCountForItem :487384-487525 (the test);
 *  CountTriggerGameObject::customObjectSetup :300855-300877 for the keys]
 */
interface CountListener {
  /** Key 80 as the trigger holds it; an id outside 0..9999 never matches a change. */
  item: number;
  /** Key 77. */
  target: number;
  /** The item's count the last time this listener saw it change. */
  prev: number;
  /** Key 51, already read through the remap in force when it was armed. */
  group: number;
  /** Key 56: switch the group on and spawn it, rather than switch it off. */
  activate: boolean;
  /** Key 104: stays armed after firing. */
  multi: boolean;
  /** The Count trigger itself, for the spawn guard and for Stop. */
  spawner: number;
  /** The Count trigger's control id, for Stop with key 535. */
  controlId: number;
  /** Paused by a Stop trigger: it ignores item changes until resumed. */
  paused: boolean;
  /** The remap chain in force when it was armed, as flat pairs. */
  remap: readonly number[];
}

/**
 * How a timer runs, beside its value (TimerItem): a Time trigger (3614) sets
 * it all, a Time Control (3617) only `running`. A timer an Item Edit makes
 * stands still at a speed of 1. [gdp GJEffectManager::startTimer
 *  :486742-486857; updateTimer :486903-486908]
 */
export interface TimerRun {
  /** Item +16: counting (key 471 unset, or a resume). */
  running: boolean;
  /** Key 470: what each second of game time adds. */
  speed: number;
  /** Key 473, and key 474: stop there, set to it, and spawn `group`. */
  target: number;
  stopAtTarget: boolean;
  /** Key 469: count real time through a time warp. */
  ignoreWarp: boolean;
  /** Key 51, read through the remap in force when the Time trigger fired. */
  group: number;
  spawner: number;
  /** The Time trigger's control id, for Stop with key 535. */
  controlId: number;
  /** Paused by a Stop trigger: its clock holds until resumed. */
  paused: boolean;
  remap: readonly number[];
}

/**
 * A Time Event (3615) watching a timer cross key 473 the way its speed
 * runs. `last` starts at 0, not at the timer's value, so a timer already
 * past the mark fires it on the next step. [gdp GJEffectManager::
 * runTimerTrigger :488084-488173 (+4 zeroed); updateTimers :482766-482819]
 */
interface TimerWatch {
  timer: number;
  target: number;
  group: number;
  /** Key 475: stays after firing. */
  multi: boolean;
  last: number;
  spawner: number;
  /** The trigger's control id, for Stop with key 535. [gdp TimerTriggerAction +20] */
  controlId: number;
  /** Paused by a Stop trigger: it fires nothing. [gdp updateTimers :482785] */
  paused: boolean;
  remap: readonly number[];
}

/**
 * An On Death trigger that has been activated: what a death does with its
 * group. One for each activation.
 * [gdp GJEffectManager::runDeathTrigger :487029-487068 (ToggleTriggerAction:
 *  +0 paused, +4 group, +8 activate, +12 the trigger, +16 its control id,
 *  +20 the remap)]
 */
interface DeathReg {
  group: number;
  /** Key 56: switch the group on and spawn it, or switch it off. */
  activate: boolean;
  spawner: number;
  controlId: number;
  paused: boolean;
  remap: readonly number[];
}

const IDLE_TIMER: TimerRun = {
  running: false,
  speed: 1,
  target: 0,
  stopAtTarget: false,
  ignoreWarp: false,
  group: 0,
  spawner: 0,
  controlId: 0,
  paused: false,
  remap: [],
};

/**
 * The game events the sim raises, by the game's numbers.
 * [gdp GJBaseGameLayer::gameEventToString :428543ff: 62 and 63 :428739-428744,
 *  69-74 :428760-428777]
 */
export const EVENT_USER_COIN = 62;
export const EVENT_PICKUP_ITEM = 63;
export const EVENT_JUMP_PUSH = 69;
export const EVENT_JUMP_RELEASE = 70;
export const EVENT_LEFT_PUSH = 71;
export const EVENT_LEFT_RELEASE = 72;
export const EVENT_RIGHT_PUSH = 73;
export const EVENT_RIGHT_RELEASE = 74;

/**
 * An Event trigger (3604) listening for one game event: when the game raises
 * it with the same key, the group spawns with the remap in force when the
 * trigger fired. One per event in the trigger's list, in the order they came.
 * [gdp GJBaseGameLayer::activateEventTrigger :464167-464273 (an
 *  EventTriggerInstance: the group, the trigger, the remap)]
 */
interface EventListener {
  /** The game event, one of key 430's list. */
  event: number;
  /** getEventKey of keys 447 and 525: 525 + 10000 × 447. [:428499-428502] */
  key: number;
  /** Key 51, already read through the remap in force when it was armed. */
  group: number;
  /** The Event trigger itself, for the spawn guard. */
  spawner: number;
  /** The remap chain in force when it was armed, as flat pairs. */
  remap: readonly number[];
  /** The Event trigger's control id (key 534), for Stop/Pause/Resume by id. [gdp activateEventTrigger :464250 (+8 from +1484)] */
  controlId: number;
  /** Paused by a Pause trigger: it stays armed and spawns nothing. [gdp controlEventLink :441269; gameEventTriggered :462243] */
  paused: boolean;
}

/** An armed Touch trigger (1595): see TriggerRuntime.armTouch. [gdp TouchToggleAction, 44 bytes] */
interface TouchAction {
  /** Key 51, already read through the remap in force when it was armed. */
  group: number;
  /** Key 81: follows the button while it is held. */
  hold: boolean;
  /** Key 82: 0 switches the group over, 1 on, 2 off. */
  mode: number;
  /** Key 198: 0 either player, 1 player 1, 2 player 2. */
  control: number;
  /** Key 89: answers only player 2's side. */
  dual: boolean;
  /** The Touch trigger itself, which a Stop trigger names it by and the spawn guard reads. */
  trigger: number;
  controlId: number;
  /** Paused by a Stop trigger (mode 1) until one resumes it (mode 2). */
  paused: boolean;
  /** The remap chain in force when it was armed, as flat pairs. */
  remap: readonly number[];
}

/** The two layer switches a portal or a Camera Mode trigger sets. [gdp updateCameraMode :451188-451232] */
export interface CameraModeRequest {
  /** Key 111: no corridor, and the camera follows freely. */
  free: boolean;
  /** Key 370: the corridor floor skips the 30-unit snap. */
  noSnap: boolean;
}

/**
 * What Gravity (2066), Player Control (1932) and Reverse (1917) ask the sim to
 * do to the players. Taken within the step or the level spawn that fired them.
 * [gdp reverseDirection :416188-416196; activatePlayerControlTrigger
 *  :421196-421248; triggerGravityChange :422792-422818]
 */
export type PlayerRequest =
  | { kind: "reverse" }
  | { kind: "gravity"; value: number; p1: boolean; p2: boolean }
  /**
   * An Options trigger's key 165 or 199: the controls go (`off`) or come
   * back, for one player. Giving them back acts even when they were not
   * away. [gdp processOptionsTrigger :429837-429842 → toggleLockPlayer]
   */
  | { kind: "controls"; player: 1 | 2; off: boolean }
  | {
      kind: "control";
      p1: boolean;
      p2: boolean;
      jump: boolean;
      move: boolean;
      rotation: boolean;
      slide: boolean;
    };

interface CameraState {
  /**
   * The live zoom (float 82) and its tween (0xE). Each of the trigger tweens
   * here carries the trigger that started it and its control id, so a Stop
   * trigger can reach it (runStop).
   */
  zoom: number;
  zoomTween: CameraTween | null;
  /** The live camera offset (floats 84/85) and its tweens (0xF/0x10). */
  offsetX: number;
  offsetY: number;
  offsetXTween: CameraTween | null;
  offsetYTween: CameraTween | null;
  /** The live turn (float 177), where it is heading (178), and the tween between them (0x11). */
  rotation: number;
  rotationTarget: number;
  rotationTween: CameraTween | null;
  /** A Static Camera holds an axis on its own; see StaticCameraAxis. */
  staticX: StaticCameraAxis;
  staticY: StaticCameraAxis;
  /** Group ids that limit the view; 0 on a side means no limit there. */
  edgeLeft: number;
  edgeRight: number;
  edgeTop: number;
  edgeBottom: number;
  /**
   * The edge groups resolved to world coordinates, or null on a side with no
   * limit. The trigger only ever stores a group id; the position that group's
   * object happens to be at is what the camera actually clamps to, and that
   * object can itself be moving.
   * [gdp getCameraEdgeValue :429937-429985 and the limit arithmetic in
   *  updateCamera :449586-449601]
   */
  limitLeft: number | null;
  limitRight: number | null;
  limitTop: number | null;
  limitBottom: number | null;
  /**
   * The level's top (float 2864, less the port's 90): 2790 in the game's
   * units, or 390 over the highest object, and at least 1590, in a level with
   * y sections. The view stays 150 under it. [gdp updateMaxGameplayY
   * :430608-430651]
   */
  levelTop: number;
  /**
   * Where a classic level's end portal stands (float 2736): 340 past its
   * furthest object, before the floor a screen's width puts under it
   * (levelEndStop). The view's right edge stops there. Null in a platformer,
   * which has no end portal. [gdp PlayLayer::createObjectsFromSetupFinished
   * :102160-102177; updateCamera :449604-449612]
   */
  levelEnd: number | null;
  /** Counts the Rotate Gameplay triggers whose key 368 snaps the camera's gameplay offset. [gdp rotateGameplay :442856-442860] */
  leadSnap: number;
  /**
   * How far the player is kept behind the view's centre along the way it
   * travels (+580 / +588), and whether that distance is already in world
   * units rather than design units over the zoom (+584 / +592). Defaults
   * 75 and false; the Gameplay Offset trigger (2901) sets them.
   * [gdp updateGameplayOffsetX/Y :430003-430047; updateCamera :449670-449689]
   */
  gameplayOffsetX: number;
  gameplayOffsetY: number;
  gameplayOffsetXRaw: boolean;
  gameplayOffsetYRaw: boolean;
  /**
   * How far the middleground is moved up (+604), and its tween (0x14): the
   * MG trigger (2999) eases it to its key 29. Stepped with the camera's.
   * [gdp GJBaseGameLayer::updateMGOffsetY :449303-449321]
   */
  mgOffsetY: number;
  mgOffsetTween: CameraTween | null;
  /**
   * The background's and middleground's share of the camera's move (+692,
   * +696; +700, +704): set by the BG Speed (3606) and MG Speed (3612)
   * triggers' keys 143 and 144, back to 0.1 both ways and 0.3 across and 0.5
   * up for a value past 999, and every run starts at those.
   * [gdp GJBaseGameLayer::updateBGArtSpeed :430921-430942; updateMGArtSpeed
   *  :430959-430972; resetLevelVariables :462922-462923]
   */
  bgSpeedX: number;
  bgSpeedY: number;
  mgSpeedX: number;
  mgSpeedY: number;
  /**
   * Camera Mode keys 113 and 114, when its key 112 says to edit them (a portal
   * can carry them too): the follow's easing, clamped 1..40, and the padding,
   * clamped 0..1. The camera's free follow reads them (render/camera.ts).
   * [gdp GJBaseGameLayer::updateCameraMode :451201-451228; defaults in
   *  resetCamera :451335-451336]
   */
  followDivisor: number;
  padding: number;
  /**
   * The level's left stop (LEVEL_START_LEFT), or null when the run has none:
   * kA24 takes it away, and a run from a start position has it only with
   * kA23. Fixed for the run. [gdp updateCamera :449613-449619]
   */
  minLeft: number | null;
  /** kA22, under which the camera eases into every limit. [gdp updateCamera :450439, :450500] */
  platformer: boolean;
  /**
   * What the teleports and the spider's jump ask of the camera, as counts it
   * compares with the last it saw (render/camera.ts follow): key 464's snap
   * (+1368/+1369), key 55's slow y follow (float 254), and the check
   * checkCameraLimitAfterTeleport makes, with that player's y and the margin.
   * The sim writes them (Sim.teleportPlayer, Sim.checkCameraAfterTeleport).
   * [gdp teleportPlayer :462456-462489; checkCameraLimitAfterTeleport
   *  :450837-450857]
   */
  snapSeq: number;
  slowYSeq: number;
  teleportCheckSeq: number;
  teleportCheckY: number;
  teleportCheckMargin: number;
}

function newCamera(levelTop: number, levelEnd: number | null, minLeft: number | null, platformer: boolean): CameraState {
  return {
    zoom: 1,
    zoomTween: null,
    offsetX: 0,
    offsetY: 0,
    offsetXTween: null,
    offsetYTween: null,
    rotation: 0,
    rotationTarget: 0,
    rotationTween: null,
    staticX: newStaticCameraAxis(),
    staticY: newStaticCameraAxis(),
    edgeLeft: 0,
    edgeRight: 0,
    edgeTop: 0,
    edgeBottom: 0,
    limitLeft: null,
    limitRight: null,
    limitTop: null,
    limitBottom: null,
    levelTop,
    levelEnd,
    leadSnap: 0,
    gameplayOffsetX: GAMEPLAY_OFFSET_X,
    gameplayOffsetY: GAMEPLAY_OFFSET_X,
    gameplayOffsetXRaw: false,
    gameplayOffsetYRaw: false,
    mgOffsetY: 0,
    mgOffsetTween: null,
    bgSpeedX: 0.1,
    bgSpeedY: 0.1,
    mgSpeedX: 0.3,
    mgSpeedY: 0.5,
    followDivisor: 10,
    padding: 0.5,
    minLeft,
    platformer,
    snapSeq: 0,
    slowYSeq: 0,
    teleportCheckSeq: 0,
    teleportCheckY: 0,
    teleportCheckMargin: 0,
  };
}

/**
 * A copy that shares nothing the live camera steps in place: a checkpoint
 * holding the live tween would be stepped along with it.
 */
function cloneCamera(c: CameraState): CameraState {
  const t = (x: CameraTween | null): CameraTween | null => (x ? { ...x } : null);
  const axis = (a: StaticCameraAxis): StaticCameraAxis => ({ ...a, tween: t(a.tween) });
  return {
    ...c,
    zoomTween: t(c.zoomTween),
    offsetXTween: t(c.offsetXTween),
    offsetYTween: t(c.offsetYTween),
    rotationTween: t(c.rotationTween),
    mgOffsetTween: t(c.mgOffsetTween),
    staticX: axis(c.staticX),
    staticY: axis(c.staticY),
  };
}

/**
 * convertToClosestDirection(v, 180): whole turns off until the angle is
 * within ±180, 180 itself staying 180. [gdp GJBaseGameLayer::
 * convertToClosestDirection :428041-428058]
 */
export function closestDirection(v: number): number {
  if (v > 180) return Math.fround(v - Math.ceil(Math.floor(Math.abs(v) / 180) * 0.5) * 360);
  if (v < -180) return Math.fround(v + Math.ceil(Math.floor(Math.abs(v) / 180) * 0.5) * 360);
  return v;
}

/**
 * An Edit Area's ids for an Area Tint's hue, saturation and brightness: its
 * slots 28, 29 and 30, which have no level key of their own.
 * [gdp EnterEffectInstance::setValue :717026-717034]
 */
const AREA_HSV_H = -1;
const AREA_HSV_S = -2;
const AREA_HSV_V = -3;

/** An Edit Area trigger's tween of one field of a running area. */
interface AreaTween {
  /** The field's level key, or one of the AREA_HSV ids. */
  key: number;
  from: number;
  to: number;
  elapsed: number;
  duration: number;
  easing: number;
  rate: number;
}

/**
 * One running Area Move, Rotate or Scale: the trigger's fields, copied when
 * it fired, and worked out again from scratch every step until an Area Stop
 * or a later copy of the same area replaces it.
 * [gdp EnterEffectInstance, ctor :441838-441872; loadValuesFromObject
 *  :717794-717886]
 */
interface AreaInstance {
  /** The trigger it came from. */
  source: number;
  /** 0 move, 1 rotate, 2 scale: the order the game keeps its lists in, reversed; 3 fade, 4 tint. */
  kind: 0 | 1 | 2 | 3 | 4;
  /** An Area Tint's channel (260), halves (65 main only, 66 detail only) and HSV (278 with 49). */
  tint: AreaTintSource | null;
  group: number;
  /** Key 71 as read, which a repeat firing must match to reuse this instance. */
  centreGroup: number;
  /** Key 538 if set, else key 71: a group, or -1 and -2 for the players. */
  centre: number;
  controlId: number;
  effectId: number;
  priority: number;
  axis: number;
  xy: boolean;
  radial: boolean;
  dual: boolean;
  invert: boolean;
  twoSided: boolean;
  easing: number;
  rate: number;
  easing2: number;
  rate2: number;
  vals: Record<number, number>;
  tweens: AreaTween[];
  /** Bumped by 2 a step; dual easing's side memory is stamped with it. */
  counter: number;
  sides: Map<number, number>;
  /**
   * Held by a Pause until a Resume: it neither steps nor has any effect.
   * [gdp EnterEffectInstance +188, ctor :441859; processAreaEffects
   *  :468945-468946; set by controlAreaEffect :468205-468220]
   */
  paused: boolean;
  /**
   * Keys 280 and 281, which pick how the group is split into single objects
   * and led pieces (TriggerIndex.targetGroup), and key 539: a leader the
   * area measures is itself left out of what its piece gets.
   * [gdp EnterEffectObject +1632/+1633, read by generateTargetGroups
   *  :457565-457580; +1817 = key 539, customObjectSetup :300238-300242]
   */
  noParents?: boolean;
  noLinked?: boolean;
  skipMeasured?: boolean;
}

/** What the area triggers have done to one object this step: x, y, spin, and the two scale factors. */
type AreaOffset = [number, number, number, number, number];

interface AreaTintSource {
  channel: number;
  main: boolean;
  detail: boolean;
  hsv: HsvShift | null;
}

/** A custom enter effect (3017-3021) sitting on one channel's coming-in or going-out list. */
export interface CustomEnterEffect {
  id: number;
  source: number;
  effectId: number;
  length: number;
  lengthPm: number;
  offset: number;
  offsetPm: number;
  deadzone: number;
  easing: number;
  rate: number;
  /**
   * Enter Rotate (3018): the turn at the edge in degrees clockwise (key 270)
   * and its ± (key 271).
   * [gdp PlayLayer::applyCustomEnterEffect :90861-90876]
   */
  rotation: number;
  rotationPm: number;
  /**
   * Enter Scale (3019): the x and y scale at the edge (keys 233, 235) and
   * their ± (keys 234, 236). Both 0 is no effect.
   * [gdp PlayLayer::applyCustomEnterEffect :90878-90895]
   */
  scaleX: number;
  scaleXPm: number;
  scaleY: number;
  scaleYPm: number;
  /** Enter Tint key 265: how hard it blends at the edge. */
  percent: number;
  /** Enter Tint (3021): the channel blend, or null for Enter Fade. */
  tint: AreaTintSource | null;
}

const NO_CUSTOM_ENTER: ReadonlyMap<number, readonly CustomEnterEffect[]> = new Map();

/** One Area Tint reaching an object: how far into the area it is (0 at the centre) and how much it tints. */
export interface AreaTint extends AreaTintSource {
  value: number;
  percent: number;
}

/** What the Area Fade and Tint triggers do to one object this step. */
export interface AreaVisual {
  /** The opacity the nearest Area Fade gives it, times its own; undefined with no fade on it. */
  opacity: number | undefined;
  /** The tints, in the order they apply. */
  tints: AreaTint[];
}

const NO_AREA_VISUALS: ReadonlyMap<number, AreaVisual> = new Map();

const NO_AREA_OFFSETS: ReadonlyMap<number, AreaOffset> = new Map();

function cloneArea(a: AreaInstance): AreaInstance {
  return { ...a, vals: { ...a.vals }, tweens: a.tweens.map((t) => ({ ...t })), sides: new Map(a.sides) };
}

/** What takeDirty hands the sim. */
export interface DirtyTaken {
  all: boolean;
  groups: readonly number[];
  silent: ReadonlySet<number>;
  objects: readonly number[];
  /** Moved objects no dirty group stands for: what an Advanced Follow's leader carried. */
  carried: readonly number[];
}

export interface TriggerSnapshot {
  areas: readonly AreaInstance[];
  areaOffsets: ReadonlyMap<number, AreaOffset>;
  areaVisuals: ReadonlyMap<number, AreaVisual>;
  areaGroups: readonly number[];
  groupM: CowRowsSnapshot;
  listM: CowRowsSnapshot | null;
  groupSpin: Float64Array;
  groupScale: Float64Array;
  poseScale: Float64Array;
  carryScale: Float64Array | null;
  groupAlpha: Float32Array;
  groupEnabled: Int8Array;
  fired: Uint8Array;
  touching: Uint8Array;
  collisionRegs: readonly CollisionReg[];
  activeChannel: number;
  channelAt: Int32Array;
  channelReversed: Uint8Array;
  musicTime: number;
  pendingCheckpoint: number;
  touchIndex: number;
  commands: Command[];
  spawns: SpawnAction[];
  items: Map<number, number>;
  timers: Map<number, number>;
  persistentItems: Map<number, number>;
  persistentTimers: Set<number>;
  timerRuns: Map<number, TimerRun>;
  timerWatches: TimerWatch[];
  countListeners: CountListener[];
  eventListeners: readonly EventListener[];
  eventStamps: ReadonlyMap<string, number>;
  stateTouch: ReadonlyMap<number, number>;
  stateOn: ReadonlyMap<number, number>;
  sequenceTimes: ReadonlyMap<number, number>;
  runTime: number;
  touchActions: readonly TouchAction[];
  points: number;
  pointsTouched: boolean;
  labelLocks: ReadonlyMap<number, string>;
  labelShown: ReadonlyMap<number, string>;
  levelTime: number;
  levelTimeStopped: boolean;
  viewX: number;
  viewY: number;
  viewReversed: boolean;
  yHistory: Float32Array | null;
  yHistoryAt: number;
  yHistoryClock: number;
  lastPos: Float32Array | null;
  followDy: CowRowsSnapshot | null;
  advFollow: AdvFollowSnapshot | null;
  advMotion: CowRowsSnapshot | null;
  onDeath: readonly DeathReg[];
  toggleGen: number;
  seed: number;
  timeWarp: number;
  camera: CameraState;
  visual: VisualState;
  colors: ColorSnapshot | null;
  eventsLen: number;
}

/**
 * The group lists of two or more groups in a level, by an id given in object
 * order, so it is the same for every runtime of the level: see
 * TriggerRuntime.listM. The first four are worked out once for a trigger
 * index and shared by its runtimes (LEVEL_LISTS); the rest are a runtime's
 * own.
 */
interface LevelLists {
  /** Each object's list id, or -1 for an object in fewer than two groups. */
  ofObject: Int32Array;
  lists: (readonly number[])[];
  /** The objects with each list. */
  objects: number[][];
  /** By group, the lists it is in. */
  ofGroup: Map<number, number[]>;
}

interface GroupLists extends LevelLists {
  /** Whether a list has been kept in any state of this runtime, and those lists, ascending. */
  kept: Uint8Array;
  everKept: number[];
  /** By group, the lists it is in that have ever been kept; undefined for a group in none. */
  keptOfGroup: (number[] | undefined)[];
}

const LEVEL_LISTS = new WeakMap<TriggerIndex, LevelLists>();

/**
 * Everything a level's triggers have done so far.
 *
 * State is copy-on-write: `capture()` hands out the live arrays and marks them
 * shared, and the first write afterwards forks them. That is the same
 * discipline `objState` already uses in the sim, and it is what keeps a beam
 * search branch cheap — a branch that never fires a trigger never copies
 * anything. Only what is written is copied: `fork` copies the small state,
 * `own` one typed array at a time, and the big per-group and per-object
 * tables (CowRows) the chunks that are written.
 */
export class TriggerRuntime {
  /** Each group's affine, M numbers a row (see CowRows). */
  private readonly groupM: CowRows;
  /**
   * Where the objects of a group list stand, when their groups' own affines
   * cannot say.
   *
   * The game moves objects, not groups: a Move adds to the position of each
   * object in its group, and a Rotate or a Scale about a centre puts each
   * object of its group at centre + T(position − centre), from where the
   * object stands at that moment. So an object in several groups ends up
   * where those steps take it in the order they happened.
   * [gdp GJBaseGameLayer::moveObject :427769; processRotationActions
   *  :439994-440003 (the object's +800/+808, less the centre from
   *  getUnmodifiedPosition :439939, through the turn, plus the centre);
   *  processTransformActions :440265-440490]
   *
   * A group's affine holds what was done to that group, and composing an
   * object's groups in the order it lists them gives the same answer only
   * while every one is a plain move, since moves can be added in any order.
   * Once a group is turned or scaled about a point, each list of two or more
   * groups it is in is kept here instead: one affine a list, started from the
   * sum of the moves so far, and from then on given every move, turn and
   * scale of any of its groups as it happens. A row is that affine and a 1
   * once the list is kept; null until the first such turn or scale.
   */
  private listM: CowRows | null = null;
  /** listM's index, built with it. */
  private lists: GroupLists | null = null;
  private groupSpin: Float64Array;
  private groupScale: Float64Array;
  /** groupScale as the sprites take it in place: see scaleGroup's Only Move. */
  private poseScale: Float64Array;
  /**
   * What Only Move scales about a centre have spread each group's objects
   * by, x and y: in the affine, and in no object's own scale. Null until
   * there is one. See scaleGroup and carryOnlyScale.
   */
  private carryScale: Float64Array | null = null;
  private groupAlpha: Float32Array;
  private groupEnabled: Int8Array;
  private fired: Uint8Array;
  private shared = false;
  /** OWN_ flags of the typed arrays a snapshot still shares (see own). */
  private arraysShared = 0;
  /**
   * The gameplay channel whose pass-by triggers fire (+728); 0 at the start
   * and after every reset. A Rotate Gameplay with key 171 switches it.
   * [gdp GJBaseGameLayer::resetSpawnChannelIndex :454562-454590, from
   *  resetLevelVariables :463056; rotateGameplay :442819-442828]
   */
  private activeChannel = 0;
  /** How far each channel's queue has fired, by slot in `index.channels` (+736). */
  private channelAt: Int32Array;
  /**
   * Whether a channel pops against its way (+764): set by the Rotate Gameplay
   * that switched to it, when the new way is left or down.
   */
  private channelReversed: Uint8Array;
  /**
   * The two channel arrays are copied on write on their own: a pass-by pop
   * happens every few steps, and forking the whole trigger state for one
   * integer would cost the autoplayer's search more than the rest of it.
   */
  private channelsShared = false;
  /** Where the active channel sits in `index.channels`, -1 for a channel with no queue. */
  private activeSlot: number;
  /**
   * Player 1's rotated flag as the pass-by check reads it. A Rotate Gameplay
   * turns the player inside the trigger in the game, and the check reads the
   * flag afresh for the next trigger; the sim turns the player after the
   * checks, so this carries the turn until then. A call-stack value, like
   * `activeRemap`. [gdp checkSpawnObjects :454495, read for each trigger]
   */
  private passRotated = false;
  /**
   * The level's music clock (+800), seconds since the attempt began, which
   * a start position's warm-up has already run on and a checkpoint keeps.
   * In a platformer the pass-by triggers fire by it, not by the player: at
   * x ≤ the clock times 1x speed.
   * [gdp GJBaseGameLayer::update :469941; loadUpToPosition :469472;
   *  checkSpawnObjects :454460-454464
   *  → PlayLayer::posForTime :87536-87547 → LevelTools::posForTimeInternal
   *  :122165-122166, 122342 for a platformer; zeroed by resetLevelVariables
   *  → resetSongTriggerValues :462967, 441578-441583; part of the game state
   *  a checkpoint copies back]
   */
  private musicClock = 0;

  /** The music clock (+800), which a Song trigger is timed by: see `musicClock`. */
  get musicTime(): number {
    return this.musicClock;
  }

  private touchIndex = 0;
  private commands: Command[] = [];
  private spawns: SpawnAction[] = [];
  private items = new Map<number, number>();
  /** The level's Item Counter labels (1615), by object index. */
  private labels: ReadonlyMap<number, LabelSpec> = new Map();
  /** The locked labels and the text each keeps; replaced, never written, as snapshots share it. */
  private labelLocks: ReadonlyMap<number, string> = new Map();
  /**
   * What each label of the count list last had written to it, by object
   * index: its item's count as the attempt began, then each change of that
   * item. Replaced, never written, as snapshots share it.
   * [gdp GJBaseGameLayer::refreshCounterLabels :458666-458710,
   *  updateCounters :458946-458986]
   */
  private labelShown: ReadonlyMap<number, string> = new Map();
  private timers = new Map<number, number>();
  /** Item ids marked Persistent Item Setup so a death restart keeps them. */
  private persistentItems = new Map<number, number>();
  /** Timer ids marked the same way: ids alone. [gdp the set at GJEffectManager +556] */
  private persistentTimers = new Set<number>();
  /** UI Trigger layout: object index -> anchor for screen pinning. */
  private uiAnchors = new Map<number, UiAnchor>();
  private uiAnchorGenCounter = 0;
  /** How each timer a Time trigger started runs; a timer missing here stands still. */
  private timerRuns = new Map<number, TimerRun>();
  /** Armed Time Event triggers, oldest first. */
  private timerWatches: TimerWatch[] = [];
  /** Armed Count triggers, oldest first. */
  private countListeners: CountListener[] = [];
  /** The Event triggers listening, oldest first (see EventListener). */
  private eventListeners: readonly EventListener[] = [];
  /**
   * The step each (event, key) pair last fired on, so it fires at most once
   * a step. [gdp gameEventTriggered :462237-462240, the map at +1136 against
   *  the step count +816]
   */
  private eventStamps: Map<string, number> = new Map();
  /** The level's State Blocks (3640), by object index. */
  private readonly stateBlocks: number[] = [];
  /**
   * The State Blocks a player is in, with the step of its last touch: the
   * key is the object index times 4 plus the player (0 when key 284 makes
   * both players one). An entry a step does not renew goes at its end.
   * [gdp GJBaseGameLayer::playerTouchedTrigger :456794-456808 (the map at
   *  +992); GJGameState::processStateTriggers :417693-417713]
   */
  private stateTouch: Map<number, number> = new Map();
  /**
   * The State Blocks that are on, with the step each was last powered on
   * (-1 for one a spawn switched on that no player has touched).
   * [gdp GJBaseGameLayer::registerStateObject :442591-442625 (the table at
   *  +1084); EnhancedGameObject::powerOnObject :164059-164065 (+1160)]
   */
  private stateOn: Map<number, number> = new Map();
  /**
   * When each Sequence trigger last ran, on `runTime`, under the key its
   * step counter has in `items`. Only kept for one with a min interval or a
   * reset time. [gdp SequenceTriggerGameObject::triggerObject :316063-316068
   *  (the map at +1648); cleared by resetObject :313797-313802; kept by a
   *  checkpoint, PlayLayer::createCheckpoint :105122-105136]
   */
  private sequenceTimes: Map<number, number> = new Map();
  /**
   * The clock a Sequence trigger times itself by: the level time, except
   * that the end of the level does not stop it.
   * [gdp GJBaseGameLayer::update :469829 (+808), beside the level time
   *  :469830-469831]
   */
  private runTime = 0;
  /** The armed Touch triggers, oldest first; replaced, never changed in place. */
  private touchActions: readonly TouchAction[] = [];
  /**
   * The level's points, which a collectible (key 383) adds to and an Item
   * Edit can set; an Item Compare reads them as item type 3. A respawn at a
   * checkpoint gets back the ones the checkpoint was placed with: the reset
   * zeroes them, then the checkpoint's game state, which holds them, is
   * copied back over it.
   * [gdp GJBaseGameLayer::addPoints :430302-430306; +1516 zeroed in
   *  resetLevelVariables :462929, then PlayLayer::loadFromCheckpoint :105527 →
   *  GJGameState::operator= :105019 (+328 + 1188); saved by createCheckpoint
   *  :105114]
   */
  private points = 0;
  /**
   * Whether a collectible or an Item Edit has touched the points this
   * attempt, even to write 0: a platformer's finish only keeps a best points
   * score when it is set. A checkpoint brings it back with the points.
   * [gdp GJBaseGameLayer::addPoints :430303 (+1520), activateItemEditTrigger
   *  :459220; zeroed in resetLevelVariables :462930; GJGameState::operator=
   *  :105019 (+328 + 1192); read by PlayLayer::levelComplete :92793]
   */
  private pointsTouched = false;
  /**
   * Seconds this attempt has run, item type 4. It counts from the first step,
   * so a start position's warm-up leaves it at 0, and a practice respawn does
   * not wind it back: the game only zeroes it on a reset with no checkpoint to
   * go to.
   * [gdp GJBaseGameLayer::update :469830-469831; PlayLayer::resetLevel :105896,
   *  before loadStartPosObject :105942, whose loop runs +800 and +792 alone
   *  :469472-469474]
   */
  levelTime = 0;
  /**
   * Set once the level is complete or an End trigger has fired: from then on
   * the level time stands still, and no End trigger acts again. A reset
   * clears it, a practice respawn included. [gdp GJBaseGameLayer::update
   *  :469828-469831, +11304 set by EndPortalObject::triggerObject :326158,
   *  PlayLayer::levelComplete :92676 and activatePlatformerEndTrigger
   *  :93041-93046; cleared by resetLevelVariables :462932]
   */
  private levelTimeStopped = false;
  /**
   * Player 1's world position at the end of the last step, and whether it was
   * reversed, which the active range is worked out from (objectActive): the
   * game's visibility pass runs after a frame's steps, and an Animate trigger
   * asks whether it has made the object active.
   */
  private viewX = 0;
  private viewY = 0;
  private viewReversed = false;
  /** How many objects in `visual.animationStarts` wait to be active (NaN). */
  private pendingStarts = 0;
  /** The y sections a platformer or kA37 adds (usesYSections). */
  private readonly ySections: boolean;
  /**
   * Player 1's game y, one slot per hundredth of a second, for the Follow
   * Player Y trigger's delay; null in a level without one that has a delay,
   * so nothing else pays for it. `yHistoryAt` is the slot counter and
   * `yHistoryClock` the time banked towards the next slot. A checkpoint keeps
   * all three. [gdp PlayerObject::updateSpecial :142088-142110;
   *  saveToCheckpoint :161569-161571, loadFromCheckpoint :161651-161653]
   */
  private yHistory: Float32Array | null = null;
  private yHistoryAt = 0;
  private yHistoryClock = 0;
  /**
   * GameObject's lastPosition (+1052) for the few objects an Advanced Follow
   * reads it from: the object of each reference group (key 560) a 3016 or
   * 3660 names. Four floats an object: where it stood as the step under way
   * began, then its lastPosition as of then — where it stood before the
   * first move of the latest earlier step that moved it, or where the level
   * placed it. Null in a level with no such reference.
   * [gdp getFollowSpeedVal :428180-428191; the write, guarded by the step
   *  stamp +1064, moveObjects :427729-427740, processRotationActions
   *  :439980-439986; resetObject :170022-170023]
   */
  private lastPos: Float32Array | null = null;
  private readonly lastPosSlot = new Map<number, number>();
  /**
   * How far Follow Player Y has carried each object up or down, on top of its
   * groups: the game moves each member by its own gap, so one group transform
   * cannot hold it. Null in a level without the trigger. `followGroups` is
   * every group one has moved, a high-water mark as movedGroups is.
   * [gdp processPlayerFollowActions :427914-428015]
   */
  private followDy: CowRows | null = null;
  private readonly followGroups = new Set<number>();
  private advFollow: AdvancedFollowSystem | null = null;
  /** Per-object advanced-follow push: dx, dy, extra rotation. */
  private advMotion: CowRows | null = null;
  /**
   * The running area triggers, highest key 341 first, and what they did to
   * each object this step. The offsets are built fresh each step, as the game
   * takes every area's push back out before putting them all on again, so a
   * snapshot can share the map. `areaGroups` are the groups those objects
   * were reached through, rebuilt when an area lets go of them.
   * [gdp processAreaActions :469272-469352; resetAreaObjectValues
   *  :436707-436801]
   */
  private areas: AreaInstance[] = [];
  private areaOffsets: ReadonlyMap<number, AreaOffset> = NO_AREA_OFFSETS;
  private areaVisuals: ReadonlyMap<number, AreaVisual> = NO_AREA_VISUALS;
  private areaGroups: readonly number[] = [];
  private areaRand: AreaRandom | null = null;
  private areaP1x = 0;
  private areaP1y = 0;
  private areaP2: [number, number] | null = null;
  /** The attempt number, item type 5. Set by whoever starts the attempt; not part of a snapshot. */
  attempt: number;
  /** kA40, "Enable 2.2 Changes", as the sim works it out (see TriggerOptions). */
  private readonly changes22: boolean;
  /** kA27, "Allow Multi-Rotation": see stepCommands. */
  private readonly multiRotation: boolean;
  /**
   * 1 for each object a rotate moves round its centre but never turns: a
   * solid, breakable or slope in a level without kA41 "Allow Static-Rotate".
   * Key 121 makes an object decoration, which turns. Null with kA41.
   * [GJBaseGameLayer::applyLevelSettings :430498-430512 (+728 = kA41 or
   *  canRotateFree); GameObject::canRotateFree :168950-168958 (types 0, 21
   *  and 25); key 121 makes the type 7 :173308-173309; the turn is applied only
   *  with +728, processRotationActions :440008-440016, :440043-440051]
   */
  private readonly fixedAngle: Uint8Array | null;
  /** Objects whose x no move can change, in a classic level (see shouldLockX); null in a platformer. */
  private readonly lockX: Uint8Array | null;
  private rng: Lcg;
  private readonly firedSlot: Int32Array;
  /**
   * The remap in force for the trigger being dispatched right now. It is a
   * call-stack value rather than stored state — nothing outlives the dispatch —
   * so it is saved and put back around every nested activation.
   */
  private activeRemap: Remap = null;
  /**
   * Collision blocks (object 1816) by the block id they carry, and the pairs
   * the level's Collision triggers actually ask about. Only those pairs are
   * tested each tick, so a level with no collision trigger pays nothing at all.
   */
  private readonly blocksById = new Map<number, number[]>();
  /** The blocks with Dynamic Block (key 94) set: the ones that look for others. */
  private readonly dynamicBlocks = new Set<number>();
  private readonly collisionPairs: CollisionPair[] = [];
  /** The level's Collision and Instant Collision triggers, in file order. */
  private readonly collisionTriggers: TriggerSpec[] = [];
  private readonly pairIndex = new Map<number, number>();
  /**
   * The Collision triggers activated so far, oldest first. Never changed in
   * place, so a snapshot can hold the array as it is.
   * [gdp GJEffectManager::registerCollisionTrigger :485517-485588;
   *  controlActionsForTrigger :484873-484899]
   */
  private collisionRegs: readonly CollisionReg[] = [];
  /**
   * One byte a pair: is it in the game's table of touching pairs, which a
   * pair enters when a scan first finds it and leaves at the end of the first
   * step whose scan does not.
   * [gdp GJEffectManager::objectsCollided :482477-482506; postCollisionCheck
   *  :482367-482428]
   */
  private touching: Uint8Array;
  /** One byte a pair: did this step's scan find it. Not kept between steps. */
  private pairSeen: Uint8Array = new Uint8Array(0);
  private scanned = false;
  /**
   * The players' hidden blocks as (x, y, half, angle) each, where the sim
   * last put them; a half below 0 is a block that is not there.
   */
  private readonly playerBlock = [0, 0, -1, 0, 0, 0, -1, 0];
  /** x, y, half width, half height, cos, sin, turned (0 or 1), the upright box's two halves. */
  private readonly boxA = new Float64Array(9);
  private readonly boxB = new Float64Array(9);
  private readonly blockScratch = new Float64Array(9);
  /** keepLists' own nine numbers (objectTransform's callers hold blockScratch). */
  private readonly listScratch = new Float64Array(9);
  /** Groups whose transform changed since the geometry was last rebuilt. */
  private dirty = new Set<number>();
  /**
   * Carried objects (TriggerIndex.carriedObjects) an Advanced Follow's leader
   * has moved since the geometry was last rebuilt: no group stands for them.
   */
  private dirtyCarried = new Set<number>();
  /** The dirty groups a silent Move moved, which leaves no motion behind. */
  private silentDirty = new Set<number>();
  private allDirty = true;
  /**
   * Objects a restore found standing somewhere else in the snapshot, to be
   * rebuilt without motion: see changedObjects. Taken with the dirty groups.
   */
  private restoreDirty: readonly number[] = NO_DIRTY;
  /**
   * composeBatched's memo: each object's group list by an id shared with
   * every object listing the same groups (-1 until first asked), and per id
   * and `turns` the batch the composition was made in and the composition.
   * `batchId` is 0 outside a batch.
   */
  private readonly groupSig: Int32Array;
  private readonly groupSigIds = new Map<string, number>();
  private readonly groupSigLists: (readonly number[])[] = [];
  private composeStamp = new Int32Array(0);
  private composeMemo = new Float64Array(0);
  /** groupPose's memo, by the same id and `turns`: the batch it was made in and its three numbers. */
  private poseStamp = new Int32Array(0);
  private poseMemo = new Float64Array(0);
  private batchId = 0;
  private batchCounter = 0;
  /** Scratch for changedObjects: the call that last listed each object. */
  private readonly changedSeen: Int32Array;
  private changedGen = 0;
  /**
   * Which objects a group toggle has switched off, derived from groupEnabled
   * rather than stored: it is read once per collision candidate, so it has to
   * be an array lookup, but rebuilding it on every restore would cost more than
   * it saves. The generation counter is part of the state, the mask is not, so
   * a branch that never toggles anything never rebuilds.
   */
  private disabledMask: Uint8Array;
  private toggleGen = 0;
  private maskGen = -1;

  readonly colors: ColorTable;
  readonly visuals: boolean;
  readonly camera: CameraState;
  readonly visual: VisualState;
  readonly events: TriggerEvent[] = [];
  /** Advanced by the sim so events carry a tick. */
  tick = 0;
  /** 0.1 to 2. Below 1 the sim shrinks each step's game time to it (see Sim.step). */
  timeWarp = 1;
  /**
   * Gravity (2066), Player Control (1932) and Reverse (1917) triggers that
   * have fired, oldest first, for the sim to apply to the players. The game
   * applies each inside its trigger; they are taken within the step or the
   * level spawn that fired them.
   */
  readonly pendingPlayer: PlayerRequest[] = [];
  /**
   * Teleport triggers (3022) that have fired, oldest first, for the sim to
   * run through teleportPlayer: each trigger's object index and the object its
   * group resolved to, -1 for none. Every one runs, in order, as the game runs
   * each inside its own trigger: a gravity toggle (key 354) or an added push
   * (key 443) counts once per trigger. Taken within the step or the level
   * spawn that fired them. [gdp EffectGameObject::triggerObject :314981 →
   *  teleportPlayer]
   */
  readonly pendingTeleports: { object: number; target: number }[] = [];
  /**
   * The objects a Reset trigger (3618) gave back since the sim last looked:
   * checkpoints, pickups and breakable blocks, by object index. The sim
   * restores each (Sim.takeRestores). [gdp activateResetTrigger :429106]
   */
  readonly pendingRestore: number[] = [];
  /** A Camera Mode trigger's switches, for the sim to apply as a portal would. */
  pendingCameraMode: CameraModeRequest | null = null;
  /**
   * A Zoom trigger, or a Static Camera exit, that asks the corridor to be laid
   * again (Sim.takeGroundRefresh): the band is measured on the screen, so a
   * zoom changes it, and an exit hands the static y back to the corridor.
   * `instant` for a zoom with no move time. [gdp GJBaseGameLayer::updateZoom
   *  :451293-451301; exitStaticCamera :451451-451455]
   */
  pendingGround: { zoom: boolean; instant: boolean } | null = null;
  /**
   * Rotate Gameplay triggers that fired this step, oldest first, for the sim to
   * apply to the players. More than one can fire in a step, and the order
   * matters because each one sets the orientation outright.
   */
  readonly pendingRotations: GameplayRotation[] = [];
  /**
   * An End trigger (3600) that has fired, for the sim to end the level with:
   * where the player is sent, and the trigger's three switches. Taken within
   * the step or the level spawn that fired it.
   */
  pendingEnd: LevelEnd | null = null;
  /**
   * The checkpoint object (2063) a platformer touched or spawned since the
   * last step's end, the last one if several, for the sim to lay down at the
   * end of the step; -1 for none. Unlike the requests above it can wait out
   * a step boundary — one that a respawn's key 448 spawns is laid at the end
   * of the next step, as the game lays it in the next postUpdate — so a
   * snapshot carries it. [gdp PlayLayer::checkpointActivated :86960-86965;
   *  laid by postUpdate :105311-105361; resetLevel spawns +2600 after
   *  zeroing +12104, :105786 and :105965-105973]
   */
  pendingCheckpoint = -1;
  /**
   * The checkpoint objects (2063) that are lit (+1635), by object index: one
   * a player has touched or a spawn has fired shows its lit art from then
   * on. It is the object's own flag, in no checkpoint and not in the hash: a
   * death or a restart leaves it, unless checkpoints are disabled; a Reset
   * trigger puts it out.
   * [gdp CheckpointGameObject::triggerActivated :312199-312214;
   *  updateCheckpointSpriteVisibility :312122-312159; resetCheckpoint
   *  :312380-312384; resetObject :312400-312416; restoreObject
   *  :312432-312442]
   */
  readonly litCheckpoints = new Set<number>();
  /** Set while the On Death groups spawn: an End trigger ignores a dead player. */
  private dying = false;

  constructor(
    readonly level: Level,
    readonly objs: ObjectSet,
    readonly index: TriggerIndex,
    opts: TriggerOptions = {},
  ) {
    const g = index.groupCount;
    this.groupM = new CowRows(g, M, GROUP_CHUNK_SHIFT);
    this.groupSpin = new Float64Array(g);
    this.groupScale = new Float64Array(g * 2);
    this.poseScale = new Float64Array(g * 2);
    this.groupAlpha = new Float32Array(g);
    this.groupEnabled = new Int8Array(g);
    this.visuals = opts.visuals !== false;
    this.rng = new Lcg(opts.seed ?? 1);
    this.attempt = opts.attempt ?? 1;
    this.changes22 = opts.changes22 === true;
    this.multiRotation = level.header.allowMultiRotation;
    this.ySections = usesYSections(level);
    const header = level.header;
    const leftStop = (header.leftStopAlways || opts.fromStartPosition !== true) && !header.noLeftStop;
    this.camera = newCamera(
      opts.levelTop ?? maxGameplayYFor(level),
      header.platformer ? null : lastObjectX(level) + LEVEL_END_MARGIN,
      leftStop ? LEVEL_START_LEFT : null,
      header.platformer,
    );
    this.fixedAngle = level.header.allowStaticRotate ? null : fixedAngles(objs);
    this.lockX = level.header.platformer ? null : lockedX(level.objects);
    this.labels = labelSpecs(level);
    if (index.hasPlayerFollow) this.yHistory = new Float32Array(Y_HISTORY_SLOTS);
    for (const spec of index.byObject.values()) {
      if (spec.id !== 3016 && spec.id !== 3660) continue;
      const o = this.targetObject(int(spec, 560));
      if (o >= 0 && !this.lastPosSlot.has(o)) this.lastPosSlot.set(o, this.lastPosSlot.size);
    }
    // A Motion Blur that follows a group reads how far its main object moved.
    // [gdp GJBaseGameLayer::speedForShaderTarget :424412-424418]
    for (const spec of index.byObject.values()) {
      if (spec.id !== 2915 || spec.target <= 0) continue;
      const o = this.mainObject(spec.target);
      if (o >= 0 && !this.lastPosSlot.has(o)) this.lastPosSlot.set(o, this.lastPosSlot.size);
    }
    if (this.lastPosSlot.size > 0) {
      const lp = (this.lastPos = new Float32Array(this.lastPosSlot.size * 4));
      for (const [o, k] of this.lastPosSlot) {
        lp[k * 4] = lp[k * 4 + 2] = level.objects[o].x;
        lp[k * 4 + 1] = lp[k * 4 + 3] = level.objects[o].y;
      }
    }
    for (const spec of index.byObject.values()) {
      if (spec.id !== 1814) continue;
      this.followDy = new CowRows(level.objects.length, 1, OBJECT_CHUNK_SHIFT);
      break;
    }
    for (const spec of index.byObject.values()) {
      // Area motion/visual, Edit Area, and the custom enter effects all share
      // the variance table. [gdp applyCustomEnterEffect :90773-90794]
      if ((spec.id >= 3006 && spec.id <= 3015) || (spec.id >= 3017 && spec.id <= 3021) || spec.id === 3024) {
        this.areaRand = areaRandom(level.objects.length);
        break;
      }
    }
    for (const spec of index.byObject.values()) {
      if (spec.id !== 3016 && spec.id !== 3660 && spec.id !== 3661) continue;
      if (!this.areaRand) this.areaRand = areaRandom(level.objects.length);
      if (!this.advFollow) this.advFollow = new AdvancedFollowSystem();
      if (!this.advMotion) this.advMotion = new CowRows(level.objects.length, 3, OBJECT_CHUNK_SHIFT);
    }
    if (this.advFollow) {
      // Every followed target has its ring from the start, as long as the
      // longest delay that can read it.
      // [gdp updateSpecialGroupData :467057 → prepareSavePositionObjects
      //  :466589-467035; the remap tables, the layer's +1604 :466729]
      const links: [number, number][] = [];
      for (const spec of index.byObject.values()) {
        const own = spec.id === 1268 ? ownRemap(spec) : null;
        if (own) for (const pair of own) links.push(pair);
      }
      this.advFollow.prepare(index.byObject.values(), links);
    }
    this.colors = ColorTable.resolve(level.header, { player1: opts.player1, player2: opts.player2 });
    this.visual = {
      background: level.header.background,
      ground: level.header.ground,
      middleground: Number(level.header.raw.kA25 ?? 0) || 0,
      groundSwapped: false,
      shakeStrength: 0,
      shakeInterval: 0,
      shakeRemaining: 0,
      ghostTrail: false,
      ghostTrail2: false,
      hidden1: false,
      hidden2: false,
      bgEffectHidden: false,
      glitter: false,
      shader: opts.shader && this.visuals ? carriedShaderState(opts.shader) : createShaderState(),
      gradients: [],
      options: defaultOptions(level.header),
      animations: new Map(),
      animationStarts: new Map(),
      skeletonAnims: new Map(),
      enter: defaultEnterTables(),
      customEnterIn: NO_CUSTOM_ENTER,
      customEnterOut: NO_CUSTOM_ENTER,
    };
    this.firedSlot = new Int32Array(level.objects.length).fill(-1);
    let slot = 0;
    for (const i of index.byObject.keys()) this.firedSlot[i] = slot++;
    this.fired = new Uint8Array(slot);
    this.channelAt = new Int32Array(index.channels.length);
    this.channelReversed = new Uint8Array(index.channels.length);
    this.activeSlot = index.channelSlot.get(0) ?? -1;
    this.disabledMask = new Uint8Array(level.objects.length);
    this.movedMark = new Uint8Array(level.objects.length);
    this.ownMotionMark = new Uint8Array(level.objects.length);
    this.changedSeen = new Int32Array(level.objects.length);
    this.groupSig = new Int32Array(level.objects.length).fill(-1);
    this.movedGroupFlag = new Uint8Array(index.groupCount);
    this.buildCollisionIndex();
    this.touching = new Uint8Array(this.collisionPairs.length);
    this.pairSeen = new Uint8Array(this.collisionPairs.length);
    this.resetGroups();
    this.layoutUIObjects();
    if (opts.persistent) this.applyPersistentCarry(opts.persistent);
    if (opts.middleground) this.keepMiddleground(opts.middleground);
    if (opts.hideAttempts !== undefined) this.keepHideAttempts(opts.hideAttempts);
    if (opts.litCheckpoints) for (const index of opts.litCheckpoints) this.litCheckpoints.add(index);
    this.refreshCounterLabels();
  }

  /**
   * Collects the collision blocks and the pairs the level asks about.
   *
   * A Collision trigger names two block ids, or one block id and a player.
   * Every block carrying an id is a rectangle that can move with its group, so
   * what gets tested each tick is this short pair list rather than every block
   * against every other.
   * [block_id 80 and dynamic_block 94 on object 1816; block_a 80, block_b 95,
   *  trigger_on_exit 93, p1 138, p2 200, pp 201 on trigger 1815; Instant
   *  Collision 3609 branches to true_id 51 and false_id 71 — flowvix's
   *  gd-info-explorer property table, agreeing with the Geode 2.2074 bindings;
   *  the keys' fields, GameObject parsing :298944-298953, :299012-299016,
   *  :299131-299133]
   */
  private buildCollisionIndex(): void {
    for (const o of this.level.objects) {
      if (o.id === STATE_BLOCK_ID) this.stateBlocks.push(o.index);
      if (o.id !== COLLISION_BLOCK_ID) continue;
      const id = Number(o.props[80] ?? 0);
      // An id left unset is 0, and 0 is an id like any other: the game's only
      // bound is the upper one. A negative id is left out (its key runs into
      // other pairs' in the game's table; not ported).
      // [gdp GameObject parsing :298765-298768 (a bare atoi into +1492);
      //  GJEffectManager::objectsCollided :482467; registerCollisionTrigger
      //  :485576-485585 and handleObjectCollision :482328 (the ids as they are)]
      if (!Number.isFinite(id) || id < 0) continue;
      let list = this.blocksById.get(id);
      if (!list) this.blocksById.set(id, (list = []));
      list.push(o.index);
      // Only a dynamic block is in the array the scan walks.
      // [gdp PlayLayer::addObject :89973-89976 (+1489)]
      if (Number(o.props[94] ?? 0) !== 0) this.dynamicBlocks.add(o.index);
    }
    for (const spec of this.index.byObject.values()) {
      if (spec.id !== 1815 && spec.id !== 3609) continue;
      this.collisionTriggers.push(spec);
      for (const [a, b] of this.pairIdsOf(spec)) this.pairAt(a, b, true);
    }
  }

  /**
   * The pair or pairs of block ids a Collision or Instant Collision trigger
   * is about. PP is the two players' blocks, whatever else is set. With P1 or
   * P2 the player's block stands in for Block A and the other side is Block B
   * alone; with both, a second pair asks the same of player 2.
   * [gdp EffectGameObject::triggerObject :315295-315388 (1815),
   *  :315063-315090 (3609)]
   */
  private pairIdsOf(spec: TriggerSpec): [number, number][] {
    if (flag(spec, 201)) return [[PLAYER_BLOCK_1, PLAYER_BLOCK_2]];
    const p1 = flag(spec, 138);
    const p2 = flag(spec, 200);
    const b = int(spec, 95);
    const out: [number, number][] = [[p1 ? PLAYER_BLOCK_1 : p2 ? PLAYER_BLOCK_2 : int(spec, 80), b]];
    if (p1 && p2) out.push([PLAYER_BLOCK_2, b]);
    return out;
  }

  /**
   * Where the pair of two block ids is in the pair list, or -1 for one that
   * is not there. Only buildCollisionIndex adds; a pair with an id no block
   * can carry here is left out, and never touches.
   */
  private pairAt(a: number, b: number, add = false): number {
    const hi = a < b ? b : a;
    const lo = a < b ? a : b;
    if (lo < 0) return -1;
    const key = hi * 0x100000000 + lo;
    let at = this.pairIndex.get(key);
    if (at === undefined) {
      if (!add) return -1;
      at = this.collisionPairs.length;
      this.collisionPairs.push({ hi, lo });
      this.pairIndex.set(key, at);
    }
    return at;
  }

  private resetGroups(): void {
    const g = this.index.groupCount;
    this.carryScale = null;
    for (let i = 0; i < g; i++) {
      const gm = this.groupM.write(i);
      const at = this.groupM.at(i);
      gm[at] = 1;
      gm[at + 1] = 0;
      gm[at + 2] = 0;
      gm[at + 3] = 1;
      gm[at + 4] = 0;
      gm[at + 5] = 0;
      this.groupScale[i * 2] = 1;
      this.groupScale[i * 2 + 1] = 1;
      this.poseScale[i * 2] = 1;
      this.poseScale[i * 2 + 1] = 1;
      this.groupAlpha[i] = 1;
      this.groupEnabled[i] = 1;
    }
  }

  // --- copy on write ---------------------------------------------------------

  /**
   * Copies the state a snapshot shares before it is written. The group and
   * object tables are not copied here: groupM, followDy and advMotion copy
   * the chunks they write (CowRows), and the other typed arrays are copied
   * one at a time by `own`, at the places that write them.
   */
  private fork(): void {
    if (!this.shared) return;
    this.commands = this.commands.map((c) => ({ ...c }));
    this.spawns = this.spawns.map((s) => ({ ...s }));
    this.items = new Map(this.items);
    this.timers = new Map(this.timers);
    this.persistentItems = new Map(this.persistentItems);
    this.persistentTimers = new Set(this.persistentTimers);
    this.timerRuns = new Map(this.timerRuns);
    this.timerWatches = this.timerWatches.map((w) => ({ ...w }));
    this.countListeners = this.countListeners.map((l) => ({ ...l }));
    this.eventStamps = new Map(this.eventStamps);
    this.stateTouch = new Map(this.stateTouch);
    this.stateOn = new Map(this.stateOn);
    this.sequenceTimes = new Map(this.sequenceTimes);
    if (this.yHistory) this.yHistory = this.yHistory.slice();
    if (this.lastPos) this.lastPos = this.lastPos.slice();
    if (this.advFollow) {
      const snap = this.advFollow.capture();
      this.advFollow = new AdvancedFollowSystem();
      this.advFollow.restore(snap);
    }
    if (this.areas.length > 0) this.areas = this.areas.map(cloneArea);
    this.shared = false;
  }

  /** Copies typed array `bit` (an OWN_ flag) if a snapshot still shares it, before it is written. */
  private own(bit: number): void {
    if ((this.arraysShared & bit) === 0) return;
    this.arraysShared &= ~bit;
    switch (bit) {
      case OWN_SPIN:
        this.groupSpin = this.groupSpin.slice();
        break;
      case OWN_SCALE:
        this.groupScale = this.groupScale.slice();
        break;
      case OWN_POSE:
        this.poseScale = this.poseScale.slice();
        break;
      case OWN_CARRY:
        if (this.carryScale) this.carryScale = this.carryScale.slice();
        break;
      case OWN_ALPHA:
        this.groupAlpha = this.groupAlpha.slice();
        break;
      case OWN_ENABLED:
        this.groupEnabled = this.groupEnabled.slice();
        break;
      case OWN_FIRED:
        this.fired = this.fired.slice();
        break;
      case OWN_TOUCHING:
        this.touching = this.touching.slice();
        break;
    }
  }

  capture(): TriggerSnapshot {
    this.shared = true;
    this.arraysShared = OWN_ALL;
    this.channelsShared = true;
    return {
      areas: this.areas,
      areaOffsets: this.areaOffsets,
      areaVisuals: this.areaVisuals,
      areaGroups: this.areaGroups,
      groupM: this.groupM.capture(),
      listM: this.listM ? this.listM.capture() : null,
      groupSpin: this.groupSpin,
      groupScale: this.groupScale,
      poseScale: this.poseScale,
      carryScale: this.carryScale,
      groupAlpha: this.groupAlpha,
      groupEnabled: this.groupEnabled,
      fired: this.fired,
      touching: this.touching,
      collisionRegs: this.collisionRegs,
      activeChannel: this.activeChannel,
      channelAt: this.channelAt,
      channelReversed: this.channelReversed,
      musicTime: this.musicClock,
      pendingCheckpoint: this.pendingCheckpoint,
      touchIndex: this.touchIndex,
      commands: this.commands,
      spawns: this.spawns,
      items: this.items,
      timers: this.timers,
      persistentItems: this.persistentItems,
      persistentTimers: this.persistentTimers,
      timerRuns: this.timerRuns,
      timerWatches: this.timerWatches,
      countListeners: this.countListeners,
      eventListeners: this.eventListeners,
      eventStamps: this.eventStamps,
      stateTouch: this.stateTouch,
      stateOn: this.stateOn,
      sequenceTimes: this.sequenceTimes,
      runTime: this.runTime,
      touchActions: this.touchActions,
      points: this.points,
      pointsTouched: this.pointsTouched,
      labelLocks: this.labelLocks,
      labelShown: this.labelShown,
      levelTime: this.levelTime,
      levelTimeStopped: this.levelTimeStopped,
      viewX: this.viewX,
      viewY: this.viewY,
      viewReversed: this.viewReversed,
      yHistory: this.yHistory,
      yHistoryAt: this.yHistoryAt,
      yHistoryClock: this.yHistoryClock,
      lastPos: this.lastPos,
      followDy: this.followDy ? this.followDy.capture() : null,
      advFollow: this.advFollow ? this.advFollow.capture() : null,
      advMotion: this.advMotion ? this.advMotion.capture() : null,
      onDeath: this.onDeath,
      toggleGen: this.toggleGen,
      seed: this.rng.seed,
      timeWarp: this.timeWarp,
      camera: cloneCamera(this.camera),
      visual: {
        ...this.visual,
        // Whole, tweens and all, as the game's checkpoint copies its
        // GJShaderState: the live one is stepped in place every frame. With
        // the visuals off nothing ever touches it, so it is shared.
        // [gdp PlayLayer::createCheckpoint :105118]
        shader: this.visuals ? cloneShaderState(this.visual.shader) : this.visual.shader,
        gradients: [...this.visual.gradients],
        options: { ...this.visual.options },
      },
      colors: this.visuals ? this.colors.capture() : null,
      eventsLen: this.events.length,
    };
  }

  restore(s: TriggerSnapshot): void {
    // Each transform table is shared with a snapshot until it is written, so
    // reference comparisons say whether anything moved between here and the
    // snapshot. A beam-search branch that only pressed a button rebuilds no
    // geometry at all.
    const moved =
      this.groupM.current !== s.groupM ||
      (this.listM ? this.listM.current : null) !== s.listM ||
      this.groupSpin !== s.groupSpin ||
      this.groupScale !== s.groupScale ||
      (this.followDy ? this.followDy.current : null) !== s.followDy ||
      (this.advMotion ? this.advMotion.current : null) !== s.advMotion ||
      this.areaOffsets !== s.areaOffsets;
    // Only the moved objects whose transform differs between here and the
    // snapshot need their geometry again (see changedObjects); worked out
    // before the snapshot's state replaces this one.
    const changed = moved && !this.allDirty ? this.changedObjects(s) : null;
    if (moved) this.markRestoredMotion(s);
    this.areas = s.areas as AreaInstance[];
    this.areaOffsets = s.areaOffsets;
    this.areaVisuals = s.areaVisuals;
    this.areaGroups = s.areaGroups;
    this.groupM.restore(s.groupM);
    if (!s.listM) this.listM = null;
    else {
      if (!this.listM) this.listM = new CowRows(this.groupLists().lists.length, LIST_ROW, LIST_CHUNK_SHIFT);
      this.listM.restore(s.listM);
    }
    this.groupSpin = s.groupSpin;
    this.groupScale = s.groupScale;
    this.poseScale = s.poseScale;
    this.carryScale = s.carryScale;
    this.groupAlpha = s.groupAlpha;
    this.groupEnabled = s.groupEnabled;
    this.fired = s.fired;
    this.touching = s.touching;
    this.collisionRegs = s.collisionRegs;
    this.shared = true;
    this.arraysShared = OWN_ALL;
    this.activeChannel = s.activeChannel;
    this.channelAt = s.channelAt;
    this.channelReversed = s.channelReversed;
    this.channelsShared = true;
    this.activeSlot = this.index.channelSlot.get(s.activeChannel) ?? -1;
    this.musicClock = s.musicTime;
    this.touchIndex = s.touchIndex;
    this.commands = s.commands;
    this.spawns = s.spawns;
    this.items = s.items;
    this.timers = s.timers;
    this.persistentItems = s.persistentItems;
    this.persistentTimers = s.persistentTimers;
    this.timerRuns = s.timerRuns;
    this.timerWatches = s.timerWatches;
    this.countListeners = s.countListeners;
    this.eventListeners = s.eventListeners;
    this.eventStamps = s.eventStamps as Map<string, number>;
    this.stateTouch = s.stateTouch as Map<number, number>;
    this.stateOn = s.stateOn as Map<number, number>;
    this.sequenceTimes = s.sequenceTimes as Map<number, number>;
    this.runTime = s.runTime;
    this.touchActions = s.touchActions;
    this.points = s.points;
    this.pointsTouched = s.pointsTouched;
    this.labelLocks = s.labelLocks;
    this.labelShown = s.labelShown;
    this.levelTime = s.levelTime;
    this.levelTimeStopped = s.levelTimeStopped;
    this.viewX = s.viewX;
    this.viewY = s.viewY;
    this.viewReversed = s.viewReversed;
    this.yHistory = s.yHistory;
    this.yHistoryAt = s.yHistoryAt;
    this.yHistoryClock = s.yHistoryClock;
    this.lastPos = s.lastPos ?? null;
    if (this.followDy && s.followDy) this.followDy.restore(s.followDy);
    if (s.advFollow) {
      if (!this.advFollow) this.advFollow = new AdvancedFollowSystem();
      this.advFollow.restore(s.advFollow);
    } else if (this.advFollow) {
      this.advFollow.restore(
        cloneAdvFollow({
          instances: [],
          physics: new Map(),
          dirtySort: false,
          nextOrdinal: 0,
          history: { samples: 0, clock: 0, lastSample: 0, rings: new Map(), ring: new Float32Array(0), nextBase: 0 },
        }),
      );
    }
    if (!s.advMotion) this.advMotion = null;
    else {
      if (!this.advMotion) this.advMotion = new CowRows(this.level.objects.length, 3, OBJECT_CHUNK_SHIFT);
      this.advMotion.restore(s.advMotion);
    }
    this.onDeath = s.onDeath;
    // The other requests are taken within the step or the level spawn that
    // made them, so no snapshot holds one; a step that ended in a death
    // before taking them must not pass them on to the state restored here.
    this.pendingCheckpoint = s.pendingCheckpoint;
    this.pendingEnd = null;
    this.pendingRestore.length = 0;
    this.pendingTeleports.length = 0;
    this.pendingCameraMode = null;
    this.pendingGround = null;
    this.pendingRotations.length = 0;
    this.pendingPlayer.length = 0;
    this.toggleGen = s.toggleGen;
    this.rng.setSeed(s.seed);
    this.timeWarp = s.timeWarp;
    Object.assign(this.camera, cloneCamera(s.camera));
    // The ground a checkpoint puts back is made with the header's line; one
    // that is already shown is left as it is, a trigger's thin line with it.
    // [gdp GJBaseGameLayer::syncBGTextures :430724-430726]
    const groundWas = groundArtId(this.visual.ground);
    const swappedWas = this.visual.groundSwapped;
    Object.assign(this.visual, s.visual);
    this.visual.groundSwapped = groundArtId(this.visual.ground) === groundWas && swappedWas;
    // A copy again, so the snapshot survives being restored more than once.
    // [gdp PlayLayer::loadFromCheckpoint :105529-105531]
    this.visual.shader = this.visuals ? cloneShaderState(s.visual.shader) : s.visual.shader;
    this.visual.gradients = [...s.visual.gradients];
    this.visual.options = { ...s.visual.options };
    // The enter tables come back with the rest (they are replaced, never
    // changed in place, so the snapshot's own are safe to share). They are
    // part of the game's state: resetLevel sets them to the fade, then
    // loadFromCheckpoint copies the checkpoint's back over them — a practice
    // checkpoint's, or the one a start position's warm-up left, which every
    // attempt after the first loads instead of warming up again.
    // [PlayLayer::resetLevel :105832 → resetActiveEnterEffects :448610-448625,
    //  then loadLastCheckpoint or :105898-105902 → loadFromCheckpoint :105527
    //  → GJGameState::operator= :104868-104869 (+888/+900 of the state at
    //  +328, the layer's +1216/+1228); saved by createCheckpoint :105114, and
    //  for a start position once by PlayLayer::startMusic :105411-105421]
    this.pendingStarts = 0;
    for (const at of this.visual.animationStarts.values()) if (Number.isNaN(at)) this.pendingStarts++;
    if (s.colors) this.colors.restore(s.colors);
    if (this.events.length > s.eventsLen) this.events.length = s.eventsLen;
    if (moved) {
      if (changed) this.restoreDirty = changed;
      else this.allDirty = true;
      this.dirty.clear();
      this.dirtyCarried.clear();
      this.silentDirty.clear();
    }
  }

  /**
   * ownMotionMark for what a restore installs: every object the snapshot's
   * area offsets, Follow Player Y lifts or Advanced Follow pushes hold. Only
   * the chunks not shared with the state now can hold anything unmarked.
   */
  private markRestoredMotion(s: TriggerSnapshot): void {
    if (this.areaOffsets !== s.areaOffsets) for (const i of s.areaOffsets.keys()) this.markOwnMotion(i);
    const fd = this.followDy;
    if (s.followDy && (!fd || fd.current !== s.followDy)) {
      this.markOwnRows(s.followDy, fd ? fd.current : null, 1);
    }
    const am = this.advMotion;
    if (s.advMotion && (!am || am.current !== s.advMotion)) {
      this.markOwnRows(s.advMotion, am ? am.current : null, 3);
    }
    this.motionGenCounter++;
  }

  /**
   * The moved objects whose transform (objectTransform) differs between the
   * state now and snapshot `s`, plus the members of the groups still waiting
   * to be rebuilt: the objects a restore has to rebuild. Every other moved
   * object already stands where `s` puts it, since every change to what
   * objectTransform reads marks a group the object is in dirty, so rebuilding
   * it again would write the same numbers. Values are compared with Object.is,
   * so a zero changing sign counts as a change.
   */
  private changedObjects(s: TriggerSnapshot): number[] {
    const moved = this.movedObjects;
    const mark = this.movedMark;
    const out: number[] = [];
    const seen = this.changedSeen;
    const gen = ++this.changedGen;
    const add = (i: number): void => {
      if (mark[i] === 0 || seen[i] === gen) return;
      seen[i] = gen;
      out.push(i);
    };
    const addGroup = (g: number): void => {
      for (const i of this.index.groups.get(g) ?? []) add(i);
    };
    for (const g of this.dirty) addGroup(g);
    for (const i of this.dirtyCarried) add(i);
    if (this.groupM.current !== s.groupM || this.groupSpin !== s.groupSpin || this.groupScale !== s.groupScale) {
      const gm = this.groupM;
      const sameM = gm.current === s.groupM;
      const per = gm.rowsPerChunk;
      for (const g of this.movedList) {
        const am = gm.read(g);
        const bm = sameM ? am : s.groupM[Math.floor(g / per)];
        const at = gm.at(g);
        if (
          !Object.is(am[at], bm[at]) ||
          !Object.is(am[at + 1], bm[at + 1]) ||
          !Object.is(am[at + 2], bm[at + 2]) ||
          !Object.is(am[at + 3], bm[at + 3]) ||
          !Object.is(am[at + 4], bm[at + 4]) ||
          !Object.is(am[at + 5], bm[at + 5]) ||
          !Object.is(this.groupSpin[g], s.groupSpin[g]) ||
          !Object.is(this.groupScale[g * 2], s.groupScale[g * 2]) ||
          !Object.is(this.groupScale[g * 2 + 1], s.groupScale[g * 2 + 1])
        ) {
          addGroup(g);
        }
      }
    }
    const lm = this.listM;
    if ((lm ? lm.current : null) !== s.listM && this.lists) {
      // Two states can hold the same group affines and still stand a list's
      // objects in different places: the same steps in another order.
      const per = 1 << LIST_CHUNK_SHIFT;
      for (const l of this.lists.everKept) {
        const c = l >> LIST_CHUNK_SHIFT;
        const ca = lm ? lm.current[c] : null;
        const cb = s.listM ? s.listM[c] : null;
        if (ca === cb) continue;
        const at = (l & (per - 1)) * LIST_ROW;
        let same = true;
        for (let k = 0; k < LIST_ROW && same; k++) same = Object.is(ca ? ca[at + k] : 0, cb ? cb[at + k] : 0);
        if (!same) for (const i of this.lists.objects[l]) add(i);
      }
    }
    const fd = this.followDy;
    if ((fd ? fd.current : null) !== s.followDy) {
      // Only the chunks the two do not share can differ.
      const b = s.followDy;
      const per = fd ? fd.rowsPerChunk : 1;
      for (const i of moved) {
        const c = Math.floor(i / per);
        const ca = fd ? fd.current[c] : null;
        const cb = b ? b[c] : null;
        if (ca === cb) continue;
        const at = fd ? fd.at(i) : 0;
        if (!Object.is(ca ? ca[at] : 0, cb ? cb[at] : 0)) add(i);
      }
    }
    const am = this.advMotion;
    if ((am ? am.current : null) !== s.advMotion) {
      const b = s.advMotion;
      const per = am ? am.rowsPerChunk : 1;
      for (const i of moved) {
        const c = Math.floor(i / per);
        const ca = am ? am.current[c] : null;
        const cb = b ? b[c] : null;
        if (ca === cb) continue;
        const at = am ? am.at(i) : 0;
        if (
          !Object.is(ca ? ca[at] : 0, cb ? cb[at] : 0) ||
          !Object.is(ca ? ca[at + 1] : 0, cb ? cb[at + 1] : 0) ||
          !Object.is(ca ? ca[at + 2] : 0, cb ? cb[at + 2] : 0)
        ) {
          add(i);
        }
      }
    }
    if (this.areaOffsets !== s.areaOffsets) {
      const a = this.areaOffsets;
      const b = s.areaOffsets;
      for (const [i, x] of a) {
        const y = b.get(i);
        if (y === x) continue;
        if (!y || !Object.is(x[0], y[0]) || !Object.is(x[1], y[1]) || !Object.is(x[2], y[2]) || !Object.is(x[3], y[3]) || !Object.is(x[4], y[4])) add(i);
      }
      for (const i of b.keys()) if (!a.has(i)) add(i);
    }
    return out;
  }

  // --- group state -----------------------------------------------------------

  /** The affine a group's objects are carried by, as six numbers. */
  groupTransform(group: number, out: Float64Array): boolean {
    if (group < 0 || group >= this.index.groupCount) return false;
    const gm = this.groupM.read(group);
    const at = this.groupM.at(group);
    out[0] = gm[at];
    out[1] = gm[at + 1];
    out[2] = gm[at + 2];
    out[3] = gm[at + 3];
    out[4] = gm[at + 4];
    out[5] = gm[at + 5];
    return true;
  }

  groupSpinOf(group: number): number {
    return group >= 0 && group < this.index.groupCount ? this.groupSpin[group] : 0;
  }

  groupScaleOf(group: number, axis: 0 | 1): number {
    return group >= 0 && group < this.index.groupCount ? this.groupScale[group * 2 + axis] : 1;
  }

  /**
   * The turn (degrees clockwise) and the x and y scale an object's groups
   * have given it, into `out` [0..2]: what the game's processRotationActions
   * and processTransformActions add to each object's own rotation and scale.
   * A Rotate or Scale trigger with no centre object turns or scales each
   * object where it stands, which moves nothing and so leaves objectTransform's
   * affine as it was; the draw list puts this on the sprites then. An object
   * that keeps its angle (fixedAngle) gets no turn. False when there is none.
   * [gdp GJBaseGameLayer::processRotationActions :439948-440032 (no main
   *  object: the objects only spin), processTransformActions :440221,
   *  :440265-440490 (updateCustomScaleX/Y on each object)]
   */
  groupPose(objectIndex: number, out: Float64Array): boolean {
    out[0] = 0;
    out[1] = 1;
    out[2] = 1;
    if (!this.motion) return false;
    if (this.batchId !== 0 && objectIndex >= 0 && objectIndex < this.groupSig.length) {
      // As composeBatched: the same groups in the same order and the same
      // `turns` give the same three numbers, by the same sums and products,
      // and nothing read here changes until the batch ends. So each list is
      // worked out once a batch and copied after that.
      let sig = this.groupSig[objectIndex];
      if (sig === -1) sig = this.sigOf(objectIndex);
      if (sig === NO_GROUPS_SIG) return false;
      const turns = this.fixedAngle === null || this.fixedAngle[objectIndex] === 0;
      const slot = sig * 2 + (turns ? 1 : 0);
      if (slot >= this.poseStamp.length) {
        const stamp = new Int32Array(Math.max(64, (slot + 1) * 2));
        stamp.set(this.poseStamp);
        this.poseStamp = stamp;
        const memo = new Float64Array(stamp.length * POSE_SLOT);
        memo.set(this.poseMemo);
        this.poseMemo = memo;
      }
      const memo = this.poseMemo;
      const at = slot * POSE_SLOT;
      if (this.poseStamp[slot] !== this.batchId) {
        const groups = this.groupSigLists[sig];
        for (let k = 0; k < groups.length; k++) {
          const g = groups[k];
          if (!this.groupMoved(g)) continue;
          if (turns) out[0] += this.groupSpin[g];
          out[1] *= this.poseScale[g * 2];
          out[2] *= this.poseScale[g * 2 + 1];
        }
        memo[at] = out[0];
        memo[at + 1] = out[1];
        memo[at + 2] = out[2];
        this.poseStamp[slot] = this.batchId;
      } else {
        out[0] = memo[at];
        out[1] = memo[at + 1];
        out[2] = memo[at + 2];
      }
      return out[0] !== 0 || out[1] !== 1 || out[2] !== 1;
    }
    const o = this.level.objects[objectIndex];
    if (!o || o.groups.length === 0) return false;
    const turns = this.fixedAngle === null || this.fixedAngle[objectIndex] === 0;
    for (const g of o.groups) {
      if (!this.groupMoved(g)) continue;
      if (turns) out[0] += this.groupSpin[g];
      out[1] *= this.poseScale[g * 2];
      out[2] *= this.poseScale[g * 2 + 1];
    }
    return out[0] !== 0 || out[1] !== 1 || out[2] !== 1;
  }

  /**
   * What Only Move scales have spread an object's groups by, x and y, into
   * `out` [0..1]: the part of objectTransform's 2×2 that moved the object
   * and did not resize it, for the draw to take out of the sprite's shape.
   * False when there is none, and for an object that keeps its angle, whose
   * 2×2 is its own scale alone already.
   * [gdp processTransformActions :440453-440459]
   */
  carryOnlyScale(objectIndex: number, out: Float64Array): boolean {
    const carry = this.carryScale;
    if (!carry) return false;
    const o = this.level.objects[objectIndex];
    if (!o || o.groups.length === 0) return false;
    if (this.fixedAngle !== null && this.fixedAngle[objectIndex] !== 0) return false;
    let x = 1;
    let y = 1;
    for (const g of o.groups) {
      if (g <= 0 || g * 2 + 1 >= carry.length) continue;
      x *= carry[g * 2];
      y *= carry[g * 2 + 1];
    }
    out[0] = x;
    out[1] = y;
    return (x !== 1 || y !== 1) && x !== 0 && y !== 0;
  }

  groupAlphaOf(group: number): number {
    return group >= 0 && group < this.index.groupCount ? this.groupAlpha[group] : 1;
  }

  /**
   * Whether an object is switched off. A group toggle hides the object, stops
   * it colliding and stops it triggering, all at once, and an object in several
   * groups only needs one of them off. [gdp GameObject::groupWasDisabled :169906]
   */
  objectDisabled(objectIndex: number): boolean {
    if (this.toggleGen === 0) return false;
    if (this.maskGen !== this.toggleGen) this.rebuildMask();
    return this.disabledMask[objectIndex] === 1;
  }

  private rebuildMask(): void {
    this.disabledMask.fill(0);
    for (let g = 1; g < this.index.groupCount; g++) {
      if (this.groupEnabled[g] === 1) continue;
      for (const index of this.index.groups.get(g) ?? []) this.disabledMask[index] = 1;
    }
    this.maskGen = this.toggleGen;
  }

  /**
   * Groups whose transform has moved since the last time geometry was
   * rebuilt. The answer, and the lists and set in it, are the runtime's own
   * and are reused by the next call: read it before calling again.
   */
  takeDirty(): DirtyTaken {
    const out = this.dirtyTaken;
    const groups = out.groups as number[];
    const carried = out.carried as number[];
    groups.length = 0;
    carried.length = 0;
    for (const g of this.dirty) groups.push(g);
    for (const i of this.dirtyCarried) carried.push(i);
    // The silent set goes out as it is, and the one handed out last time
    // takes its place, emptied.
    const silent = this.silentDirty;
    this.silentDirty = this.silentSpare;
    this.silentDirty.clear();
    this.silentSpare = silent;
    out.all = this.allDirty;
    out.silent = silent;
    out.objects = this.restoreDirty;
    this.allDirty = false;
    this.dirty.clear();
    this.dirtyCarried.clear();
    this.restoreDirty = NO_DIRTY;
    return out;
  }

  private readonly dirtyTaken: DirtyTaken = { all: false, groups: [], silent: NO_GROUPS, objects: NO_DIRTY, carried: [] };
  /** takeDirty's other silent set: the one it handed out last. */
  private silentSpare = new Set<number>();

  private markDirty(group: number): void {
    if (group > 0 && group < this.index.groupCount) this.dirty.add(group);
  }

  /**
   * Whether anything has actually moved yet. Until the first Move, Rotate or
   * Scale trigger fires — which in most levels is a long way in, and in levels
   * 1 to 18 is never — the collision broadphase can ignore moving objects
   * entirely and stay on the path it is on today.
   */
  get hasMotion(): boolean {
    return this.motion;
  }

  /** Whether any group has been switched off, so collision has to check. */
  get hasToggles(): boolean {
    return this.toggleGen > 0;
  }

  private motion = false;
  /**
   * Groups that have actually been moved, and the objects in them.
   *
   * This is a high-water mark rather than state: restoring to before a move
   * leaves the group in the set, which costs one wasted box test and never a
   * wrong answer. It is what keeps the broadphase from scanning every object a
   * movement trigger *could* touch — 5,750 of them in Dash — when only a
   * handful have moved so far.
   */
  private readonly movedGroups = new Set<number>();
  /**
   * Objects an Advanced Follow's leader has carried that no moving group
   * holds (TriggerIndex.carriedObjects): moved objects all the same. Like
   * movedGroups it only grows.
   */
  private readonly movedCarried = new Set<number>();
  /** movedGroups as one byte a group id, for objectTransform's inner loop. */
  private readonly movedGroupFlag: Uint8Array;
  private movedList: Int32Array = new Int32Array(0);
  private activeMoving: Int32Array = new Int32Array(0);
  /** movedObjects as one byte an object. */
  private readonly movedMark: Uint8Array;
  private activeMovingStale = false;
  /**
   * movedGroups and movedCarried in the order they gained each entry, and how
   * much of each movedObjects has taken in: both only grow, so what is new
   * since the last refresh is the tail.
   */
  private readonly movedGroupOrder: number[] = [];
  private readonly movedCarriedOrder: number[] = [];
  private movedGroupsTaken = 0;
  private movedCarriedTaken = 0;
  /** Every object movedObjects has gained, in the order it gained them. Append-only. */
  private readonly movedAdded: number[] = [];

  /**
   * Objects the collision broadphase has to offer on top of the spatial hash:
   * every member of a moved group and every carried object, ascending. A new
   * array whenever it gains anything, so the identity says whether it changed.
   */
  get movedObjects(): Int32Array {
    if (this.activeMovingStale) {
      // movedMark is exactly the list so far, so the new members are the
      // unmarked ones; merged in, they give the same sorted union a rebuild
      // from the two sets would.
      const mark = this.movedMark;
      const fresh: number[] = [];
      const newGroups: number[] = [];
      const order = this.movedGroupOrder;
      for (let k = this.movedGroupsTaken; k < order.length; k++) {
        const g = order[k];
        newGroups.push(g);
        const members = this.index.groups.get(g);
        if (!members) continue;
        for (let m = 0; m < members.length; m++) {
          const i = members[m];
          if (mark[i] === 0) {
            mark[i] = 1;
            fresh.push(i);
          }
        }
      }
      this.movedGroupsTaken = order.length;
      const carried = this.movedCarriedOrder;
      for (let k = this.movedCarriedTaken; k < carried.length; k++) {
        const i = carried[k];
        if (mark[i] === 0) {
          mark[i] = 1;
          fresh.push(i);
        }
      }
      this.movedCarriedTaken = carried.length;
      fresh.sort(ascending);
      newGroups.sort(ascending);
      this.activeMoving = mergeSorted(this.activeMoving, fresh);
      this.movedList = mergeSorted(this.movedList, newGroups);
      for (let k = 0; k < fresh.length; k++) this.movedAdded.push(fresh[k]);
      this.activeMovingStale = false;
    }
    return this.activeMoving;
  }

  /**
   * Every object movedObjects has gained so far, in the order it gained them:
   * a reader that keeps how far it has read takes in only what is new.
   * Read movedObjects first to bring it up to date.
   */
  get movedAddedLog(): readonly number[] {
    return this.movedAdded;
  }

  private noteMoved(group: number): void {
    this.motion = true;
    if (!this.movedGroups.has(group)) {
      this.movedGroups.add(group);
      this.movedGroupOrder.push(group);
      if (group >= 0 && group < this.movedGroupFlag.length) this.movedGroupFlag[group] = 1;
      this.activeMovingStale = true;
      this.motionGenCounter++;
    }
  }

  /** movedCarried.add, keeping movedObjects and motionGen in step. */
  private noteCarried(i: number): void {
    if (this.movedCarried.has(i)) return;
    this.movedCarried.add(i);
    this.movedCarriedOrder.push(i);
    this.activeMovingStale = true;
    this.motionGenCounter++;
  }

  /**
   * One byte an object: has it ever had a motion of its own, one no group
   * stands for (a Follow Player Y lift, an Advanced Follow push, an area
   * offset). A high-water mark like movedGroups: set wherever such a motion
   * is written, never cleared, so it can only over-count. With movedGroups it
   * bounds what objectTransform can move (see mayHaveMoved).
   */
  private readonly ownMotionMark: Uint8Array;
  /** Bumped whenever mayHaveMoved can newly answer true for some object. */
  private motionGenCounter = 0;

  private markOwnMotion(i: number): void {
    if (this.ownMotionMark[i] === 0) {
      this.ownMotionMark[i] = 1;
      this.motionGenCounter++;
    }
  }

  /**
   * Marks every row of `rows` (an object table, OBJECT_CHUNK_SHIFT) that
   * holds anything but zeros, passing over the chunks it shares with `now`.
   */
  private markOwnRows(rows: CowRowsSnapshot, now: CowRowsSnapshot | null, stride: number): void {
    const n = this.ownMotionMark.length;
    const perChunk = 1 << OBJECT_CHUNK_SHIFT;
    for (let c = 0; c < rows.length; c++) {
      const ch = rows[c];
      if (now !== null && now[c] === ch) continue;
      for (let r = 0; r < perChunk; r++) {
        const i = c * perChunk + r;
        if (i >= n) break;
        for (let k = 0; k < stride; k++) {
          if (ch[r * stride + k] !== 0) {
            this.markOwnMotion(i);
            break;
          }
        }
      }
    }
  }

  /** Changes whenever the set of objects mayHaveMoved answers true for grows. */
  get motionGen(): number {
    return this.motionGenCounter;
  }

  /** Whether an object has ever had a motion of its own (see ownMotionMark). */
  hasOwnMotion(objectIndex: number): boolean {
    return this.ownMotionMark[objectIndex] === 1;
  }

  /**
   * False only for an object objectTransform would leave where it is (false,
   * and the identity): it has no motion of its own, no Advanced Follow
   * carried it, and none of its groups has moved.
   */
  mayHaveMoved(objectIndex: number): boolean {
    if (this.ownMotionMark[objectIndex] === 1 || this.movedCarried.has(objectIndex)) return true;
    const o = this.level.objects[objectIndex];
    if (!o) return false;
    const groups = o.groups;
    for (let k = 0; k < groups.length; k++) if (this.groupMoved(groups[k])) return true;
    return false;
  }

  /** Whether an object takes its groups' spin (see fixedAngle). */
  objectTurns(objectIndex: number): boolean {
    return this.fixedAngle === null || this.fixedAngle[objectIndex] === 0;
  }

  /** Whether an object keeps its x under a move (see lockX). */
  objectLocksX(objectIndex: number): boolean {
    return this.lockX !== null && this.lockX[objectIndex] === 1;
  }

  /** Whether a beginTransformBatch is open. */
  get transformBatchOpen(): boolean {
    return this.batchId !== 0;
  }

  /**
   * The composition of an object's groups alone, into `out` (identity first):
   * objectTransform's first part, without the object's own motion, the area
   * offsets, the fixed-angle rewrite or the x lock. False when no group of it
   * has moved. For an object with no own motion (hasOwnMotion), one that
   * turns and does not lock its x, this is objectTransform exactly.
   */
  groupListAffine(objectIndex: number, out: Float64Array): boolean {
    out[0] = 1;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    out[4] = 0;
    out[5] = 0;
    out[6] = 0;
    out[7] = 1;
    out[8] = 1;
    if (!this.motion) return false;
    const turns = this.fixedAngle === null || this.fixedAngle[objectIndex] === 0;
    if (this.batchId !== 0 && objectIndex >= 0 && objectIndex < this.groupSig.length) {
      let sig = this.groupSig[objectIndex];
      if (sig === -1) sig = this.sigOf(objectIndex);
      if (sig === NO_GROUPS_SIG) return false;
      return this.composeBatched(sig, turns, out, objectIndex);
    }
    const o = this.level.objects[objectIndex];
    if (!o || o.groups.length === 0) return false;
    return this.composeFor(objectIndex, o.groups, turns, out);
  }

  /** movedGroups.has(group). */
  private groupMoved(group: number): boolean {
    return group >= 0 && group < this.movedGroupFlag.length ? this.movedGroupFlag[group] === 1 : this.movedGroups.has(group);
  }

  // --- the tick --------------------------------------------------------------

  /**
   * The top of the game's sub-step: the spawn queue, before the buttons are
   * handled. `loading` is a step of a start position's warm-up, which runs
   * the music clock and not the level time. [gdp GJBaseGameLayer::update,
   * gd-ida-decomp.cpp:469846 → GJEffectManager::updateSpawnTriggers;
   * loadUpToPosition :469472-469474]
   */
  beginStep(dt: number, loading = false, gameDt = dt): void {
    this.loadingStep = loading;
    // The level time runs first, so the first step reads one tick, and stops
    // once the level is done. It and the music clock take the step before
    // time warp shrinks it, `dt`; the spawn queue takes the shrunk one,
    // `gameDt`. [gdp GJBaseGameLayer::update :469828-469831, the delta divided
    //  back by the warp at :469724 and :469774; the queue's v27 :469844-469846;
    //  the music clock's v15 / warp :469941]
    // The level time is a double that takes a float's worth each step, like
    // the spawn queue's clocks, so a spawn delayed half a second reads at
    // least 0.5 when it fires. [gdp :469723-469724 (v6 a float), :469774,
    //  :469831]
    if (!this.levelTimeStopped && !loading) this.levelTime += Math.fround(dt);
    if (!loading) this.runTime += Math.fround(dt); // [gdp :469829]
    this.musicClock += dt;
    if (this.spawns.length > 0) this.stepSpawns(gameDt);
  }

  /**
   * The top of a step for the tracked lastPositions (see lastPos): an object
   * the last step moved now has the place it started that step from as its
   * lastPosition, and where it stands is where this step starts it from.
   */
  private stepLastPositions(): void {
    let lp = this.lastPos as Float32Array;
    for (const [o, k] of this.lastPosSlot) {
      const p = this.objectPosition(o);
      const x = Math.fround(p[0]);
      const y = Math.fround(p[1]);
      const at = k * 4;
      if (x === lp[at] && y === lp[at + 1]) continue;
      if (this.shared) {
        this.fork();
        lp = this.lastPos as Float32Array;
      }
      lp[at + 2] = lp[at];
      lp[at + 3] = lp[at + 1];
      lp[at] = x;
      lp[at + 1] = y;
    }
  }

  /**
   * GameObject's lastPosition for an Advanced Follow's reference object: the
   * place it started this step from once the step has moved it, else what it
   * was as the step began. An object nothing tracks reads as not moved.
   */
  private objectLastPosition(index: number): [number, number] {
    const k = this.lastPosSlot.get(index);
    const lp = this.lastPos;
    const p = this.objectPosition(index);
    if (k === undefined || !lp) return p;
    const at = k * 4;
    if (Math.fround(p[0]) !== lp[at] || Math.fround(p[1]) !== lp[at + 1]) return [lp[at], lp[at + 1]];
    return [lp[at + 2], lp[at + 3]];
  }

  /**
   * How far a group's main object stands from its lastPosition, into `out`:
   * its last step's move, kept after it stops, and nothing for an object
   * that never moved or a group with no main object.
   * [gdp GJBaseGameLayer::speedForShaderTarget :424412-424423; the stamp,
   *  moveObjects :427729-427740]
   */
  groupStepMove(group: number, out: [number, number]): void {
    out[0] = out[1] = 0;
    const main = this.mainObject(group);
    if (main < 0) return;
    const p = this.objectPosition(main);
    const last = this.objectLastPosition(main);
    out[0] = p[0] - last[0];
    out[1] = p[1] - last[1];
  }

  /**
   * After the buttons and before the player moves: every live command, so a
   * press still sees the level where the last step left it. `playerY` is
   * player 1's world y as it stands now, before its own update.
   * [gdp GJBaseGameLayer::update, gd-ida-decomp.cpp:469890-469893]
   */
  stepMoves(dt: number, playerDx: number, playerDy: number, cameraDx: number, cameraDy: number, playerY: number): void {
    if (this.lastPos) this.stepLastPositions();
    if (this.timers.size > 0) this.stepTimers(dt);
    if (this.commands.length > 0) this.stepCommands(dt, playerDx, playerDy, cameraDx, cameraDy, playerY);
    else if (this.advFollow) this.stepAdvFollowOnly(dt, playerY);
    if (this.areas.length > 0 || this.areaGroups.length > 0) this.stepAreas(dt);
    if (this.visual.shakeRemaining > 0) {
      this.visual.shakeRemaining -= dt;
      if (this.visual.shakeRemaining <= 0) {
        this.visual.shakeRemaining = 0;
        this.visual.shakeStrength = 0;
      }
    }
  }

  /**
   * Fires everything player 1 has now passed on the active channel. Each
   * channel's queue only ever moves forward: there is no un-firing, and a
   * trigger's position is the one frozen when the level loaded. A trigger is
   * passed when its x is at or behind player 1's — at or ahead of it on a
   * reversed channel — or, while gameplay is rotated, the same with y. A
   * Rotate Gameplay fired here can switch the channel and turn the player,
   * and the next trigger is read on the new channel with the new turn. In a
   * platformer the player does not count at all: the x is compared, never
   * reversed, with how far the music clock would have carried a player at
   * 1x speed. `playerX`/`playerY` are player 1's world position in the
   * port's frame, `rotated` its gameplay turn.
   * [gdp GJBaseGameLayer::checkSpawnObjects :454433-454549; the platformer's
   *  point :454460-454464 via posForTime, whose speed is the float of
   *  311.580109 (GeometryDash.exe holds it three times and 311.58 never)]
   */
  checkPassed(playerX: number, playerY: number, rotated: boolean): void {
    const platformer = this.level.header.platformer;
    const refX = platformer ? Math.fround(Math.fround(this.musicClock) * PLATFORMER_TRIGGER_SPEED) : playerX;
    this.passRotated = rotated;
    for (;;) {
      const slot = this.activeSlot;
      if (slot < 0) return;
      const channel = this.index.channels[slot];
      const at = this.channelAt[slot];
      if (at >= channel.specs.length) return;
      const reversed = this.channelReversed[slot] === 1;
      let passed: boolean;
      if (platformer) {
        passed = channel.x[at] <= refX;
      } else if (this.passRotated) {
        const refY = Math.fround(playerY + GAME_GROUND_Y);
        passed = reversed ? channel.y[at] >= refY : channel.y[at] <= refY;
      } else {
        passed = reversed ? channel.x[at] >= refX : channel.x[at] <= refX;
      }
      if (!passed) return;
      this.forkChannels();
      this.channelAt[slot] = at + 1;
      const spec = channel.specs[at];
      if (this.objectDisabled(spec.index)) continue;
      this.activate(spec, 1, 0);
    }
  }

  /**
   * canTouchObject: while a channel other than 0 is active, a trigger or
   * other effect object on another non-zero channel cannot be touched.
   * [gdp GJBaseGameLayer::canTouchObject :421284-421300, the gate on every
   *  object collisionCheckObjects meets :463487]
   */
  canTouch(channel: number): boolean {
    return this.activeChannel === 0 || channel === 0 || channel === this.activeChannel;
  }

  /**
   * A Rotate Gameplay's key 171: the active channel becomes `channel`, and
   * it pops against its way when the new way is left or down.
   * [gdp GJBaseGameLayer::rotateGameplay :442819-442828]
   */
  private switchChannel(channel: number, reversed: boolean): void {
    this.activeChannel = channel;
    const slot = this.index.channelSlot.get(channel);
    this.activeSlot = slot ?? -1;
    if (slot === undefined) return;
    this.forkChannels();
    this.channelReversed[slot] = reversed ? 1 : 0;
  }

  /**
   * The active channel, set outright and leaving each channel's way alone:
   * the warm-up to a start position makes the pass-by check read the channel
   * its own walk along the level is on. [gdp GJBaseGameLayer::loadUpToPosition
   *  :469499 (+728 = +732, which PlayLayer::posForTime writes)]
   */
  setActiveChannel(channel: number): void {
    this.activeChannel = channel;
    this.activeSlot = this.index.channelSlot.get(channel) ?? -1;
  }

  /**
   * kA35 "Reset Camera" on the start position a run warms up to: the turn,
   * the static camera and the four camera edges the warm-up's camera triggers
   * left are dropped, the turn through the Camera Rotate trigger's own call
   * with 0. The zoom, the offset and the gameplay offset stay: the gameplay
   * offset goes back to 75 only in the reset before the warm-up, so one a
   * Gameplay Offset trigger set while warming up is kept.
   * [gdp GJBaseGameLayer::restoreDefaultGameplayOffsetY :430064-430067, only
   *  from resetCamera :451344-451345]
   * [gdp GJBaseGameLayer::loadStartPosObject :469562-469586 (the edge slots
   *  :469565-469568; vtable +688, as CameraTriggerGameObject::triggerObject
   *  calls it for 2015 :315599-315609; resetStaticCamera(1, 1)
   *  :448861-448887)]
   */
  resetCamera(): void {
    const cam = this.camera;
    cam.rotation = 0;
    cam.rotationTarget = 0;
    cam.rotationTween = null;
    for (const st of [cam.staticX, cam.staticY]) {
      st.on = false;
      st.tween = null;
      st.progress = 1;
      st.exitHeld = false;
    }
    cam.edgeLeft = cam.edgeRight = cam.edgeTop = cam.edgeBottom = 0;
    cam.limitLeft = cam.limitRight = cam.limitTop = cam.limitBottom = null;
  }

  /**
   * The pass-by check a reset makes before the first step, with player 1
   * where it starts: whatever is at or behind it fires at time 0. The spawn
   * guard is empty again by the first step's spawn queue.
   * [gdp PlayLayer::resetLevel :105954-105963 (not from a checkpoint or a start
   *  position), and PlayLayer::init :106486 after a start position's warm-up;
   *  GJBaseGameLayer::update clears the guard before updateSpawnTriggers
   *  :469843]
   */
  checkPassedAtReset(playerX: number, playerY: number, rotated: boolean): void {
    this.checkPassed(playerX, playerY, rotated);
    this.spawnGuard.clear();
    // The reset's own camera pass reads the edges where they are now.
    // [gdp PlayLayer::resetLevel :105980 → updateCamera(0)]
    this.resolveCameraEdges();
  }

  private forkChannels(): void {
    if (!this.channelsShared) return;
    this.channelAt = this.channelAt.slice();
    this.channelReversed = this.channelReversed.slice();
    this.channelsShared = false;
  }

  /**
   * Fires the touch triggers the player's hitbox is inside.
   *
   * Triggers have no hitbox in the object table — they are invisible and the
   * collision pass never sees them — so this is its own scan rather than part
   * of the sim's candidate loop. The list is in x order and the player moves
   * forward, so a cursor finds the window in a step or two; it is allowed to
   * walk backwards because a teleport can put the player behind it.
   * [gdp GJBaseGameLayer::playerTouchedTrigger :456781-456824]
   */
  /** The widest half-width of any touch trigger, how far left of the player the scan starts. */
  private touchReachCache = -1;
  private touchReach(): number {
    if (this.touchReachCache < 0) this.touchReachCache = this.index.touch.reduce((m, s) => Math.max(m, s.touchHw), 0);
    return this.touchReachCache;
  }

  checkTouch(x: number, y: number, half: number, player: 1 | 2): void {
    const list = this.index.touch;
    if (list.length === 0) return;
    const reach = this.touchReach();
    const x0 = x - half - reach;
    const x1 = x + half + reach;
    let at = Math.min(this.touchIndex, list.length - 1);
    while (at > 0 && list[at - 1].x >= x0) at--;
    while (at < list.length && list[at].x < x0) at++;
    this.touchIndex = at;
    for (let k = at; k < list.length; k++) {
      const spec = list[k];
      if (spec.x > x1) break;
      // The trigger's own rect, scaled: see TriggerSpec.touchHw.
      if (Math.abs(spec.x - x) > half + spec.touchHw || Math.abs(spec.y - y) > half + spec.touchHh) continue;
      if (this.objectDisabled(spec.index)) continue;
      // A UI object is in no section. [gdp addUIObject :444342-444345]
      if (this.uiAnchors.has(spec.index)) continue;
      if (!this.canTouch(spec.channel)) continue;
      if (!this.touchIsEntry(spec, player)) continue;
      this.activate(spec, player, 0);
    }
  }

  /**
   * Whether a touch on a touch trigger is one to fire on. A trigger that can
   * fire again (key 87) fires on the step a player comes into it, each
   * player by itself or both as one with key 284, and not again until a
   * whole step has gone by with that player out of it: the game stamps the
   * touch every step of the contact, forgets a stamp a step did not renew,
   * and clears the trigger's fired mark only on a touch with no stamp.
   * A stamp of step T is dropped at the end of step T + 1, so a touch is an
   * entry again from T + 2. The stamps are the State Blocks' too, and are
   * part of the snapshot, as the game keeps them in its state.
   * [gdp GJBaseGameLayer::playerTouchedTrigger :456793-456822 (the stamp
   *  :456802-456808, removeTriggeredID only with no stamp :456806-456807,
   *  the fire gate :456810-456820); GJGameState::processStateTriggers
   *  :417693-417716; EffectGameObject::triggerActivated :298093-298101]
   */
  private touchIsEntry(spec: TriggerSpec, player: 1 | 2): boolean {
    if (!spec.multi || spec.id === STATE_BLOCK_ID) return true;
    const key = spec.index * 4 + (spec.sharedPlayer ? 0 : player);
    const last = this.stateTouch.get(key);
    this.fork();
    this.stateTouch.set(key, this.tick);
    return last === undefined || last < this.tick - 1;
  }

  /** Whether the level has a State Block for the sim to ask about. */
  get hasStateBlocks(): boolean {
    return this.stateBlocks.length !== 0;
  }

  /**
   * The State Blocks (3640) a player's box is in. A State Block is always a
   * touch trigger, whatever its key 11 says, and it is tested with its own
   * box, scale and turn included, where its groups have carried it. Every
   * step a player is in it powers it on. With key 87, which the editor
   * writes for it, the step a player comes into it — each player by itself,
   * or both as one with key 284 — it spawns key 51 with no remap and is on
   * from then; without key 87 it does that for a player's first touch only.
   * `x`, `y` are the player's world position, `half` half its box.
   *
   * The setup that makes it a touch trigger also sets +1476, but the level's
   * keys are read after it, and key 87 is read whether or not it is there.
   * [gdp EffectGameObject::customSetup :302406-302409 (+1284, +1476), called
   *  just before customObjectSetup, GameObject::objectFromVector
   *  :184192-184193; customObjectSetup :298669-298676 (key 11 only when
   *  +1284 is not set), :298685-298688 (+1476 from key 87);
   *  GJBaseGameLayer::collisionCheckObjects :463671-463673 →
   *  playerTouchedTrigger :456781-456824 (powerOnObject :456791-456792, the
   *  touching map :456794-456808, the once-only gate :456810-456812, the
   *  activated mark :456823 → EffectGameObject::triggerActivated
   *  :298093-298101); EffectGameObject::triggerObject :315029-315045 →
   *  registerStateObject :442591-442625]
   */
  touchStateBlocks(x: number, y: number, half: number, player: 1 | 2): void {
    const B = this.boxB;
    for (const index of this.stateBlocks) {
      if (this.objectDisabled(index)) continue;
      this.blockBox(index, B);
      if (Math.abs(x - B[0]) > half + B[7] || Math.abs(y - B[1]) > half + B[8]) continue;
      if (B[6] !== 0 && !obbsTouch(x, y, half, half, 1, 0, B[0], B[1], B[2], B[3], B[4], B[5])) continue;
      const props = this.level.objects[index].props;
      if (this.uiAnchors.has(index)) continue;
      if (!this.canTouch(Math.trunc(Number(props[170] ?? 0)) || 0)) continue;
      this.fork();
      // powerOnObject: on for this step, whether or not it is among the
      // blocks that are on yet. [gdp :456791-456792, :164059-164065]
      this.stateTouch.set(statePowerKey(index), this.tick);
      const key = index * 4 + (props[284] === "1" ? 0 : player);
      const fresh = !this.stateTouch.has(key);
      if (props[87] === "1") {
        this.stateTouch.set(key, this.tick);
      } else {
        // Once for a player, and marked as activated on every touch, which
        // keeps a spawn from firing it. Neither mark runs out.
        if (fresh) this.stateTouch.set(key, Infinity);
        this.stateTouch.set(index * 4 + 3, Infinity);
      }
      if (fresh) this.stateBlockOn(index, 0, null);
      if (this.stateOn.has(index)) this.stateOn.set(index, this.tick);
    }
  }

  /**
   * A State Block fires: it spawns key 51, unordered, and joins the blocks
   * that are on. [gdp EffectGameObject::triggerObject :315029-315045]
   */
  private stateBlockOn(index: number, depth: number, remap: Remap): void {
    const group = clampGroupId(Math.trunc(Number(this.level.objects[index].props[51] ?? 0)) || 0);
    const outer = this.activeRemap;
    this.activeRemap = remap;
    try {
      this.spawnGroup(this.grp(group), index, false, 0, depth, remap);
    } finally {
      this.activeRemap = outer;
    }
    this.fork();
    // It is on for the step if a player has powered it this step already.
    // [gdp EnhancedGameObject::updateState :181603-181610 (+1160)]
    if (!this.stateOn.has(index)) this.stateOn.set(index, this.stateTouch.get(statePowerKey(index)) === this.tick ? this.tick : -1);
  }

  /**
   * The end of the step for the State Blocks: one that is on and that no
   * player powered this step goes off — it spawns key 71, with no remap, and
   * is on no longer — and a touch this step did not renew is forgotten, so
   * the next one is an entry again.
   * [gdp GJBaseGameLayer::update :469986-469987 → processStateObjects
   *  :421383-421441 (EnhancedGameObject::updateState :181603-181610, then
   *  vtable +912 and the erase) → EffectGameObject::stateSensitiveOff
   *  :313871-313886 (+1280, an empty remap); GJGameState::processStateTriggers
   *  :417693-417713]
   */
  processStateBlocks(): void {
    if (this.stateOn.size === 0 && this.stateTouch.size === 0) return;
    let stale = false;
    for (const powered of this.stateOn.values()) if (powered < this.tick) stale = true;
    if (!stale) for (const at of this.stateTouch.values()) if (at < this.tick) stale = true;
    if (!stale) return;
    this.fork();
    for (const [index, powered] of [...this.stateOn]) {
      if (powered >= this.tick) continue;
      this.stateOn.delete(index);
      const group = clampGroupId(Math.trunc(Number(this.level.objects[index].props[71] ?? 0)) || 0); // [gdp EffectGameObject::customObjectSetup :299859-299861]
      this.spawnGroup(group, index, false, 0, 0, null);
    }
    for (const [key, at] of this.stateTouch) if (at < this.tick) this.stateTouch.delete(key);
  }

  /** A trigger the player is standing on, when the sim already knows which one. */
  touched(objectIndex: number, player: 1 | 2): void {
    const spec = this.index.byObject.get(objectIndex);
    if (!spec || !spec.touch) return;
    // A UI or Link Visible trigger is in no section, so it is never touched.
    // [gdp GameObject::isSettingsObject :174427-174433; PlayLayer::addObject
    //  :89890-89900]
    if (isSettingsObject(spec.id)) return;
    if (this.objectDisabled(objectIndex)) return;
    if (this.uiAnchors.has(objectIndex)) return;
    if (!this.canTouch(spec.channel)) return;
    if (!this.touchIsEntry(spec, player)) return;
    this.activate(spec, player, 0);
  }

  private stepSpawns(dt: number): void {
    this.fork();
    // The game notes the queue's length first, so a spawn that queues another
    // spawn does not also step it this tick. Each record is stepped and, when
    // its clock reaches the wait, fired before the next is stepped: a Stop or
    // Pause it fires reaches the records after it, even one due this same
    // step. The fired ones leave the queue after the walk.
    // [gdp GJEffectManager::updateSpawnTriggers :484071-484097 (step, then
    //  isFinished, then the spawn, per record), the sweep :484098ff;
    //  SpawnTriggerAction::step :472760-472766 (skipped when finished +0 or
    //  paused +1); isFinished :472784-472787; controlActionsForTrigger
    //  :485018-485048 pauses or erases queued records]
    const snap = this.spawns.slice();
    let fired = false;
    for (const a of snap) {
      if (a.paused) continue;
      // Stopped by a record fired earlier in this walk.
      if (fired && !this.spawns.includes(a)) continue;
      a.elapsed += Math.fround(dt);
      if (a.elapsed < a.delay) continue;
      a.done = true;
      fired = true;
      const chain = unflatten(a.remap);
      // A group is spawned with how far its clock ran past the wait, which a
      // Spawn trigger in it takes off its own delay; a single object of an
      // ordered spawn is not handed one.
      // [gdp GJEffectManager::updateSpawnTriggers :484081-484093]
      if (a.object >= 0) this.spawnObject(a.object, 0, chain, 0);
      else this.spawnGroup(a.group, a.spawner, a.ordered, a.elapsed - a.delay, 0, chain);
    }
    if (fired) this.spawns = this.spawns.filter((a) => !a.done);
  }

  /**
   * One step of every live command, in the game's fixed passes: every scale,
   * then every rotate and aim, every dynamic move, every move and fade, then
   * Follow Player Y, and Follow last. Each pass takes its commands in the
   * order they were made.
   *
   * Every plain move's share of the step is worked out before the first
   * pass, as the game sums them for each group before it processes any. A
   * scale or rotate about a main object then takes its group's moves with
   * it: it reads its pivot, turns or scales the group about it, and adds the
   * group's whole move for the step straight after, so a later scale or
   * rotate this step that pivots on one of that group's objects finds it
   * already moved. A group claimed once is not claimed again, and one that a
   * dynamic move or aim or a keyframe animation is working on is never
   * claimed. Whatever is left lands in the move pass, so any other scale or
   * rotate pivots on its centre where it stood before this step's moves, a
   * dynamic move measures its gap before them, and a Follow sees everything
   * else this step did.
   * [gdp GJBaseGameLayer::processMoveActionsStep :469390-469401:
   *  processTransformActions, processRotationActions,
   *  processDynamicObjectActions(0), processMoveActions,
   *  processPlayerFollowActions, processFollowActions; the pivots read at
   *  :440326 and :439939, the gap at :445524-445526, and the moves applied
   *  by processMoveActions :427806-427835, which skips a claimed group
   *  :427814; the sums, GJEffectManager::prepareMoveActions :486186-486265;
   *  GJBaseGameLayer::claimMoveAction :427624-427683, called at :439940 and
   *  :440337; the groups that cannot be claimed (+205) :469379-469392]
   */
  private stepCommands(dt: number, playerDx: number, playerDy: number, cameraDx: number, cameraDy: number, playerY: number): void {
    this.fork();
    // Where each followed object stands before anything moves this step. A
    // Follow copies how far that object has moved by the time the follows
    // run — whatever moved it: a move, a rotate about some other centre, a
    // scale, a Follow ahead of it in the list — and nothing that moved it
    // outside this pass. [gdp processFollowActions :428340-428420, which
    // measures from each object's position before its first change this step;
    // that stamp is bumped at the top of processCommands :464109]
    const followFrom = this.followFrom;
    followFrom.clear();
    let followers = false;
    // Every loop here but the last passes over the opacity fades, so they
    // walk the list without them (see motionCommands).
    let view = this.motionCommands();
    for (let k = 0; k < view.length; k++) {
      const c = view[k];
      if (c.finished || c.paused || c.kind === "alpha" || commandPass(c) >= 0) continue;
      followers = true;
      if (c.kind !== "follow" || followFrom.has(c.followGroup)) continue;
      const main = this.mainObject(c.followGroup);
      followFrom.set(
        c.followGroup,
        main >= 0
          ? (() => {
              const p = this.objectPosition(main);
              return [Math.fround(p[0]), Math.fround(p[1])];
            })()
          : null,
      );
    }
    // Without kA27 "Allow Multi-Rotation" only the newest rotate on each
    // target group turns it, one fresh this step included; the older ones run
    // their clocks on and lose this step's share. A keyframe that emits a
    // turn this step joins that list after its pose pass (it registers the
    // same way, :486625-486638). A dynamic aim joins without emptying it.
    // An aim that is not dynamic is an ordinary rotate by the turn worked
    // out as it fired (runRotate), and counts here like any other.
    // A 0° rotate is done as it is made: it is listed for its first step,
    // holding the others back, and then goes.
    // [gdp GJEffectManager::prepareMoveActions :486272-486289 (with +1064 =
    //  !kA27 each rotate empties its group's list before joining it; the list
    //  is rebuilt every step, :486170), processRotationActions :439888-439901
    //  (only listed commands turn anything), stepTransformCommand
    //  :716560-716590 (the share is spent either way); the dynamic aims
    //  :445609-445643; triggerRotateCommand :443855-443902 →
    //  createRotateCommand :489608-489645, no test of the angle; a 0° one is
    //  done at once, runRotateCommand :716195ff (+112, +114), and erased
    //  after that step, prepareMoveActions :486713-486718]
    const newest = this.newestRotate;
    newest.clear();
    // Each plain move's share of this step, before anything is processed.
    const pending = this.pendingMoves;
    pending.clear();
    this.claimedMoves.clear();
    this.unclaimable.clear();
    this.claimedRotates.clear();
    this.steppedRotates.clear();
    this.rotatePairs = null;
    this.anchorsRead.clear();
    view = this.motionCommands();
    for (let k = 0; k < view.length; k++) {
      const c = view[k];
      if (c.finished) continue;
      if (c.kind === "keyframe" && !c.paused && c.anchor >= 0) this.readAnchor(c);
      if (c.kind === "keyframe" || (c.dynamic && (c.kind === "move" || c.kind === "aim"))) {
        this.unclaimable.add(c.group);
        continue;
      }
      if (c.paused || c.kind !== "move") continue;
      const wasFresh = c.fresh;
      stepCommand(c, dt);
      // The first step eases nothing (the progress is 0), but an axis locked
      // to the player or the camera moves on it like on any other.
      // [gdp GJEffectManager::prepareMoveActions :486215-486265, after step()
      //  whatever the step; GroupCommandObject2::step :716512-716516]
      const share: PendingMove = { x: 0, y: 0, done: false };
      this.moveShare(c, playerDx, playerDy, cameraDx, cameraDy, share);
      if (wasFresh && share.x === 0 && share.y === 0) share.done = true;
      pending.set(c, share);
    }
    for (let pass = 0; pass < COMMAND_PASSES; pass++) {
      if (pass === 1 && !this.multiRotation) {
        newest.clear();
        view = this.motionCommands();
        for (let k = 0; k < view.length; k++) {
          const c = view[k];
          // One a scale has claimed this step was registered all the same.
          const claimed = this.claimedRotates.has(c);
          if (c.paused || (c.finished && !claimed)) continue;
          if (c.kind === "rotate") newest.set(c.group, c);
          else if (c.kind === "keyframe" && (c.dueRotation !== 0 || claimed)) newest.set(c.group, c);
        }
      }
      view = this.motionCommands();
      for (let k = 0; k < view.length; k++) {
        const c = view[k];
        if (c.paused) continue;
        // A keyframe works its whole pose out with the scales, then hands
        // its turn to the rotate pass and its move to the move pass, as the
        // game's temporary commands do. [gdp prepareMoveActions :486588-486670]
        if (c.kind === "keyframe" && pass > 0) {
          this.handOverKeyframe(c, pass, dt);
          continue;
        }
        if (pass === 3 && c.kind === "move") {
          // Worked out before the passes; one made since then starts below.
          const share = pending.get(c);
          if (share) {
            if (!share.done && (share.x !== 0 || share.y !== 0)) this.translateGroup(c.group, share.x, share.y);
            share.done = true;
            continue;
          }
        }
        // A group's opacity fade steps once a frame, from updateVisuals.
        if (c.finished || c.kind === "alpha" || commandPass(c) !== pass) continue;
        this.stepOne(c, dt, playerDx, playerDy, cameraDx, cameraDy);
      }
    }
    pending.clear();
    if (followers) this.stepPlayerFollows(dt, playerY);
    this.stepAdvFollow(dt, playerY);
    if (followers) this.stepFollows(dt, followFrom);
    let finished = false;
    for (const c of this.commands) finished ||= c.finished;
    if (finished) this.commands = this.commands.filter((c) => !c.finished);
  }

  /**
   * this.commands without the opacity fades, in the same order, for the
   * loops in stepCommands that pass over them anyway: GRIEF runs 85 fades
   * among 122 commands. Every change to the list makes a new array (nothing
   * changes it in place), so the view is good for as long as the list is
   * the same array, and a loop that reads the view at its start walks what
   * a for-of over the list as it was then would.
   */
  private motionCommands(): readonly Command[] {
    if (this.motionViewOf !== this.commands) {
      this.motionView = this.commands.filter((c) => c.kind !== "alpha");
      this.motionViewOf = this.commands;
    }
    return this.motionView;
  }

  private motionView: readonly Command[] = [];
  private motionViewOf: readonly Command[] | null = null;

  /** A plain move's share of one step: the port's stepOne arithmetic, into `out`. */
  private moveShare(c: Command, playerDx: number, playerDy: number, cameraDx: number, cameraDy: number, out: PendingMove): void {
    const f = commandProgress(c);
    if (c.lockPlayerX) out.x = playerDx * c.modX;
    else if (c.lockCameraX) out.x = cameraDx * c.modX;
    else {
      const absX = c.dx * f;
      out.x = absX - c.appliedX;
      c.appliedX = absX;
    }
    if (c.lockPlayerY) out.y = playerDy * c.modY;
    else if (c.lockCameraY) out.y = cameraDy * c.modY;
    else {
      const absY = c.dy * f;
      out.y = absY - c.appliedY;
      c.appliedY = absY;
    }
  }

  /**
   * claimMoveAction: a scale or rotate about a main object has just worked
   * on `group`, and takes the group's plain moves of this step with it: they
   * land now, unturned and unscaled, and the move pass leaves them out. Once
   * a step for a group, and never for one a dynamic move or aim or a
   * keyframe animation is working on, whose moves wait for their own pass.
   * [gdp GJBaseGameLayer::claimMoveAction :427624-427683 (+204 claimed, +205
   *  dynamic; the step's sum +56/+64); the callers add it after the turn
   *  :439998-440003 and after the scale :440337; +205 set for each dynamic
   *  action's group, processMoveActionsStep :469379-469392, and by a
   *  keyframe's move, GJEffectManager::addMoveCalculation :477044]
   */
  private claimMove(group: number): void {
    if (this.pendingMoves.size === 0 || this.claimedMoves.has(group) || this.unclaimable.has(group)) return;
    this.claimedMoves.add(group);
    let dx = 0;
    let dy = 0;
    let any = false;
    for (const [c, share] of this.pendingMoves) {
      if (share.done || c.group !== group) continue;
      share.done = true;
      dx += share.x;
      dy += share.y;
      any = true;
    }
    if (any && (dx !== 0 || dy !== 0)) this.translateGroup(group, dx, dy);
  }

  /**
   * claimRotationAction: every rotate registered this step for the pair
   * (target group, centre group) that nothing has claimed yet is claimed
   * now, and its turn for the step goes into one total, so the group is
   * turned once, about the centre as it stands at this moment. The second
   * total is what the objects themselves turn by: the same, less the rotates
   * that lock object rotation. `self` is the caller, already counted.
   *
   * Without kA27 each rotate empties its pair's list as it joins, so only
   * the pair's newest is there. A keyframe's turn of the step registers the
   * same way. A claimed rotate still runs its clock and still finishes; its
   * own place in the list then does nothing.
   * [gdp GJBaseGameLayer::claimRotationAction :439607-439800 (the sum over
   *  the unclaimed, +424, :439701-439723; +184 keeps a turn out of the
   *  objects' total; the key erased :439779-439798);
   *  GJEffectManager::registerRotationCommand :481210-481252 (the map at
   *  +1016, emptied first with +1064); a keyframe's temporary command
   *  :486620-486638; the callers, processRotationActions :439924-439936 and
   *  processTransformActions :440334-440336]
   */
  private claimRotates(group: number, centre: number, self: Command | null, dt: number): void {
    const out = this.claimedTurn;
    out[0] = 0;
    out[1] = 0;
    const multi = this.multiRotation;
    let last: Command | null = null;
    // The step's rotates and keyframes by pair, in the list's order, made
    // at the step's first claim; most pairs have the one.
    let pairs = this.rotatePairs;
    if (!pairs) {
      pairs = this.rotatePairs = new Map();
      for (const o of this.commands) {
        if (o.kind !== "rotate" && o.kind !== "keyframe") continue;
        const key = o.group * 1048576 + o.centre;
        const list = pairs.get(key);
        if (list) list.push(o);
        else pairs.set(key, [o]);
      }
    }
    const list = pairs.get(group * 1048576 + centre);
    if (!list || (list.length === 1 && list[0] === self)) return;
    for (const o of list) {
      if (o.paused) continue;
      const claimed = this.claimedRotates.has(o);
      if (o.finished && !claimed && o !== self) continue;
      if (o.kind !== "rotate" && !(o.kind === "keyframe" && (o.dueRotation !== 0 || claimed))) continue;
      if (multi) this.claimRotate(o, self, dt);
      else last = o;
    }
    if (last) this.claimRotate(last, self, dt);
  }

  private claimRotate(o: Command, self: Command | null, dt: number): void {
    if (o === self || this.claimedRotates.has(o)) return;
    this.claimedRotates.add(o);
    let share: number;
    let locked = false;
    if (o.kind === "keyframe") {
      share = o.dueRotation;
      o.dueRotation = 0;
    } else {
      // One the pass has already been to had no turn this step, or it would
      // have made this claim itself.
      share = this.steppedRotates.has(o) ? 0 : this.rotateShare(o, dt);
      locked = o.lockRotation;
    }
    this.claimedTurn[0] += share;
    if (!locked) this.claimedTurn[1] += share;
  }

  /** A rotate's clock for one step, and the turn that step gives it: stepOne's arithmetic. */
  private rotateShare(c: Command, dt: number): number {
    const wasFresh = c.fresh;
    stepCommand(c, dt);
    this.steppedRotates.add(c);
    if (c.angle === 0) {
      c.finished = true;
      return 0;
    }
    if (wasFresh) return 0;
    const abs = c.angle * commandProgress(c);
    const step = abs - c.appliedAngle;
    c.appliedAngle = abs;
    return step;
  }

  /**
   * Where the players stand for an area centred on one, in the port's frame,
   * before this step's update: player 2 only while a dual is on.
   */
  setAreaPlayers(x1: number, y1: number, p2: [number, number] | null, angle1 = 0, angle2 = 0): void {
    // A dual ending drops player 2's Ghost Trail with the player; starting
    // one does not copy player 1's. [toggleGhostEffect :92269-92276]
    if (!p2) this.visual.ghostTrail2 = false;
    this.areaP1x = x1;
    this.areaP1y = y1;
    this.areaP2 = p2;
    this.dualOn = p2 !== null;
    this.areaP1Angle = angle1;
    this.areaP2Angle = angle2;
  }

  /**
   * Whether a dual is on (+870) for the triggers that only touch player 2
   * then: set with the players each step, and at once when a dual starts.
   */
  private dualOn = false;

  /**
   * A dual has just started: player 2 takes player 1's hidden flag, and the
   * rest of this step's triggers see the dual.
   * [gdp PlayerObject::spawnFromPlayer :153371-153374]
   */
  dualStarted(): void {
    this.dualOn = true;
    this.visual.hidden2 = this.visual.hidden1;
  }

  /** Whether the step under way is one of a start position's warm-up (beginStep). */
  private loadingStep = false;
  /** The players' own angles, for a Rotate that follows a player's. */
  private areaP1Angle = 0;
  private areaP2Angle = 0;

  // --- area triggers ---------------------------------------------------------

  /**
   * Area Move, Rotate and Scale, as the last part of the move step: every
   * push from the last step comes back out, then each running area, scales
   * first, then rotates, then moves, measures every object of its group from
   * its centre and pushes it by however much of its effect that distance
   * leaves. An object a later area reaches is measured where the earlier ones
   * this step have already put it.
   * [gdp processMoveActionsStep :469390-469401 → processAreaActions
   *  :469272-469352 → processAreaEffects :468901-469250; the push taken out
   *  before an object is measured, processAreaMoveGroupAction :437614]
   */
  /**
   * Area Move, Rotate and Scale only — once per physics step. Fade and Tint
   * run from updateVisuals, once a frame, as processAreaVisualActions does.
   * [gdp processAreaActions :469272-469352]
   */
  private stepAreas(dt: number): void {
    this.fork();
    const before = this.areaGroups;
    const pushed = this.areaOffsets;
    const offsets = new Map<number, AreaOffset>();
    const groups = new Set<number>();
    this.areaOffsets = offsets;
    for (const kind of [2, 1, 0] as const) {
      for (const a of this.areas) {
        // A paused area is passed over whole. [gdp processAreaEffects :468945-468946]
        if (a.kind === kind && !a.paused) this.stepAreaMotion(a, dt, offsets, groups);
      }
    }
    // What a led piece took along that no moving group holds: rebuilt as its
    // push goes and as it comes.
    const carried = this.index.carriedObjects;
    if (carried.size > 0) {
      for (const i of pushed.keys()) if (carried.has(i)) this.dirtyCarried.add(i);
      for (const i of offsets.keys()) {
        if (!carried.has(i)) continue;
        this.motion = true;
        this.dirtyCarried.add(i);
        this.noteCarried(i);
      }
    }
    for (const g of before) this.markDirty(g);
    for (const g of groups) {
      this.noteMoved(g);
      this.markDirty(g);
    }
    this.areaGroups = groups.size > 0 ? [...groups] : [];
  }

  /** Area Fade and Tint, once a frame. [gdp processAreaVisualActions :470151-470155] */
  private stepAreaVisuals(dt: number): void {
    let any = false;
    for (const a of this.areas) {
      if (a.kind >= 3) {
        any = true;
        break;
      }
    }
    if (!any && this.areaVisuals.size === 0) return;
    // Tweens and the dual-easing counter mutate the instances; fork so a
    // checkpoint that shares them is not stepped.
    if (any) this.fork();
    const visuals = new Map<number, AreaVisual>();
    const fadeAt = new Map<number, number>();
    for (const kind of [3, 4] as const) {
      for (const a of this.areas) {
        // [gdp processAreaEffects :468945-468946]
        if (a.kind === kind && !a.paused) this.stepAreaVisual(a, dt, visuals, fadeAt);
      }
    }
    this.areaVisuals = visuals.size > 0 ? visuals : NO_AREA_VISUALS;
  }

  private stepAreaTweens(a: AreaInstance, dt: number): void {
    // Edit Area's tweens land first. [gdp updateTransitions :717056-717096]
    if (a.tweens.length === 0) return;
    for (const t of a.tweens) {
      t.elapsed += dt;
      const value =
        t.elapsed < t.duration ? t.from + (t.to - t.from) * areaEase(t.elapsed / t.duration, t.easing, t.rate) : t.to;
      this.setAreaValue(a, t.key, value);
    }
    a.tweens = a.tweens.filter((t) => t.elapsed < t.duration);
  }

  /**
   * The centre an area measures from: a group's main object, a player, or one
   * of the nine screen anchors (key 538 ≤ −3).
   * [gdp processAreaEffects :468953-469044]
   */
  private areaCentrePoint(centre: number): [number, number] | null {
    if (centre === -1 || centre === -2) {
      if (centre === -2 && this.areaP2) return this.areaP2;
      return [this.areaP1x, this.areaP1y];
    }
    if (centre < 0) {
      const box = this.areaViewBox();
      let ax: number;
      let ay: number;
      switch (centre) {
        case -4:
          ax = 0;
          ay = 0;
          break;
        case -5:
          ax = 0;
          ay = box.h * 0.5;
          break;
        case -6:
          ax = 0;
          ay = box.h;
          break;
        case -7:
          ax = box.w * 0.5;
          ay = 0;
          break;
        case -8:
          ax = box.w * 0.5;
          ay = box.h;
          break;
        case -9:
          ax = box.w;
          ay = 0;
          break;
        case -10:
          ax = box.w;
          ay = box.h * 0.5;
          break;
        case -11:
          ax = box.w;
          ay = box.h;
          break;
        default:
          ax = box.w * 0.5;
          ay = box.h * 0.5;
          break;
      }
      return [box.left + ax, box.bottom + ay];
    }
    const main = this.mainObject(centre);
    if (main < 0) return null;
    return this.objectPosition(main);
  }

  /**
   * The view as area screen centres use it: a 16:9 window about the camera
   * that follows player 1, the same size objectActive uses.
   * [gdp processAreaEffects :469006-469008; objectActive below]
   */
  private areaViewBox(): { left: number; bottom: number; w: number; h: number } {
    const cam = this.camera;
    const zoom = Math.min(8, Math.max(0.1, cam.zoom));
    const h = VIEW_UNITS_HIGH / zoom;
    const w = (h * 16) / 9;
    const go = this.passRotated ? cam.gameplayOffsetY : cam.gameplayOffsetX;
    const raw = this.passRotated ? cam.gameplayOffsetYRaw : cam.gameplayOffsetXRaw;
    const lead = ((this.viewReversed ? -1 : 1) * go) / (raw ? 1 : zoom);
    const cx = (cam.staticX.on ? cam.staticX.target : this.viewX + (this.passRotated ? 0 : lead)) + cam.offsetX;
    const cy = (cam.staticY.on ? cam.staticY.target : this.viewY + (this.passRotated ? lead : 0)) + cam.offsetY;
    return { left: cx - w / 2, bottom: cy - h / 2, w, h };
  }

  private stepAreaMotion(a: AreaInstance, dt: number, offsets: Map<number, AreaOffset>, groups: Set<number>): void {
    this.stepAreaTweens(a, dt);
    const centre = this.areaCentrePoint(a.centre);
    if (!centre) return;
    let [cx, cy] = centre;
    const v = a.vals;
    a.counter += 2;
    if (a.axis !== 0) {
      v[252] = v[220];
      v[253] = v[221];
    }
    cx += v[220];
    cy += v[252];
    if (a.twoSided) v[263] = -Math.abs(v[263]);
    // A group with led pieces goes in two passes: the objects on their own,
    // then the leaders, each measured as one object and its effect given to
    // the whole of what it leads.
    // [gdp processAreaEffects :469172-469192 (the instance's slot +192; the
    //  lists at slot − 1 and slot), the last argument of each group action]
    const split = this.index.targetGroup(a.group, a.noParents === true, a.noLinked === true);
    if (split) {
      this.stepAreaMembers(a, split.plain, null, cx, cy, offsets, groups);
      this.stepAreaMembers(a, split.leaders, split, cx, cy, offsets, groups);
      return;
    }
    const members = this.index.groups.get(a.group);
    if (!members) return;
    this.stepAreaMembers(a, members, null, cx, cy, offsets, groups);
  }

  /**
   * One pass of an area over `members`. With `split` they are leaders: each
   * is measured, and what it would get goes to every object it leads instead
   * — the move as it is, the turn and the scale about the piece's origin
   * object — the leader among them unless the trigger has key 539.
   * [gdp processAreaMoveGroupAction :437650-437684; processAreaRotateGroupAction
   *  :437472-437487 → rotateAreaObjects :437242-437337;
   *  processAreaTransformGroupAction :437172-437186 → transformAreaObjects
   *  :436903-437048; getTargetGroup :425821-425827, getTargetGroupOrigin
   *  :425846-425852]
   */
  private stepAreaMembers(
    a: AreaInstance,
    members: readonly number[],
    split: TargetGroup | null,
    cx: number,
    cy: number,
    offsets: Map<number, AreaOffset>,
    groups: Set<number>,
  ): void {
    const v = a.vals;
    const rand = this.areaRand as AreaRandom;
    const movingGroups = this.index.movingGroups;
    const moving = this.movingGroupFlags();
    // An object's groups need adding to `groups` once a call: a.group is the
    // same throughout, and adding what a set holds changes neither what it
    // holds nor its order.
    if (this.pushedGen === null) this.pushedGen = new Int32Array(this.level.objects.length);
    const pushed = this.pushedGen;
    const gen = ++this.pushGen;
    // The push on one object of a led piece, made if it has none yet.
    const pushOn = (c: number): AreaOffset => {
      let off = offsets.get(c);
      if (!off) {
        off = [0, 0, 0, 1, 1];
        offsets.set(c, off);
        this.markOwnMotion(c);
      }
      if (pushed[c] === gen) return off;
      pushed[c] = gen;
      const own = this.level.objects[c].groups;
      for (let k = 0; k < own.length; k++) {
        const g = own[k];
        if (g === a.group || (g >= 0 && g < moving.length ? moving[g] === 1 : movingGroups.has(g))) groups.add(g);
      }
      return off;
    };
    for (const i of members) {
      const [ox, oy] = this.objectPosition(i);
      const length = v[222] + v[223] * variance(rand, i, 223);
      const { v: at, side } = areaValue(
        a.axis,
        ox,
        oy,
        cx,
        cy,
        v[221] * variance(rand, i, 221),
        v[253] * variance(rand, i, 253),
        length,
        v[263],
        v[264],
        v[282],
        a.invert,
      );
      if (at >= 1) {
        if (a.dual) a.sides.set(i, 0);
        continue;
      }
      const strength = 1 - this.areaEased(a, i, at, side);
      const piece = split ? (split.carried.get(i) ?? [i]) : null;
      const skip = a.skipMeasured === true ? i : -1;
      let off = offsets.get(i);
      const fresh = off === undefined;
      if (!off) off = [0, 0, 0, 1, 1];
      if (a.kind === 0) {
        // [gdp processAreaMoveGroupAction :437621-437748]
        let dx: number;
        let dy: number;
        if (a.xy) {
          dx = (v[237] + v[238] * variance(rand, i, 238)) * strength;
          dy = (v[239] + v[240] * variance(rand, i, 240)) * strength;
        } else {
          let dist = v[218] + v[219] * variance(rand, i, 219);
          if (dist === 0) continue;
          let ux: number;
          let uy: number;
          if (a.radial) {
            const rx = ox - cx;
            const ry = oy - cy;
            const len = Math.hypot(rx, ry);
            const soft = Math.max(v[288], 0);
            if (len < soft) dist *= len / soft;
            ux = len <= 0 ? 0 : rx / len;
            uy = len <= 0 ? 0 : ry / len;
          } else {
            // Angle 0 points down. [ccpForAngle((deg - 90) * pi/180)]
            const rad = (v[231] + v[232] * variance(rand, i, 232) - 90) * 0.017453;
            ux = Math.cos(rad);
            uy = Math.sin(rad);
          }
          dx = dist * strength * ux;
          dy = dist * strength * uy;
        }
        if (dx === 0 && dy === 0) continue;
        if (piece) {
          for (const c of piece) {
            if (c === skip) continue;
            const to = pushOn(c);
            to[0] += dx;
            to[1] += dy;
          }
          continue;
        }
        off[0] += dx;
        off[1] += dy;
      } else if (a.kind === 1) {
        // [gdp processAreaRotateGroupAction :437436-437488]
        const turn = (v[270] + v[271] * variance(rand, i, 271)) * strength;
        if (turn === 0) continue;
        if (piece && split) {
          this.rotateAreaObjects(split.origin.get(i) ?? i, piece, skip, turn, pushOn);
          continue;
        }
        off[2] += turn;
      } else {
        // [gdp processAreaTransformGroupAction :437141-437208]
        const sx = v[233] + v[234] * variance(rand, i, 234);
        const sy = v[235] + v[236] * variance(rand, i, 236);
        if (sx === 0 && sy === 0) {
          // Nothing to scale by is a scale of 1 for a led piece. [:437150-437154]
          continue;
        }
        if (piece && split) {
          this.transformAreaObjects(split.origin.get(i) ?? i, piece, skip, (sx - 1) * strength + 1, (sy - 1) * strength + 1, pushOn);
          continue;
        }
        off[3] *= (sx - 1) * strength + 1;
        off[4] *= (sy - 1) * strength + 1;
      }
      if (fresh) {
        offsets.set(i, off);
        this.markOwnMotion(i);
      }
      groups.add(a.group);
    }
  }

  /** index.movingGroups as one byte a group id: it is fixed at load. */
  private movingGroupFlags(): Uint8Array {
    let f = this.movingFlags;
    if (f === null) {
      f = this.movingFlags = new Uint8Array(this.index.groupCount);
      for (const g of this.index.movingGroups) if (g >= 0 && g < f.length) f[g] = 1;
    }
    return f;
  }

  private movingFlags: Uint8Array | null = null;
  /** stepAreaMembers' pass each object's groups were last added in (pushGen). */
  private pushedGen: Int32Array | null = null;
  private pushGen = 0;

  /**
   * rotateAreaObjects: an Area Rotate's turn for a led piece. Each object is
   * swung by `turn` degrees, clockwise, about where the piece's origin object
   * stands now, and turns by as much itself if it may turn at all.
   * [gdp GJBaseGameLayer::rotateAreaObjects :437242-437337 (the swing through
   *  moveAreaObject :437318, the turn behind +728 :437319-437330)]
   */
  private rotateAreaObjects(origin: number, piece: readonly number[], skip: number, turn: number, pushOn: (c: number) => AreaOffset): void {
    const [px, py] = this.objectPosition(origin);
    const rad = (-turn * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    for (const c of piece) {
      if (c === skip) continue;
      const [qx, qy] = this.objectPosition(c);
      const tx = qx - px;
      const ty = qy - py;
      const to = pushOn(c);
      to[0] += px + tx * cos - ty * sin - qx;
      to[1] += py + tx * sin + ty * cos - qy;
      if (this.fixedAngle === null || this.fixedAngle[c] === 0) to[2] += turn;
    }
  }

  /**
   * transformAreaObjects: an Area Scale's factors for a led piece. Each
   * object's place is scaled away from where the piece's origin object stands
   * now, and its own size and angle are read back off its matrix scaled the
   * same way: for an object that is not turned, or factors that are equal,
   * that is its scale times the factors and no turn; a turned object under
   * unequal factors changes size by how the factors fall along its own axes,
   * and its angle follows its y axis (rotation X). The game keeps the two
   * axes' angles apart, which leaves such an object skewed; here it gets the
   * one angle.
   * [gdp GJBaseGameLayer::transformAreaObjects :436903-437048: the child
   *  matrix and its concatenation :436975-437002, the move :437003, the new
   *  scales and angles :437004-437016, added as changes :437017-437043; a
   *  node's matrix, cocos2d CCNode::nodeToParentTransform]
   */
  private transformAreaObjects(
    origin: number,
    piece: readonly number[],
    skip: number,
    fx: number,
    fy: number,
    pushOn: (c: number) => AreaOffset,
  ): void {
    const [px, py] = this.objectPosition(origin);
    const m = this.areaScratch;
    for (const c of piece) {
      if (c === skip) continue;
      const [qx, qy] = this.objectPosition(c);
      this.objectTransform(c, m);
      const angle = this.level.objects[c].rotation + m[6];
      const to = pushOn(c);
      to[0] += (fx - 1) * (qx - px);
      to[1] += (fy - 1) * (qy - py);
      if (angle === 0 || fx === fy) {
        to[3] *= fx;
        to[4] *= fy;
        continue;
      }
      // The node's x axis is (cos, sin) of minus its angle, its y axis
      // (−sin, cos); the parent scales x by fx and y by fy.
      const rad = (-angle * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      to[3] *= Math.hypot(cos * fx, sin * fy);
      to[4] *= Math.hypot(sin * fx, cos * fy);
      const turned = -((Math.atan2(cos * fy, -sin * fx) * 180) / Math.PI - 90) - angle;
      const change = wrapDegrees(turned);
      if (Math.abs(change) > 1e-9 && (this.fixedAngle === null || this.fixedAngle[c] === 0)) to[2] += change;
    }
  }

  private stepAreaVisual(
    a: AreaInstance,
    dt: number,
    visuals: Map<number, AreaVisual>,
    fadeAt: Map<number, number>,
  ): void {
    this.stepAreaTweens(a, dt);
    const centre = this.areaCentrePoint(a.centre);
    if (!centre) return;
    let [cx, cy] = centre;
    const v = a.vals;
    a.counter += 2;
    if (a.axis !== 0) {
      v[252] = v[220];
      v[253] = v[221];
    }
    cx += v[220];
    cy += v[252];
    if (a.twoSided) v[263] = -Math.abs(v[263]);
    // A group with led pieces goes in two passes, as the moving areas do:
    // the objects on their own, then the leaders, each measured as one
    // object and its opacity or tint given to everything it leads.
    // [gdp processAreaEffects :469172-469192; processAreaFadeGroupAction
    //  :427023-427052; processAreaTintGroupAction :427209-427233,
    //  :427327-427345 → getTargetGroup :425821-425827]
    const split = this.index.targetGroup(a.group, a.noParents === true, a.noLinked === true);
    const members = split ? split.plain : this.index.groups.get(a.group);
    if (!members) return;
    const rand = this.areaRand as AreaRandom;
    for (let pass = 0; pass < (split ? 2 : 1); pass++) {
      for (const i of pass === 0 ? members : split!.leaders) {
        const [ox, oy] = this.objectPosition(i);
        const length = v[222] + v[223] * variance(rand, i, 223);
        const { v: at } = areaValue(
          a.axis,
          ox,
          oy,
          cx,
          cy,
          v[221] * variance(rand, i, 221),
          v[253] * variance(rand, i, 253),
          length,
          v[263],
          v[264],
          v[282],
          a.invert,
        );
        if (pass === 0) this.areaVisual(a, i, at, visuals, fadeAt);
        else for (const c of split!.carried.get(i) ?? [i]) this.areaVisual(a, c, at, visuals, fadeAt);
      }
    }
  }

  /**
   * An Area Fade or Tint reaching one object, at `at` of the way out (not
   * eased). A fade sets the opacity from key 286 at the centre to key 275 at
   * the edge and beyond, and of the fades on an object in one step the one it
   * is deepest into wins. A tint inside its area mixes key 265's share of its
   * channel in at the centre, less further out, or with key 278 shifts by its
   * HSV, scaled the same way.
   * [gdp processAreaFadeGroupAction :426992-427057 → GameObject::setAreaOpacity
   *  :167548-167566; processAreaTintGroupAction :427159-427395;
   *  EnterEffectInstance::loadValuesFromObject :717866-717869 (+120 key 265,
   *  +128 key 275, +132 key 286)]
   */
  private areaVisual(a: AreaInstance, i: number, at: number, visuals: Map<number, AreaVisual>, fadeAt: Map<number, number>): void {
    const v = a.vals;
    let entry = visuals.get(i);
    if (a.kind === 3) {
      const best = fadeAt.get(i);
      if (best !== undefined && at >= best) return;
      fadeAt.set(i, at);
      if (!entry) visuals.set(i, (entry = { opacity: undefined, tints: [] }));
      entry.opacity = Math.max(0, Math.min(1, v[286] + (v[275] - v[286]) * at));
      return;
    }
    const tint = a.tint;
    if (!tint || at >= 1 || (!tint.main && !tint.detail)) return;
    if (!entry) visuals.set(i, (entry = { opacity: undefined, tints: [] }));
    entry.tints.push({ ...tint, value: at, percent: v[265] });
  }

  /** What the Area Fade and Tint triggers do to an object this step, if anything. */
  areaVisualOf(objectIndex: number): AreaVisual | undefined {
    return this.areaVisuals.size > 0 ? this.areaVisuals.get(objectIndex) : undefined;
  }

  /**
   * One object's eased distance. With dual easing the side of the centre it
   * is on picks the curve, and the side it was on last step holds until it
   * is clear of the ends.
   * [gdp GJBaseGameLayer::getEasedAreaValue :426878-426945]
   */
  private areaEased(a: AreaInstance, object: number, at: number, side: boolean): number {
    if (!a.dual) return areaEase(at, a.easing, a.rate);
    let s = side;
    if (at > 0.01 && at < 0.99) {
      const c = a.counter;
      const tag = a.sides.get(object) ?? 0;
      if (tag === c - 2) s = false;
      else if (tag === c - 1) s = true;
      a.sides.set(object, c + (s ? 1 : 0));
    }
    return s ? areaEase(at, a.easing, a.rate) : areaEase(at, a.easing2, a.rate2);
  }

  /**
   * Area Move, Rotate or Scale fired: a fresh instance, or the same trigger's
   * running one reloaded when it targets the same groups. A non-zero Area
   * Effect ID replaces whichever running area had it.
   * [gdp GJBaseGameLayer::addAreaEffect :467774-467869; key 226 and key 342
   *  read over keys 51, 71 and 538 at customObjectSetup :300240-300259;
   *  compEnterEffectSort :415080-415095]
   */
  private runArea(spec: TriggerSpec, kind: 0 | 1 | 2 | 3 | 4): void {
    if (!this.areaRand) return;
    this.fork();
    const group = this.grp(int(spec, 226) || spec.target);
    let centreGroup = spec.target2; // as written [gdp EnterEffectObject::customObjectSetup :300105-300108]
    let centreOverride = int(spec, 538);
    const alias = int(spec, 342);
    if (alias > 0) centreGroup = alias;
    else if (alias < 0) centreOverride = alias;
    centreGroup = this.grp(centreGroup);
    const controlId = int(spec, 534);
    const vals: Record<number, number> = {};
    for (const k of AREA_FIELDS) vals[k] = num(spec, k);
    const same = this.areas.find(
      (a) => a.source === spec.index && a.group === group && a.centreGroup === centreGroup && a.controlId === controlId,
    );
    if (same) {
      same.vals = vals;
      // The reload also drops every Edit Area tween still running and puts
      // the tint's HSV back to the trigger's own.
      // [gdp EnterEffectInstance::loadValuesFromObject :717871-717890]
      same.tweens = [];
      if (same.tint?.hsv) same.tint = { ...same.tint, hsv: parseHsv(spec.props[49]) ?? same.tint.hsv };
      return;
    }
    const effectId = int(spec, 225);
    let list = this.areas;
    if (effectId > 0) {
      const at = list.findIndex((a) => a.kind === kind && a.effectId === effectId);
      if (at >= 0) list = list.filter((_, j) => j !== at);
    }
    const area: AreaInstance = {
      source: spec.index,
      kind,
      group,
      centreGroup,
      centre: centreOverride !== 0 ? centreOverride : centreGroup,
      controlId,
      effectId,
      priority: int(spec, 341),
      axis: int(spec, 262),
      xy: flag(spec, 241),
      radial: flag(spec, 287),
      dual: flag(spec, 261),
      invert: flag(spec, 276),
      twoSided: flag(spec, 283),
      easing: int(spec, 242),
      rate: areaRate(num(spec, 243)),
      easing2: int(spec, 248),
      rate2: areaRate(num(spec, 249)),
      vals,
      tweens: [],
      counter: 0,
      sides: new Map(),
      paused: false,
      noParents: flag(spec, 280),
      noLinked: flag(spec, 281),
      skipMeasured: flag(spec, 539),
      // [gdp EnterEffectObject::customObjectSetup :300089-300092 (260),
      //  :300185-300212 (65, 66, 278 with 49)]
      tint:
        kind === 4
          ? { channel: int(spec, 260), main: !flag(spec, 66), detail: !flag(spec, 65), hsv: flag(spec, 278) ? parseHsv(spec.props[49]) : null }
          : null,
    };
    this.areas = [...list, area].sort((x, y) => y.priority - x.priority);
  }

  /**
   * One stored field of a running area, by level key, or one part of an Area
   * Tint's HSV by its own id. The tint is replaced, not written in place: a
   * checkpoint's copy of the area shares it.
   * [gdp EnterEffectInstance::setValue :716937-717037; slots 28-30 land on
   *  the live HSV at updateTransitions :717093-717095]
   */
  private setAreaValue(a: AreaInstance, key: number, value: number): void {
    if (key >= 0) {
      a.vals[key] = value;
      return;
    }
    const tint = a.tint;
    if (!tint?.hsv) return;
    const part = key === AREA_HSV_H ? "h" : key === AREA_HSV_S ? "s" : "v";
    a.tint = { ...tint, hsv: { ...tint.hsv, [part]: value } };
  }

  /**
   * An Edit Area's change to one field. With no duration it is written now,
   * and a tween already running on that field stays and goes on stepping;
   * otherwise it takes the place of that tween and starts from `from`.
   * [gdp EnterEffectInstance::animateValue :717261-717265 (written now),
   *  :717266-717339 (the old one out), :717340-717391 (the new one in)]
   */
  private animateAreaValue(
    a: AreaInstance,
    key: number,
    from: number,
    to: number,
    duration: number,
    easing: number,
    rate: number,
  ): void {
    if (duration <= 0) {
      this.setAreaValue(a, key, to);
      return;
    }
    a.tweens = a.tweens.filter((t) => t.key !== key);
    a.tweens.push({ key, from, to, elapsed: 0, duration, easing, rate });
  }

  /**
   * Edit Area: the running areas started by the triggers in key 51's group,
   * or with key 355 the one with that Area Effect ID, tween every field this
   * trigger sets to its value over key 10 seconds.
   * With key 278 it also takes an Area Tint's HSV to key 49's: the hue,
   * saturation and brightness only.
   * [gdp triggerAreaEffectAnimation :426494-426620; loadTransitions
   *  :717409-717773 (HSV :717745-717773, from customObjectSetup
   *  :300193-300210)]
   */
  private runAreaEdit(spec: TriggerSpec): void {
    if (this.areas.length === 0) return;
    this.fork();
    const target = this.grp(int(spec, 226) || spec.target);
    const byId = flag(spec, 355);
    const sources = byId ? null : new Set(this.index.groups.get(target) ?? []);
    const taken = new Set<number>();
    const duration = num(spec, 10);
    const easing = int(spec, 242);
    const rate = areaRate(num(spec, 243));
    const hsv = flag(spec, 278) ? (parseHsv(spec.props[49]) ?? { h: 0, s: 1, v: 1 }) : null;
    for (const a of this.areas) {
      if (byId) {
        if (a.effectId !== target || (target > 0 && taken.has(a.kind))) continue;
        taken.add(a.kind);
      } else if (!sources?.has(a.source)) continue;
      for (const k of AREA_EDITABLE) {
        const raw = spec.props[k];
        if (raw === undefined) continue;
        const to = Number(raw);
        if (!Number.isFinite(to) || to === AREA_UNSET) continue;
        this.animateAreaValue(a, k, a.vals[k], to, duration, easing, rate);
      }
      // The HSV last, and only on a tint that shifts by one: the area's own
      // key 278 picks that, not the edit's. [gdp loadTransitions :717745-717773]
      const own = a.kind === 4 ? a.tint?.hsv : null;
      if (hsv && own) {
        this.animateAreaValue(a, AREA_HSV_H, own.h, hsv.h, duration, easing, rate);
        this.animateAreaValue(a, AREA_HSV_S, own.s, hsv.s, duration, easing, rate);
        this.animateAreaValue(a, AREA_HSV_V, own.v, hsv.v, duration, easing, rate);
      }
    }
  }

  /**
   * Area Stop: the running area whose Area Effect ID is this trigger's key 51
   * goes, one of each kind.
   * [gdp dispatch :315001 → controlAreaEffectWithID :467943-468039]
   */
  private runAreaStop(spec: TriggerSpec): void {
    const id = spec.target;
    if (this.areas.length === 0) return;
    const drop = new Set<AreaInstance>();
    const seen = new Set<number>();
    for (const a of this.areas) {
      if (a.effectId !== id || (id > 0 && seen.has(a.kind))) continue;
      seen.add(a.kind);
      drop.add(a);
    }
    if (drop.size === 0) return;
    this.fork();
    this.areas = this.areas.filter((a) => !drop.has(a));
  }

  /** One step of one command other than the two follows. */
  private stepOne(c: Command, dt: number, playerDx: number, playerDy: number, cameraDx: number, cameraDy: number): void {
    if (c.kind === "keyframe") {
      this.stepKeyframe(c, dt);
      return;
    }
    // A rotate another command has claimed this step has had its clock run
    // and its turn applied there. [gdp processRotationActions :439907 (+424)]
    if (c.kind === "rotate" && this.claimedRotates.has(c)) return;
    if (c.kind === "aim") {
      this.stepAim(c, dt);
      return;
    }
    const wasFresh = c.fresh;
    stepCommand(c, dt);
    if (c.kind === "rotate") this.steppedRotates.add(c);
    if (c.kind === "rotate" && c.angle === 0) {
      // Its one step as the newest on its group is all a 0° rotate does;
      // it still takes its pair's other rotates with it, and, about a main
      // object, the group's moves.
      // [gdp processRotationActions :439924-439940 (+114)]
      if (this.multiRotation || this.newestRotate.get(c.group) === c) {
        this.claimedRotates.add(c);
        this.claimRotates(c.group, c.centre, c, dt);
        const turn = this.claimedTurn[0];
        const spin = this.claimedTurn[1];
        if (turn !== 0 || spin !== 0) this.rotateGroup(c.group, c.centre, turn, false, spin);
        if (this.mainObject(c.centre) >= 0) this.claimMove(c.group);
      }
      c.finished = true;
      return;
    }
    if (c.kind === "move" && c.dynamic) {
      this.stepDynamicMove(c, wasFresh);
      return;
    }
    // Nothing moves on the tick a command is created, so a zero-duration move
    // teleports on the tick after the trigger fires, not on it.
    // [gdp GroupCommandObject2::reset :716879 and step :716512-716516]
    // A move goes on: its eased axes get nothing at progress 0, and its
    // locked axes move from the first step.
    // [gdp GJEffectManager::prepareMoveActions :486215-486265]
    if (wasFresh && c.kind !== "move") return;
    const f = commandProgress(c);
    switch (c.kind) {
      case "move": {
        let stepX: number;
        let stepY: number;
        if (c.lockPlayerX) stepX = playerDx * c.modX;
        else if (c.lockCameraX) stepX = cameraDx * c.modX;
        else {
          const absX = c.dx * f;
          stepX = absX - c.appliedX;
          c.appliedX = absX;
        }
        if (c.lockPlayerY) stepY = playerDy * c.modY;
        else if (c.lockCameraY) stepY = cameraDy * c.modY;
        else {
          const absY = c.dy * f;
          stepY = absY - c.appliedY;
          c.appliedY = absY;
        }
        if (stepX !== 0 || stepY !== 0) this.translateGroup(c.group, stepX, stepY);
        break;
      }
      case "rotate": {
        const abs = c.angle * f;
        const step = abs - c.appliedAngle;
        c.appliedAngle = abs;
        const listed = this.multiRotation || this.newestRotate.get(c.group) === c;
        if (step !== 0 && listed) {
          // Every other rotate of this group about this centre turns it
          // here too, in the one turn. [gdp processRotationActions
          //  :439924-439936 → claimRotationAction :439701-439723]
          this.claimedRotates.add(c);
          this.claimRotates(c.group, c.centre, c, dt);
          const turn = step + this.claimedTurn[0];
          const spin = (c.lockRotation ? 0 : step) + this.claimedTurn[1];
          this.rotateGroup(c.group, c.centre, turn, false, spin);
          // [gdp processRotationActions :439937-439940, :439998-440003]
          if (this.mainObject(c.centre) >= 0) this.claimMove(c.group);
        }
        break;
      }
      case "scale": {
        const now = f;
        const prev = c.appliedAngle;
        c.appliedAngle = now;
        const sx = (c.scaleX - 1) * now + 1;
        const sy = (c.scaleY - 1) * now + 1;
        const psx = (c.scaleX - 1) * prev + 1;
        const psy = (c.scaleY - 1) * prev + 1;
        // Relative Rotation: the scale's axes are the centre's main object's,
        // as it is turned this step; with no such object they are the
        // level's. [gdp processTransformActions :440247 (v20), :440326-440329,
        //  :440371-440374, inside `if ( MainObject )`]
        const along = c.relativeRotation && this.mainObject(c.centre) >= 0 ? this.centreAngle(c.centre) : 0;
        // A scale whose progress moved on this step, about a main object,
        // takes the rotates of its own group and centre: they turn the
        // group here, after the scale and about the same point, and not
        // again in the rotate pass. The objects turn with the whole of it,
        // or under Only Move by the share that does not lock them.
        // [gdp processTransformActions :440258-440260, :440322-440337 (the
        //  claim), :440371-440374 (the turn on the scale's own node),
        //  :440455-440458 (+288: fastRotateObject by the objects' total)]
        const claims = now !== prev && this.mainObject(c.centre) >= 0;
        let turn = 0;
        let spin = 0;
        if (claims) {
          this.claimRotates(c.group, c.centre, null, dt);
          turn = this.claimedTurn[0];
          spin = c.onlyMove ? this.claimedTurn[1] : turn;
        }
        this.scaleGroup(c.group, c.centre, safeRatio(sx, psx), safeRatio(sy, psy), along, c.onlyMove);
        if (turn !== 0 || spin !== 0) this.rotateGroup(c.group, c.centre, turn, false, spin);
        if (claims) this.claimMove(c.group);
        break;
      }
    }
  }

  /**
   * A dynamic aim's step. It acts while it has time left, for ever with a
   * duration of −1, and on its first step, which spends no time; a later one
   * spends the step, or what is left when that is less. Acting, it turns its
   * group about its centre by key 403's share (at least 1) of the turn it is
   * short of, measured now. Out of time it goes without turning.
   * [gdp GJBaseGameLayer::processDynamicObjectActions :445453-445471 (+32
   *  the time spent, +44 the first step), :445475-445491, :445543-445549]
   */
  private stepAim(c: Command, dt: number): void {
    const objects = c.aimObjects;
    if (!objects) {
      c.finished = true;
      return;
    }
    if (c.fresh) c.fresh = false;
    else if (c.duration !== -1) {
      const left = Math.fround(c.duration - c.elapsed);
      if (!(left > 0)) {
        c.finished = true;
        return;
      }
      c.elapsed = Math.fround(c.elapsed + (left > dt ? dt : left));
    }
    const delta = this.rotateAngleDelta(objects, c.angleOffset);
    const step = Math.fround(delta / Math.max(1, c.easing | 0));
    if (step !== 0) this.rotateGroup(c.group, c.centre, step, false);
  }

  /**
   * One step of a keyframe animation. Its clock runs from the first step,
   * the one after the trigger fired. The pose is worked out whole, the scale
   * is applied now (a change of less than a hundredth's size is not), and
   * the turn and the move wait for their passes; nodes reached spawn their
   * groups, once each, at once or after their delay.
   * [gdp GJEffectManager::prepareMoveActions :486386-486710]
   */
  private stepKeyframe(c: Command, dt: number): void {
    const path = c.path;
    if (!path) {
      c.finished = true;
      return;
    }
    // Whether the Parent ID's object stands turned or scaled as the step
    // begins, before this step's scales and turns.
    // [gdp prepareMoveActions :486387-486389 (+576, +592, +596)]
    // stepCommands reads it for every keyframe before any command of the
    // step is applied; one made since then is read here.
    if (!this.anchorsRead.has(c)) this.readAnchor(c);
    c.elapsed += dt;
    const due: number[] = [];
    const pose = keyframePose(
      path,
      c.elapsed,
      this.keyframeOut,
      (k) => c.spawned.includes(k),
      (k) => due.push(k),
    );
    c.dueX = pose.x - c.poseX;
    c.dueY = pose.y - c.poseY;
    c.poseX = pose.x;
    c.poseY = pose.y;
    c.dueRotation = pose.rotation - c.poseRotation;
    c.poseRotation = pose.rotation;
    if (Math.abs(pose.scaleX) >= 0.01 && Math.abs(pose.scaleY) >= 0.01) {
      if (pose.scaleX !== c.poseScaleX || pose.scaleY !== c.poseScaleY) {
        // The game's temp transform sets relativeRotation, so the scale axes
        // follow the centre's current turn. [gdp prepareMoveActions :486661]
        const along = this.centreAngle(c.centre > 0 ? c.centre : c.group);
        this.scaleGroup(
          c.group,
          c.centre,
          safeRatio(pose.scaleX, c.poseScaleX),
          safeRatio(pose.scaleY, c.poseScaleY),
          along,
        );
      }
      c.poseScaleX = pose.scaleX;
      c.poseScaleY = pose.scaleY;
    }
    if (c.elapsed >= c.duration) c.finished = true;
    if (due.length === 0) return;
    c.spawned = [...c.spawned, ...due];
    const chain = unflatten(c.remap);
    for (const k of due) {
      const node = path.nodes[k];
      const group = this.grp(node.spawnGroup);
      if (node.spawnDelay <= 0) {
        this.spawnGroup(group, c.trigger, false, 0, 0, chain);
        continue;
      }
      this.spawns = [
        ...this.spawns,
        {
          group,
          object: -1,
          delay: Math.fround(node.spawnDelay),
          elapsed: 0,
          spawner: c.trigger,
          // [gdp GJEffectManager::updateKeyframeActions :486702 (the command's +348)]
          controlId: c.controlId ?? 0,
          ordered: false,
          remap: c.remap,
        },
      ];
    }
  }

  /** The keyframes whose Parent ID object has been looked at this step. */
  private readonly anchorsRead = new Set<Command>();

  /**
   * Whether a keyframe's Parent ID object stands turned or scaled now. The
   * game asks as it works the step's pose out, which it does for every
   * command before any of the step's scales, turns and moves is applied.
   * [gdp GJEffectManager::prepareMoveActions :486387-486389 (+576, +592,
   *  +596); the scales and turns after it, processMoveActionsStep
   *  :469390-469401]
   */
  private readAnchor(c: Command): void {
    this.anchorsRead.add(c);
    c.dynamicMove = false;
    if (c.anchor < 0) return;
    const t = this.anchorTransform(c.anchor);
    c.dynamicMove = t[0] !== 0 || t[1] !== 0 || t[2] !== 0;
  }

  private readonly keyframeOut: KeyframePose = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotation: 0 };

  /** A keyframe's turn in the rotate pass, and its move in the move pass. */
  private handOverKeyframe(c: Command, pass: number, dt: number): void {
    if (pass === 1 && c.dueRotation !== 0) {
      // Spend the share either way; only the listed command turns anything.
      // [gdp stepTransformCommand :716560-716590; processRotationActions
      //  :439888-439901]
      const listed = this.multiRotation || this.newestRotate.get(c.group) === c;
      const due = c.dueRotation;
      c.dueRotation = 0;
      if (listed) {
        // Its temporary rotate claims its pair like any other.
        // [gdp prepareMoveActions :486620-486638; processRotationActions
        //  :439924-439936]
        this.claimedRotates.add(c);
        // The rotates it takes run their clocks for the step here.
        this.claimRotates(c.group, c.centre, c, dt);
        this.rotateGroup(c.group, c.centre, due + this.claimedTurn[0], false, due + this.claimedTurn[1]);
      }
    } else if (pass === 3 && (c.dueX !== 0 || c.dueY !== 0)) {
      let dx = c.dueX;
      let dy = c.dueY;
      if (c.dynamicMove && c.anchor >= 0) {
        // The move, turned the way the Parent ID's object has been turned
        // and scaled the way it has been scaled, as it stands now that this
        // step's scales and turns are in; what that changes is added to the
        // move. [gdp GJEffectManager::processMoveCalculations :474164-474190,
        //  first in processMoveActions :427806]
        const f = Math.fround;
        const t = this.anchorTransform(c.anchor);
        const a = f(-f(f(t[0]) * 0.017453));
        const cos = f(Math.cos(a));
        const sin = f(Math.sin(a));
        const x = f(dx);
        const y = f(dy);
        const tx = f(f(f(x * cos) - f(y * sin)) * f(f(t[1]) + 1));
        const ty = f(f(f(y * cos) + f(x * sin)) * f(f(t[2]) + 1));
        dx += f(tx - x);
        dy += f(ty - y);
      }
      this.translateGroup(c.group, dx, dy);
      c.dueX = 0;
      c.dueY = 0;
    }
  }

  private readonly anchorScratch = new Float64Array(9);
  private readonly anchorOut: [number, number, number] = [0, 0, 0];

  /**
   * What triggers have done to one object so far: the degrees they have
   * turned it, and how much they have added to its x and y scale. The scale
   * starts at the object's own, so a group scaled by f adds own × (f − 1).
   * [gdp GameObject +576 (rotateObject :427430, processRotationActions
   *  :440011, transformAreaObjects :437015); +592/+596 (addToCustomScaleX
   *  :167392-167401, fed own × (ratio − 1) at processTransformActions
   *  :440523-440527; the scale starts at the object's own, :169976)]
   */
  private anchorTransform(object: number): [number, number, number] {
    const out = this.anchorOut;
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    if (this.objectTransform(object, this.anchorScratch)) {
      const o = this.level.objects[object];
      out[0] = this.anchorScratch[6];
      out[1] = o.scaleX * (this.anchorScratch[7] - 1);
      out[2] = o.scaleY * (this.anchorScratch[8] - 1);
    }
    return out;
  }

  /** A group's main object's turn now: its own angle plus what its groups have spun. */
  private centreAngle(group: number): number {
    const pivot = this.mainObject(group);
    if (pivot < 0) return group > 0 && group < this.index.groupCount ? this.groupSpin[group] : 0;
    const o = this.level.objects[pivot];
    let angle = o.rotation;
    if (this.objectTransform(pivot, this.blockScratch)) angle += this.blockScratch[6];
    return angle;
  }

  /**
   * A dynamic move re-aims every step: it covers this step's share of what is
   * left of its eased curve, times the gap between its two ends as they stand
   * now, so a target that moves is still met. With no duration it closes the
   * whole gap, on every step for one that runs for ever (-1), on its first
   * alone otherwise. Both ends are any member, whatever kA40 says, and it
   * measures from the key 395 group when there is one.
   * [gdp activateMoveTrigger :443564-443569 → triggerDynamicMoveCommand
   *  :443366-443376 (tryGetObject; +1340 before +1276);
   *  processDynamicObjectActions :445453-445540: active while time is left,
   *  for ever at -1, and on the first step :445457; the share :445512-445520,
   *  1 for no duration :445523; the gap now :445524-445526]
   */
  private stepDynamicMove(c: Command, fresh: boolean): void {
    let share = 1;
    if (c.duration > 0) {
      // The first step leaves the curve at 0, so it moves nothing.
      if (fresh) return;
      const prev = c.appliedAngle;
      const now = commandProgress(c);
      c.appliedAngle = now;
      share = prev !== 1 ? (now - prev) / (1 - prev) : 0;
    } else if (!fresh && c.duration !== -1) {
      return;
    }
    const to = this.positionOf(this.targetObject(c.followGroup));
    const from = this.positionOf(this.targetObject(c.centre > 0 ? c.centre : c.group));
    if (!to || !from || share === 0) return;
    const dx = (to[0] - from[0]) * share;
    const dy = (to[1] - from[1]) * share;
    if (dx !== 0 || dy !== 0) this.translateGroup(c.group, dx, dy);
  }

  /** Scratch for stepCommands: each followed group's main object before this step, or null without one. */
  private readonly followFrom = new Map<number, [number, number] | null>();
  /** Scratch for stepCommands: the newest live rotate on each target group, filled only without kA27. */
  private readonly newestRotate = new Map<number, Command>();
  /** Scratch for transformAreaObjects. */
  private readonly areaScratch = new Float64Array(9);
  /** Each plain move's share of the step under way, and whether it has landed (stepCommands). */
  private readonly pendingMoves = new Map<Command, PendingMove>();
  /** Groups whose moves a scale or rotate has taken this step, and those none may take (claimMove). */
  private readonly claimedMoves = new Set<number>();
  /** The rotates (and keyframes' turns) claimed this step. [gdp GroupCommandObject2 +424] */
  private readonly claimedRotates = new Set<Command>();
  /** The rotates whose clocks have run this step. */
  private readonly steppedRotates = new Set<Command>();
  /** claimRotates' answer: the turn, and the objects' own share of it. */
  private readonly claimedTurn: [number, number] = [0, 0];
  /** The step's rotates and keyframes by (group, centre), once a claim has asked. */
  private rotatePairs: Map<number, Command[]> | null = null;
  private readonly unclaimable = new Set<number>();

  /**
   * The game's lifetime for the two follow commands, which differs from the
   * eased ones: the clock runs from the first step, and the step after the
   * command's time is up still runs it, once more, before it goes. The clock
   * adds the float step, so half a second is 120 steps, not 121.
   * [gdp GroupCommandObject2::step :716494-716541 (no first-step hold without
   *  an easing; the float step into a double at :716512), prepareMoveActions
   *  :486292-486338, :486372-486375 (a finished follow still gets its node,
   *  marked +120) and :486713-486718, then postMoveActions :480933-480975
   *  erases it; the float step from GJBaseGameLayer::update :469891]
   * Returns false for a command that sits this step out.
   */
  private stepFollowLife(c: Command, dt: number): boolean {
    if (c.finished || c.paused) return false;
    if (c.lingering) {
      c.finished = true;
      return true;
    }
    stepCommand(c, Math.fround(dt));
    if (c.finished) {
      c.finished = false;
      c.lingering = true;
    }
    return true;
  }

  /**
   * Follow: each target group takes its followed object's movement this step,
   * scaled by the two mods. Commands with the same pair of groups share one
   * move a step, the latest one's mods, in the place of the earliest.
   * [gdp processFollowActions :428340-428420; one CCMoveCNode per
   *  followed + 1000 x target in prepareMoveActions :486292-486338]
   */
  private stepFollows(dt: number, followFrom: Map<number, [number, number] | null>): void {
    const pairs = new Map<number, Command>();
    const live: Command[] = [];
    for (const c of this.commands) {
      if (c.kind !== "follow" || !this.stepFollowLife(c, dt)) continue;
      const key = c.followGroup + 1000 * c.group;
      if (!pairs.has(key)) live.push(c);
      pairs.set(key, c);
    }
    for (const first of live) {
      const mods = pairs.get(first.followGroup + 1000 * first.group) ?? first;
      const from = followFrom.get(first.followGroup);
      if (!from) continue;
      const main = this.mainObject(first.followGroup);
      if (main < 0) continue;
      // The game diffs float copies of the position, so a leader a float
      // cannot place exactly creeps the follower a little every step.
      // [gdp processFollowActions :428340-428420]
      const now = this.objectPosition(main);
      const dx = (Math.fround(now[0]) - Math.fround(from[0])) * mods.followModX;
      const dy = (Math.fround(now[1]) - Math.fround(from[1])) * mods.followModY;
      if (dx !== 0 || dy !== 0) this.translateGroup(first.group, dx, dy);
    }
  }

  /**
   * Follow Player Y: each step the group closes a share of the gap between
   * its y and player 1's y as it was `delay` seconds ago, plus the offset.
   * The share is speed x the step in 60ths, at most all of it, and the move
   * is held to max speed x the same when max speed is set. Each member closes
   * its own gap from where it is now, so members at different heights, or
   * carried apart by other groups, all converge. One command a group: the
   * latest one's settings win.
   * [gdp processPlayerFollowActions :427914-428015; one node a group in
   *  prepareMoveActions :486339-486375; keys 90, 91, 92, 105 from
   *  EffectGameObject::customObjectSetup :299193-299231]
   */
  private stepPlayerFollows(dt: number, playerY: number): void {
    const byGroup = new Map<number, Command>();
    for (const c of this.commands) {
      if (c.kind !== "followPlayerY" || !this.stepFollowLife(c, dt)) continue;
      byGroup.set(c.group, c);
    }
    const perFrame = Math.fround(dt * 60);
    for (const [group, c] of byGroup) {
      const members = this.index.groups.get(group);
      if (!members || members.length === 0) continue;
      const share = Math.fround(Math.min(1, Math.max(0, perFrame * c.followSpeed)));
      const cap = Math.fround(c.followMaxSpeed * perFrame);
      const was = this.oldPlayerY(c.followDelay, playerY);
      if (was === 0) continue;
      const target = Math.fround(was + c.followOffset);
      let moved = false;
      for (const i of members) {
        const y = Math.fround(this.objectPosition(i)[1] + GAME_GROUND_Y);
        let step = Math.fround(Math.fround(target - y) * share);
        if (step === 0) continue;
        if (cap > 0) step = step > cap ? cap : step < -cap ? -cap : step;
        if (!moved) {
          this.fork();
          moved = true;
        }
        const fd = this.followDy as CowRows;
        fd.write(i)[fd.at(i)] += step;
        this.markOwnMotion(i);
      }
      if (!moved) continue;
      this.followGroups.add(group);
      this.noteMoved(group);
      this.markDirty(group);
    }
  }

  /**
   * Player 1's game y `delay` seconds ago: the current one for no delay, else
   * the slot that many hundredths back, at most 199.
   * [gdp PlayerObject::getOldPosition :142151-142165]
   */
  private oldPlayerY(delay: number, playerY: number): number {
    if (delay <= 0 || !this.yHistory) return Math.fround(playerY + GAME_GROUND_Y);
    const back = Math.min(Y_HISTORY_SLOTS - 1, Math.floor(Math.fround(delay / Y_HISTORY_STEP)));
    let slot = (this.yHistoryAt % Y_HISTORY_SLOTS) - back;
    if (slot < 0) slot += Y_HISTORY_SLOTS;
    return this.yHistory[slot];
  }

  /**
   * Records player 1's y after its update, for Follow Player Y's delay. A
   * no-op in a level without one that has a delay. The clock is a float and
   * so is the step it adds.
   * [gdp PlayerObject::updateSpecial :142088-142110, called with the float
   *  step after player 1's collisions in GJBaseGameLayer::update :469925]
   */
  recordPlayerY(worldY: number, dt: number): void {
    if (!this.yHistory) return;
    this.fork();
    const history = this.yHistory as Float32Array;
    let clock = Math.fround(Math.fround(dt) + this.yHistoryClock);
    if (clock >= Y_HISTORY_STEP) {
      this.yHistoryAt++;
      clock = Math.fround(clock - Y_HISTORY_STEP);
    }
    this.yHistoryClock = clock;
    history[this.yHistoryAt % Y_HISTORY_SLOTS] = worldY + GAME_GROUND_Y;
  }

  private translateGroup(group: number, dx: number, dy: number, silent = false): void {
    if (group <= 0 || group >= this.index.groupCount) return;
    this.fork();
    const gm = this.groupM.write(group);
    const at = this.groupM.at(group);
    gm[at + 4] += dx;
    gm[at + 5] += dy;
    const lm = this.listM;
    if (lm !== null) {
      const kept = (this.lists as GroupLists).keptOfGroup[group];
      if (kept !== undefined) {
        for (let k = 0; k < kept.length; k++) {
          const l = kept[k];
          const la = lm.at(l);
          if (lm.read(l)[la + 6] === 0) continue;
          const row = lm.write(l);
          row[la + 4] += dx;
          row[la + 5] += dy;
        }
      }
    }
    this.noteMoved(group);
    this.markDirty(group);
    if (silent) this.silentDirty.add(group);
  }

  /** listM's index: every group list of two or more groups, in object order. */
  private groupLists(): GroupLists {
    if (this.lists) return this.lists;
    let shared = LEVEL_LISTS.get(this.index);
    if (!shared) {
      const objects = this.level.objects;
      const ids = new Map<string, number>();
      shared = { ofObject: new Int32Array(objects.length).fill(-1), lists: [], objects: [], ofGroup: new Map() };
      for (let i = 0; i < objects.length; i++) {
        const groups = objects[i].groups;
        if (groups.length < 2) continue;
        const key = groups.join(",");
        let id = ids.get(key);
        if (id === undefined) {
          id = shared.lists.length;
          ids.set(key, id);
          shared.lists.push(groups);
          shared.objects.push([]);
          for (let k = 0; k < groups.length; k++) {
            const g = groups[k];
            if (groups.indexOf(g) !== k) continue;
            const of = shared.ofGroup.get(g);
            if (of) of.push(id);
            else shared.ofGroup.set(g, [id]);
          }
        }
        shared.ofObject[i] = id;
        shared.objects[id].push(i);
      }
      LEVEL_LISTS.set(this.index, shared);
    }
    const built: GroupLists = {
      ofObject: shared.ofObject,
      lists: shared.lists,
      objects: shared.objects,
      ofGroup: shared.ofGroup,
      kept: new Uint8Array(shared.lists.length),
      everKept: [],
      keptOfGroup: new Array<number[] | undefined>(this.index.groupCount).fill(undefined),
    };
    this.lists = built;
    return built;
  }

  /**
   * `group` is about to be turned or scaled about a point: every list it is
   * in is kept from here on (see listM). Answers those lists, each one's row
   * holding where its objects stand now, or null when the group is in none.
   */
  private keepLists(group: number): readonly number[] | null {
    const lists = this.groupLists();
    const of = lists.ofGroup.get(group);
    if (!of) return null;
    if (!this.listM) this.listM = new CowRows(lists.lists.length, LIST_ROW, LIST_CHUNK_SHIFT);
    const lm = this.listM;
    const m = this.listScratch;
    for (let k = 0; k < of.length; k++) {
      const l = of[k];
      const at = lm.at(l);
      if (lm.read(l)[at + 6] !== 0) continue;
      // None of its groups has been turned or scaled about a point yet (the
      // list would be kept already), so they are plain moves and their sum
      // is where its objects stand.
      m[0] = 1;
      m[1] = 0;
      m[2] = 0;
      m[3] = 1;
      m[4] = 0;
      m[5] = 0;
      m[6] = 0;
      m[7] = 1;
      m[8] = 1;
      this.composeGroups(lists.lists[l], false, m);
      const row = lm.write(l);
      for (let j = 0; j < 6; j++) row[at + j] = m[j];
      row[at + 6] = 1;
      if (lists.kept[l] === 0) {
        lists.kept[l] = 1;
        let into = lists.everKept.length;
        while (into > 0 && lists.everKept[into - 1] > l) into--;
        lists.everKept.splice(into, 0, l);
        const groups = lists.lists[l];
        for (let j = 0; j < groups.length; j++) {
          const g = groups[j];
          if (groups.indexOf(g) !== j) continue;
          const keptOf = lists.keptOfGroup[g];
          if (keptOf) keptOf.push(l);
          else if (g >= 0 && g < lists.keptOfGroup.length) lists.keptOfGroup[g] = [l];
        }
      }
    }
    return of;
  }

  /**
   * Turns a group about where its centre group's main object is now. With no
   * main object — no centre, or a centre of several objects and no parent —
   * the objects only spin where they stand.
   * [gdp GJBaseGameLayer::processRotationActions :439909 (tryGetMainObject),
   *  :439939 (getUnmodifiedPosition: its current position), :439948-440032]
   */
  private rotateGroup(group: number, centre: number, degrees: number, lockRotation: boolean, spin = lockRotation ? 0 : degrees): void {
    if (group <= 0 || group >= this.index.groupCount) return;
    this.fork();
    this.noteMoved(group);
    if (spin !== 0) {
      this.own(OWN_SPIN);
      this.groupSpin[group] += spin;
    }
    const pivot = this.mainObject(centre);
    if (pivot >= 0) {
      const o = this.pivotAt(pivot);
      const rad = (-degrees * Math.PI) / 180; // clockwise positive, like key 6
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      // Before the group's own affine changes: a list starts from it.
      const of = this.keepLists(group);
      turnRow(this.groupM.write(group), this.groupM.at(group), o.x, o.y, cos, sin);
      if (of) {
        const lm = this.listM as CowRows;
        for (let k = 0; k < of.length; k++) turnRow(lm.write(of[k]), lm.at(of[k]), o.x, o.y, cos, sin);
      }
    }
    this.markDirty(group);
  }

  /**
   * Scale about the centre where it is now. `along` turns the scale axes (a
   * keyframe's temp transform sets relativeRotation so they follow the
   * centre). A non-uniform scale after a rotate leaves shear in the group
   * affine; the draw list's carry applies that whole matrix, which is what
   * the game gets by decomposing each object's scale/rotation/skew.
   * [gdp processTransformActions :440221, :440265-440490]
   */
  private scaleGroup(group: number, centre: number, sx: number, sy: number, along = 0, onlyMove = false): void {
    if (group <= 0 || group >= this.index.groupCount) return;
    if (sx === 1 && sy === 1) return;
    if (along !== 0) {
      // R(-along) ∘ S ∘ R(along) about the centre, without touching groupSpin.
      this.rotateGroup(group, centre, -along, true);
      this.scaleGroup(group, centre, sx, sy, 0, onlyMove);
      this.rotateGroup(group, centre, along, true);
      return;
    }
    const pivot = this.mainObject(centre);
    // Only Move with no centre object scales nothing in place and carries
    // nothing: the game does nothing at all.
    // [gdp processTransformActions :440496 (`else if ( !v94 && !v30 )`)]
    if (onlyMove && pivot < 0) return;
    this.fork();
    this.noteMoved(group);
    if (onlyMove) {
      // Only Move about a centre object: each object goes where the scale
      // takes it and nothing is added to its own scale, so its hitbox and
      // its sprite keep their size. The spread is kept so the draw can take
      // it out of the sprite's shape.
      // [gdp processTransformActions :440453-440459 (`if ( v94 )`: the
      //  position, then fastRotateObject alone); GameObject::
      //  addToCustomScaleX/Y :167392-167428 are in the `else`, :440482-440483]
      this.own(OWN_CARRY);
      if (!this.carryScale) this.carryScale = new Float64Array(this.index.groupCount * 2).fill(1);
      this.carryScale[group * 2] *= sx;
      this.carryScale[group * 2 + 1] *= sy;
    } else {
      // About a centre object the new scale is the length of the object's
      // matrix column, so a negative factor leaves it positive; scaled where
      // it stands, an object keeps the factor's sign.
      // [gdp processTransformActions :440463-440468 (sqrtf), :440482-440483
      //  → GameObject::addToCustomScaleX :167392-167402, addToCustomScaleY
      //  :167418-167428; with no centre :440523-440527]
      this.own(OWN_SCALE);
      this.groupScale[group * 2] *= pivot >= 0 ? Math.abs(sx) : sx;
      this.groupScale[group * 2 + 1] *= pivot >= 0 ? Math.abs(sy) : sy;
      this.own(OWN_POSE);
      this.poseScale[group * 2] *= sx;
      this.poseScale[group * 2 + 1] *= sy;
    }
    if (pivot >= 0) {
      const o = this.pivotAt(pivot);
      const of = this.keepLists(group);
      scaleRow(this.groupM.write(group), this.groupM.at(group), o.x, o.y, sx, sy);
      if (of) {
        const lm = this.listM as CowRows;
        for (let k = 0; k < of.length; k++) scaleRow(lm.write(of[k]), lm.at(of[k]), o.x, o.y, sx, sy);
      }
    }
    this.markDirty(group);
  }

  /**
   * The affine, self-spin and scales of an object's moving groups, composed
   * in the order the object lists them, into `out` (which starts as the
   * identity); false when none of them has moved. `turns` is whether the
   * object takes the groups' spin (see fixedAngle). The order only matters
   * once a group has been turned or scaled about a point, and an object of
   * several groups is not composed this way from then on: see composeFor.
   */
  private composeGroups(groups: readonly number[], turns: boolean, out: Float64Array): boolean {
    let any = false;
    for (const g of groups) {
      if (!this.groupMoved(g)) continue;
      any = true;
      const gm = this.groupM.read(g);
      const at = this.groupM.at(g);
      const ga = gm[at];
      const gb = gm[at + 1];
      const gc = gm[at + 2];
      const gd = gm[at + 3];
      const gtx = gm[at + 4];
      const gty = gm[at + 5];
      const a = ga * out[0] + gc * out[1];
      const b = gb * out[0] + gd * out[1];
      const c = ga * out[2] + gc * out[3];
      const d = gb * out[2] + gd * out[3];
      const tx = ga * out[4] + gc * out[5] + gtx;
      const ty = gb * out[4] + gd * out[5] + gty;
      out[0] = a;
      out[1] = b;
      out[2] = c;
      out[3] = d;
      out[4] = tx;
      out[5] = ty;
      if (turns) out[6] += this.groupSpin[g];
      out[7] *= this.groupScale[g * 2];
      out[8] *= this.groupScale[g * 2 + 1];
    }
    return any;
  }

  /**
   * composeGroups for object `objectIndex`, whose list `groups` is: once the
   * list is kept (see listM) its own affine is where the object stands, and
   * the spin and the scales are summed over its groups as ever.
   */
  private composeFor(objectIndex: number, groups: readonly number[], turns: boolean, out: Float64Array): boolean {
    const lm = this.listM;
    if (lm === null) return this.composeGroups(groups, turns, out);
    const l = (this.lists as GroupLists).ofObject[objectIndex];
    if (l < 0) return this.composeGroups(groups, turns, out);
    const row = lm.read(l);
    const at = lm.at(l);
    if (row[at + 6] === 0) return this.composeGroups(groups, turns, out);
    out[0] = row[at];
    out[1] = row[at + 1];
    out[2] = row[at + 2];
    out[3] = row[at + 3];
    out[4] = row[at + 4];
    out[5] = row[at + 5];
    let any = false;
    for (const g of groups) {
      if (!this.groupMoved(g)) continue;
      any = true;
      if (turns) out[6] += this.groupSpin[g];
      out[7] *= this.groupScale[g * 2];
      out[8] *= this.groupScale[g * 2 + 1];
    }
    return any;
  }

  /**
   * composeGroups while the sim rebuilds its geometry (beginTransformBatch):
   * every object with the same groups in the same order, and the same
   * `turns`, composes to the same numbers, and nothing that goes into them
   * can change until the batch ends, so each such list is composed once a
   * batch and copied after that.
   */
  private composeBatched(sig: number, turns: boolean, out: Float64Array, objectIndex: number): boolean {
    const slot = sig * 2 + (turns ? 1 : 0);
    if (slot >= this.composeStamp.length) {
      const stamp = new Int32Array(Math.max(64, (slot + 1) * 2));
      stamp.set(this.composeStamp);
      this.composeStamp = stamp;
      const memo = new Float64Array(stamp.length * COMPOSE_SLOT);
      memo.set(this.composeMemo);
      this.composeMemo = memo;
    }
    const memo = this.composeMemo;
    const at = slot * COMPOSE_SLOT;
    if (this.composeStamp[slot] !== this.batchId) {
      // The same arithmetic composeGroups does for any of them, on the list
      // the first object with these groups had.
      const any = this.composeFor(objectIndex, this.groupSigLists[sig], turns, out);
      for (let k = 0; k < 9; k++) memo[at + k] = out[k];
      memo[at + 9] = any ? 1 : 0;
      this.composeStamp[slot] = this.batchId;
      return any;
    }
    for (let k = 0; k < 9; k++) out[k] = memo[at + k];
    return memo[at + 9] === 1;
  }

  /** The id of object `i`'s list of groups for composeBatched, or NO_GROUPS_SIG for an object in none. */
  private sigOf(i: number): number {
    const groups = this.level.objects[i].groups;
    let id = NO_GROUPS_SIG;
    if (groups.length > 0) {
      const key = groups.join(",");
      const known = this.groupSigIds.get(key);
      if (known === undefined) {
        id = this.groupSigLists.length;
        this.groupSigIds.set(key, id);
        this.groupSigLists.push(groups);
      } else id = known;
    }
    this.groupSig[i] = id;
    return id;
  }

  /**
   * The sim is about to rebuild geometry and will change nothing that
   * objectTransform reads until endTransformBatch: see composeBatched.
   */
  beginTransformBatch(): void {
    this.batchCounter++;
    this.batchId = this.batchCounter;
  }

  endTransformBatch(): void {
    this.batchId = 0;
  }

  /**
   * Where one object has been carried to, composed over every moving group it
   * belongs to, then lifted by Follow Player Y's own move. Fills nine numbers — the affine, then the self-spin and the two
   * scale factors — and answers false when the object has not moved, which is
   * the answer for all but a few thousand objects in the busiest level.
   *
   * An object that keeps its angle (see fixedAngle) gets no turn at all: its
   * own point goes where the affine takes it, and the rest of it follows that
   * point, scaled by its groups but never turned. So its linear part is the
   * two scale factors alone and its self-spin is 0.
   *
   * The collision geometry and the draw list both go through here, so the
   * hitboxes and the art move together.
   */
  objectTransform(objectIndex: number, out: Float64Array): boolean {
    out[0] = 1;
    out[1] = 0;
    out[2] = 0;
    out[3] = 1;
    out[4] = 0;
    out[5] = 0;
    out[6] = 0;
    out[7] = 1;
    out[8] = 1;
    if (!this.motion) return false;
    let sig = -1;
    let o: LevelObject | undefined;
    if (this.batchId !== 0 && objectIndex >= 0 && objectIndex < this.groupSig.length) {
      sig = this.groupSig[objectIndex];
      if (sig === -1) sig = this.sigOf(objectIndex);
      // An object in no group moves only when an Advanced Follow's leader
      // carries it (TargetGroup.carried).
      if (sig === NO_GROUPS_SIG && !this.advMotion && this.areaOffsets.size === 0) return false;
    } else {
      o = this.level.objects[objectIndex];
      if (!o || (o.groups.length === 0 && !this.advMotion && this.areaOffsets.size === 0)) return false;
    }
    const turns = this.fixedAngle === null || this.fixedAngle[objectIndex] === 0;
    let any = o ? this.composeFor(objectIndex, o.groups, turns, out) : sig === NO_GROUPS_SIG ? false : this.composeBatched(sig, turns, out, objectIndex);
    const lift = this.followDy === null ? 0 : this.followDy.get(objectIndex);
    if (lift !== 0) {
      out[5] += lift;
      any = true;
    }
    if (this.advMotion) {
      const motion = this.advMotion.read(objectIndex);
      const mot = this.advMotion.at(objectIndex);
      const ax = motion[mot];
      const ay = motion[mot + 1];
      const ar = motion[mot + 2];
      if (ax !== 0 || ay !== 0 || ar !== 0) {
        out[4] += ax;
        out[5] += ay;
        // An object that keeps its angle is moved and not turned.
        // [gdp GJBaseGameLayer::rotateObject :427421-427438 (+728)]
        if (ar !== 0 && turns) out[6] += ar;
        any = true;
      }
    }
    if (this.areaOffsets.size > 0) {
      const area = this.areaOffsets.get(objectIndex);
      if (area) {
        out[4] += area[0];
        out[5] += area[1];
        out[6] += area[2];
        out[7] *= area[3];
        out[8] *= area[4];
        any = true;
      }
    }
    if (any && !turns) {
      // Round the centre without turning: the object's point through the
      // whole affine, and the object about that point only scaled.
      // [gdp processRotationActions :440000-440004 (the move, either way),
      //  :440008-440016 (addRotation, only with +728)]
      const at = o ?? this.level.objects[objectIndex];
      const px = out[0] * at.x + out[2] * at.y + out[4];
      const py = out[1] * at.x + out[3] * at.y + out[5];
      out[0] = out[7];
      out[1] = 0;
      out[2] = 0;
      out[3] = out[8];
      out[4] = px - out[7] * at.x;
      out[5] = py - out[8] * at.y;
    }
    // A speed portal, a trigger and a few others keep their x in a classic
    // level: a move, a follow and an area offset change only their y. A
    // rotation still carries them round, so a turned one keeps its x move.
    // [gdp GJBaseGameLayer::addObject :201370 and GameObject::customSetup
    //  :181244 (+608 = shouldLockX unless kA22, platformer); moveObjects
    //  :427742, moveObjectsSilent :427884, processFollowActions :428425 and
    //  addToTempOffset :167197 skip x for it; processRotationActions
    //  :439994-440003 does not]
    if (any && this.lockX !== null && this.lockX[objectIndex] === 1 && out[0] === 1 && out[1] === 0 && out[2] === 0 && out[3] === 1) {
      out[4] = 0;
    }
    return any;
  }

  /** One group id, read through whatever remap the current dispatch carries. */
  private grp(id: number): number {
    const remap = this.activeRemap;
    if (!remap || id <= 0) return id;
    return remap.get(id) ?? id;
  }

  /** Where one object is right now, carried by every group it is in. */
  objectPosition(index: number): [number, number] {
    const o = this.level.objects[index];
    const m = this.blockScratch;
    this.objectTransform(index, m);
    return [m[0] * o.x + m[2] * o.y + m[4], m[1] * o.x + m[3] * o.y + m[5]];
  }

  /** objectPosition into `out`, for a caller that asks every frame. */
  objectPositionTo(index: number, out: [number, number]): [number, number] {
    const o = this.level.objects[index];
    const m = this.blockScratch;
    this.objectTransform(index, m);
    out[0] = m[0] * o.x + m[2] * o.y + m[4];
    out[1] = m[1] * o.x + m[3] * o.y + m[5];
    return out;
  }

  /** A pivot's current position, as rotateGroup and scaleGroup want it. */
  private pivotAt(index: number): { x: number; y: number } {
    const [x, y] = this.objectPosition(index);
    return { x, y };
  }

  /** Where an object is right now, or null for no object. */
  private positionOf(index: number): [number, number] | null {
    return index < 0 ? null : this.objectPosition(index);
  }

  /**
   * The objects an aiming Rotate works with (Command.aimObjects): the centre
   * is group key 71's object, or key 51's when there is no key 71; the
   * target is key 51's; the aim object is player 1 with key 138, with key
   * 200 player 2 while a dual is on and player 1 otherwise, and else group
   * key 401's object (−3 here when it has none); then the objects of keys
   * 516 to 519, which bound where the aim point may be.
   * [gdp GJBaseGameLayer::getRotateCommandTargets :425171-425196 (+1280,
   *  +1276, +1496, +1497, the layer's +870, +1368); triggerRotateCommand
   *  :443881-443884 (the trigger's +1636..+1648)]
   */
  private rotateTargets(spec: TriggerSpec, aimMode: boolean): number[] {
    const centre = this.targetObject(this.grp(spec.target2 || spec.target));
    const target = this.targetObject(this.grp(spec.target));
    let aim: number;
    if (flag(spec, 138)) aim = -1;
    else if (flag(spec, 200)) aim = this.areaP2 ? -2 : -1;
    else {
      aim = this.targetObject(this.grp(int(spec, 401)));
      if (aim < 0) aim = -3;
    }
    const limit = (key: number): number => this.targetObject(this.grp(int(spec, key)));
    return [centre, target, aim, limit(516), limit(517), limit(518), limit(519), aimMode ? 1 : 0];
  }

  /** An object's angle now: its own plus what its groups have turned it. */
  private objectAngle(index: number): number {
    let angle = this.level.objects[index].rotation;
    if (this.objectTransform(index, this.blockScratch)) angle += this.blockScratch[6];
    return angle;
  }

  /**
   * The turn an aiming Rotate is short of, within half a turn either way.
   * Where the target points now is its bearing from the centre, clockwise
   * from straight up, or its own angle when it is the centre object or
   * stands on it. Where it should point is, in aim mode, the bearing of the
   * aim object from the centre, the aim point first held inside the limit
   * objects (no further left than the first, lower than the second, right
   * than the third, higher than the fourth), and 0 when it is on the centre;
   * in follow mode the aim object's own angle; 0 when the aim object is the
   * centre object. Key 402 is added.
   * [gdp getRotateCommandAngleDelta :428101-428136; applyPositionLimits
   *  :421809-421860; convertToClosestDirection]
   */
  private rotateAngleDelta(objects: readonly number[], offset: number): number {
    const [centre, target, aim] = objects;
    const from = this.objectPosition(centre);
    let now: number;
    if (centre === target) now = this.objectAngle(target);
    else {
      const at = this.objectPosition(target);
      const dx = at[0] - from[0];
      const dy = at[1] - from[1];
      now = Math.hypot(dx, dy) >= 0.01 ? 90 - Math.atan2(dy, dx) * 57.296 : this.objectAngle(target);
    }
    let want = 0;
    if (aim !== centre) {
      const second = aim === -2 && this.areaP2 !== null;
      if (objects[7] === 0) {
        want = aim >= 0 ? this.objectAngle(aim) : second ? this.areaP2Angle : this.areaP1Angle;
      } else {
        const to: [number, number] =
          aim >= 0 ? this.objectPosition(aim) : second ? [this.areaP2![0], this.areaP2![1]] : [this.areaP1x, this.areaP1y];
        if (objects[3] >= 0) to[0] = Math.max(to[0], this.objectPosition(objects[3])[0]);
        if (objects[4] >= 0) to[1] = Math.max(to[1], this.objectPosition(objects[4])[1]);
        if (objects[5] >= 0) to[0] = Math.min(to[0], this.objectPosition(objects[5])[0]);
        if (objects[6] >= 0) to[1] = Math.min(to[1], this.objectPosition(objects[6])[1]);
        const dx = to[0] - from[0];
        const dy = to[1] - from[1];
        want = Math.hypot(dx, dy) < 0.01 ? 0 : 90 - Math.atan2(dy, dx) * 57.296;
      }
    }
    return closestDirectionMod(want - now + offset, 180);
  }

  /**
   * The one object that stands for a group: its parent (key 274), else its
   * only member; none for a group of several with no parent. Rotate and scale
   * centres, Follow, the static camera and the camera edges all use this.
   * [gdp GJBaseGameLayer::tryGetMainObject :423396-423405,
   *  getSingleGroupObject :423244-423251]
   */
  private mainObject(group: number): number {
    if (group <= 0) return -1;
    const parent = this.index.parents.get(group);
    if (parent !== undefined) return parent;
    const list = this.index.groups.get(group);
    return list && list.length === 1 ? list[0] : -1;
  }

  /**
   * The main object, or failing that any member: an aim, a teleport. The game
   * picks that member with its unseeded fast_rand, which no replay could
   * follow; the first member stands in for it.
   * [gdp GJBaseGameLayer::tryGetObject :424989-425015; getRotateCommandTargets
   *  :425163-425197]
   */
  private targetObject(group: number): number {
    const main = this.mainObject(group);
    if (main >= 0) return main;
    const list = group > 0 ? this.index.groups.get(group) : undefined;
    return list && list.length > 0 ? list[0] : -1;
  }

  /** tryGetMainObject for the sim: a group's parent, else its only member, else -1. */
  mainObjectOf(group: number): number {
    return this.mainObject(group);
  }

  /** The objects in a group (getGroup), for the audio side's proximity. */
  groupMembers(group: number): readonly number[] {
    return group > 0 ? (this.index.groups.get(group) ?? []) : [];
  }

  /** tryGetObject for the sim: the main object, else the first member, else -1 (see targetObject). */
  targetObjectOf(group: number): number {
    return this.targetObject(group);
  }

  /**
   * A group spawned by the level itself rather than by a trigger — a
   * platformer checkpoint's keys 51 and 448 — at once and with no remap.
   */
  spawnFromLevel(group: number, spawner: number): void {
    this.spawnGroup(group, spawner, false, 0, 0);
    this.spawnGuard.clear();
  }

  /**
   * The object a teleport sends the player to: the only member of its group,
   * or none for an empty group. The game picks among several with its own
   * generator (qword_A9C810, which no replay seeds); the first member stands
   * in for it. A parent (key 274) has no say here.
   * [gdp GJBaseGameLayer::getPortalTarget, gd-ida-decomp.cpp:422931-422962]
   */
  portalTarget(group: number): number {
    const list = group > 0 ? this.index.groups.get(group) : undefined;
    return list && list.length > 0 ? list[0] : -1;
  }

  /**
   * The two ends of a target-mode Move that is not dynamic: any member in a
   * level with the 2.2 changes on (kA40, forced for Dash and the platformer
   * floors), only the main object in an older one. A dynamic Move takes any
   * member either way. [gdp getMoveTargetDelta :425096-425145, called with
   *  !(+1547) at :443607; +1547 from resetLevelVariables :462937-462940]
   */
  private moveTargetObject(group: number): number {
    return this.changes22 ? this.targetObject(group) : this.mainObject(group);
  }

  // --- firing ----------------------------------------------------------------

  private hasFired(spec: TriggerSpec, player: 1 | 2): boolean {
    const slot = this.firedSlot[spec.index];
    if (slot < 0) return false;
    const bit = spec.sharedPlayer ? 1 : player === 1 ? 1 : 2;
    return (this.fired[slot] & bit) !== 0;
  }

  private markFired(spec: TriggerSpec, player: 1 | 2): void {
    const slot = this.firedSlot[spec.index];
    if (slot < 0) return;
    this.fork();
    this.own(OWN_FIRED);
    this.fired[slot] |= spec.sharedPlayer ? 1 : player === 1 ? 1 : 2;
  }

  /** Fires one trigger, with a depth guard so a spawn ring cannot run away. */
  private activate(spec: TriggerSpec, player: 1 | 2, depth: number, remap: Remap = null, late = 0): void {
    if (!spec.multi) {
      if (this.hasFired(spec, player)) return;
      this.markFired(spec, player);
    }
    const outer = this.activeRemap;
    this.activeRemap = remap;
    try {
      this.dispatch(spec, player, depth, remap, late);
    } finally {
      this.activeRemap = outer;
    }
  }

  /**
   * Fires a group's triggers. A disabled group cannot be spawned at all, and a
   * group can only be spawned once per tick per spawner, which is what stops an
   * infinite chain. `late` is how long ago the spawn was due, in seconds: every
   * member spawned at once is handed it, and an ordered spawn takes it off
   * each member's stagger.
   * [gdp GJBaseGameLayer::spawnGroup :443163-443250 (a5 to each member
   *  :443245-443250, to spawnObjectsInOrder :443228)]
   */
  private spawnGroup(group: number, spawner: number, ordered: boolean, late: number, depth: number, remap: Remap = null): void {
    if (group <= 0 || depth > MAX_SPAWN_DEPTH) return;
    if (group < this.index.groupCount && this.groupEnabled[group] === 0) return;
    const members = this.index.groups.get(group);
    if (!members) return;
    // Two spawns of one group in a tick collapse into one — unless they carry
    // different remaps, in which case they are genuinely different work.
    const key = group * 1_000_003 + spawner + Math.imul(remapKey(remap), 31);
    if (this.spawnGuard.has(key)) return;
    this.spawnGuard.add(key);
    if (!ordered) {
      for (const index of members) this.spawnObject(index, depth, remap, late);
      return;
    }
    // Ordered spawn staggers the members by how far apart they are, converted
    // to time at 1x scroll speed, from the first member the game would spawn
    // at all — by id, whether or not that one opted in to being spawned, and
    // whether or not the port runs it as a trigger (a checkpoint that is not
    // spawn-only, or a collision state block, sets the base too). A particle
    // object (2065) counts when its key 123 (+1229) is set. The distances are from
    // where the members are now, so a moved group staggers by its moved
    // spacing; only the load-time sort goes by the file's x.
    // [gdp spawnObjectsInOrder :421726-421805, getPosition :421760-421770;
    //  isSpawnableTrigger :173769-173930; a member spawned at once is handed
    //  no lateness :421778]
    let x0: number | null = null;
    for (const index of members) {
      const o = this.level.objects[index];
      if (!(o.id === 2065 ? objectFlag(o, OBJECT_KEY.animateOnTrigger) : isSpawnableTrigger(o.id))) continue;
      if (x0 === null) {
        x0 = this.objectPosition(index)[0];
        this.spawnObject(index, depth, remap);
        continue;
      }
      if (!this.index.byObject.has(index)) continue; // nothing here for the port to run
      const t = (this.objectPosition(index)[0] - x0) / SPAWN_SPEED - late;
      if (t <= 0) this.spawnObject(index, depth, remap);
      else this.queueSpawnObject(index, t, remap, spawner);
    }
  }

  private readonly spawnGuard = new Set<number>();

  /**
   * Queues one member of an ordered spawn. It carries the trigger that
   * spawned the group and that trigger's control id, which is what a Stop
   * trigger finds it by.
   * [gdp GJBaseGameLayer::spawnObjectsInOrder :421774 (a5, a6 passed on) →
   *  GJEffectManager::spawnObject :485850-485896 (+28, +32)]
   */
  private queueSpawnObject(index: number, delay: number, remap: Remap, spawner: number): void {
    this.fork();
    this.spawns = [
      ...this.spawns,
      {
        group: 0,
        object: index,
        delay: Math.fround(delay),
        elapsed: 0,
        spawner,
        controlId: this.index.byObject.get(spawner)?.controlId ?? 0,
        ordered: false,
        remap: flatten(remap),
      },
    ];
  }

  /**
   * Spawns one object. `late` is written to a Spawn trigger just before it
   * fires, and only a Spawn trigger reads it.
   * [gdp GJBaseGameLayer::spawnObject :456057-456060, :456072-456075 (+1664
   *  for object 1268)]
   */
  private spawnObject(index: number, depth: number, remap: Remap = null, late = 0): void {
    const spec = this.index.byObject.get(index);
    if (!spec) {
      // A State Block that opted in is spawned like a trigger: it fires, and
      // goes off again at the end of the first step no player is in it.
      // [gdp GJBaseGameLayer::spawnObject :456047-456062 (+550, +1476 set for
      //  a 3640, +1285, isSpawnableTrigger); triggerObject :315029-315045]
      const o = this.level.objects[index];
      if (o && o.id === STATE_BLOCK_ID && o.props[62] === "1" && !this.objectDisabled(index)) {
        // Without key 87 only while nothing has activated it, a touch
        // included. [gdp :456047-456048 (+1476, or hasBeenActivated
        //  :164149-164157 not set), triggerActivated :456055, :298093-298101]
        if (o.props[87] !== "1") {
          if (this.stateTouch.has(index * 4 + 3)) return;
          this.fork();
          this.stateTouch.set(index * 4 + 3, Infinity);
        }
        this.stateBlockOn(index, depth + 1, remap);
      }
      return;
    }
    // Only a trigger that opted in can be spawned, and a disabled one cannot.
    if (!spec.spawnTriggered) return;
    if (this.objectDisabled(index)) return;
    // One once-only check, and activate makes it: testing and marking here as
    // well meant a spawned trigger without multi-trigger saw its own mark and
    // never fired. [gdp GJBaseGameLayer::spawnObject :456038-456089]
    this.activate(spec, 1, depth + 1, remap, spec.id === 1268 ? late : 0);
  }

  /**
   * Puts a player's hidden collision block where the player is: a square of
   * 30 times the vehicle size (so `half` is 15, or 9 for a mini, whatever the
   * mode), turned as the player is. A `half` below 0 takes the block away.
   * [gdp GJBaseGameLayer::updatePlayerCollisionBlocks :426019-426033 (the
   *  position, the rotation into +828/+832, the scale +764/+768 that
   *  togglePlayerScale writes :150441-150442, then calculateOrientedBox)]
   */
  setPlayerBlock(player: 1 | 2, x: number, y: number, half: number, rotation: number): void {
    const at = player === 1 ? 0 : 4;
    const box = this.playerBlock;
    box[at] = x;
    box[at + 1] = y;
    box[at + 2] = half;
    box[at + 3] = rotation;
  }

  /**
   * The step's one look at the collision blocks, after the moves and before
   * the players are stepped: the players' blocks where the last step left the
   * players, the rest where this step's moves put them. A pair found touching
   * that was not in the table goes in, and whatever is registered for its
   * meeting fires at once. What has parted is dealt with at the end of the
   * step (endStep).
   *
   * The table is part of the snapshot: a branch that walked into a block and
   * was rewound has to be able to walk into it again.
   * [gdp GJBaseGameLayer::update :469894-469895 → updateCollisionBlocks
   *  :426057-426360 → checkCollisionBlocks :421606-421658 →
   *  GJEffectManager::objectsCollided :482446-482510; the warm-up,
   *  loadUpToPosition :469497]
   */
  scanCollisionBlocks(): boolean {
    const pairs = this.collisionPairs;
    if (pairs.length === 0) return false;
    this.scanned = true;
    let fired = false;
    for (let i = 0; i < pairs.length; i++) {
      const now = this.pairOverlaps(pairs[i]);
      this.pairSeen[i] = now ? 1 : 0;
      if (!now || this.touching[i] === 1) continue;
      // Whatever is registered hears of it before the pair is in the table.
      // [:482489-482506]
      if (this.collisionChanged(i, true)) fired = true;
      this.fork();
      this.own(OWN_TOUCHING);
      this.touching[i] = 1;
    }
    return fired;
  }

  /** Whether any Collision trigger of the level asks about a pair of blocks. */
  get hasCollisionPairs(): boolean {
    return this.collisionPairs.length !== 0;
  }

  /**
   * postCollisionCheck: a pair in the table that this step's scan did not
   * find has parted. Whatever is registered for that fires, and the pair
   * leaves the table. Nothing is tested again here.
   * [gdp GJEffectManager::postCollisionCheck :482367-482428, from
   *  GJBaseGameLayer::update :469984]
   */
  private checkCollisionExits(): void {
    if (!this.scanned) return;
    this.scanned = false;
    for (let i = 0; i < this.touching.length; i++) {
      if (this.touching[i] === 0 || this.pairSeen[i] === 1) continue;
      this.collisionChanged(i, false);
      this.fork();
      this.own(OWN_TOUCHING);
      this.touching[i] = 0;
    }
  }

  /**
   * A pair has met (`enter`) or parted: every registered action for that
   * pair that is not paused and wants this kind of change toggles its group,
   * oldest first, with the remap it was registered under. Nothing about the
   * trigger object itself is looked at.
   * [gdp GJEffectManager::handleObjectCollision :482313-482351 → the
   *  delegate's toggleGroupTriggered]
   */
  private collisionChanged(pair: number, enter: boolean): boolean {
    let fired = false;
    // The list is read as it stands at each turn, so what fires here can
    // register, pause or stop an action this same pass.
    // [gdp :482322-482326, the vector re-read every turn]
    for (let k = 0; k < this.collisionRegs.length; k++) {
      const r = this.collisionRegs[k];
      if (r.pair !== pair || r.paused || r.onExit === enter) continue;
      this.toggleGroupTriggered(r.group, r.activate, r.spawner, 0, unflatten(r.remap));
      fired = true;
    }
    return fired;
  }

  /**
   * Whether two block ids are in the table of touching pairs right now, as
   * the last scan and the last end of step left it.
   * [gdp GJBaseGameLayer::checkCollision :421675-421688 →
   *  GJEffectManager::checkCollision :473972-474030]
   */
  private pairTouching(a: number, b: number): boolean {
    if (a > MAX_BLOCK_ID) return false;
    const at = this.pairAt(a, b);
    return at >= 0 && this.touching[at] === 1;
  }

  /**
   * Collision (1815) answers nothing when activated: it registers what to do
   * when its pair meets or parts, once for each pair it names, and again
   * each time it is activated.
   * [gdp EffectGameObject::triggerObject :315295-315388 →
   *  GJEffectManager::registerCollisionTrigger :485517-485588]
   */
  private registerCollision(spec: TriggerSpec, remap: Remap): void {
    const added: CollisionReg[] = [];
    for (const [a, b] of this.pairIdsOf(spec)) {
      added.push({
        pair: this.pairAt(a, b),
        group: this.grp(spec.target),
        activate: spec.activateGroup,
        onExit: flag(spec, 93),
        spawner: spec.index,
        controlId: spec.controlId,
        paused: false,
        remap: flatten(remap),
      });
    }
    this.collisionRegs = [...this.collisionRegs, ...added];
  }

  /**
   * Instant Collision (3609) asks once, when activated, whether its pair is
   * touching, and spawns one group for yes and another for no, under no
   * remap. With P1 and P2 both set player 2 is asked only when player 1's
   * answer is no.
   * [gdp EffectGameObject::triggerObject :315060-315100]
   */
  private runInstantCollision(spec: TriggerSpec, depth: number): void {
    let hit = false;
    for (const [a, b] of this.pairIdsOf(spec)) {
      hit = this.pairTouching(a, b);
      if (hit) break;
    }
    // The two groups are read through the remap the trigger was spawned
    // under, which the game writes onto the object before triggering it; the
    // spawn itself is handed an empty one.
    // [gdp GJBaseGameLayer::spawnObject :456070-456084 → applyRemap
    //  :455318-455356 (+1276, +1280); triggerObject :315091-315098]
    this.spawnGroup(this.grp(hit ? spec.target : spec.target2), spec.index, false, 0, depth);
  }

  /**
   * Whether any block of one id overlaps any block of the other, as the
   * game's scan would find it: one of the two has to be a block that scans
   * (a player's, or a dynamic one), neither may be disabled, a block does not
   * meet itself, and when either is turned the two oriented boxes have to
   * overlap as well as the upright boxes round them. Edges touching count.
   * [gdp GJBaseGameLayer::checkCollisionBlocks :421633-421650;
   *  updateCollisionBlocks :426125-426140 (the scanning array, +550);
   *  GJEffectManager::objectsCollided :482467 (ids up to 10001 only)]
   */
  private pairOverlaps(pair: CollisionPair): boolean {
    if (pair.hi > MAX_BLOCK_ID) return false;
    const a = this.blocksById.get(pair.hi);
    const b = this.blocksById.get(pair.lo);
    const na = a ? a.length : 0;
    const nb = b ? b.length : 0;
    // The player's own block answers to its id beside any block given it.
    const pa = pair.hi === PLAYER_BLOCK_1 ? 0 : pair.hi === PLAYER_BLOCK_2 ? 1 : -1;
    const pb = pair.lo === PLAYER_BLOCK_1 ? 0 : pair.lo === PLAYER_BLOCK_2 ? 1 : -1;
    if ((na === 0 && pa < 0) || (nb === 0 && pb < 0)) return false;
    const ui = this.uiAnchors.size > 0;
    const A = this.boxA;
    const B = this.boxB;
    // Nothing a box is made from changes during the call, so each inner
    // block's box is made once, the first time a test needs it, and kept in
    // slot j + 1 (slot 0 the player's block): state 0 not made yet, 1 made,
    // 2 none (disabled, or no player block).
    const slots = nb + 1;
    if (this.pairBoxState.length < slots) {
      this.pairBoxState = new Uint8Array(slots * 2);
      this.pairBoxes = new Float64Array(slots * 2 * 9);
    }
    const state = this.pairBoxState;
    const boxes = this.pairBoxes;
    state.fill(0, 0, slots);
    // A block that does not scan only meets one that does: with no player
    // block and no dynamic block on the inner side, such an outer block
    // meets nothing, and its box is never needed.
    let innerScans = pb >= 0;
    for (let j = 0; j < nb && !innerScans; j++) if (this.dynamicBlocks.has(b![j])) innerScans = true;
    for (let i = pa < 0 ? 0 : -1; i < na; i++) {
      const ia = i < 0 ? -1 - pa : a![i];
      const scansA = i < 0 || this.dynamicBlocks.has(ia);
      if (!scansA && !innerScans) continue;
      if (i < 0) {
        if (!this.playerBlockBox(pa, A)) continue;
      } else {
        if (this.objectDisabled(ia)) continue;
        this.blockBox(ia, A);
      }
      const uiA = ui && i >= 0 && this.uiAnchors.has(ia);
      for (let j = pb < 0 ? 0 : -1; j < nb; j++) {
        const ib = j < 0 ? -1 - pb : b![j];
        if (ib === ia) continue;
        if (!scansA && j >= 0 && !this.dynamicBlocks.has(ib)) continue;
        // A UI block is in no section: it is tested against the UI blocks
        // alone, and a block of the level, or a player's, never against one.
        // [gdp updateCollisionBlocks :426144-426153, :426257-426262;
        //  addUIObject :444342-444345]
        if (ui && uiA !== (j >= 0 && this.uiAnchors.has(ib))) continue;
        const slot = j + 1;
        const at = slot * 9;
        let st = state[slot];
        if (st === 0) {
          if (j < 0) st = this.playerBlockBox(pb, B) ? 1 : 2;
          else if (this.objectDisabled(ib)) st = 2;
          else {
            this.blockBox(ib, B);
            st = 1;
          }
          if (st === 1) for (let k = 0; k < 9; k++) boxes[at + k] = B[k];
          state[slot] = st;
        }
        if (st === 2) continue;
        if (Math.abs(A[0] - boxes[at]) > A[7] + boxes[at + 7] || Math.abs(A[1] - boxes[at + 1]) > A[8] + boxes[at + 8]) continue;
        if (A[6] === 0 && boxes[at + 6] === 0) return true;
        if (obbsTouch(A[0], A[1], A[2], A[3], A[4], A[5], boxes[at], boxes[at + 1], boxes[at + 2], boxes[at + 3], boxes[at + 4], boxes[at + 5])) return true;
      }
    }
    return false;
  }

  /** pairOverlaps' inner boxes, nine numbers a slot, and whether each is made yet. */
  private pairBoxState = new Uint8Array(0);
  private pairBoxes = new Float64Array(0);
  /** wrapDegrees of each block's own rotation, which never changes; NaN until first asked. */
  private ownAngles: Float64Array | null = null;

  /**
   * A collision block's box, carried by whatever group moves it. One that
   * stands at a right angle and has not been turned is an upright rectangle;
   * any other is an oriented box, with the upright box round its corners
   * for the first test.
   * [gdp GameObject::updateOrientedBox :170886-170889; getObjectRect for a
   *  box with +636]
   */
  private blockBox(index: number, out: Float64Array): void {
    const o = this.level.objects[index];
    const m = this.blockScratch;
    const moved = this.objectTransform(index, m);
    out[0] = m[0] * o.x + m[2] * o.y + m[4];
    out[1] = m[1] * o.x + m[3] * o.y + m[5];
    let hw = COLLISION_BLOCK_HALF * Math.abs(o.scaleX || 1) * Math.abs(m[7]);
    let hh = COLLISION_BLOCK_HALF * Math.abs(o.scaleY || 1) * Math.abs(m[8]);
    let angles = this.ownAngles;
    if (angles === null) angles = this.ownAngles = new Float64Array(this.level.objects.length).fill(NaN);
    let own = angles[index];
    if (own !== own) own = angles[index] = wrapDegrees(o.rotation || 0);
    const spin = moved ? m[6] : 0;
    if (spin === 0 && own % 90 === 0) {
      if (own % 180 !== 0) {
        const t = hw;
        hw = hh;
        hh = t;
      }
      out[2] = hw;
      out[3] = hh;
      out[4] = 1;
      out[5] = 0;
      out[6] = 0;
      out[7] = hw;
      out[8] = hh;
      return;
    }
    this.orientedBox(out, hw, hh, own + spin);
  }

  /** A player's block: always an oriented box. [gdp :426022-426031, calculateOrientedBox :170660-170664] */
  private playerBlockBox(slot: number, out: Float64Array): boolean {
    const at = slot * 4;
    const half = this.playerBlock[at + 2];
    if (half <= 0) return false;
    out[0] = this.playerBlock[at];
    out[1] = this.playerBlock[at + 1];
    this.orientedBox(out, half, half, this.playerBlock[at + 3]);
    return true;
  }

  private orientedBox(out: Float64Array, hw: number, hh: number, degrees: number): void {
    const cos = Math.cos(degrees * (Math.PI / 180));
    const sin = Math.sin(degrees * (Math.PI / 180));
    out[2] = hw;
    out[3] = hh;
    out[4] = cos;
    out[5] = sin;
    out[6] = 1;
    out[7] = Math.abs(hw * cos) + Math.abs(hh * sin);
    out[8] = Math.abs(hw * sin) + Math.abs(hh * cos);
  }

  /**
   * The end of the step: the collision pairs that have parted, then the
   * per-tick spawn guard is cleared, as the game does twice per sub-step.
   */
  endStep(): void {
    this.checkCollisionExits();
    this.spawnGuard.clear();
  }

  // --- dispatch --------------------------------------------------------------

  private dispatch(spec: TriggerSpec, player: 1 | 2, depth: number, remap: Remap = null, late = 0): void {
    const id = spec.id;
    if (COLOR_TRIGGERS.has(id)) {
      this.runColor(spec);
      return;
    }
    if (ENTER_TRIGGER_IDS.has(id)) {
      this.runEnterEffect(spec);
      return;
    }
    // [gdp EffectGameObject::triggerObject :314976-314977]
    if (id === 3023) {
      this.runEnterStop(spec);
      return;
    }
    switch (id) {
      // --- scheduling ---
      case 1268:
        this.runSpawn(spec, depth, remap, late);
        return;
      case 1049:
        this.toggleGroup(this.grp(spec.target), spec.activateGroup);
        return;
      case 1616:
        this.runStop(spec);
        return;
      case 1912: {
        // chance percent of the time the first group wins. One draw, always.
        const chance = num(spec, 10);
        const target = this.grp(this.rng.next01() * 100 > chance ? spec.target2 : spec.target);
        // The remap it was spawned with goes on to the group it picks.
        // [gdp EffectGameObject::triggerObject :315399-315409]
        this.spawnGroup(target, spec.index, false, 0, depth, remap);
        return;
      }
      case 2068: {
        const entries = idList(spec, 152);
        let total = 0;
        for (let i = 1; i < entries.length; i += 2) total += entries[i];
        // One draw, as a float, times the total as a float, rounded.
        // [gdp RandTriggerGameObject::getRandomGroupID :311487-311503
        //  (lroundf); GameToolbox::fast_rand_0_1 :43888 returns a float]
        const r = Math.round(Math.fround(Math.fround(this.rng.next01()) * Math.fround(total)));
        let acc = 0;
        for (let i = 0; i + 1 < entries.length; i += 2) {
          acc += entries[i + 1];
          if (acc >= r) {
            // [gdp RandTriggerGameObject::triggerObject :315704-315709: the
            //  remap it was spawned with goes on]
            this.spawnGroup(this.grp(entries[i]), spec.index, false, 0, depth, remap);
            return;
          }
        }
        return;
      }
      case 3607:
        this.runSequence(spec, depth, remap);
        return;
      case 3618: {
        // Reset: of the group, only a checkpoint (2063), a pickup (object
        // type 30) and a breakable block (type 21) are given back. The
        // checkpoint forgets both players' use of it, the other two the mark
        // no player owns; then each is restored, which the sim does (see
        // Sim.takeRestores). Every other object, a trigger included, is left
        // as it is.
        // [gdp GJBaseGameLayer::activateResetTrigger :429060-429119 (2063
        //  :429098, :429108-429114; types 30 and 21 :429100-429104;
        //  restoreObject :429106)]
        this.fork();
        for (const index of this.index.groups.get(this.grp(spec.target)) ?? []) {
          const id = this.level.objects[index].id;
          const checkpoint = id === 2063;
          if (!checkpoint) {
            const type = GAME_OBJECT_TYPES.get(id)?.t;
            if (type !== GOT.Collectible && type !== GOT.Breakable) continue;
          }
          const slot = this.firedSlot[index];
          if (slot >= 0 && this.fired[slot] !== 0) {
            this.own(OWN_FIRED);
            this.fired[slot] &= checkpoint ? ~3 : ~1;
          }
          // A checkpoint goes back to its unlit art.
          // [gdp CheckpointGameObject::restoreObject :312432-312442 →
          //  resetCheckpoint :312380-312384]
          if (checkpoint) this.litCheckpoints.delete(index);
          this.pendingRestore.push(index);
        }
        return;
      }
      case 1812:
        // On Death is armed here and fired by the sim when the player dies:
        // one entry for each activation, with the remap in force.
        // [gdp EffectGameObject::triggerObject :315257-315273 →
        //  GJEffectManager::runDeathTrigger :487029-487068]
        this.fork();
        this.onDeath = [
          ...this.onDeath,
          {
            group: this.grp(spec.target),
            activate: spec.activateGroup,
            spawner: spec.index,
            controlId: spec.controlId,
            paused: false,
            remap: flatten(remap),
          },
        ];
        return;

      // --- movement ---
      case 901:
        this.runMove(spec);
        return;
      case 1346:
        this.runRotate(spec);
        return;
      case 2067:
        this.runScale(spec);
        return;
      case 1347:
        this.runFollow(spec);
        return;
      case 1814:
        this.runFollowPlayerY(spec);
        return;
      case 3016:
        this.runAdvancedFollow(spec);
        return;
      case 3660:
        this.runAdvancedFollowEdit(spec);
        return;
      case 3661:
        this.runAdvancedFollowRetarget(spec);
        return;
      case KEYFRAME_TRIGGER_ID:
        this.runKeyframeAnimation(spec, remap);
        return;
      case 3006:
        this.runArea(spec, 0);
        return;
      case 3007:
        this.runArea(spec, 1);
        return;
      case 3008:
        this.runArea(spec, 2);
        return;
      case 3009:
        this.runArea(spec, 3);
        return;
      case 3010:
        this.runArea(spec, 4);
        return;
      case 3011:
      case 3012:
      case 3013:
      case 3014:
      case 3015:
        this.runAreaEdit(spec);
        return;
      case 3024:
        this.runAreaStop(spec);
        return;
      case 3022:
        // Teleport: player 1 to the target group's object, or, with no group,
        // only its gravity and push. The sim runs it. [gdp
        //  EffectGameObject::triggerObject :314981 → teleportPlayer]
        this.pendingTeleports.push({ object: spec.index, target: this.portalTarget(this.grp(spec.target)) });
        return;

      // --- colour and visuals ---
      case 1006:
        this.runPulse(spec);
        return;
      case 1007:
        this.runAlpha(spec);
        return;
      case 1585:
        this.runAnimate(spec);
        return;
      case 1520:
        if (!this.visuals) return;
        this.visual.shakeStrength = Math.min(num(spec, 75), 100);
        this.visual.shakeInterval = num(spec, 84);
        this.visual.shakeRemaining = spec.duration;
        return;
      case 2903:
        this.runGradient(spec);
        return;
      // The three art triggers read key 533 alone, and an absent key is 0:
      // the first background, the first ground, no middleground.
      // [gdp ArtTriggerGameObject::customObjectSetup :301322-301331;
      //  triggerObject :302586-302598; GJBaseGameLayer::swapBackground
      //  :418822-418847, swapGround :418154-418170, swapMiddleground
      //  :418904-418937]
      case 3029:
        this.visual.background = int(spec, 533);
        return;
      case 3030: {
        // Nothing is loaded, and the line is left alone, when the ground
        // asked for is the one shown. [gdp GameManager::loadGroundAsync
        //  :112046-112057; GJBaseGameLayer::asyncGLoaded :418864-418868]
        const shown = groundArtId(this.visual.ground);
        this.visual.ground = int(spec, 533);
        if (groundArtId(this.visual.ground) !== shown) this.visual.groundSwapped = true;
        return;
      }
      case 3031: {
        // A middleground that is built again comes back shown, whatever an
        // Options trigger had made of the old one. It is loaded and built
        // by its id held to 1..3, so an id past 3 over the third builds
        // nothing.
        // [gdp GJBaseGameLayer::swapMiddleground :418904-418937 ->
        //  GameManager::loadMiddlegroundAsync :111782-111794 (the held id
        //  against the loaded one, +712) -> createMiddleground
        //  :418214-418236 (GJMGLayer::create, shown)]
        const built = middlegroundLayerId(this.visual.middleground);
        this.visual.middleground = int(spec, 533);
        if (built !== middlegroundLayerId(this.visual.middleground)) this.visual.options.hideMiddleground = false;
        return;
      }
      case 2999:
        this.runMiddlegroundMove(spec);
        return;
      case 32:
      case 33:
        // Player 1 always; player 2 only while the dual is on (+870).
        // [PlayLayer::toggleGhostEffect :92269-92276]
        this.visual.ghostTrail = id === 32;
        if (this.areaP2) this.visual.ghostTrail2 = id === 32;
        return;
      case 1612:
      case 1613:
        // Player 1 always; player 2 only while the dual is on (+870).
        // [gdp GJBaseGameLayer::togglePlayerVisibility(bool) :429715-429719;
        //  1612 passes false :315234-315238, 1613 true :315276-315281]
        this.visual.hidden1 = id === 1612;
        if (this.dualOn) this.visual.hidden2 = id === 1612;
        return;
      case 3662:
        // Link Visible does nothing when it is reached or spawned: it is a
        // settings object read once at load, for the draw list's cull
        // (render/linkVisible.ts).
        // [gdp EffectGameObject::triggerObject :315024-315027, which has no
        //  3662 branch; GameObject::isSettingsObject :174427-174432]
        return;

      // --- camera ---
      case 1913:
        this.runZoom(spec);
        return;
      case 1914:
        this.runStaticCamera(spec);
        return;
      case 1916:
        this.runCameraOffset(spec);
        return;
      case 2015:
        this.runCameraRotate(spec);
        return;
      case 2062: {
        const slot = int(spec, 164);
        const edge = this.grp(spec.target);
        if (slot === 1) this.camera.edgeLeft = edge;
        else if (slot === 2) this.camera.edgeRight = edge;
        else if (slot === 3) this.camera.edgeTop = edge;
        else if (slot === 4) this.camera.edgeBottom = edge;
        return;
      }
      case 2925:
        this.runCameraMode(spec);
        return;
      case 2016:
        // Camera Guide is an editor aid and does nothing while a level plays.
        return;
      case 2899:
        this.runOptions(spec);
        return;
      case 2901: {
        // Keys 28/29 are the new offsets (as ints), key 101 picks the axes
        // (1 = x only, 2 = y only), and keys 58/59 keep them in world units
        // rather than dividing by the zoom. [gdp EffectGameObject::triggerObject
        //  :314914-314922 → updateGameplayOffsetX/Y :430003-430047;
        //  customObjectSetup :298850-298874]
        const axis = int(spec, 101);
        if (axis !== 2) {
          this.camera.gameplayOffsetX = Math.trunc(num(spec, 28));
          this.camera.gameplayOffsetXRaw = flag(spec, 58);
        }
        if (axis !== 1) {
          this.camera.gameplayOffsetY = Math.trunc(num(spec, 29));
          this.camera.gameplayOffsetYRaw = flag(spec, 59);
        }
        return;
      }

      // --- items and counters ---
      case 1611:
        this.armCount(spec, remap);
        return;
      case 1811:
        this.runInstantCount(spec, depth, remap);
        return;
      case 1817:
        this.runPickup(spec, depth);
        return;
      case 3619:
        this.runItemEdit(spec, depth);
        return;
      case 3620:
        this.runItemCompare(spec, depth, remap);
        return;
      case 1815:
        this.registerCollision(spec, remap);
        return;
      case 3609:
        this.runInstantCollision(spec, depth);
        return;

      // --- gameplay ---
      case 1935:
        this.timeWarp = Math.min(2, Math.max(0.1, num(spec, 120, 1)));
        return;

      // --- scenery ---
      case 3606: {
        const x = num(spec, 143, 0);
        const y = num(spec, 144, 0);
        this.camera.bgSpeedX = Math.abs(x) > 999 ? 0.1 : x;
        this.camera.bgSpeedY = Math.abs(y) > 999 ? 0.1 : y;
        return;
      }
      case 3612: {
        const x = num(spec, 143, 0);
        const y = num(spec, 144, 0);
        this.camera.mgSpeedX = Math.abs(x) > 999 ? 0.3 : x;
        this.camera.mgSpeedY = Math.abs(y) > 999 ? 0.5 : y;
        return;
      }
      case 1917:
        // [gdp GJBaseGameLayer::reverseDirection :416188-416196]
        this.pendingPlayer.push({ kind: "reverse" });
        return;
      case 1932: {
        // Key 138 alone is player 1, key 200 alone player 2, both or neither
        // both. [gdp GJBaseGameLayer::activatePlayerControlTrigger
        //  :421196-421248; PlayerControlGameObject::customObjectSetup
        //  :301348-301384]
        const only1 = flag(spec, 138);
        const only2 = flag(spec, 200);
        this.pendingPlayer.push({
          kind: "control",
          p1: only1 || !only2,
          p2: only2 || !only1,
          jump: flag(spec, 540),
          move: flag(spec, 541),
          rotation: flag(spec, 542),
          slide: flag(spec, 543),
        });
        return;
      }
      case 2066: {
        // Key 201 is the player that set it off. Otherwise player 1 unless
        // key 200 alone, player 2 unless key 138 alone — so with both set,
        // neither. Key 148 is held to 0.1..2, and is 0.1 when not above it.
        // [gdp GJBaseGameLayer::triggerGravityChange :422792-422818;
        //  EffectGameObject::customObjectSetup :298930-298953]
        const g = num(spec, 148, 0);
        const value = g > 0.1 ? Math.min(g, 2) : 0.1;
        const only1 = flag(spec, 138);
        const only2 = flag(spec, 200);
        const byPlayer = flag(spec, 201);
        this.pendingPlayer.push({
          kind: "gravity",
          value: Math.fround(value),
          p1: byPlayer ? player === 1 : !only2,
          p2: byPlayer ? player === 2 : !only1,
        });
        return;
      }
      case 2900: {
        // Key 171 switches the channel first, whatever key 172 says; the
        // players turn after, unless key 172 leaves them. The pass-by check
        // sees the turn at once, as the game's does. Key 368 snaps the
        // camera's gameplay offset on its next step. [gdp
        // GJBaseGameLayer::rotateGameplay :442808-442862]
        const r = gameplayRotationOf(spec);
        if (int(spec, 171) !== 0) this.switchChannel(int(spec, 173), r.direction === 2 || r.direction === 3);
        if (!r.channelOnly) this.passRotated = r.orientation === 3 || r.orientation === 4;
        this.pendingRotations.push(r);
        if (flag(spec, 368)) this.camera.leadSnap++;
        return;
      }
      case 3600:
        this.activateEndTrigger(spec, depth, remap);
        return;
      case 2063:
        // A spawned checkpoint object: in a platformer the layer notes it,
        // as a touched one. [gdp CheckpointGameObject::triggerObject
        //  :297595-297599 → PlayLayer::checkpointActivated :86960-86965]
        if (this.level.header.platformer) this.pendingCheckpoint = spec.index;
        // And it lights up, in any level. [gdp GJBaseGameLayer::spawnObject
        //  :456057 → CheckpointGameObject::triggerActivated :312199-312214]
        this.litCheckpoints.add(spec.index);
        return;
      case 1931:
        // The old End trigger reaches PlayLayer::activateEndTrigger, which is
        // empty in 2.206: nothing happens while a level plays. [gdp
        //  EffectGameObject::triggerObject :314937-314941 → vtable +624,
        //  PlayLayer::activateEndTrigger :86727-86731]
        return;
      case 3614:
        this.startTimer(spec, remap);
        return;
      case 3615:
        this.watchTimer(spec, remap);
        return;
      case 3617: {
        // Key 472: 0 resumes, 1 pauses, anything else does nothing; a timer
        // no Time trigger or Item Edit has made is left alone.
        // [gdp GJBaseGameLayer::activateTimerTrigger :429510-429521;
        //  pauseTimer :479898-479914, resumeTimer :479931-479947]
        const id = clampItemId(int(spec, 80));
        const mode = int(spec, 472);
        if ((mode !== 0 && mode !== 1) || !this.timers.has(id)) return;
        this.fork();
        this.timerRuns.set(id, { ...(this.timerRuns.get(id) ?? IDLE_TIMER), running: mode === 0 });
        return;
      }
      case 3604:
        this.armEvent(spec, remap);
        return;
      case 1595:
        this.armTouch(spec, remap);
        return;
      case 3641: {
        this.fork();
        // The maps are read as they stand at each use: zeroing an item can
        // fire a Count trigger, and what that runs can fork them.
        // [gdp GJBaseGameLayer::activatePersistentItemTrigger :459244-459387]
        const rt = this;
        applyPersistentTrigger(
          persistentSpecOf(spec.props),
          {
            get items() {
              return rt.items;
            },
            get timers() {
              return rt.timers;
            },
            get persistentItems() {
              return rt.persistentItems;
            },
            get persistentTimers() {
              return rt.persistentTimers;
            },
            setCount: (id, value) => this.setCount(id, value, depth),
          },
          clampItemId,
        );
        return;
      }
      case 3655:
        // The game's activateObjectControlTrigger is empty in 2.206.
        // [gdp :421265-421267]
        return;
      case 1818:
        this.visual.bgEffectHidden = false;
        return;
      case 1819:
        this.visual.bgEffectHidden = true;
        return;
      case 3613:
        // The game lays the UI objects out once, as the level is set up, and
        // has no case for a UI trigger that fires in play.
        // [gdp positionUIObjects from updateSpecialGroupData :467060 only]
        this.events.push({ tick: this.tick, kind: "ui", id: spec.index });
        return;

      // --- audio ---
      // What an audio trigger does is sound, which the audio side works out
      // from the trigger's own keys; the simulation only notes when.
      case 1934:
        this.events.push({ tick: this.tick, kind: "song", id: int(spec, 392), object: spec.index, at: this.musicClock });
        return;
      case 3605:
        this.events.push({ tick: this.tick, kind: "songEdit", id: 0, object: spec.index, at: this.musicClock });
        return;
      case 3602:
        // No sound, no note either. [gdp GJBaseGameLayer::activateSFXTrigger :447166-447169]
        if (int(spec, 392) <= 0) return;
        this.events.push({ tick: this.tick, kind: "sfx", id: int(spec, 392), object: spec.index, at: this.musicClock });
        return;
      case 3603:
        this.events.push({ tick: this.tick, kind: "sfxEdit", id: 0, object: spec.index, at: this.musicClock });
        return;

      // --- particles ---
      case 2065:
        this.events.push({ tick: this.tick, kind: "particle", id: spec.index });
        return;
      case 3608: {
        // The particles are drawn by the scene, at where the key 71 group's
        // object is. [gdp GJBaseGameLayer::spawnParticleTrigger :431433-431494]
        const anchorGroup = this.grp(spec.target2); // [gdp EffectGameObject::setTargetID2 :308772-308782]
        const anchor = anchorGroup > 0 ? this.targetObject(anchorGroup) : -1;
        this.events.push({ tick: this.tick, kind: "particle", id: spec.index, group: this.grp(spec.target), anchor });
        return;
      }

      default:
        // [gdp EffectGameObject::triggerObject :314940-314970]
        if (SHADER_TRIGGER_IDS.has(id)) this.runShader(spec);
        return;
    }
  }

  /**
   * The On Death triggers activated so far, oldest first. Never changed in
   * place, so a snapshot can hold the array as it is.
   */
  private onDeath: readonly DeathReg[] = [];

  /**
   * Called by the sim when the player dies: every armed On Death entry that
   * is not paused switches its group on and spawns it, or switches it off,
   * by key 56, under the remap it was armed with.
   * [gdp GJEffectManager::playerDied :482265-482296 → the delegate's
   *  toggleGroupTriggered :423103-423110]
   */
  playerDied(): void {
    this.dying = true;
    try {
      // Read as it stands at each turn, as the game re-reads the vector.
      for (let k = 0; k < this.onDeath.length; k++) {
        const r = this.onDeath[k];
        if (r.paused) continue;
        this.toggleGroupTriggered(r.group, r.activate, r.spawner, 0, unflatten(r.remap));
      }
    } finally {
      this.dying = false;
    }
    this.spawnGuard.clear();
  }

  /**
   * An End trigger (3600): the level ends, once, and not for a dead player.
   * It spawns key 51, stops the level time, and hands the sim where the
   * player goes: the trigger's own position, or key 71's main object's. The
   * sim then locks both players, optionally turns on the ghost trail, and
   * flies them there over a second before levelComplete — at once with key
   * 487; key 460 skips the end effects (the ghost trail and the circles) and
   * key 461 the end sound. It also holds the time warp at 1 from here on,
   * which the port, whose warp only sets the music's rate, does not.
   * Triggered by passing, touching or a spawn, it ends a classic level as
   * well as a platformer.
   * [gdp EndTriggerGameObject::triggerObject :315851-315875 → vtable +628,
   *  PlayLayer::activatePlatformerEndTrigger :93034-93065 (the slot: +624 is
   *  activateEndTrigger, 1931's call :314937-314941, and the two are
   *  declared together, :185656-185680); playPlatformerEndAnimationToPos
   *  :92922-93030; the keys, EndTriggerGameObject::customObjectSetup
   *  :309857-309885; +11304 and the warp, PlayLayer::updateTimeWarp
   *  :86939-86944; 461 in showCompleteEffect :88846-88870]
   */
  private activateEndTrigger(spec: TriggerSpec, depth: number, remap: Remap): void {
    if (this.dying || this.levelTimeStopped) return;
    const spawn = this.grp(spec.target);
    if (spawn > 0) this.spawnGroup(spawn, spec.index, false, 0, depth, remap);
    this.levelTimeStopped = true;
    // Key 71 through the spawn's remap, as key 51 is: the game's spawn remaps
    // both on the object itself before triggering it, and puts them back
    // after. [spawnObject :456070-456084; applyRemap :455343-455356 (+1280,
    // key 71); read inside the trigger :93049-93057]
    const main = spec.target2 > 0 ? this.mainObject(this.grp(spec.target2)) : -1;
    const [x, y] = this.objectPosition(main >= 0 ? main : spec.index);
    this.pendingEnd = { x, y, instant: int(spec, 487) !== 0, effects: int(spec, 460) === 0, sound: int(spec, 461) === 0 };
  }

  // --- handlers --------------------------------------------------------------

  private runColor(spec: TriggerSpec): void {
    if (!this.visuals) return;
    const channel = colorTriggerChannel(spec.id, int(spec, 23));
    if (channel <= 0) return;
    const opaque = OPAQUE_LEGACY.has(spec.id);
    // Player Color 1 or 2 (keys 15 and 16, 15 first) takes the player's own
    // colour, strengthened, as the level loads; otherwise keys 7-9, each 0
    // when missing. The opacity (35) only counts when 36 is above 0, and is
    // 0 when missing then. [gdp PlayLayer::addObject :90024-90045; keys at
    //  customObjectSetup :299746-299785, 35 and 36 :299801-299812]
    const player = int(spec, 15) !== 0 ? 1 : int(spec, 16) !== 0 ? 2 : 0;
    const rgb = player !== 0 ? this.colors.playerColour(player) : { r: int(spec, 7), g: int(spec, 8), b: int(spec, 9) };
    const change = {
      channel,
      r: rgb.r,
      g: rgb.g,
      b: rgb.b,
      duration: spec.duration,
      opacity: opaque ? 1 : int(spec, 36) > 0 ? num(spec, 35) : 1,
      blending: colorTriggerBlends(spec.id, int(spec, 17)),
      copyId: int(spec, 50),
      copyHsv: hsvOf(spec, 49),
      copyOpacity: flag(spec, 60),
      // Key 210: the copied colour's shift comes in over the fade.
      // [gdp customObjectSetup :299371-299373 (+1448); updateColor :415963-415965]
      animateHsv: flag(spec, 210),
      trigger: spec.index,
      controlId: spec.controlId,
    };
    this.colors.startFade(change);
    // The legacy background trigger can tint the ground with the same colour.
    if (spec.id === 29 && flag(spec, 14)) {
      this.colors.startFade({ ...change, channel: CHANNEL.GROUND, blending: false, opacity: 1 });
    }
  }

  private runPulse(spec: TriggerSpec): void {
    if (!this.visuals) return;
    const isGroup = int(spec, 52) === 1;
    const hsvMode = flag(spec, 48);
    const p: PulseAction = {
      target: this.grp(spec.target),
      fadeIn: num(spec, 45),
      hold: num(spec, 46),
      fadeOut: num(spec, 47),
      elapsed: 0,
      value: 0,
      mode: hsvMode ? 1 : 2,
      colour: { r: int(spec, 7, 255), g: int(spec, 8, 255), b: int(spec, 9, 255) },
      hsv: hsvOf(spec, 49) ?? { h: 0, s: 1, v: 1, sChecked: false, vChecked: false },
      copyChannel: int(spec, 50),
      mainOnly: flag(spec, 65),
      detailOnly: flag(spec, 66),
      animateHsv: flag(spec, 210),
      trigger: spec.index,
      controlId: spec.controlId,
    };
    this.colors.addPulse(p, isGroup, flag(spec, 86));
  }

  /**
   * The Animate trigger: for beasts (918, 1584, 2012) it switches the named
   * clip from key 76; for objects that wait for one (key 123) each one's
   * count goes up — which restarts a Custom Particles emitter — and its
   * frame animation is rewound to wait for its first step as an active
   * object (settleAnimationStarts), as the game's clock only starts once the
   * visibility pass reaches it. With key 214 the frame-animation path
   * passes over an object that is not active; beasts always switch.
   * [gdp EffectGameObject::triggerObject :315512-315513 →
   *  playAnimationCommand :422977-423004 → AnimatedGameObject::playAnimation
   *  or animationTriggered :164755-164759 → EnhancedGameObject::
   *  triggerAnimation :620430-620445 (the +1252 / +657 test, +1164 = 0);
   *  customObjectSetup key 76 → +1464 :299286-299289]
   */
  private runAnimate(spec: TriggerSpec): void {
    if (!this.visuals) return;
    const group = this.grp(spec.target);
    const animId = int(spec, 76);
    let next: Map<number, number> | null = null;
    let starts: Map<number, number> | null = null;
    let skeletons: Map<number, { id: number; gen: number }> | null = null;
    for (const index of this.index.groups.get(group) ?? []) {
      const object = this.level.objects[index];
      if (animateSwitchesClip(object.id)) {
        // An id the beast has no clip for changes nothing, the id it holds
        // (+1292) included. [gdp AnimatedGameObject::playAnimation :307658-307662]
        if (animationForID(object.id, animId) === null) continue;
        skeletons ??= new Map(this.visual.skeletonAnims);
        skeletons.set(index, { id: animId, gen: nextSkeletonGen() });
        continue;
      }
      if (!objectFlag(object, OBJECT_KEY.animateOnTrigger)) continue;
      if (objectFlag(object, OBJECT_KEY.animateActiveOnly) && !(this.objectActive(index) && !this.objectDisabled(index))) continue;
      next ??= new Map(this.visual.animations);
      starts ??= new Map(this.visual.animationStarts);
      next.set(index, (next.get(index) ?? 0) + 1);
      if (!Number.isNaN(starts.get(index) ?? 0)) this.pendingStarts++;
      starts.set(index, Number.NaN);
    }
    if (next) this.visual.animations = next;
    if (starts) this.visual.animationStarts = starts;
    if (skeletons) this.visual.skeletonAnims = skeletons;
  }

  /** How many Animate triggers have reached an object so far. */
  animationsOf(index: number): number {
    return this.visual.animations.get(index) ?? 0;
  }

  /**
   * The level time an object's animation started after the last Animate
   * trigger to reach it; NaN for none, and while it waits to be active.
   */
  animationStartOf(index: number): number {
    return this.visual.animationStarts.get(index) ?? Number.NaN;
  }

  /** The latest Animate clip command for a beast, or null. */
  skeletonAnimOf(index: number): { id: number; gen: number } | null {
    return this.visual.skeletonAnims.get(index) ?? null;
  }

  /**
   * The end of a step: player 1's world position and direction for the
   * active range, and the animation clocks of the objects an Animate trigger
   * has rewound that are active now, which start from this step's level
   * time; and an object whose animation had started and that is not active
   * any more goes back to waiting for an Animate trigger. Not while a start
   * position's level loads: the game's visibility
   * pass does not run until play begins. [PlayLayer::updateVisibility :95979-95983 →
   *  updateSyncedAnimation :620687-620690; loadUpToPosition :469428-469517]
   */
  settleAnimationStarts(playerX: number, playerY: number, reversed: boolean, loading = false): void {
    this.viewX = playerX;
    this.viewY = playerY;
    this.viewReversed = reversed;
    if (loading || this.visual.animationStarts.size === 0) return;
    let starts: Map<number, number> | null = null;
    for (const [index, at] of this.visual.animationStarts) {
      // Active here is the game's +657: in the active range and not switched
      // off by a group, which the visibility pass does not add back.
      // [gdp GJBaseGameLayer::preUpdateVisibility :452902 (+550)]
      const active = this.objectActive(index) && !this.objectDisabled(index);
      if (Number.isNaN(at)) {
        if (!active) continue;
        starts ??= new Map(this.visual.animationStarts);
        starts.set(index, this.levelTime);
        this.pendingStarts--;
      } else if (!active) {
        // A started object that stops being active forgets its play: it is
        // rewound and waits, hidden, for the next Animate trigger.
        // [gdp EnhancedGameObject::deactivateObject :165167-165182;
        //  waitForAnimationTrigger :620462-620475;
        //  GJBaseGameLayer::preUpdateVisibility :452902, :452927-452928]
        starts ??= new Map(this.visual.animationStarts);
        starts.delete(index);
      }
    }
    if (starts) this.visual.animationStarts = starts;
  }

  /**
   * Whether an object is active: filed in one of the sections, 100 units
   * square, that the camera's view touches or that lie one beyond them —
   * the list the game's visibility pass walks. The view is the camera as it
   * follows player 1, which keeps the player 75 / zoom units behind its
   * centre along the way it travels (ahead of it when reversed) and does not
   * follow across it here, so it is centred on the player there; the camera
   * triggers' static position (where it aims), offset, turn and zoom, all
   * stepped per tick, go on top, and the view stops where the camera's own
   * limits stop it: the edges, the level's left stop, a classic level's end,
   * the floor and the level's top. Its width is a 16:9 window's, which keeps
   * the answer a function of the sim rather than of the window. Rows count
   * only in a level with y sections.
   * [GJBaseGameLayer::preUpdateVisibility :452391ff (the turned view's
   *  bounding box :452600-452651, the range :452664-452700); the section size
   *  :461909-461910, :430569-430572; addToSection :444742-444770; the camera
   *  :449578-449619, :449668-449689, :450110-450140]
   */
  private objectActive(index: number): boolean {
    const [x, y] = this.objectPosition(index);
    const cam = this.camera;
    const zoom = Math.min(8, Math.max(0.1, cam.zoom));
    const high = VIEW_UNITS_HIGH / zoom;
    const wide = (high * 16) / 9;
    const go = this.passRotated ? cam.gameplayOffsetY : cam.gameplayOffsetX;
    const raw = this.passRotated ? cam.gameplayOffsetYRaw : cam.gameplayOffsetXRaw;
    const lead = ((this.viewReversed ? -1 : 1) * go) / (raw ? 1 : zoom);
    let cx = (cam.staticX.on ? cam.staticX.target : this.viewX + (this.passRotated ? 0 : lead)) + cam.offsetX;
    let cy = (cam.staticY.on ? cam.staticY.target : this.viewY + (this.passRotated ? lead : 0)) + cam.offsetY;
    const right = this.edgeValue(cam.edgeRight, 0);
    const left = this.edgeValue(cam.edgeLeft, 0);
    const top = this.edgeValue(cam.edgeTop, 1);
    const bottom = this.edgeValue(cam.edgeBottom, 1);
    let maxX = right !== null ? right - wide / 2 : null;
    if (cam.levelEnd !== null) {
      const end = levelEndStop(cam.levelEnd, (VIEW_UNITS_HIGH * 16) / 9) - cam.offsetX - wide / 2;
      if (maxX === null || end < maxX) maxX = end;
    }
    if (maxX !== null) cx = Math.min(cx, maxX);
    const leftmost = cam.minLeft !== null && (left === null || left <= cam.minLeft) ? cam.minLeft : left;
    if (leftmost !== null) cx = Math.max(cx, leftmost + wide / 2);
    cy = Math.min(cy, (top ?? cam.levelTop - LEVEL_TOP_MARGIN) - high / 2);
    cy = Math.max(cy, Math.max(bottom ?? VIEW_FLOOR, VIEW_FLOOR) + high / 2);
    let hw = wide / 2;
    let hh = high / 2;
    if (cam.rotation !== 0) {
      const rad = (cam.rotation * Math.PI) / 180;
      const c = Math.abs(Math.cos(rad));
      const s = Math.abs(Math.sin(rad));
      [hw, hh] = [hw * c + hh * s, hw * s + hh * c];
    }
    const column = (v: number): number => (v > 0 ? Math.trunc(v * COLLISION_SECTION_SCALE) : 0);
    const col = column(x);
    if (col < Math.floor((cx - hw) * COLLISION_SECTION_SCALE) - 1 || col > Math.ceil((cx + hw) * COLLISION_SECTION_SCALE) + 1) return false;
    if (!this.ySections) return true;
    const row = column(y + GAME_GROUND_Y);
    const y0 = cy - hh + GAME_GROUND_Y;
    const y1 = cy + hh + GAME_GROUND_Y;
    return row >= Math.floor(y0 * COLLISION_SECTION_SCALE) - 1 && row <= Math.ceil(y1 * COLLISION_SECTION_SCALE) + 1;
  }

  /**
   * An enter-effect trigger: its code into the coming-in table, the going-out
   * one or both (key 217: 0 both, 1 in, 2 out) on its channel (key 344,
   * clamped to 0-100). A custom trigger (3017-3021) also pushes onto that
   * channel's custom list; any other code clears it.
   * [GJBaseGameLayer::updateActiveEnterEffect :467525-467625;
   *  addCustomEnterEffect :467370-467508; EnterEffectObject::customObjectSetup
   *  :299961-299972]
   */
  private runEnterEffect(spec: TriggerSpec): void {
    if (!this.visuals) return;
    const code = enterCode(spec.id);
    const channel = Math.max(0, Math.min(100, int(spec, 344)));
    const mode = int(spec, 217);
    const tables = this.visual.enter;
    const intoIn = mode >= 0 && mode <= 1;
    const intoOut = mode === 0 || mode === 2;
    if (!intoIn && !intoOut) return;
    const next = {
      in: intoIn ? Uint8Array.from(tables.in) : tables.in,
      out: intoOut ? Uint8Array.from(tables.out) : tables.out,
    };
    if (intoIn) next.in[channel] = code;
    if (intoOut) next.out[channel] = code;
    this.visual.enter = next;
    if (code === ENTER.custom) {
      const effect = this.customEnterOf(spec);
      if (intoIn) this.visual.customEnterIn = this.pushCustomEnter(this.visual.customEnterIn, channel, effect);
      if (intoOut) this.visual.customEnterOut = this.pushCustomEnter(this.visual.customEnterOut, channel, effect);
    } else {
      if (intoIn && this.visual.customEnterIn.has(channel)) {
        const cleared = new Map(this.visual.customEnterIn);
        cleared.delete(channel);
        this.visual.customEnterIn = cleared.size > 0 ? cleared : NO_CUSTOM_ENTER;
      }
      if (intoOut && this.visual.customEnterOut.has(channel)) {
        const cleared = new Map(this.visual.customEnterOut);
        cleared.delete(channel);
        this.visual.customEnterOut = cleared.size > 0 ? cleared : NO_CUSTOM_ENTER;
      }
    }
  }

  /**
   * Enter Stop (3023): takes custom enter effects off its channel (key 344),
   * on the coming-in side, the going-out side or both (key 217: 0 both, 1
   * in, 2 out). With no effect id (key 225) the side's whole list goes;
   * with one, only the first effect that carries it. A side whose list is
   * emptied goes back to the plain fade; one that had no custom effects, or
   * none with that id, is left as it is.
   * [gdp GJBaseGameLayer::stopCustomEnterEffect :467642-467700 (one side),
   *  :467721-467729 (the sides by +1636); removeCustomEnterEffects
   *  :453356-453387; EnterEffectObject::customObjectSetup :299968-299972
   *  (the channel clamped to 0-100)]
   */
  private runEnterStop(spec: TriggerSpec): void {
    if (!this.visuals) return;
    const channel = Math.max(0, Math.min(100, int(spec, 344)));
    const mode = int(spec, 217);
    const effectId = int(spec, 225);
    for (const entering of [true, false]) {
      if (entering ? mode !== 0 && mode !== 1 : mode !== 0 && mode !== 2) continue;
      const map = entering ? this.visual.customEnterIn : this.visual.customEnterOut;
      const list = map.get(channel);
      if (!list || list.length === 0) continue;
      let left: CustomEnterEffect[] = [];
      if (effectId !== 0) {
        const at = list.findIndex((e) => e.effectId === effectId);
        if (at < 0) continue;
        left = list.filter((_, i) => i !== at);
      }
      const next = new Map(map);
      if (left.length > 0) next.set(channel, left);
      else next.delete(channel);
      const kept = next.size > 0 ? next : NO_CUSTOM_ENTER;
      if (entering) this.visual.customEnterIn = kept;
      else this.visual.customEnterOut = kept;
      if (left.length > 0) continue;
      const tables = this.visual.enter;
      const table = Uint8Array.from(entering ? tables.in : tables.out);
      table[channel] = ENTER.fade;
      this.visual.enter = entering ? { in: table, out: tables.out } : { in: tables.in, out: table };
    }
  }

  /** One custom enter trigger's fields, as applyCustomEnterEffect reads them. */
  private customEnterOf(spec: TriggerSpec): CustomEnterEffect {
    return {
      id: spec.id,
      source: spec.index,
      effectId: int(spec, 225),
      length: num(spec, 222),
      lengthPm: num(spec, 223),
      offset: num(spec, 220),
      offsetPm: num(spec, 221),
      deadzone: num(spec, 282),
      easing: int(spec, 242),
      rate: areaRate(num(spec, 243)),
      rotation: num(spec, 270),
      rotationPm: num(spec, 271),
      scaleX: num(spec, 233),
      scaleXPm: num(spec, 234),
      scaleY: num(spec, 235),
      scaleYPm: num(spec, 236),
      percent: num(spec, 265),
      tint:
        spec.id === 3021
          ? { channel: int(spec, 260), main: !flag(spec, 66), detail: !flag(spec, 65), hsv: flag(spec, 278) ? parseHsv(spec.props[49]) : null }
          : null,
    };
  }

  /**
   * Push or replace a custom enter on one channel. A non-zero Area Effect ID
   * replaces the running instance that shares it; otherwise a fresh one is
   * appended. [gdp addCustomEnterEffect :467370-467508]
   */
  private pushCustomEnter(
    map: ReadonlyMap<number, readonly CustomEnterEffect[]>,
    channel: number,
    effect: CustomEnterEffect,
  ): ReadonlyMap<number, readonly CustomEnterEffect[]> {
    const next = new Map(map);
    let list = [...(next.get(channel) ?? [])];
    if (effect.effectId > 0) {
      const at = list.findIndex((e) => e.effectId === effect.effectId);
      if (at >= 0) list = list.filter((_, i) => i !== at);
    }
    const same = list.findIndex((e) => e.source === effect.source);
    if (same >= 0) list[same] = effect;
    else list.push(effect);
    next.set(channel, list);
    return next;
  }

  /** The custom enter effects on a channel, coming in or going out. */
  customEnters(channel: number, entering: boolean): readonly CustomEnterEffect[] {
    const map = entering ? this.visual.customEnterIn : this.visual.customEnterOut;
    return map.get(channel) ?? [];
  }

  /** One object's draw from the area variance table, or 0 without one. */
  areaVariance(objectIndex: number, key: number): number {
    return this.areaRand ? variance(this.areaRand, objectIndex, key) : 0;
  }

  /**
   * Alpha fades a whole group's opacity rather than a colour channel's. A
   * group has one fade at a time: a new one takes the place of the one
   * running, paused or not, and starts from the opacity the group has now.
   * [gdp GJEffectManager::runOpacityActionOnGroup :481493-481546 (the old
   *  action erased :481500-481507; from = opacityModForGroup, done at once
   *  with the target when the duration is not above 0 :481509-481534)]
   */
  private runAlpha(spec: TriggerSpec): void {
    const group = this.grp(spec.target);
    if (group <= 0 || group >= this.index.groupCount) return;
    this.fork();
    const to = num(spec, 35, 1);
    if (this.commands.some((c) => c.kind === "alpha" && c.group === group)) {
      this.commands = this.commands.filter((c) => !(c.kind === "alpha" && c.group === group));
    }
    if (spec.duration <= 0) {
      this.own(OWN_ALPHA);
      this.groupAlpha[group] = to;
      return;
    }
    const c = newCommand("alpha", group);
    c.duration = spec.duration;
    c.controlId = spec.controlId;
    c.trigger = spec.index;
    c.fromAlpha = this.groupAlpha[group];
    c.toAlpha = to;
    // Its clock runs from the frame it starts in. [gdp OpacityEffectAction::step :472613-472619]
    c.fresh = false;
    this.commands = [...this.commands, c];
  }

  /**
   * The groups' opacity fades, once a frame with the frame's delta: each
   * adds the delta to its clock and takes its place on the straight line
   * from its start to its target, done once the clock reaches the duration.
   * One that is stopped or paused holds.
   * [gdp GJEffectManager::updateOpacityEffects :481366-481388;
   *  OpacityEffectAction::step :472613-472635 (+12 done, +13 paused, no
   *  first step held back); a group with no fade reads as it was left,
   *  where the game drops a done one at 1 or more, opacityModForGroup
   *  :477340-477362]
   */
  private stepOpacity(dt: number): void {
    let any = false;
    for (const c of this.commands) {
      if (c.kind === "alpha" && !c.finished && !c.paused) {
        any = true;
        break;
      }
    }
    if (!any) return;
    this.fork();
    this.own(OWN_ALPHA);
    let finished = false;
    for (const c of this.commands) {
      if (c.kind !== "alpha" || c.finished || c.paused) continue;
      c.elapsed = Math.fround(c.elapsed + Math.fround(dt));
      const duration = Math.fround(c.duration);
      const t = c.elapsed >= duration ? 1 : c.elapsed <= 0 ? 0 : Math.fround(c.elapsed / duration);
      this.groupAlpha[c.group] = Math.fround(c.fromAlpha + Math.fround(Math.fround(c.toAlpha - c.fromAlpha) * t));
      if (c.elapsed >= duration) finished = c.finished = true;
    }
    if (finished) this.commands = this.commands.filter((c) => !c.finished);
  }

  /**
   * A Spawn trigger: its delay, with the random spread and never below 0,
   * less how late the spawn that fired it was. What is left above 0 is
   * queued; otherwise the group is spawned at once, and what was overdrawn
   * is passed on as time already spent, so a ring of delayed spawns keeps
   * its average pace instead of rounding every lap up to a whole step.
   * [gdp SpawnTriggerGameObject::triggerObject :302548-302565 (the float
   *  +1672, the spread +1676, minus the double +1664, which is then zeroed);
   *  GJBaseGameLayer::spawnGroupTriggered :421704-421710, and in 2.209 the
   *  at-once branch's (double)-delay]
   */
  private runSpawn(spec: TriggerSpec, depth: number, remap: Remap, late = 0): void {
    let delay = Math.fround(num(spec, 63));
    const jitter = Math.fround(num(spec, 556));
    if (jitter !== 0) delay = Math.max(0, Math.fround(delay + Math.fround(this.rng.nextSigned() * jitter)));
    delay = Math.fround(delay - late);
    const ordered = flag(spec, 441);
    // The trigger's own pairs layer over the ones it inherited, unless key 581
    // says to start the chain fresh here.
    const inherited = flag(spec, 581) ? null : remap;
    const own = ownRemap(spec);
    let outgoing = mergeRemap(inherited, own);
    // A chain that starts here is marked with this trigger.
    // [gdp SpawnTriggerGameObject::updateRemapKeys :325567-325590]
    if (own && !inherited) outgoing = new Map(own).set(REMAP_ROOT, spec.index + 1);
    if (delay > 0) {
      this.fork();
      this.spawns = [
        ...this.spawns,
        {
          group: this.grp(spec.target),
          object: -1,
          delay,
          elapsed: 0,
          spawner: spec.index,
          // [gdp SpawnTriggerGameObject::triggerObject :302562-302563 (+772, +1484)]
          controlId: spec.controlId,
          ordered,
          remap: flatten(outgoing),
        },
      ];
      return;
    }
    this.spawnGroup(this.grp(spec.target), spec.index, ordered, -delay, depth, outgoing);
  }

  /**
   * A Sequence trigger (3607). Key 435 is a list of (group, count) pairs:
   * each activation is one step on, and a pair holds its group for `count`
   * steps, so the list is as long as the sum of its counts. Past the end,
   * key 436 says what happens: 0 nothing, 1 back to the first step, 2 the
   * last step again; any other value leaves the step past the end, where no
   * group is found. The step is kept even when its group is 0.
   *
   * Key 437 is the least time between two activations: one that comes sooner
   * does nothing. Key 438 is a reset time: after a longer pause the step goes
   * back to the start, or, with key 439, back by one for each whole reset
   * time that passed. With key 505 the step and the time are kept apart for
   * each remap the trigger is spawned with. The remap goes on to the group.
   * [gdp SequenceTriggerGameObject::triggerObject :315973-316114 (the
   *  instance key :315998-316006, min interval :316041-316043, reset
   *  :316045-316062, total and mode :316069-316086, the group by running
   *  count :316088-316102, the spawn :316106-316110); customObjectSetup
   *  :314354-314415 (keys 437, 436, 439, 438, 505, 435);
   *  updateSequenceTotalCount :311521-311535; the remap rewrites each
   *  entry's group, ChanceTriggerGameObject::remapChanceObjects
   *  :311311-311326]
   */
  private runSequence(spec: TriggerSpec, depth: number, remap: Remap): void {
    const entries = sequenceEntries(spec.props[435]);
    let total = 0;
    for (let i = 1; i < entries.length; i += 2) total += entries[i];
    // With key 505 the step is kept for each Spawn trigger a chain started
    // at: the chain's last entry. [gdp :315998-316006]
    const instance = remap && flag(spec, 505) ? (remap.get(REMAP_ROOT) ?? 0) : 0;
    const key = -spec.index - 1 - instance * SEQUENCE_KEY_SPAN;
    let count = this.items.get(key) ?? 0;
    const minInterval = Math.fround(num(spec, 437));
    const resetTime = Math.fround(num(spec, 438));
    if (minInterval > 0 || resetTime > 0) {
      const last = this.sequenceTimes.get(key) ?? -1;
      const since = Math.fround(this.runTime - last);
      if (minInterval > 0 && last >= 0 && since < minInterval) return;
      if (count > 0 && resetTime > 0 && last >= 0 && since > resetTime) {
        if (int(spec, 439) !== 0) {
          const left = Math.fround(count - Math.floor(Math.fround(since / resetTime)));
          count = left <= 0 ? 0 : Math.trunc(left);
        } else {
          count = 0;
        }
      }
      // The time is noted even when the step below ends in nothing.
      this.fork();
      this.sequenceTimes.set(key, Math.fround(this.runTime));
    }
    let next = count + 1;
    if (next > total) {
      const mode = int(spec, 436);
      if (mode === 0) return;
      if (mode === 1) next = 1;
      else if (mode === 2) next = total;
    }
    let group = 0;
    let acc = 0;
    for (let i = 0; i < entries.length; i += 2) {
      acc += entries[i + 1];
      if (acc >= next) {
        group = entries[i];
        break;
      }
    }
    this.fork();
    this.items.set(key, next);
    this.spawnGroup(this.grp(group), spec.index, false, 0, depth, remap);
  }

  /**
   * Stop (key 580 = 0), Pause (1) or Resume (2). It acts on what the triggers
   * in the target group started — their moves, rotations and the rest, their
   * pending spawns and their pulses — not on the objects those move; with
   * key 535 it acts on what carries the target as its control id instead.
   * [gdp controlTriggersInGroup :468242ff → GJEffectManager::
   *  controlActionsForTrigger :484607 (by the trigger's +772: 1006 pulses
   *  :484941, 1268 spawns :485018-485048, ...); controlTriggersWithControlID
   *  :468055]
   */
  private runStop(spec: TriggerSpec): void {
    this.fork();
    const mode = int(spec, 580);
    const byControl = flag(spec, 535);
    // By group, only the members that are stoppable triggers are looked at;
    // by control id there is no such test.
    // [gdp controlTriggersInGroup :468270-468281 (+1084, GameObject::
    //  isStoppableTrigger :173947-174033); controlTriggersWithControlID
    //  :468055]
    const members = new Set<number>();
    if (!byControl) {
      for (const i of this.index.groups.get(this.grp(spec.target)) ?? []) {
        if (isStoppableTrigger(this.level.objects[i].id)) members.add(i);
      }
    }
    for (const c of this.commands) {
      const hit = byControl ? c.controlId === spec.target : members.has(c.trigger);
      if (!hit) continue;
      if (mode === 1) c.paused = true;
      else if (mode === 2) c.paused = false;
      else c.finished = true;
    }
    if (mode === 0) this.commands = this.commands.filter((c) => !c.finished);
    // A pending spawn is found by its control id as well as by its trigger:
    // Stop takes it away, Pause and Resume hold and release its clock.
    // [gdp GJEffectManager::controlActionsForControlID :484431-484456
    //  (SpawnTriggerAction +32; +1 paused); controlActionsForTrigger
    //  :485018-485048 (+28)]
    const spawnHit = (s: SpawnAction): boolean => (byControl ? s.controlId === spec.target : members.has(s.spawner));
    if (this.spawns.some(spawnHit)) {
      if (mode === 0) this.spawns = this.spawns.filter((s) => !spawnHit(s));
      else if (mode === 1 || mode === 2) for (const s of this.spawns) if (spawnHit(s)) s.paused = mode === 1;
    }
    if (this.visuals) {
      const colourHit = (id: number | undefined, control: number | undefined): boolean =>
        byControl ? control === spec.target : members.has(id ?? -1);
      this.colors.controlPulses((p) => colourHit(p.trigger, p.controlId), mode);
      // A colour fade is only ever found by its trigger: a control id does
      // not reach it. [gdp controlActionsForControlID :484228-484590 and
      //  controlTriggersWithControlID :468055-468170 touch no ColorAction;
      //  controlActionsForTrigger :484919-484937 does]
      if (!byControl) this.colors.controlFades((f) => members.has(f.trigger ?? -1), mode);
      this.stopGradients(spec, mode, byControl, members);
    }
    this.stopCameraTweens(spec, mode, byControl, members);
    this.stopTouches(spec, mode, byControl, members);
    this.stopAdvancedFollow(spec, mode, byControl, members);
    this.stopAreas(spec, mode, byControl, members);
    this.stopCounts(spec, mode, byControl, members);
    this.stopCollisions(spec, mode, byControl, members);
    this.stopDeaths(spec, mode, byControl, members);
    this.stopTimers(spec, mode, byControl, members);
    this.stopEvents(spec, mode, byControl, members);
    this.stopLabels(spec, mode, byControl, members);
    // An SFX trigger in the group has every sound it started cut off, by
    // Stop, Pause and Resume alike; a control id does not reach it.
    // [gdp controlTriggersInGroup :468401-468404 → GJBaseGameLayer::
    //  stopSFXTrigger :446779-446817 (no look at the mode)]
    for (const m of members) {
      if (this.level.objects[m].id !== 3602) continue;
      this.events.push({ tick: this.tick, kind: "sfxStop", id: 0, object: m, at: this.musicClock });
    }
  }

  /**
   * Stop, Pause and Resume on Item Counter labels (1615): Stop and Pause lock
   * a label, which then keeps the text it shows, and Resume unlocks it. By
   * group it is every label of the group; by control id only the labels
   * listed under an item id, not the time counters.
   * [gdp controlTriggersInGroup :468341-468343 (+1672 = mode != 2);
   *  controlTriggersWithControlID :468087-468097 (the +639 map, by +1484);
   *  LabelGameObject::updateLabel :310985, queueUpdateLabel :311043 (both
   *  do nothing while +1672)]
   */
  private stopLabels(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.labels.size === 0) return;
    let locks: Map<number, string> | null = null;
    for (const [o, label] of this.labels) {
      const hit = byControl ? !label.timer && label.controlId === spec.target : members.has(o);
      if (!hit) continue;
      const locked = this.labelLocks.has(o);
      if (mode === 2 ? !locked : locked) continue;
      // The map is shared with snapshots: a new one is made.
      locks ??= new Map(this.labelLocks);
      if (mode === 2) locks.delete(o);
      else locks.set(o, this.liveLabelText(o, label));
    }
    if (locks) this.labelLocks = locks;
  }

  /**
   * The text an Item Counter label (1615) shows now, by object index; null
   * for any other object. A label starts at "0" and a locked one keeps what
   * it showed when it was locked.
   * [gdp GJBaseGameLayer::updateQueuedLabels :429556-429587 →
   *  LabelGameObject::updateLabelIfDirty :311202-311216; setupCustomSprites
   *  :311183-311193 ("0")]
   */
  labelText(o: number): string | null {
    const label = this.labels.get(o);
    if (!label) return null;
    return this.labelLocks.get(o) ?? this.liveLabelText(o, label);
  }

  /** Whether the level has any Item Counter labels. */
  get hasLabels(): boolean {
    return this.labels.size > 0;
  }

  /**
   * An unlocked label's text. A time counter (key 466) shows its timer as
   * [-]S.CC, or as whole seconds without a sign with key 389. Otherwise key
   * 390 below zero picks a special value, kept up only in a platformer: -1
   * the level time as S.CC (whole seconds with key 389), -2 the points with
   * a comma every three digits, -3 the attempt number. Anything else shows
   * what was last written to it: its item's count as the attempt began,
   * then each change of the item, at most 999999999. A special label in a
   * classic level is in that same list and nothing else writes it, so it
   * keeps item 0's count from the start of the attempt.
   * [gdp GJBaseGameLayer::addObjectCounter :446026-446060 (which list a
   *  label is in); updateCounters :458962-458984; updateTimerLabels
   *  :458586-458640; updatePlatformerTime :446144-446184;
   *  updateSpecialLabels :446203-446267 (from update only with +10734,
   *  :469997-469998); GameToolbox::pointsToString :46129-46180]
   */
  private liveLabelText(o: number, label: LabelSpec): string {
    if (label.timer) {
      // [gdp GJEffectManager::timeForItem :477546-477567 (the id clamped)]
      const t = this.timers.get(clampItemId(label.key)) ?? 0;
      const abs = Math.fround(Math.abs(t));
      let seconds = Math.floor(abs);
      let hundredths = roundHalfAway(Math.fround(Math.fround(abs - seconds) * 100));
      if (hundredths === 100) {
        seconds++;
        hundredths = 0;
      }
      if (label.secondsOnly) return String(seconds);
      return `${t < 0 ? "-" : ""}${seconds}.${hundredths < 10 ? "0" : ""}${hundredths}`;
    }
    // The level's own values are written every frame of a platformer, over
    // what the start of the attempt left. [gdp GJBaseGameLayer::update
    //  :469997-469998; resetLevelVariables :462931 writes them too, but
    //  PlayLayer::resetLevel :105993 then writes the whole list again]
    if (label.key < 0 && label.key >= -3 && this.camera.platformer) {
      if (label.key === -1) {
        // [gdp getPlayTimerMilli :430263-430266]
        const ms = Math.trunc(this.levelTime * 1000);
        const seconds = Math.trunc(Math.fround(ms / 1000));
        if (label.secondsOnly) return String(seconds);
        const hundredths = Math.trunc(Math.fround((ms - 1000 * seconds) / 10));
        return `${seconds}.${hundredths < 10 ? "0" : ""}${hundredths}`;
      }
      if (label.key === -2) return pointsToString(this.points);
      return String(this.attempt);
    }
    return this.labelShown.get(o) ?? "0";
  }

  /**
   * The start of an attempt, and a checkpoint loaded back: every label of
   * the count list that is not locked takes its item's count as it stands,
   * whatever its size. The list holds the labels of the level's own values
   * too, under -1, -2 and -3, and an id below zero reads item 0.
   * [gdp GJBaseGameLayer::refreshCounterLabels :458666-458710 (every node
   *  of the map at +2548, countForItem unclamped, updateLabel directly),
   *  from PlayLayer::resetLevel :105993; GJEffectManager::countForItem
   *  :474905-474925 (the id clamped to 0..9999); LabelGameObject::updateLabel
   *  :310978-310993 (nothing while +1672)]
   */
  private refreshCounterLabels(): void {
    if (this.labels.size === 0) return;
    const shown = new Map(this.labelShown);
    for (const [o, label] of this.labels) {
      if (label.timer || this.labelLocks.has(o)) continue;
      shown.set(o, String(this.itemCount(label.key)));
    }
    this.labelShown = shown;
  }

  /**
   * An item's count was set: the labels listed under that id take it, at
   * most 999999999, unless locked. The list is looked up by the id as the
   * trigger gave it, before any clamp.
   * [gdp GJBaseGameLayer::updateCounters :458946-458986, from
   *  collectedObject :459025, addPickupTrigger :459086,
   *  activateItemEditTrigger :459225, activatePersistentItemTrigger :459369,
   *  :459385; LabelGameObject::queueUpdateLabel :311038-311048 (nothing
   *  while +1672)]
   */
  private updateCounters(id: number, count: number): void {
    if (this.labels.size === 0) return;
    let shown: Map<number, string> | null = null;
    for (const [o, label] of this.labels) {
      if (label.timer || label.key !== id || this.labelLocks.has(o)) continue;
      // The map is shared with snapshots: a new one is made.
      shown ??= new Map(this.labelShown);
      shown.set(o, String(Math.min(999999999, count)));
    }
    if (shown) this.labelShown = shown;
  }

  /**
   * Stop, Pause and Resume on armed Event triggers: the listeners an Event
   * trigger of the target group armed, or the ones with the target as their
   * control id. A stopped one goes; a paused one stays armed and spawns
   * nothing until resumed.
   * [gdp GJBaseGameLayer::controlEventLink :441233-441279 (by the trigger's
   *  uid +4 when the control id is -1, else by +8; 0 erases, 1 sets +12, 2
   *  clears it); from controlTriggersInGroup :468409 (a 3604 of the group)
   *  and controlTriggersWithControlID :468083]
   */
  private stopEvents(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.eventListeners.length === 0) return;
    const hit = (l: EventListener): boolean => (byControl ? l.controlId === spec.target : members.has(l.spawner));
    if (!this.eventListeners.some(hit)) return;
    // The list and its listeners are shared with snapshots: new ones are made.
    if (mode === 0) this.eventListeners = this.eventListeners.filter((l) => !hit(l));
    else if (mode === 1 || mode === 2) {
      this.eventListeners = this.eventListeners.map((l) => (hit(l) ? { ...l, paused: mode === 1 } : l));
    }
  }

  /**
   * Stop, Pause and Resume on running areas: every one the triggers of the
   * group started, or every one with the control id. A stopped area goes; a
   * paused one stays in its list and does nothing until resumed.
   * [gdp controlTriggersInGroup :468345-468399 → controlAreaEffect
   *  :468191-468225 (by the instance's trigger, +164); controlTriggersWithControlID
   *  :468081 → controlAreaEffectWithID :467985-468015 (by +208)]
   */
  private stopAreas(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.areas.length === 0) return;
    const hit = (a: AreaInstance): boolean => (byControl ? a.controlId === spec.target : members.has(a.source));
    if (!this.areas.some(hit)) return;
    if (mode === 0) this.areas = this.areas.filter((a) => !hit(a));
    else if (mode === 1 || mode === 2) for (const a of this.areas) if (hit(a)) a.paused = mode === 1;
  }

  /**
   * Stop, Pause and Resume on armed Count listeners.
   * [gdp controlActionsForTrigger :484729-484763 (CountTriggerAction)]
   */
  private stopCounts(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.countListeners.length === 0) return;
    const hit = (l: CountListener): boolean => (byControl ? l.controlId === spec.target : members.has(l.spawner));
    if (!this.countListeners.some(hit)) return;
    if (mode === 0) this.countListeners = this.countListeners.filter((l) => !hit(l));
    else for (const l of this.countListeners) if (hit(l)) l.paused = mode === 1;
  }

  /**
   * Stop, Pause and Resume on registered Collision triggers: Stop takes the
   * registration away, so the trigger has to be activated again to answer;
   * Pause and Resume hold and release the ones that are there.
   * [gdp controlActionsForTrigger :484873-484899 (CollisionTriggerAction)]
   */
  private stopCollisions(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.collisionRegs.length === 0) return;
    const hit = (r: CollisionReg): boolean => (byControl ? r.controlId === spec.target : members.has(r.spawner));
    if (!this.collisionRegs.some(hit)) return;
    if (mode === 0) this.collisionRegs = this.collisionRegs.filter((r) => !hit(r));
    else if (mode === 1 || mode === 2) {
      this.collisionRegs = this.collisionRegs.map((r) => (hit(r) && r.paused !== (mode === 1) ? { ...r, paused: mode === 1 } : r));
    }
  }

  /**
   * Stop, Pause and Resume on armed On Death triggers: the ones an On Death
   * trigger of the target group armed, or the ones with the target as their
   * control id. A stopped one goes; a paused one stays and does nothing on
   * a death until resumed.
   * [gdp GJEffectManager::controlActionsForControlID :484405-484430
   *  (ToggleTriggerAction +16); controlActionsForTrigger :484700-484727
   *  (1812, by +12)]
   */
  private stopDeaths(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.onDeath.length === 0) return;
    const hit = (r: DeathReg): boolean => (byControl ? r.controlId === spec.target : members.has(r.spawner));
    if (!this.onDeath.some(hit)) return;
    if (mode === 0) this.onDeath = this.onDeath.filter((r) => !hit(r));
    else if (mode === 1 || mode === 2) {
      this.onDeath = this.onDeath.map((r) => (hit(r) && r.paused !== (mode === 1) ? { ...r, paused: mode === 1 } : r));
    }
  }

  /**
   * Stop, Pause and Resume on timers a Time trigger started, and on Time Event
   * watches: the ones a trigger of the target group armed, or the ones with
   * the target as their control id. A stopped watch goes; a paused one stays
   * and fires nothing until resumed.
   * [gdp controlActionsForTrigger :484801-484871 (3614 TimerItem, 3615
   *  TimerTriggerAction by +16); controlActionsForControlID :484519-484588
   *  (TimerItem, then TimerTriggerAction by +20)]
   */
  private stopTimers(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    for (const [id, run] of [...this.timerRuns]) {
      const hit = byControl ? run.controlId === spec.target : members.has(run.spawner);
      if (!hit) continue;
      if (mode === 0) {
        this.timers.delete(id);
        this.timerRuns.delete(id);
      } else this.timerRuns.set(id, { ...run, paused: mode === 1 });
    }
    if (this.timerWatches.length === 0) return;
    const watchHit = (w: TimerWatch): boolean => (byControl ? w.controlId === spec.target : members.has(w.spawner));
    if (!this.timerWatches.some(watchHit)) return;
    if (mode === 0) this.timerWatches = this.timerWatches.filter((w) => !watchHit(w));
    else if (mode === 1 || mode === 2) for (const w of this.timerWatches) if (watchHit(w)) w.paused = mode === 1;
  }

  /**
   * Stop, Pause and Resume on armed Touch triggers: the ones a Touch trigger
   * in the target group armed, or with the target as their control id. A
   * stopped one goes; a paused one ignores the button until resumed.
   * [gdp controlTriggersInGroup :468242ff → GJEffectManager::
   *  controlActionsForTrigger :484661-484691 (by the trigger's +772);
   *  controlTriggersWithControlID :468055 (by +1484)]
   */
  private stopTouches(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (this.touchActions.length === 0) return;
    const hit = (a: TouchAction): boolean => (byControl ? a.controlId === spec.target : members.has(a.trigger));
    if (!this.touchActions.some(hit)) return;
    this.fork();
    if (mode === 0) this.touchActions = this.touchActions.filter((a) => !hit(a));
    else if (mode === 1 || mode === 2) this.touchActions = this.touchActions.map((a) => (hit(a) ? { ...a, paused: mode === 1 } : a));
  }

  /**
   * Stop, Pause and Resume on the camera triggers' tweens: the zoom, the
   * offset and the turn a Zoom, Camera Offset or Camera Rotate in the target
   * group started, or one with the target as its control id. A stopped one
   * goes and leaves the value where it was; a paused one holds until it is
   * resumed. The middle ground's slide from an MG trigger is one of them.
   * [gdp controlTriggersInGroup :468311-468322 (1913, 1916, 2015 and 2999 →
   *  controlTweenAction with the trigger's +772); controlTriggersWithControlID
   *  :468086 (with the control id); GJGameState::controlTweenAction
   *  :451598-451640; the MG trigger's tween, updateMGOffsetY :314954-314961]
   */
  private stopCameraTweens(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    const cam = this.camera;
    const control = (t: CameraTween | null): CameraTween | null => {
      if (!t || t.uid < 0) return t;
      if (byControl ? t.controlId !== spec.target : !members.has(t.uid)) return t;
      if (mode === 0) return null;
      if (mode === 1) t.paused = true;
      else if (mode === 2) t.paused = false;
      return t;
    };
    cam.zoomTween = control(cam.zoomTween);
    cam.offsetXTween = control(cam.offsetXTween);
    cam.offsetYTween = control(cam.offsetYTween);
    cam.rotationTween = control(cam.rotationTween);
    cam.mgOffsetTween = control(cam.mgOffsetTween);
  }

  private runMove(spec: TriggerSpec): void {
    if (spec.target <= 0) return;
    // Key 393 (Small Step, +1336) is parsed and saved but never read by any
    // move path in 2.206. [gdp trigger-semantics.md; +1336 reads only at
    //  :318173/:318182 (save) and :649109 (getter)]
    const c = newCommand("move", this.grp(spec.target));
    c.duration = spec.duration;
    c.easing = spec.easing;
    c.easingRate = spec.easingRate;
    c.controlId = spec.controlId;
    c.trigger = spec.index;
    c.dx = num(spec, 28);
    c.dy = num(spec, 29);
    c.lockPlayerX = flag(spec, 58);
    c.lockPlayerY = flag(spec, 59);
    c.lockCameraX = flag(spec, 141);
    c.lockCameraY = flag(spec, 142);
    c.modX = num(spec, 143, 1) || 1;
    c.modY = num(spec, 144, 1) || 1;
    const dynamic = flag(spec, 397) && spec.target2 > 0;
    const fromGroup = int(spec, 395) > 0 ? this.grp(int(spec, 395)) : 0;
    // Target mode replaces the offset with the vector from one object to
    // another, worked out once now from where both stand. A dynamic move takes
    // any member for either end, whatever kA40 says.
    // [gdp getMoveTargetDelta :425096-425145, both positions live at
    //  :425139-425141; triggerDynamicMoveCommand :443366-443376]
    if (flag(spec, 100)) {
      const pick = (group: number): number => (dynamic ? this.targetObject(group) : this.moveTargetObject(group));
      const from = pick(fromGroup > 0 ? fromGroup : c.group);
      const to = pick(this.grp(spec.target2));
      const a = this.positionOf(from);
      const b = this.positionOf(to);
      if (a && b && from !== to) {
        c.dx = b[0] - a[0];
        c.dy = b[1] - a[1];
      } else {
        c.dx = 0;
        c.dy = 0;
      }
      const coord = int(spec, 101);
      if (coord === 1) c.dy = 0;
      else if (coord === 2) c.dx = 0;
      c.lockPlayerX = c.lockPlayerY = c.lockCameraX = c.lockCameraY = false;
      // Direction mode keeps the aim but fixes the distance.
      if (flag(spec, 394)) {
        const len = Math.hypot(c.dx, c.dy);
        const distance = num(spec, 396);
        if (len > 0) {
          c.dx = (c.dx / len) * distance;
          c.dy = (c.dy / len) * distance;
        } else {
          c.dx = 0;
          c.dy = 0;
        }
      }
    }
    // Dynamic mode keeps the target live rather than resolving it once,
    // measuring from the key 395 group when there is one.
    if (dynamic) {
      c.dynamic = true;
      c.followGroup = this.grp(spec.target2);
      c.centre = fromGroup;
    }
    const locked = c.lockPlayerX || c.lockPlayerY || c.lockCameraX || c.lockCameraY;
    if (c.dx === 0 && c.dy === 0 && !locked && !c.dynamic) return;
    // An axis is eased only with an offset and no lock. With neither axis
    // eased the move lasts its duration from the first step, following the
    // player or the camera on each; with one, it runs like any eased move
    // and the other axis follows on every step of it, the first included.
    // [gdp GroupCommandObject2::runMoveCommand :716127-716176 (+119, +120,
    //  +400, +404); step :716507-716536]
    if (!c.dynamic) {
      c.eased = (c.dx !== 0 && !c.lockPlayerX && !c.lockCameraX) || (c.dy !== 0 && !c.lockPlayerY && !c.lockCameraY);
      if (!c.eased) c.fresh = false;
    }
    // Silent mode skips the whole command machinery and moves the group now.
    if (flag(spec, 544)) {
      this.translateGroup(c.group, c.dx, c.dy, true);
      return;
    }
    this.fork();
    this.commands = [...this.commands, c];
  }

  private runRotate(spec: TriggerSpec): void {
    if (spec.target <= 0) return;
    const c = newCommand("rotate", this.grp(spec.target));
    c.centre = this.grp(spec.target2);
    c.duration = spec.duration;
    c.easing = spec.easing;
    c.easingRate = spec.easingRate;
    c.controlId = spec.controlId;
    c.trigger = spec.index;
    c.angle = num(spec, 68) + num(spec, 69) * 360;
    // [gdp GroupCommandObject2::runRotateCommand :716218-716219 (+400 = 3)]
    c.eased = true;
    c.lockRotation = flag(spec, 70);
    // Aim mode (key 100) and follow mode (key 394) replace the angle with
    // the turn that points the target at the aim object, or gives it that
    // object's angle. Without either the trigger is a plain rotate, whatever
    // key 401 holds. One of them with Dynamic (key 397) and a duration
    // re-aims every step; otherwise the turn is worked out once, now, and
    // runs as an ordinary rotate over the trigger's duration and easing, or
    // by keys 68 and 69 when one of the three objects is missing.
    // Key 403 (editor "Easing:", Geode m_dynamicModeEasing) is the per-step
    // divisor of the remaining angle while dynamic — not the cocos curve on
    // keys 30/85. Absent or below 1 means 1.
    // [gdp GJBaseGameLayer::triggerRotateCommand :443866-443919 (+1348 key
    //  397, +1264 the duration, +1320 key 100, +1337 key 394);
    //  triggerDynamicRotateCommand :443698-443704, :443807-443830;
    //  processDynamicObjectActions :445487-445490;
    //  SetupRotateCommandPopup::init :554154-554173]
    const aimMode = flag(spec, 100);
    if (aimMode || flag(spec, 394)) {
      const objects = this.rotateTargets(spec, aimMode);
      const found = objects[0] >= 0 && objects[1] >= 0 && objects[2] !== -3;
      if (flag(spec, 397) && spec.duration !== 0) {
        if (!found) return;
        const aim = newCommand("aim", c.group);
        aim.centre = c.centre;
        aim.aimObjects = objects;
        aim.angleOffset = num(spec, 402);
        aim.dynamic = true;
        aim.duration = spec.duration;
        aim.easing = int(spec, 403);
        aim.controlId = spec.controlId;
        aim.trigger = spec.index;
        this.fork();
        this.commands = [...this.commands, aim];
        return;
      }
      if (found) c.angle = this.rotateAngleDelta(objects, num(spec, 402));
    }
    // A 0° rotate still counts without kA27, as the newest on its group for
    // one step (see stepCommands). With kA27 it would turn nothing.
    if (c.angle === 0 && this.multiRotation) return;
    this.fork();
    this.commands = [...this.commands, c];
  }

  /**
   * Scale (2067): scale X and Y (keys 150 and 151, 0 for 1), each turned
   * over by Div By X / Y (keys 153 and 154). With Relative Scale (key 577)
   * each factor is then measured against the centre's main object as it is
   * now: (s − 1) / r + 1, r that object's scale over the scale it loaded
   * with, so a centre already grown to twice its size takes half the change.
   * Only Move (key 133) and Relative Rotation (key 452) go with the command.
   * [gdp GJBaseGameLayer::triggerTransformCommand, gd-ida-decomp.cpp
   *  :423422-423468 (+1656 at :423439-423451, the object's +1000/+836 and
   *  +1004/+840; +1655 passed at :423466); TransformTriggerGameObject::
   *  customObjectSetup :303268-303279]
   */
  private runScale(spec: TriggerSpec): void {
    if (spec.target <= 0) return;
    const c = newCommand("scale", this.grp(spec.target));
    c.centre = this.grp(spec.target2);
    c.duration = spec.duration;
    c.easing = spec.easing;
    c.easingRate = spec.easingRate;
    c.controlId = spec.controlId;
    c.trigger = spec.index;
    let sx = num(spec, 150, 1) || 1;
    let sy = num(spec, 151, 1) || 1;
    if (flag(spec, 153)) sx = 1 / sx;
    if (flag(spec, 154)) sy = 1 / sy;
    if (flag(spec, 577)) {
      const pivot = this.mainObject(c.centre);
      if (pivot >= 0) {
        // The object's own scale is what its groups' Scale triggers have
        // made of it; an Area effect's scale is not part of it.
        let rx = 1;
        let ry = 1;
        for (const g of this.level.objects[pivot].groups) {
          if (g <= 0 || g >= this.index.groupCount) continue;
          rx *= this.groupScale[g * 2];
          ry *= this.groupScale[g * 2 + 1];
        }
        rx = Math.fround(rx);
        ry = Math.fround(ry);
        if (rx !== 0) sx = (sx - 1) / rx + 1;
        if (ry !== 0) sy = (sy - 1) / ry + 1;
      }
    }
    c.scaleX = sx;
    c.scaleY = sy;
    c.onlyMove = flag(spec, 133);
    c.relativeRotation = flag(spec, 452);
    // [gdp GroupCommandObject2::runTransformCommand :716243-716251 (+400 = 4)]
    c.eased = true;
    if (sx === 1 && sy === 1) return;
    this.fork();
    this.commands = [...this.commands, c];
  }

  /**
   * Follow: the target group copies the followed group's main object's
   * movement, x key 72 and y key 73 times it, for key 10 seconds (-1 for
   * ever). Both mods default to 0, and with both 0 there is nothing to do.
   * [gdp EffectGameObject::customObjectSetup :298776-298826; triggerObject
   *  :315501-315509 → createFollowCommand :489713-489735 → runFollowCommand
   *  :716268-716280]
   */
  private runFollow(spec: TriggerSpec): void {
    if (spec.target <= 0) return;
    const c = newCommand("follow", this.grp(spec.target));
    c.followGroup = this.grp(spec.target2);
    c.followModX = Math.fround(num(spec, 72));
    c.followModY = Math.fround(num(spec, 73));
    if (c.followModX === 0 && c.followModY === 0) return;
    c.duration = Math.fround(spec.duration);
    c.controlId = spec.controlId;
    c.trigger = spec.index;
    c.fresh = false;
    this.fork();
    this.commands = [...this.commands, c];
  }

  /**
   * Follow Player Y: key 90 speed (clamped 0..500; 0 does nothing), 91 delay
   * in seconds, 92 offset (an integer), 105 max speed, 10 duration. All
   * default to 0. [gdp EffectGameObject::customObjectSetup :299193-299231;
   *  triggerObject :315283-315293 → runPlayerFollowCommand :716296-716330]
   */
  private runFollowPlayerY(spec: TriggerSpec): void {
    if (spec.target <= 0) return;
    const speed = Math.min(500, Math.fround(num(spec, 90)));
    if (!(speed > 0)) return;
    const c = newCommand("followPlayerY", this.grp(spec.target));
    c.followSpeed = speed;
    c.followDelay = Math.fround(num(spec, 91));
    c.followOffset = int(spec, 92);
    c.followMaxSpeed = Math.fround(num(spec, 105));
    c.duration = Math.fround(spec.duration);
    c.controlId = spec.controlId;
    c.trigger = spec.index;
    c.fresh = false;
    this.fork();
    this.commands = [...this.commands, c];
  }

  private runAdvancedFollow(spec: TriggerSpec): void {
    if (!this.advFollow || !this.areaRand) return;
    this.fork();
    this.advFollow.trigger(spec, this.advHost());
  }

  private runAdvancedFollowEdit(spec: TriggerSpec): void {
    if (!this.advFollow || !this.areaRand) return;
    this.fork();
    this.advFollow.edit(spec, this.advHost(), this.rng);
  }

  private runAdvancedFollowRetarget(spec: TriggerSpec): void {
    if (!this.advFollow) return;
    this.fork();
    this.advFollow.retarget(spec, this.advHost());
  }

  private stopAdvancedFollow(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    if (!this.advFollow) return;
    if (byControl) {
      // By control id the game passes no trigger, and an id of -1 makes it
      // compare triggers: nothing matches.
      // [gdp controlTriggersWithControlID :468082;
      //  controlAdvancedFollowCommand :422160-422161]
      if (spec.target === -1) return;
      this.advFollow.control(-1, spec.target, mode);
    } else {
      for (const index of members) {
        const t = this.index.byObject.get(index);
        if (t?.id === 3016) this.advFollow.control(index, -1, mode);
      }
    }
  }

  /**
   * The Advanced Follows' step, which also keeps the delayed positions: on
   * every step, whether or not one is running.
   * [gdp GJBaseGameLayer::update :469966 → updateSavePositionObjects]
   */
  private stepAdvFollow(dt: number, playerY: number): void {
    if (!this.advFollow || !this.areaRand) return;
    this.fork();
    this.advFollow.step(
      Math.fround(dt * 240),
      this.tick,
      this.advHost(),
      this.areaRand,
      this.rng,
      this.timeWarp,
      this.loadingStep,
    );
  }

  private stepAdvFollowOnly(dt: number, playerY: number): void {
    this.fork();
    this.stepAdvFollow(dt, playerY);
  }

  private advHost(): AdvFollowHost {
    const self = this;
    return {
      grp: (id) => self.grp(id),
      groupMembers: (g) => self.index.groups.get(g) ?? [],
      mainObject: (g) => self.mainObject(g),
      targetObject: (g) => self.targetObject(g),
      objectPosition: (i) => self.objectPosition(i),
      objectLastPosition: (i) => self.objectLastPosition(i),
      objectAreaOffset: (i) => {
        const a = self.areaOffsets.get(i);
        return a ? [a[0], a[1]] : [0, 0];
      },
      objectRotation: (i) => self.level.objects[i]?.rotation ?? 0,
      objectId: (i) => self.level.objects[i]?.id ?? 0,
      objectGroups: (i) => self.level.objects[i]?.groups ?? [],
      specOf: (i) => self.index.byObject.get(i),
      player1: () => [self.areaP1x, self.areaP1y],
      player2: () => self.areaP2,
      // The camera's corner as the last step left it. [gdp the layer's +852,
      //  updateCamera :450786, and its copy +1028 :450814]
      followPoint: () => {
        const box = self.areaViewBox();
        return [box.left, box.bottom];
      },
      // The slot is the special key itself: it names the group and the
      // trigger's two flags. [gdp getSpecialKey :425771-425774;
      //  parseSpecialKey :425789-425803]
      enterCopySlot: (key) => (self.targetGroupOf(key) ? key : 0),
      copyGroupMembers: (slot, pass) => {
        const t = self.targetGroupOf(slot);
        return t ? (pass === 0 ? t.plain : t.leaders) : [];
      },
      carriedBy: (slot, leader) => self.targetGroupOf(slot)?.carried.get(leader) ?? [leader],
      noteMoved: (g) => self.noteMoved(g),
      markDirty: (g) => self.markDirty(g),
      setMotion: (i, dx, dy, drot) => self.applyAdvMotion(i, dx, dy, drot),
    };
  }

  /**
   * The followed group a special key names, split into the members steered
   * on their own and the leaders, or null when it has no leader.
   * [gdp processAdvancedFollowAction :453780-453790 (the layer's +2460 map)]
   */
  private targetGroupOf(specialKey: number): TargetGroup | null {
    const rest = specialKey - 100000000;
    if (rest <= 0) return null;
    const noParents = Math.floor(rest / 10000000) % 10 === 1;
    const noLinked = Math.floor(rest / 1000000) % 10 === 1;
    const group = rest - (noParents ? 10000000 : 0) - (noLinked ? 1000000 : 0);
    if (group <= 0) return null;
    return this.index.targetGroup(group, noParents, noLinked);
  }

  private applyAdvMotion(objectIndex: number, dx: number, dy: number, drot: number): void {
    if (!this.advMotion) this.advMotion = new CowRows(this.level.objects.length, 3, OBJECT_CHUNK_SHIFT);
    this.fork();
    const mot = this.advMotion.write(objectIndex);
    const at = this.advMotion.at(objectIndex);
    this.markOwnMotion(objectIndex);
    mot[at] += dx;
    mot[at + 1] += dy;
    mot[at + 2] += drot;
    this.motion = true;
    if (this.index.carriedObjects.has(objectIndex)) {
      this.dirtyCarried.add(objectIndex);
      this.noteCarried(objectIndex);
    }
    for (const g of this.level.objects[objectIndex]?.groups ?? []) this.noteMoved(g);
    for (const g of this.level.objects[objectIndex]?.groups ?? []) this.markDirty(g);
  }

  /**
   * Event (3604): a listener for each game event in key 430's list, keyed by
   * keys 447 and 525; with key 431 it takes away the listeners on those
   * events and key that spawn its group instead. Firing twice listens twice.
   * [gdp EventLinkTrigger::customObjectSetup :313952-314100 (51, 447, 525,
   *  431, and 430 as a '.'-separated set); triggerObject :315726-315735 →
   *  GJBaseGameLayer::activateEventTrigger :464167-464273]
   */
  private armEvent(spec: TriggerSpec, remap: Remap): void {
    const key = int(spec, 525) + 10000 * int(spec, 447);
    const group = this.grp(spec.target);
    const events = eventList(spec.props[430]);
    if (events.length === 0) return;
    this.fork();
    if (flag(spec, 431)) {
      this.eventListeners = this.eventListeners.filter((l) => !(l.key === key && l.group === group && events.includes(l.event)));
      return;
    }
    const flat = flatten(remap);
    this.eventListeners = [
      ...this.eventListeners,
      ...events.map((event) => ({ event, key, group, spawner: spec.index, remap: flat, controlId: spec.controlId, paused: false })),
    ];
  }

  /**
   * Touch (1595) arms itself and then answers the players' button: key 51
   * is the group, key 82 switches it on (1), off (2) or over (0), key 81
   * makes it follow the button while held, key 198 picks player 1 (1) or
   * player 2 (2), and key 89 answers only player 2's side, which then no
   * longer moves player 2. Each firing arms another.
   * [gdp EffectGameObject::customObjectSetup :299161-299187;
   *  triggerObject :315514-315545 → GJEffectManager::runTouchTriggerCommand
   *  :485726-485790]
   */
  private armTouch(spec: TriggerSpec, remap: Remap): void {
    this.fork();
    this.touchActions = [
      ...this.touchActions,
      {
        group: this.grp(spec.target),
        hold: flag(spec, 81),
        mode: int(spec, 82),
        control: int(spec, 198),
        dual: flag(spec, 89),
        trigger: spec.index,
        controlId: spec.controlId,
        paused: false,
        remap: flatten(remap),
      },
    ];
  }

  /**
   * A press or release, of player 1's button or not, that the armed Touch
   * triggers answer: switching their groups on or off, and spawning them
   * when on. A release only reaches the ones that follow the button. The
   * sim calls it for every button a living player 1 sees.
   * [gdp GJBaseGameLayer::handleButton :463997-463998 →
   *  GJEffectManager::playerButton :482526-482608 → toggleGroupTriggered
   *  :423103-423110]
   */
  playerButton(push: boolean, player1: boolean): void {
    for (let i = 0; i < this.touchActions.length; i++) {
      const a = this.touchActions[i];
      if (a.paused || (a.dual && player1)) continue;
      if (a.control === 1 ? !player1 : a.control === 2 ? player1 : a.control !== 0) continue;
      if (!push && !a.hold) continue;
      let on: boolean;
      if (a.mode === 0) on = !this.groupIsEnabled(a.group);
      else if (a.hold) on = a.mode === 1 ? push : !push;
      else on = a.mode === 1;
      this.toggleGroupTriggered(a.group, on, a.trigger, 0, unflatten(a.remap));
    }
  }

  /** Whether an armed Touch trigger answers only player 2's side. [gdp GJEffectManager::hasActiveDualTouch :474877-474888] */
  hasActiveDualTouch(): boolean {
    return this.touchActions.some((a) => a.dual && !a.paused);
  }

  /**
   * Keyframe Animation (3033) plays, for each animation that has a Keyframe
   * object in its key 76 group, that animation's path on its own key 51 or,
   * without one, the keyframe's.
   * [gdp GJBaseGameLayer::playKeyframeAnimation :451933-451995]
   */
  private runKeyframeAnimation(spec: TriggerSpec, remap: Remap): void {
    const mods = keyframeMods(spec.props);
    const played = new Set<number>();
    for (const index of this.index.groups.get(this.grp(int(spec, 76))) ?? []) {
      const o = this.level.objects[index];
      if (o.id !== KEYFRAME_OBJECT_ID) continue;
      const anim = keyframeAnimId(o);
      if (played.has(anim)) continue;
      played.add(anim);
      const members = this.index.keyframeAnims.get(anim);
      if (!members) continue;
      const path = buildKeyframePath(
        members.map((i) => readKeyframe(this.level.objects[i])),
        mods,
      );
      if (!path) continue;
      const target = spec.target > 0 ? spec.target : clampGroupId(Math.trunc(Number(o.props[51] ?? 0)));
      const c = newCommand("keyframe", this.grp(target));
      // The animated group is its own rotation and scale centre. The Parent
      // ID (key 71) only gives the object whose turn and scale the path's
      // moves take on. [gdp createKeyframeCommand :489921-489922 (+40 and
      //  +44 both the group), :489929 (+456); playKeyframeAnimation :451974
      //  (tryGetMainObject of +1280)]
      c.centre = c.group;
      c.anchor = spec.target2 > 0 ? this.mainObject(this.grp(spec.target2)) : -1;
      c.controlId = spec.controlId;
      c.duration = path.duration;
      c.path = path;
      c.trigger = spec.index;
      c.remap = flatten(remap);
      this.fork();
      this.commands = [...this.commands, c];
    }
  }

  /**
   * The game raising an event, with an extra id and the player (1 or 2, 0 for
   * none). The Event triggers listening for it under that key spawn their
   * groups, at most once a step for the pair; then, for a player's event, the
   * ones listening for either player. [gdp GJBaseGameLayer::gameEventTriggered
   *  :462225-462258]
   */
  gameEvent(event: number, extra: number, player: number): void {
    if (this.eventListeners.length === 0) return;
    const key = player + 10000 * extra;
    const stamp = `${event}:${key}`;
    if ((this.eventStamps.get(stamp) ?? 0) !== this.tick) {
      this.fork();
      this.eventStamps.set(stamp, this.tick);
      for (const l of this.eventListeners) {
        // A paused listener stays where it is and spawns nothing; the stamp
        // above is written all the same. [gdp gameEventTriggered :462239-462249]
        if (l.paused) continue;
        if (l.event === event && l.key === key) this.spawnGroup(l.group, l.spawner, false, 0, 0, unflatten(l.remap));
      }
    }
    if (player !== 0) this.gameEvent(event, extra, 0);
  }

  /**
   * Count (1611) arms a listener on its item and fires nothing now, even when
   * the item already holds the number: it answers later changes.
   * [gdp CountTriggerGameObject::triggerObject :315810-315832 →
   *  GJEffectManager::runCountTrigger :487736-487880]
   */
  private armCount(spec: TriggerSpec, remap: Remap): void {
    const item = int(spec, 80);
    this.fork();
    this.countListeners = [
      ...this.countListeners,
      {
        item,
        target: int(spec, 77),
        prev: this.itemCount(item),
        group: this.grp(spec.target),
        activate: spec.activateGroup,
        multi: flag(spec, 104),
        spawner: spec.index,
        controlId: spec.controlId,
        paused: false,
        remap: flatten(remap),
      },
    ];
  }

  /**
   * Instant Count (1811) tests once, now: key 88 picks equal (0), greater (1)
   * or less (2), and anything else never passes.
   * [gdp CountTriggerGameObject::triggerObject :315777-315807 →
   *  GJBaseGameLayer::testInstantCountTrigger :429136-429166]
   */
  private runInstantCount(spec: TriggerSpec, depth: number, remap: Remap): void {
    const have = this.itemCount(int(spec, 80));
    const want = int(spec, 77);
    const mode = int(spec, 88);
    const hit = mode === 0 ? have === want : mode === 1 ? have > want : mode === 2 ? have < want : false;
    if (hit) this.toggleGroupTriggered(this.grp(spec.target), spec.activateGroup, spec.index, depth, remap);
  }

  /**
   * Pickup (1817): key 88 mode 1 multiplies the item by key 449 and mode 2
   * divides it (not by 0), both rounded to the nearest whole number; otherwise
   * key 77 is added, or set outright with key 139. Key 77 defaults to 0.
   * [gdp CountTriggerGameObject::customObjectSetup :300830-300854;
   *  GJBaseGameLayer::addPickupTrigger :459042-459086]
   */
  private runPickup(spec: TriggerSpec, depth: number): void {
    const item = int(spec, 80);
    const mode = int(spec, 88);
    if (mode === 1 || mode === 2) {
      const by = Math.fround(num(spec, 449));
      if (mode === 2 && by === 0) {
        // Nothing is divided, but the labels are still written the count.
        // [gdp GJBaseGameLayer::addPickupTrigger :459074-459086]
        this.updateCounters(item, this.itemCount(item));
        return;
      }
      const have = Math.fround(this.itemCount(item));
      this.setCount(item, roundHalfAway(Math.fround(mode === 1 ? have * by : have / by)), depth);
      return;
    }
    if (flag(spec, 139)) this.setCount(item, int(spec, 77), depth);
    else this.addCount(item, int(spec, 77), depth);
  }

  /**
   * Item Edit (3619): the target (key 51, of type 478: 1 item, 2 timer, 3
   * points) takes A op B op the modifier, where A is key 80 of type 476, B is
   * key 95 of type 477, the first op is key 481 (+ - x /) and the second key
   * 482 (x or /). Key 480 then applies that onto the target's current value
   * (0 sets it). Keys 485/486 round and 578/579 fix the sign, after the
   * modifier and after the assignment. An item or timer with id 0 is absent,
   * except for points and the level time, which need none.
   * [gdp ItemTriggerGameObject::customObjectSetup :301001-301192;
   *  GJBaseGameLayer::activateItemEditTrigger :459103-459228]
   */
  private runItemEdit(spec: TriggerSpec, depth: number): void {
    let targetType = int(spec, 478);
    const target = spec.target;
    if (targetType <= 0) {
      if (target <= 0) return;
      targetType = 1;
    } else if (target <= 0 && targetType !== 3) return;
    let typeA = int(spec, 476);
    let idA = int(spec, 80);
    const typeB = int(spec, 477);
    const idB = int(spec, 95);
    let useA = typeA !== 0 && (idA > 0 || typeA === 3 || typeA === 4);
    let combine = false;
    if (typeB !== 0 && (idB > 0 || typeB === 3 || typeB === 4)) {
      if (useA) combine = true;
      else {
        typeA = typeB;
        idA = idB;
        useA = true;
      }
    }
    let a = this.itemValue(typeA, idA);
    const b = this.itemValue(typeB, idB);
    const current = this.itemValue(targetType, target);
    if (combine) a = mathOperation(a, b, Math.max(1, int(spec, 481)));
    const mod = thousandths(num(spec, 479));
    let v = useA ? mathOperation(a, mod, Math.max(3, int(spec, 482))) : mod;
    v = mathSign(mathRounding(v, int(spec, 485)), int(spec, 578));
    const assign = int(spec, 480);
    if (assign !== 0) v = mathOperation(current, v, assign);
    v = mathSign(mathRounding(v, int(spec, 486)), int(spec, 579));
    if (targetType === 1) this.setCount(target, toInt(v), depth);
    else if (targetType === 2) this.setTimer(target, v);
    else if (targetType === 3) {
      this.fork();
      this.pointsTouched = true;
      this.points = toInt(v);
    }
  }

  /**
   * Item Compare (3620): the left side is key 80 of type 476 (at least 1) op
   * key 479, op key 480 (+ - x /, default x); the right side is key 95 of type
   * 477 op key 483 by key 481 — or key 483 alone when there is no right-hand
   * item. Each side can be rounded (485/486) and have its sign fixed
   * (578/579). Key 482 picks the test, with key 484 as the tolerance: equal
   * within it (0), greater (1), greater or equal (2), less (3), less or equal
   * (4), not equal (5). True spawns key 51, false key 71.
   * [gdp ItemTriggerGameObject::customObjectSetup :301001-301192;
   *  GJBaseGameLayer::activateItemCompareTrigger :429330-429472]
   */
  private runItemCompare(spec: TriggerSpec, depth: number, remap: Remap): void {
    const typeB = int(spec, 477);
    const idB = int(spec, 95);
    const modA = thousandths(num(spec, 479));
    const modB = thousandths(num(spec, 483));
    const tolerance = thousandths(num(spec, 484));
    const opA = int(spec, 480) > 0 ? int(spec, 480) : 3;
    const opB = int(spec, 481) > 0 ? int(spec, 481) : 3;
    let left = mathOperation(this.itemValue(Math.max(1, int(spec, 476)), int(spec, 80)), modA, opA);
    left = mathSign(mathRounding(left, int(spec, 485)), int(spec, 578));
    const useB = typeB !== 0 && (idB > 0 || typeB === 3 || typeB === 4);
    let right = useB ? mathOperation(this.itemValue(typeB, idB), modB, opB) : modB;
    right = mathSign(mathRounding(right, int(spec, 486)), int(spec, 579));
    let hit: boolean;
    switch (int(spec, 482)) {
      case 0:
        hit = Math.abs(left - right) <= tolerance;
        break;
      case 1:
        hit = left + tolerance > right;
        break;
      case 2:
        hit = left + tolerance >= right;
        break;
      case 3:
        hit = left - tolerance < right;
        break;
      case 4:
        hit = left - tolerance <= right;
        break;
      case 5:
        hit = Math.abs(left - right) > tolerance;
        break;
      default:
        hit = false;
    }
    this.spawnGroup(this.grp(hit ? spec.target : spec.target2), spec.index, false, 0, depth, remap);
  }

  /**
   * What an Item Compare or Edit reads: 1 an item's count, 2 a timer, 3 the
   * points, 4 the level time, 5 the attempt number; anything else is 0.
   * [gdp GJBaseGameLayer::getItemValue :429183-429210]
   */
  private itemValue(type: number, id: number): number {
    switch (type) {
      case 1:
        return this.itemCount(id);
      case 2:
        return this.timers.get(clampItemId(id)) ?? 0;
      case 3:
        return this.points;
      case 4:
        return this.levelTime;
      case 5:
        return this.attempt;
      default:
        return 0;
    }
  }

  /**
   * A camera tween for a trigger's move time, easing and rate (a rate of 0
   * or less is 2), or null when the trigger acts at once. Zoom, Camera Offset
   * and Camera Rotate tag it with the trigger and its control id, which a
   * Stop trigger finds it by; the static camera's own is the layer's, which
   * none can reach.
   * [gdp CameraTriggerGameObject::customObjectSetup :301526-301536;
   *  triggerObject :315585-315610 (+772 and +1484); updateStaticCameraPos
   *  and updateStaticCameraPosToGroup tween with -1, -1]
   */
  private cameraTween(from: number, to: number, spec: TriggerSpec, owned = true): CameraTween | null {
    if (!(spec.duration > 0)) return null;
    return {
      from,
      to,
      duration: spec.duration,
      elapsed: 0,
      easing: spec.easing,
      rate: spec.easingRate > 0 ? spec.easingRate : 2,
      uid: owned ? spec.index : -1,
      controlId: owned ? spec.controlId : -1,
      paused: false,
    };
  }

  /**
   * Zoom (1913): key 371, 0.4 to 3, over the move time. With no key 371 the
   * level is from before 2.1, and key 109 says how far out in steps of 30
   * units on 300. [gdp EffectGameObject::customObjectSetup :299032-299079;
   *  updateZoom :451250-451300]
   */
  private runZoom(spec: TriggerSpec): void {
    let raw = Math.fround(num(spec, 371, 0));
    if (raw <= 0) {
      const legacy = int(spec, 109);
      raw = legacy < -3 ? Math.fround(1.6667) : Math.fround(300 / (Math.min(legacy, 8) * 30 + 300));
    }
    const target = raw <= 0 ? 1 : raw >= 3 ? 3 : raw <= 0.4 ? Math.fround(0.4) : raw;
    const cam = this.camera;
    cam.zoomTween = this.cameraTween(cam.zoom, target, spec);
    if (!cam.zoomTween) cam.zoom = target;
    this.pendingGround = { zoom: true, instant: cam.zoomTween === null };
  }

  /**
   * MG (2999): eases the middleground's offset to key 29, over key 10's time
   * with key 30's easing at key 85's rate (2 when 0 or less), or puts it
   * there at once. [gdp EffectGameObject::customObjectSetup :298881-298900;
   *  triggerObject :314954-314961 → updateMGOffsetY :449303-449321]
   */
  private runMiddlegroundMove(spec: TriggerSpec): void {
    const cam = this.camera;
    const target = Math.fround(num(spec, 29));
    cam.mgOffsetTween = this.cameraTween(cam.mgOffsetY, target, spec);
    if (!cam.mgOffsetTween) cam.mgOffsetY = target;
  }

  /**
   * Camera Rotate (2015): turns the view to key 68's angle, or by it with key
   * 70 "Add". Key 394 "Snap360" first brings both the angle and the target
   * into ±180, so the turn takes the short way round. Over key 10's move time
   * with the easing, or at once; at once, the view takes key 68 itself rather
   * than the target, which is what the game does with Add and no move time.
   * [gdp CameraTriggerGameObject::customObjectSetup :301526-301562;
   *  triggerObject :315598-315609 → PlayLayer::updateScreenRotation
   *  :89622-89650 → GJBaseGameLayer::updateScreenRotation :449176-449210;
   *  the popup's labels, SetupCameraRotatePopup2::init :618062-618070]
   */
  private runCameraRotate(spec: TriggerSpec): void {
    const cam = this.camera;
    const degrees = Math.fround(num(spec, 68));
    cam.rotationTarget = flag(spec, 70) ? Math.fround(degrees + cam.rotationTarget) : degrees;
    if (flag(spec, 394)) {
      cam.rotation = closestDirection(cam.rotation);
      cam.rotationTarget = closestDirection(cam.rotationTarget);
    }
    cam.rotationTween = this.cameraTween(cam.rotation, cam.rotationTarget, spec);
    if (!cam.rotationTween) cam.rotation = degrees;
  }

  /**
   * Static Camera (1914) on the axes key 101 picks (0 both, 1 x, 2 y). Key 110
   * lets them go instead, handing the view back over the trigger's own move
   * time; key 465 snaps that step. Otherwise each axis aims at the group's
   * main object where it is now and gets there over the move time: eased in
   * a straight line, or along a curve that sets out at the camera's speed
   * with key 453, and with key 212 it keeps tracking the group, smoothed by
   * key 213 as it arrives. The positions are the camera's; this keeps what
   * the trigger asked for and the approach's progress.
   * [gdp CameraTriggerGameObject::triggerObject :315619-315660 →
   *  exitStaticCamera :451385-451465, updateStaticCameraPosToGroup
   *  :451473-451550 → updateStaticCameraPos :450937-451023; the popup's
   *  labels, SetupStaticCameraPopup::init :590627-590760]
   */
  private runStaticCamera(spec: TriggerSpec): void {
    const cam = this.camera;
    const axis = int(spec, 101);
    const axes: Array<[StaticCameraAxis, 0 | 1]> = [];
    if (axis !== 2) axes.push([cam.staticX, 0]);
    if (axis !== 1) axes.push([cam.staticY, 1]);
    if (flag(spec, 110)) {
      for (const [st] of axes) {
        st.exitSeq++;
        st.exitInstant = flag(spec, 465);
        st.exitHeld = st.on;
        if (!st.on) continue;
        st.on = false;
        st.tween = null;
        st.exitDuration = spec.duration;
        st.exitEasing = spec.easing;
        st.exitRate = spec.easingRate > 0 ? spec.easingRate : 2;
        st.exitSmoothVelocity = flag(spec, 453);
        st.exitModifier = Math.fround(num(spec, 454));
      }
      this.pendingGround = { zoom: false, instant: false };
      return;
    }
    // The main object's position now, so a guide group a move trigger has
    // carried is aimed at where it is. [:451494, vtable +672 getRealPosition]
    const group = this.grp(spec.target2);
    const at = this.positionOf(this.mainObject(group));
    if (!at) return;
    const smoothing = Math.fround(num(spec, 213));
    for (const [st, k] of axes) {
      st.on = true;
      st.seq++;
      st.target = at[k];
      st.follow = flag(spec, 212) ? group : 0;
      st.smoothVelocity = flag(spec, 453);
      st.modifier = Math.fround(num(spec, 454));
      st.smoothing = smoothing <= 1 ? 1 : smoothing;
      st.duration = spec.duration;
      st.tween = this.cameraTween(0, 1, spec, false);
      st.progress = st.tween ? 0 : 1;
    }
  }

  /**
   * The corridor takes the static y: updateStaticCameraPos on y alone, aiming
   * at the band's middle over `duration` (at once for 0), eased in and out
   * at rate 2, as animateInDualGroundNew asks. Returns the axis's new count,
   * which tells the sim the corridor still holds it until a Static Camera
   * trigger takes it over. [gdp animateInDualGroundNew :451137-451143 →
   *  updateStaticCameraPos :450937-451023]
   */
  corridorStaticY(target: number, duration: number): number {
    const st = this.camera.staticY;
    st.on = true;
    st.seq++;
    st.target = target;
    st.follow = 0;
    st.smoothVelocity = false;
    st.modifier = 0;
    st.smoothing = 1;
    st.duration = duration;
    st.tween =
      duration > 0
        ? { from: 0, to: 1, duration, elapsed: 0, easing: 1, rate: 2, uid: -1, controlId: -1, paused: false }
        : null;
    st.progress = st.tween ? 0 : 1;
    return st.seq;
  }

  /**
   * The end portal takes the camera: the offsets stop where they are
   * (updateCameraOffsetX/Y to their own values at once) and the static y
   * goes to the portal's over `duration`, eased in and out at `rate`.
   * [gdp PlayLayer::playEndAnimationToPos :89709-89714; the static camera's
   *  arguments in the 2.209 listing (y alone, 1.2 s, type 1, rate 1.8) →
   *  updateStaticCameraPos :450937-451023]
   */
  endPortalCamera(y: number, duration: number, rate: number): void {
    const cam = this.camera;
    cam.offsetXTween = null;
    cam.offsetYTween = null;
    const st = cam.staticY;
    st.on = true;
    st.seq++;
    st.target = y;
    st.follow = 0;
    st.smoothVelocity = false;
    st.modifier = 0;
    st.smoothing = 1;
    st.duration = duration;
    st.tween = { from: 0, to: 1, duration, elapsed: 0, easing: 1, rate, uid: -1, controlId: -1, paused: false };
    st.progress = 0;
  }

  /**
   * resetStaticCamera on y alone, as the corridor going out lets go of the
   * static y it held: off at once, with nothing to hand back.
   * [gdp animateOutGroundNew :448965-448973 → resetStaticCamera :448861-448887]
   */
  releaseStaticY(): void {
    const st = this.camera.staticY;
    st.on = false;
    st.tween = null;
    st.progress = 1;
    st.exitHeld = false;
  }

  /**
   * Camera Mode (2925): the switches a portal carries. Key 111 frees the
   * camera and drops the corridor, key 370 turns the corridor's 30-unit snap
   * off; both are layer state the sim holds, so they go to it as a request.
   * With key 112, keys 113 and 114 retune the camera follow.
   * [gdp CameraTriggerGameObject::triggerObject :315614-315616 →
   *  updateCameraMode(…, true) :451188-451232; keys from
   *  EffectGameObject::customObjectSetup :299720-299744]
   */
  private runCameraMode(spec: TriggerSpec): void {
    this.pendingCameraMode = { free: flag(spec, 111), noSnap: flag(spec, 370) };
    if (flag(spec, 112)) this.setCameraEase(num(spec, 113), num(spec, 114));
  }

  /**
   * Keys 113 and 114 of a Camera Mode trigger or a portal that sets key 112:
   * easing clamped to 1..40, padding to 0..1. [gdp updateCameraMode :451201-451228]
   */
  setCameraEase(easing: number, padding: number): void {
    const e = Math.fround(easing);
    const p = Math.fround(padding);
    this.camera.followDivisor = e < 1 ? 1 : e > 40 ? 40 : e;
    this.camera.padding = p < 0 ? 0 : p > 1 ? 1 : p;
  }

  /**
   * Camera Offset (1916): keys 28 and 29, on the axes key 101 picks, over the
   * move time. [gdp CameraTriggerGameObject::triggerObject :315661-315678 →
   *  updateCameraOffsetX/Y :449227-449290]
   */
  private runCameraOffset(spec: TriggerSpec): void {
    const cam = this.camera;
    const axis = int(spec, 101);
    if (axis !== 2) {
      const x = Math.fround(num(spec, 28));
      cam.offsetXTween = this.cameraTween(cam.offsetX, x, spec);
      if (!cam.offsetXTween) cam.offsetX = x;
    }
    if (axis !== 1) {
      const y = Math.fround(num(spec, 29));
      cam.offsetYTween = this.cameraTween(cam.offsetY, y, spec);
      if (!cam.offsetYTween) cam.offsetY = y;
    }
  }

  /**
   * The Options trigger. A key that is absent or 0 leaves its setting alone,
   * 1 turns it on and anything else turns it off, which is why these cannot be
   * read as plain booleans: a level that wants the ground back writes -1
   * rather than nothing. [gdp GJBaseGameLayer::processOptionsTrigger
   * :429799-429860, each `if (v) field = v == 1`]
   */
  private runOptions(spec: TriggerSpec): void {
    const o = this.visual.options;
    for (const [key, field] of OPTION_KEYS) {
      const v = int(spec, key);
      if (v === 0) continue;
      (o[field] as boolean) = v === 1;
      // The lock is the player's own, and unlocking presses again whatever
      // is held, so each write of it goes to the sim, player 1's first.
      // [gdp processOptionsTrigger :429837-429842 → toggleLockPlayer
      //  :429763-429783 → PlayerObject::enablePlayerControls :160557-160579]
      if (key === 165 || key === 199) this.pendingPlayer.push({ kind: "controls", player: key === 165 ? 1 : 2, off: v === 1 });
    }
    // Keys 162/163 hide (1) or show (anything else but 0) one player through
    // the player's own flag, the one Hide/Show Player writes; player 2's only
    // while a dual is on.
    // [gdp processOptionsTrigger :429832-429837 → togglePlayerVisibility
    //  :429684-429699]
    const hide1 = int(spec, 162);
    if (hide1 !== 0) this.visual.hidden1 = hide1 === 1;
    const hide2 = int(spec, 163);
    if (hide2 !== 0 && this.dualOn) this.visual.hidden2 = hide2 === 1;
    // Key 573 turns the edit on (1) or clears the delay to 0 (−1); key 574 is
    // the seconds, clamped 1..10. [gdp processOptionsTrigger :429863-429882]
    const edit = int(spec, 573);
    if (edit === 1) {
      const raw = num(spec, 574, o.respawnTime);
      o.respawnTime = raw <= 1 ? 1 : raw >= 10 ? 10 : raw;
      o.editRespawnTime = true;
    } else if (edit !== 0) {
      o.respawnTime = 0;
      o.editRespawnTime = false;
    }
  }

  /**
   * Gradient (2903): sets the gradient layer key 209 names (999 at most) to
   * this trigger, which it then follows. Key 208 takes that layer away, and
   * key 508 takes every layer away. Key 456 is the editor's preview opacity
   * and nothing in play reads it.
   * [gdp GJBaseGameLayer::triggerGradientCommand :436326-436500 (508 →
   *  resetGradientLayers :422204-422238; 208 :436349-436354);
   *  GradientTriggerObject::customObjectSetup :300278-300349 (202 at least 1);
   *  updateGradientLayers :423647-423650, which reads 456 only in the editor]
   */
  private runGradient(spec: TriggerSpec): void {
    if (!this.visuals) return;
    const list = this.visual.gradients;
    if (flag(spec, 508)) {
      list.length = 0;
      return;
    }
    const id = Math.min(int(spec, 209), 999);
    const at = list.findIndex((g) => g.id === id);
    if (flag(spec, 208)) {
      if (at >= 0) list.splice(at, 1);
      return;
    }
    const object = this.level.objects[spec.index];
    const state: GradientState = {
      id,
      object: spec.index,
      layer: Math.max(1, int(spec, 202)),
      zOrder: effectiveZOrder(object?.zOrder ?? null, 0),
      blend: Math.trunc(num(spec, 174)),
      vertexMode: flag(spec, 207),
      groups: [int(spec, 203), int(spec, 204), int(spec, 205), int(spec, 206)],
      // The channels the trigger object itself wears: its key 21 and 22, or
      // with none (or 0) its defaults, the Object colour and colour 1. A
      // key 19 goes on the second colour.
      // [gdp GJBaseGameLayer::triggerGradientCommand :436367-436368;
      //  GameObject::getMainColorMode :171170-171178; GJSpriteColor::
      //  getColorMode :165461-165471; defaults commonSetup :166710-166712,
      //  createSpriteColor :166661-166665; key 19 objectFromVector
      //  :184334-184347]
      start: object?.baseColor ?? 1004,
      end: object?.legacyColor ?? object?.detailColor ?? 1,
    };
    if (at >= 0) list[at] = state;
    else list.push(state);
  }

  /**
   * Stop, Pause and Resume on Gradient triggers (2903). Resume runs the
   * trigger again; Stop and Pause both take away the layer its key 209
   * names, whichever trigger set it. By group it is every Gradient trigger
   * of the group; by control id the triggers that own a layer now and carry
   * the id, gathered before any of them is acted on.
   * [gdp GJBaseGameLayer::controlGradientTrigger :436514-436525; from
   *  controlTriggersInGroup :468279-468289 (+1084, id 2903) and
   *  controlTriggersWithControlID :468103-468171 (the layers' owners +476
   *  whose +1484 is the id)]
   */
  private stopGradients(spec: TriggerSpec, mode: number, byControl: boolean, members: Set<number>): void {
    const targets: TriggerSpec[] = [];
    if (byControl) {
      for (const g of this.visual.gradients) {
        const owner = this.index.byObject.get(g.object);
        if (owner && int(owner, 534) === spec.target) targets.push(owner);
      }
    } else {
      for (const m of members) {
        const s = this.index.byObject.get(m);
        if (s && this.level.objects[m].id === 2903) targets.push(s);
      }
    }
    for (const t of targets) {
      if (mode === 2) {
        this.runGradient(t);
        continue;
      }
      const list = this.visual.gradients;
      const id = Math.min(int(t, 209), 999);
      const at = list.findIndex((g) => g.id === id);
      if (at >= 0) list.splice(at, 1);
    }
  }

  /**
   * A shader trigger: its keys go to the one layer every effect lives in,
   * which eases them over the frames that follow. See shaderState.ts.
   * [gdp GJBaseGameLayer::triggerShaderCommand :422254-422603]
   */
  private runShader(spec: TriggerSpec): void {
    if (!this.visuals) return;
    applyShaderTrigger(this.visual.shader, spec);
  }

  // --- groups and items ------------------------------------------------------

  toggleGroup(group: number, enable: boolean): void {
    if (group <= 0 || group >= this.index.groupCount) return;
    const want = enable ? 1 : 0;
    if (this.groupEnabled[group] === want) return;
    this.fork();
    this.own(OWN_ENABLED);
    this.groupEnabled[group] = want;
    this.toggleGen++;
    this.markDirty(group);
  }

  groupIsEnabled(group: number): boolean {
    return group <= 0 || group >= this.index.groupCount || this.groupEnabled[group] === 1;
  }

  /**
   * Switches a group on or off, and spawns it when switching it on: what
   * "Activate Group" means on a Count, an Instant Count, a Collision and a
   * collectible. [gdp GJBaseGameLayer::toggleGroupTriggered :423103-423110,
   *  reached through the effect manager's delegate slot 0 (the
   *  non-virtual thunk at :423127-423129)]
   */
  private toggleGroupTriggered(group: number, activate: boolean, spawner: number, depth: number, remap: Remap): void {
    this.toggleGroup(group, activate);
    if (activate) this.spawnGroup(group, spawner, false, 0, depth, remap);
  }

  /** An item's count; one never set is 0. [gdp GJEffectManager::countForItem :474905-474925] */
  itemCount(id: number): number {
    return this.items.get(clampItemId(id)) ?? 0;
  }

  /**
   * What the next attempt of this visit takes from this one's middleground
   * (keepMiddleground).
   */
  middlegroundCarry(): MiddlegroundCarry {
    return { hidden: this.visual.options.hideMiddleground, id: this.visual.middleground };
  }

  /**
   * After a reset, a checkpoint or a start position: the middleground stays
   * shown or hidden as the last attempt left it, which neither the reset nor
   * a checkpoint touches. Only the Options trigger writes it. A reset that
   * has to build the layer again, because the one the last attempt left is
   * not the one this attempt starts with, builds it shown. `carry` is
   * middlegroundCarry() as read before the load.
   * [gdp PlayLayer::toggleMGVisibility :87583-87591 -> GJMGLayer::
   *  toggleVisible02 :382733-382743, from processOptionsTrigger
   *  :429829-429831 alone; resetLevelVariables :463035-463036 and
   *  PlayLayer::loadFromCheckpoint :105587 (the ground only);
   *  GJBaseGameLayer::syncBGTextures :430727-430735 ->
   *  createMiddleground :418214-418236]
   */
  keepMiddleground(carry: MiddlegroundCarry): void {
    this.visual.options.hideMiddleground = carry.hidden && middlegroundLayerId(carry.id) === this.visual.middleground;
  }

  /**
   * Whether an Options trigger has the attempt label hidden, for the next
   * attempt of this visit to take (keepHideAttempts).
   */
  hideAttemptsCarry(): boolean {
    return this.visual.options.hideAttempts;
  }

  /**
   * After a reset, a checkpoint or a start position: the attempt label stays
   * hidden or shown as the last attempt's Options trigger left it. The flag
   * is the layer's, written by the trigger's key 532 alone; no reset clears
   * it and no checkpoint holds it. `hidden` is hideAttemptsCarry() as read
   * before the load.
   * [gdp PlayLayer::toggleHideAttempts :87699-87726 (+11643), from
   *  processOptionsTrigger :429844-429846 alone; PlayLayer::updateAttempts
   *  :92488-92505 reads it at each attempt]
   */
  keepHideAttempts(hidden: boolean): void {
    this.visual.options.hideAttempts = hidden;
  }

  /**
   * What the next attempt of this visit takes from this one: the marked
   * items' counts, the marked timer ids, and each marked timer that exists
   * as it stands, with how it runs. A marked id with no timer hands on no
   * timer, and the Time Event watches are not handed on.
   * [gdp GJEffectManager::transferPersistentItems :479697-479725;
   *  resetEffects :488233 (the watches cleared), :488255-488272 (timers in
   *  the set at +556 left as they are, the rest erased)]
   */
  persistentCarry(): PersistentCarry {
    // Read into a map of its own: the live one may be shared with a snapshot.
    const items = new Map<number, number>();
    for (const id of this.persistentItems.keys()) items.set(id, this.items.get(id) ?? 0);
    const timers = new Map<number, number>();
    const timerRuns = new Map<number, TimerRun>();
    for (const id of this.persistentTimers) {
      const value = this.timers.get(id);
      if (value === undefined) continue;
      timers.set(id, value);
      const run = this.timerRuns.get(id);
      if (run) timerRuns.set(id, run);
    }
    return { items, timerIds: new Set(this.persistentTimers), timers, timerRuns };
  }

  /**
   * After a checkpoint or a start position has been loaded back: the marked
   * items and timers are not part of what was saved, so they stay as the
   * attempt left them. `carry` is persistentCarry() as read before the load.
   * A marked item takes its live count (none at 0); a marked timer is left
   * as it was, running or not, and one that was not there is not brought
   * back from the saved state; the marks themselves are the live ones.
   * [gdp GJEffectManager::loadFromState :491308 (reset → resetEffects
   *  :488249, :488255-488272), :491366-491369 (the saved items, then
   *  transferPersistentItems :479697-479725), :491370-491402 (live timers
   *  outside the set at +556 erased, saved timers copied only for ids
   *  outside it); saveToState :491189-491268 saves neither +528 nor +556]
   */
  keepPersistent(carry: PersistentCarry): void {
    this.fork();
    for (const id of carry.timerIds) {
      if (carry.timers.has(id)) continue;
      this.timers.delete(id);
      this.timerRuns.delete(id);
    }
    this.applyPersistentCarry(carry);
    for (const id of carry.timerIds) if (carry.timers.has(id) && !carry.timerRuns.has(id)) this.timerRuns.delete(id);
    // [gdp PlayLayer::resetLevel :105993, after the checkpoint is loaded]
    this.refreshCounterLabels();
  }

  private applyPersistentCarry(carry: PersistentCarry): void {
    this.persistentItems = new Map(carry.items);
    this.persistentTimers = new Set(carry.timerIds);
    transferPersistent(this.items, this.timers, this.timerRuns, carry);
  }

  /**
   * Screen offset for a UI-pinned object, or null. [gdp positionUIObjects :444507-444569]
   */
  uiOffsetOf(objectIndex: number, viewHalfW: number, viewHalfH: number): { dx: number; dy: number } | null {
    const a = this.uiAnchors.get(objectIndex);
    if (!a) return null;
    return uiOffsetFromCentre(a, viewHalfW, viewHalfH);
  }

  /** uiOffsetOf into `out` [dx, dy] without making an object; false (out untouched) for an object not pinned. */
  uiOffsetInto(objectIndex: number, viewHalfW: number, viewHalfH: number, out: Float64Array): boolean {
    const a = this.uiAnchors.get(objectIndex);
    if (!a) return false;
    uiOffsetFromCentreInto(a, viewHalfW, viewHalfH, out);
    return true;
  }

  /** Changes whenever the UI-pinned objects (uiAnchors) do. */
  get uiAnchorGen(): number {
    return this.uiAnchorGenCounter;
  }

  /**
   * Whether a UI trigger has taken the object out of the level and onto the
   * screen: it is then in no section, so no player meets it, and a collision
   * block among them is only tested against the other UI blocks.
   * [gdp GJBaseGameLayer::addUIObject :444336-444358 (removeObjectFromSection,
   *  section index −1, the +1157 flag, the 1816 list at +11384);
   *  updateCollisionBlocks :426144-426153]
   */
  isUIObject(objectIndex: number): boolean {
    return this.uiAnchors.has(objectIndex);
  }

  /** Whether the level has any UI object, so collision has to check. */
  get hasUIObjects(): boolean {
    return this.uiAnchors.size > 0;
  }

  /**
   * positionUIObjects, once at load, over the UI triggers in the order the
   * level lists its objects.
   * [gdp :444377-444607 (the walk of +552 :444437-444458), :467060]
   */
  private layoutUIObjects(): void {
    for (const o of this.level.objects) {
      if (o.id !== 3613) continue;
      const spec = this.index.byObject.get(o.index);
      if (spec) this.layoutUITrigger(spec);
    }
  }

  /**
   * Pin one UI trigger's target group about its guide. A trigger whose
   * centre group has no main object takes nothing. An object an earlier UI
   * trigger took keeps that trigger's place. When the group has a parent,
   * only the parent is placed, and the rest of the group goes with it by as
   * much as it moved.
   * [gdp positionUIObjects :444460-444479 (the guide, the parent in place of
   *  the group), :444500 `while ( v19[1157] )`, :444571-444597 (the parent's
   *  group); addUIObject :444336]
   */
  private layoutUITrigger(spec: TriggerSpec): void {
    const keys = uiKeysOf(spec.props);
    if (keys.group <= 0) return;
    const guide = keys.target > 0 ? this.mainObject(this.grp(keys.target)) : -1;
    if (guide < 0) return;
    const guideX = this.level.objects[guide].x;
    const guideY = this.level.objects[guide].y;
    const members = this.index.groups.get(keys.group) ?? [];
    const parent = this.index.parents.get(keys.group);
    const pin = (i: number, like: number): void => {
      const o = this.level.objects[like];
      const own = this.level.objects[i];
      this.uiAnchorGenCounter++;
      this.uiAnchors.set(i, {
        objX: o.x,
        objY: o.y,
        guideX,
        guideY,
        xref: keys.xref,
        yref: keys.yref,
        scaleX: keys.scaleX,
        scaleY: keys.scaleY,
        plusX: own.x - o.x,
        plusY: own.y - o.y,
      });
    };
    if (parent !== undefined) {
      if (this.uiAnchors.has(parent)) return;
      pin(parent, parent);
      for (const i of members) if (!this.uiAnchors.has(i)) pin(i, parent);
      return;
    }
    for (const i of members) if (!this.uiAnchors.has(i)) pin(i, i);
  }

  /** A timer's value in seconds, 0 for one that does not exist. */
  timerValue(id: number): number {
    return this.timers.get(clampItemId(id)) ?? 0;
  }

  /**
   * Sets an item's count, and fires every armed Count trigger on that item the
   * change reaches or crosses from either side — nearest number first in the
   * direction of the change — dropping each that fires unless it is
   * multi-activate. A listener whose count already sat on its number does not
   * fire until the count leaves it and comes back.
   * [gdp GJEffectManager::updateCountForItem :487384-487525; countSortAsc /
   *  countSortDec :470872-470895, stable for up to 16 listeners]
   */
  private setCount(id: number, value: number, depth: number): void {
    const item = clampItemId(id);
    const was = this.items.get(item) ?? 0;
    this.fork();
    if (value === 0) this.items.delete(item);
    else this.items.set(item, value);
    if (this.persistentItems.has(item)) this.persistentItems.set(item, value);
    this.updateCounters(id, value);
    if (this.countListeners.length === 0) return;
    const up = was <= value;
    const on = this.countListeners.filter((l) => l.item === item);
    on.sort((a, b) => (up ? a.target - b.target : b.target - a.target));
    for (const l of on) {
      // Something an earlier listener fired may have moved the count on.
      if (!this.countListeners.includes(l) || l.prev === value) continue;
      const prev = l.prev;
      l.prev = value;
      // A paused Count still tracks the value so a resume does not fire for a
      // cross that happened while it was held. [gdp controlActionsForTrigger
      //  :484750-484759]
      if (l.paused) continue;
      const reached = prev < l.target ? value >= l.target : prev > l.target && value <= l.target;
      if (!reached) continue;
      if (!l.multi) this.countListeners = this.countListeners.filter((x) => x !== l);
      this.toggleGroupTriggered(l.group, l.activate, l.spawner, depth, unflatten(l.remap));
    }
  }

  /** Adds to an item's count. [gdp GJEffectManager::addCountToItem :487546-487563] */
  private addCount(id: number, by: number, depth: number): void {
    this.setCount(id, this.itemCount(id) + by, depth);
  }

  /** A timer's value, clamped as the game clamps it. [gdp GJEffectManager::updateTimer :486873-486905] */
  private setTimer(id: number, value: number): void {
    this.fork();
    const tid = clampItemId(id);
    const v = Math.min(MAX_TIMER_VALUE, Math.max(-MAX_TIMER_VALUE, value));
    this.timers.set(tid, v);
  }

  /**
   * Time (3614): sets how timer key 80 runs, and its value to key 467 unless
   * the timer already exists and key 468 says to keep it. Running unless key
   * 471. [gdp GJBaseGameLayer::activateTimerTrigger :429522-429537;
   *  GJEffectManager::startTimer :486742-486857; the keys,
   *  TimerTriggerGameObject::customObjectSetup :300944-300978]
   */
  private startTimer(spec: TriggerSpec, remap: Remap): void {
    const id = clampItemId(int(spec, 80));
    this.fork();
    if (!this.timers.has(id) || !flag(spec, 468)) this.timers.set(id, num(spec, 467));
    this.timerRuns.set(id, {
      running: !flag(spec, 471),
      speed: num(spec, 470),
      target: num(spec, 473),
      stopAtTarget: flag(spec, 474),
      ignoreWarp: flag(spec, 469),
      group: this.grp(spec.target),
      spawner: spec.index,
      controlId: spec.controlId,
      paused: false,
      remap: flatten(remap),
    });
  }

  /** Time Event (3615): arms a watch on timer key 80. [gdp activateTimerTrigger :429499-429509] */
  private watchTimer(spec: TriggerSpec, remap: Remap): void {
    this.fork();
    this.timerWatches = [
      ...this.timerWatches,
      {
        timer: clampItemId(int(spec, 80)),
        target: num(spec, 473),
        group: this.grp(spec.target),
        multi: flag(spec, 475),
        last: 0,
        spawner: spec.index,
        controlId: spec.controlId,
        paused: false,
        remap: flatten(remap),
      },
    ];
  }

  /**
   * One step of every timer, before the moves: a running one adds the step's
   * game time times its speed, and stops on its target if it has one; then
   * each timer's watches see whether it crossed theirs.
   * [gdp GJBaseGameLayer::update :469890 → GJEffectManager::updateTimers
   *  :482625-482826]
   */
  private stepTimers(dt: number): void {
    this.fork();
    // The ids as they stand now: a timer a spawn starts waits for the next step.
    for (const id of [...this.timers.keys()]) {
      const run = this.timerRuns.get(id) ?? IDLE_TIMER;
      const before = this.timers.get(id) ?? 0;
      if (run.running && !run.paused) {
        // The game passes the warp along beside the step; dividing it back
        // out for key 469 is this port's reading of it. [guess]
        const step = run.ignoreWarp && this.timeWarp !== 1 ? dt / this.timeWarp : dt;
        const now = before + step * run.speed;
        const t = run.target;
        if (run.stopAtTarget && ((before < t && now >= t) || (before > t && now <= t))) {
          this.timers.set(id, t);
          this.timerRuns.set(id, { ...run, running: false });
          if (run.group > 0) this.spawnGroup(run.group, run.spawner, false, 0, 0, unflatten(run.remap));
        } else {
          this.timers.set(id, now);
        }
      }
      if (this.timerWatches.length > 0) this.checkTimerWatches(id);
    }
  }

  private checkTimerWatches(id: number): void {
    const speed = (this.timerRuns.get(id) ?? IDLE_TIMER).speed;
    let spent: Set<TimerWatch> | null = null;
    for (const w of this.timerWatches.slice()) {
      if (w.timer !== id) continue;
      const now = this.timers.get(id) ?? 0;
      // A paused watch fires nothing, but still takes the timer's value as
      // the one it last saw. [gdp updateTimers :482785, :482816-482818]
      if (w.paused) {
        w.last = now;
        continue;
      }
      const crossed = (w.last < w.target && now >= w.target && speed > 0) || (w.last > w.target && now <= w.target && speed < 0);
      if (crossed && !w.multi) (spent ??= new Set()).add(w);
      else w.last = now;
      if (crossed) this.spawnGroup(w.group, w.spawner, false, 0, 0, unflatten(w.remap));
    }
    if (spent) this.timerWatches = this.timerWatches.filter((w) => !spent.has(w));
  }

  /**
   * A collectible (object type 30: the keys, the small coin 1614, the pixel
   * items) the player has just picked up. Key 381 — or key 79 = 1 — adds one
   * to item key 80, or takes one away with key 78; key 382 — or key 79 = 2 —
   * switches group 51 on (and spawns it) or off by key 56; key 383 adds
   * points. The sim calls this once per object, as the game does.
   * [gdp EffectGameObject::customObjectSetup :298721-298772;
   *  collisionCheckObjects case 0x1E :463762-463779 → triggerObject
   *  :314855-314880 → collectedObject :459006-459021, toggleGroupTriggered,
   *  addPoints]
   */
  collected(objectIndex: number): void {
    const props = this.level.objects[objectIndex].props;
    const key = (k: number): number => Math.trunc(Number(props[k] ?? 0)) || 0;
    const mode = key(79);
    if (key(381) !== 0 || mode === 1) this.addCount(key(80), key(78) !== 0 ? -1 : 1, 0);
    if (key(382) !== 0 || mode === 2) this.toggleGroupTriggered(key(51), key(56) !== 0, objectIndex, 0, null);
    const points = key(383);
    if (points !== 0) {
      this.fork();
      this.pointsTouched = true;
      this.points += points;
    }
  }

  /**
   * The points as a finish reads them, and whether anything touched them.
   * [gdp PlayLayer::levelComplete :92792-92797 (+1520, +1516)]
   */
  pointsScore(): { points: number; touched: boolean } {
    return { points: this.points, touched: this.pointsTouched };
  }

  /**
   * A secret or user coin the player has just picked up: it spawns its group
   * (key 51), unordered and with no remap, as its triggerObject does. The sim
   * does not call this in practice.
   * [gdp EffectGameObject::customObjectSetup LABEL_126 :299550-299556 (+1276);
   *  collisionCheckObjects case 0x16 :463678-463681 → triggerObject
   *  :315158-315160 → LABEL_125 :315442-315457]
   */
  coinCollected(objectIndex: number): void {
    const group = clampGroupId(Math.trunc(Number(this.level.objects[objectIndex].props[51] ?? 0)) || 0);
    if (group > 0) this.spawnGroup(group, objectIndex, false, 0, 0);
  }

  /**
   * A trigger orb (1594) the player has just taken: with key 504 it spawns
   * group 51, otherwise it switches group 51 on (and spawns it) or off by key
   * 56, both with no remap. The sim calls this from the orb's ringJump.
   * [gdp RingObject::customObjectSetup :302960-302990 (51 → +1276, 56 →
   *  +1449, 504 → +1636); PlayerObject::ringJump :159943-159945 →
   *  GJBaseGameLayer::activateCustomRing :439065-439098]
   */
  customRingActivated(objectIndex: number): void {
    const props = this.level.objects[objectIndex].props;
    const key = (k: number): number => Math.trunc(Number(props[k] ?? 0)) || 0;
    if (key(504) !== 0) this.spawnGroup(key(51), objectIndex, false, 0, 0);
    else this.toggleGroupTriggered(key(51), key(56) !== 0, objectIndex, 0, null);
  }

  /**
   * After a practice respawn has put the snapshot back: what the game's
   * checkpoint does not keep. The level time carries on from where it was,
   * and runs again if it had stopped; the objects an Animate trigger had
   * started wait for one again. The points and player 1's y history,
   * slot counter and clock all come back with the checkpoint, as the
   * snapshot already has them.
   * [gdp PlayLayer::resetLevel :105781 (resetLevelVariables clears +11304
   *  :462932), :105893-105896 (the level time is only zeroed with no
   *  checkpoint); the points with GJGameState::operator= :105019 from
   *  PlayLayer::loadFromCheckpoint :105527; PlayerObject::saveToCheckpoint
   *  :161569-161571, loadFromCheckpoint :161651-161653]
   */
  respawned(levelTime: number): void {
    this.levelTime = levelTime;
    this.levelTimeStopped = false;
    // The reset puts every object that waits for an Animate trigger back to
    // waiting, and beasts back on their default clip.
    // [PlayLayer::resetLevel :105839-105843 → EnhancedGameObject::resetObject
    //  :170043-170067 → waitForAnimationTrigger; AnimatedGameObject::
    //  resetObject :307238-307249]
    if (this.visual.animationStarts.size > 0) this.visual.animationStarts = new Map();
    // Then the checkpoint plays each beast's saved clip again, from its first
    // frame: the clip id an Animate trigger last gave it, when that is not 0.
    // A new command number makes the draw list switch to it once more.
    // [gdp PlayLayer::scanActiveSaveObjects :92095-92098 (type 2 with +1288:
    //  918, 1584, 2012 :307378-307414); saveActiveSaveObjects :101645-101650
    //  (+1292 when not 0); loadActiveSaveObjects :92166-92176 →
    //  AnimatedGameObject::playAnimation :307660-307677, from
    //  PlayLayer::loadFromCheckpoint :105586]
    if (this.visual.skeletonAnims.size > 0) {
      const replayed = new Map<number, { id: number; gen: number }>();
      for (const [index, cmd] of this.visual.skeletonAnims) if (cmd.id !== 0) replayed.set(index, { id: cmd.id, gen: nextSkeletonGen() });
      this.visual.skeletonAnims = replayed;
    }
    this.pendingStarts = 0;
    this.stopShake();
  }

  /**
   * stopCameraShake: a reset ends the Shake trigger's shake, which a
   * checkpoint or a start position's warm-up can bring into the new attempt.
   * What the reset fires after it can shake again.
   * [gdp PlayLayer::resetLevel :105953 -> GJBaseGameLayer::stopCameraShake
   *  :430790-430797 (+1048 the time left, +1045 the frame's flag)]
   */
  stopShake(): void {
    this.visual.shakeRemaining = 0;
    this.visual.shakeStrength = 0;
    this.visual.shakeInterval = 0;
  }

  /**
   * A new attempt's random seed, for one loaded back from a start position's
   * warm-up: the reset seeds the generator before the load, and the load
   * does not carry a seed. [gdp PlayLayer::resetLevel :105790-105797, then
   *  loadFromCheckpoint :105898-105905]
   */
  reseed(seed: number): void {
    this.rng.setSeed(seed);
  }

  /** The level is complete, or an End trigger has fired: the level time stops. */
  stopLevelTime(): void {
    this.levelTimeStopped = true;
  }

  // --- per frame -------------------------------------------------------------

  /**
   * Advances colours, pulses and the screen effects. The game does this once
   * per rendered frame with the whole frame's delta rather than per physics
   * tick. The camera is stepped per tick instead (stepCamera).
   */
  updateVisuals(dt: number): void {
    // Colours and pulses, then the groups' opacity, with the one delta.
    // [gdp GJEffectManager::updateEffects :481405-481410]
    if (this.visuals) this.colors.update(dt);
    this.stepOpacity(dt);
    if (!this.visuals) return;
    this.colors.process();
    // The screen effects' tweens, once a frame with the frame's delta, after
    // the colour fades as the game orders them. [gdp GJBaseGameLayer::update
    //  :469728-469734 → updateShaderLayer :424443ff]
    stepShaderState(this.visual.shader, dt);
    // Area Fade and Tint, once a frame from the visibility pass.
    // [gdp processAreaVisualActions :470151-470155, from updateVisibility]
    if (this.areas.length > 0 || this.areaVisuals.size > 0) this.stepAreaVisuals(dt);
  }

  /**
   * The camera's tweens and edges, once per physics step after the pass-by
   * check, where the game runs updateTweenActions just before updateCamera:
   * a tween a trigger started this step has taken its first step when the
   * step ends. The edges and a Follow static camera's group are read where
   * they are now, as updateCamera reads them. Not called by the start
   * position's warm-up, which never runs them. Run with the visuals off as
   * well: the band a corridor holds the player in depends on the camera
   * (Sim.refreshBand).
   * [gdp GJBaseGameLayer::update :469984-469989 → GJGameState::
   *  updateTweenActions; loadUpToPosition :469428-469517; updateCamera
   *  :449586-449601, :449866-449871]
   */
  stepCamera(dt: number): void {
    const cam = this.camera;
    this.resolveCameraEdges();
    // A paused tween neither steps nor ends. [GJValueTween::step :417576-417577]
    if (cam.zoomTween && !cam.zoomTween.paused) {
      cam.zoom = stepCameraTween(cam.zoomTween, dt);
      if (cameraTweenDone(cam.zoomTween)) cam.zoomTween = null;
    }
    if (cam.offsetXTween && !cam.offsetXTween.paused) {
      cam.offsetX = stepCameraTween(cam.offsetXTween, dt);
      if (cameraTweenDone(cam.offsetXTween)) cam.offsetXTween = null;
    }
    if (cam.offsetYTween && !cam.offsetYTween.paused) {
      cam.offsetY = stepCameraTween(cam.offsetYTween, dt);
      if (cameraTweenDone(cam.offsetYTween)) cam.offsetYTween = null;
    }
    if (cam.rotationTween && !cam.rotationTween.paused) {
      cam.rotation = stepCameraTween(cam.rotationTween, dt);
      if (cameraTweenDone(cam.rotationTween)) cam.rotationTween = null;
    }
    if (cam.mgOffsetTween && !cam.mgOffsetTween.paused) {
      cam.mgOffsetY = stepCameraTween(cam.mgOffsetTween, dt);
      if (cameraTweenDone(cam.mgOffsetTween)) cam.mgOffsetTween = null;
    }
    this.stepStaticAxis(cam.staticX, 0, dt);
    this.stepStaticAxis(cam.staticY, 1, dt);
  }

  /** One axis of the static camera: its approach, and where a Follow group is now. */
  private stepStaticAxis(st: StaticCameraAxis, k: 0 | 1, dt: number): void {
    if (st.tween) {
      st.progress = stepCameraTween(st.tween, dt);
      if (cameraTweenDone(st.tween)) st.tween = null;
    }
    if (st.on && st.follow > 0) {
      const at = this.positionOf(this.mainObject(st.follow));
      if (at) st.target = at[k];
    }
  }

  /**
   * A cheap digest of the trigger state that can change what the player hits.
   *
   * Deliberately narrow. Colours, pulses and the camera are left out because
   * they cannot move a hitbox. So is how far the active channel's activation
   * queue has got, and the music clock that drives a platformer's: that
   * progress follows player 1's x in a classic level, its y while gameplay
   * is turned, and the step count in a platformer. The autoplayer only
   * compares nodes of one generation, which share the step count, and its
   * search key carries the position; folding the progress in here would stop
   * two branches a hair apart from being recognised as the same position —
   * which on a level with a colour trigger every few blocks is most of them.
   *
   * Until a trigger has actually toggled, moved or counted something this is
   * zero, so levels 1 to 18 and the opening of every other level pay nothing.
   */
  hash(): number {
    if (
      !this.motion &&
      this.toggleGen === 0 &&
      !this.advFollow?.active &&
      this.commands.length === 0 &&
      this.spawns.length === 0 &&
      this.items.size === 0 &&
      this.timers.size === 0 &&
      this.timerWatches.length === 0 &&
      this.onDeath.length === 0 &&
      this.collisionRegs.length === 0 &&
      this.countListeners.length === 0 &&
      this.eventListeners.length === 0 &&
      this.stateOn.size === 0 &&
      this.touchActions.length === 0 &&
      this.points === 0 &&
      !this.levelTimeStopped &&
      this.yHistory === null &&
      this.lastPos === null &&
      this.activeChannel === 0 &&
      this.index.channels.length <= 1
    ) {
      return 0;
    }
    let h = 0x811c9dc5;
    h = Math.imul(h ^ this.toggleGen, 0x01000193);
    h = Math.imul(h ^ this.commands.length, 0x01000193);
    h = Math.imul(h ^ this.spawns.length, 0x01000193);
    h = Math.imul(h ^ this.onDeath.length, 0x01000193);
    h = Math.imul(h ^ this.countListeners.length, 0x01000193);
    for (const index of this.stateOn.keys()) h = Math.imul(h ^ index ^ 0x3640, 0x01000193);
    for (const l of this.eventListeners) {
      h = Math.imul(h ^ l.event ^ (l.key << 7) ^ (l.group << 14), 0x01000193);
      h = Math.imul(h ^ (l.paused ? 1 : 0) ^ (l.controlId << 1), 0x01000193);
    }
    for (const a of this.touchActions) h = Math.imul(h ^ a.trigger ^ (a.paused ? 0x40000000 : 0), 0x01000193);
    h = Math.imul(h ^ this.points, 0x01000193);
    // Past the end the level time stands still, which an Item Compare can see.
    if (this.levelTimeStopped) h = Math.imul(h ^ 0x5354, 0x01000193);
    // Which channel fires next, which way each pops, and how far the ones not
    // in use got: none of that follows the player or the step count. The
    // active channel's own progress does, and stays out for the reason above.
    if (this.index.channels.length > 1 || this.activeChannel !== 0) {
      h = Math.imul(h ^ this.activeChannel, 0x01000193);
      for (let s = 0; s < this.channelAt.length; s++) {
        const at = s === this.activeSlot ? 0 : this.channelAt[s];
        h = Math.imul(h ^ ((at << 1) | this.channelReversed[s]), 0x01000193);
      }
    }
    if (this.motion) {
      // Groups are walked in id order and identity ones skipped, so the digest
      // depends on where the level *is* and not on how it got there — a group
      // that moved down a branch this one abandoned must not still count.
      if (this.activeMovingStale) void this.movedObjects;
      for (const g of this.movedList) {
        const gm = this.groupM.read(g);
        const at = this.groupM.at(g);
        const tx = gm[at + 4];
        const ty = gm[at + 5];
        if (tx === 0 && ty === 0 && gm[at] === 1 && gm[at + 3] === 1) continue;
        h = Math.imul(h ^ g, 0x01000193);
        h = Math.imul(h ^ (tx * 4), 0x01000193);
        h = Math.imul(h ^ (ty * 4), 0x01000193);
      }
      // The same group affines can stand a kept list's objects in different
      // places (see listM), so where each stands counts too.
      const lm = this.listM;
      if (lm !== null && this.lists !== null) {
        for (const l of this.lists.everKept) {
          const row = lm.read(l);
          const at = lm.at(l);
          if (row[at + 6] === 0) continue;
          h = Math.imul(h ^ (l + 0x40000000), 0x01000193);
          h = Math.imul(h ^ (row[at + 4] * 4), 0x01000193);
          h = Math.imul(h ^ (row[at + 5] * 4), 0x01000193);
        }
      }
    }
    for (const [id, n] of this.items) h = Math.imul(h ^ id ^ (n * 16), 0x01000193);
    // A Sequence trigger with a min interval or a reset time reads these.
    for (const [id, t] of this.sequenceTimes) h = Math.imul(h ^ id ^ (t * 1000), 0x01000193);
    // An Item Compare reads timers and an Item Edit writes them.
    for (const [id, t] of this.timers) h = Math.imul(h ^ id ^ (t * 1000), 0x01000193);
    for (const [id, r] of this.timerRuns) h = Math.imul(h ^ id ^ (r.running ? 0x10000 : 0), 0x01000193);
    for (const w of this.timerWatches) h = Math.imul(h ^ w.timer ^ (w.last * 1000) ^ (w.paused ? 0x40000000 : 0), 0x01000193);
    for (const r of this.onDeath) h = Math.imul(h ^ r.group ^ (r.paused ? 0x40000000 : 0) ^ (r.activate ? 0x20000000 : 0), 0x01000193);
    // What is registered decides what a meeting or a parting does later.
    // [gdp GJEffectManager::handleObjectCollision :482313-482351]
    for (const r of this.collisionRegs) {
      h = Math.imul(h ^ r.spawner ^ (r.pair << 16) ^ (r.paused ? 0x40000000 : 0) ^ (r.activate ? 0x20000000 : 0), 0x01000193);
      h = Math.imul(h ^ r.group ^ (r.onExit ? 0x10000000 : 0), 0x01000193);
    }
    // Follow Player Y with a delay reads player 1's y from up to two seconds
    // back, so two runs standing in the same place can still part later.
    if (this.yHistory) {
      h = Math.imul(h ^ this.yHistoryAt, 0x01000193);
      for (let i = 0; i < Y_HISTORY_SLOTS; i++) h = Math.imul(h ^ (this.yHistory[i] * 4), 0x01000193);
    }
    // An Advanced Follow's start velocity reads its reference's last move.
    if (this.lastPos) for (let i = 0; i < this.lastPos.length; i++) h = Math.imul(h ^ (this.lastPos[i] * 4), 0x01000193);
    // Follow Player Y's own lifts, member by member, in index order.
    if (this.followDy) {
      const dy = this.followDy;
      for (const g of [...this.followGroups].sort((a, b) => a - b)) {
        for (const i of this.index.groups.get(g) ?? []) {
          const v = dy.get(i);
          if (v !== 0) h = Math.imul(h ^ i ^ (v * 4), 0x01000193);
        }
      }
    }
    if (this.advFollow) h = Math.imul(h ^ this.advFollow.hash(), 0x01000193);
    if (this.advMotion) {
      const am = this.advMotion;
      for (let r = 0; r < am.rows; r++) {
        const motion = am.read(r);
        const at = am.at(r);
        const dx = motion[at];
        const dy = motion[at + 1];
        if (dx !== 0 || dy !== 0) h = Math.imul(h ^ r ^ (dx * 4) ^ (dy * 4), 0x01000193);
      }
    }
    // The running areas, and where they have pushed things this step.
    for (const a of this.areas) {
      h = Math.imul(h ^ a.source ^ (a.counter << 12) ^ (a.paused ? 0x40000000 : 0), 0x01000193);
      for (const t of a.tweens) h = Math.imul(h ^ t.key ^ (t.elapsed * 1000), 0x01000193);
    }
    for (const [i, o] of this.areaOffsets) {
      h = Math.imul(h ^ i ^ (o[0] * 4), 0x01000193);
      h = Math.imul(h ^ (o[1] * 4) ^ (o[2] * 4), 0x01000193);
      h = Math.imul(h ^ (o[3] * 1000) ^ (o[4] * 1000), 0x01000193);
    }
    return h >>> 0;
  }

  /** The edge groups where they are now: a group can move, so this is not done when the trigger fires. */
  private resolveCameraEdges(): void {
    const cam = this.camera;
    cam.limitLeft = this.edgeValue(cam.edgeLeft, 0);
    cam.limitRight = this.edgeValue(cam.edgeRight, 0);
    cam.limitTop = this.edgeValue(cam.edgeTop, 1);
    cam.limitBottom = this.edgeValue(cam.edgeBottom, 1);
  }

  /** Where a camera edge group sits, on the axis that edge limits. */
  private edgeValue(group: number, axis: 0 | 1): number | null {
    if (group <= 0) return null;
    const at = this.positionOf(this.mainObject(group));
    return at ? at[axis] : null;
  }

  /** A short line for the debug HUD. */
  describe(): string {
    const live = this.commands.length;
    let fired = 0;
    let total = 0;
    for (let s = 0; s < this.channelAt.length; s++) {
      fired += this.channelAt[s];
      total += this.index.channels[s].specs.length;
    }
    return `triggers ${fired}/${total} fired, channel ${this.activeChannel}  ${live} command${live === 1 ? "" : "s"}  ${this.spawns.length} queued  ${this.colors.activeEffects} effects`;
  }
}

/**
 * An Event trigger's key 430: event ids between dots, each read with atoi, as
 * a set, so in order and each once. [gdp EventLinkTrigger::customObjectSetup
 *  :314006-314095]
 */
/**
 * Turns the affine at `at` in `m` about (ox, oy): what stood at p stands at
 * o + R(p − o). `cos` and `sin` are of the angle counter-clockwise.
 */
function turnRow(m: Float64Array, at: number, ox: number, oy: number, cos: number, sin: number): void {
  const a = m[at];
  const b = m[at + 1];
  const c = m[at + 2];
  const d = m[at + 3];
  const tx = m[at + 4] - ox;
  const ty = m[at + 5] - oy;
  m[at] = a * cos - b * sin;
  m[at + 1] = a * sin + b * cos;
  m[at + 2] = c * cos - d * sin;
  m[at + 3] = c * sin + d * cos;
  m[at + 4] = ox + tx * cos - ty * sin;
  m[at + 5] = oy + tx * sin + ty * cos;
}

/** Scales the affine at `at` in `m` about (ox, oy). */
function scaleRow(m: Float64Array, at: number, ox: number, oy: number, sx: number, sy: number): void {
  m[at] *= sx;
  m[at + 1] *= sy;
  m[at + 2] *= sx;
  m[at + 3] *= sy;
  m[at + 4] = ox + (m[at + 4] - ox) * sx;
  m[at + 5] = oy + (m[at + 5] - oy) * sy;
}

function eventList(raw: string | undefined): number[] {
  if (!raw) return [];
  const out = new Set<number>();
  for (const part of raw.split(".")) if (part !== "") out.add(parseInt(part, 10) || 0);
  return [...out].sort((a, b) => a - b);
}

/**
 * The furthest object along x, and 0 at least, which the end portal is placed
 * from. [gdp PlayLayer::addObject :89885-89888 (float 2957);
 *  createObjectsFromSetupFinished :102163]
 */
function lastObjectX(level: Level): number {
  let x = 0;
  for (const o of level.objects) if (o.x > x) x = o.x;
  return x;
}

/** An item, timer or counter id clamped to 0..9999, as the effect manager clamps every one. */
function clampItemId(id: number): number {
  return id > MAX_ITEM_ID - 1 ? MAX_ITEM_ID : id < 0 ? 0 : id;
}

/**
 * An Item Counter label (1615) as its object sets it up.
 * [gdp LabelGameObject::customObjectSetup :310923-310970]
 */
interface LabelSpec {
  /** Key 80, or key 390 when that is below zero: the list the label is in. */
  key: number;
  /** Key 466: a time counter, which reads the timer of that id. */
  timer: boolean;
  /** Key 389: whole seconds. */
  secondsOnly: boolean;
  /** Key 534, for Stop by control id. */
  controlId: number;
}

/** C's atoi on an object's property. */
function propInt(o: LevelObject, key: number): number {
  const v = parseInt(o.props[key] ?? "", 10);
  return Number.isFinite(v) ? v | 0 : 0;
}

function labelSpecs(level: Level): Map<number, LabelSpec> {
  const out = new Map<number, LabelSpec>();
  for (const o of level.objects) {
    if (o.id !== 1615) continue;
    const special = propInt(o, 390);
    out.set(o.index, {
      key: special < 0 ? special : propInt(o, 80),
      timer: propInt(o, 466) !== 0,
      secondsOnly: propInt(o, 389) !== 0,
      controlId: propInt(o, 534),
    });
  }
  return out;
}

/**
 * A number with a comma every three digits once it is past 999 either way.
 * [gdp GameToolbox::pointsToString :46129-46180]
 */
export function pointsToString(v: number): string {
  if (v >= -999 && v <= 999) return String(v);
  const digits = String(Math.abs(v));
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ",";
    out += digits[i];
  }
  return v < 0 ? `-${out}` : out;
}

/** C's round and lroundf: halves go away from zero. */
function roundHalfAway(v: number): number {
  return v < 0 ? -Math.round(-v) : Math.round(v);
}

/** A double cast to int, as the ARM conversion does it: towards zero, saturating, NaN to 0. */
function toInt(v: number): number {
  if (Number.isNaN(v)) return 0;
  return Math.max(-2147483648, Math.min(2147483647, Math.trunc(v)));
}

/**
 * An item trigger's modifier or tolerance, rounded to thousandths as a float.
 * [gdp activateItemCompareTrigger :429396-429398, activateItemEditTrigger :459153]
 */
function thousandths(v: number): number {
  return Math.fround(roundHalfAway(Math.fround(Math.fround(v) * 1000)) / 1000);
}

/** 1 +, 2 -, 3 x, 4 / (by 0 gives 0); anything else 0. [gdp GJBaseGameLayer::performMathOperation :429227-429253] */
function mathOperation(a: number, b: number, op: number): number {
  switch (op) {
    case 1:
      return a + b;
    case 2:
      return a - b;
    case 3:
      return a * b;
    case 4:
      return b === 0 ? 0 : a / b;
    default:
      return 0;
  }
}

/** 1 round, 2 floor, 3 ceiling; 0 leaves it. [gdp GJBaseGameLayer::performMathRounding :429269-429284] */
function mathRounding(v: number, mode: number): number {
  return mode === 1 ? roundHalfAway(v) : mode === 2 ? Math.floor(v) : mode === 3 ? Math.ceil(v) : v;
}

/** 1 makes it positive, 2 negative; 0 leaves it. [gdp performMathSign :429300-429314] */
function mathSign(v: number, mode: number): number {
  return mode === 1 ? Math.abs(v) : mode === 2 ? -Math.abs(v) : v;
}

/** Guards the divide in a scale step; the game clamps the same way. */
function safeRatio(now: number, prev: number): number {
  const a = Math.abs(now) < 0.01 ? (now < 0 ? -0.01 : 0.01) : now;
  const b = Math.abs(prev) < 0.01 ? (prev < 0 ? -0.01 : 0.01) : prev;
  return a / b;
}

/** How many passes stepCommands makes before the two follows. */
const COMMAND_PASSES = 4;

/** One plain move's share of a step: see TriggerRuntime.stepCommands. */
interface PendingMove {
  x: number;
  y: number;
  done: boolean;
}

/**
 * The pass a command steps in: scales, then rotates and aims, then dynamic
 * moves, then moves and fades. -1 for the two follows, which step after them
 * all. An aim works out its turn in its pass; the game works out a dynamic
 * one's before the scales and queues it behind the rotates.
 * [gdp processMoveActionsStep :469394-469398; processDynamicObjectActions(1)
 *  :445475-445491 → registerRotationCommand :481259]
 */
function commandPass(c: Command): number {
  switch (c.kind) {
    case "scale":
      return 0;
    case "keyframe":
      return 0;
    case "rotate":
    case "aim":
      return 1;
    case "move":
      return c.dynamic ? 2 : 3;
    case "alpha":
      return 3;
    default:
      return -1;
  }
}

/**
 * fixedAngle for a level without kA41: the solids (breakables among them) and
 * slopes, which the object set keeps as K_SOLID and K_SLOPE. The set leaves out
 * an object with key 121, as the game makes one decoration.
 */
/**
 * GameObject::shouldLockX: the object ids whose x a move leaves alone in a
 * classic level. Speed portals (200-203, 1334), most triggers, and a few
 * others. [gdp GameObject::shouldLockX, gd-ida-decomp.cpp:166512-166640]
 */
export function shouldLockX(id: number): boolean {
  if (id > 1917) {
    if (id > 3021) {
      if (id > 3609) return id === 3640 || id === 3612 || id === 3613 || (id >= 3660 && id <= 3662);
      if (id >= 3602) return true;
      if (id < 3023) return false;
      if (id <= 3024) return true;
      return id >= 3029 && id <= 3031;
    }
    if (id >= 3006) return true;
    if (id > 2068) return id === 2925 || id === 2900 || id === 2901 || id === 2999;
    if (id >= 2067 || id === 2015) return true;
    return id === 1934 || id === 1935 || id === 2062;
  }
  if (id >= 1912 || id === 915) return true;
  if (id >= 916) {
    if (id > 1347) return id === 1812 || id === 1814 || id === 1815 || id === 1616;
    if (id >= 1346 || id === 1049) return true;
    return id === 1006 || id === 1007 || id === 1268 || id === 1334;
  }
  if (id === 105) return true;
  if (id > 105) return id === 744 || (id >= 200 && id <= 203) || (id >= 899 && id <= 901);
  if (id < 22) return false;
  if (id > 34) return id >= 55 && id <= 59;
  return true;
}

function lockedX(objects: readonly LevelObject[]): Uint8Array {
  const out = new Uint8Array(objects.length);
  for (let i = 0; i < objects.length; i++) out[i] = shouldLockX(objects[i].id) ? 1 : 0;
  return out;
}

function fixedAngles(objs: ObjectSet): Uint8Array {
  const out = new Uint8Array(objs.n);
  for (let i = 0; i < objs.n; i++) out[i] = objs.kind[i] === K_SOLID || objs.kind[i] === K_SLOPE ? 1 : 0;
  return out;
}

function ascending(a: number, b: number): number {
  return a - b;
}

/** A new array: `a` (ascending, no repeats) with `add` (ascending, none of them in `a`) merged in. */
function mergeSorted(a: Int32Array, add: readonly number[]): Int32Array {
  const out = new Int32Array(a.length + add.length);
  let i = 0;
  let j = 0;
  let k = 0;
  while (i < a.length && j < add.length) out[k++] = a[i] < add[j] ? a[i++] : add[j++];
  while (i < a.length) out[k++] = a[i++];
  while (j < add.length) out[k++] = add[j++];
  return out;
}
