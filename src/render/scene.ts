// One level on screen: the sheets as textures, the level as a baked draw list,
// and a camera. Everything that decides what a frame looks like is assembled
// here so the debug page stays a page.
//
// A scene can be driven by a simulation or stand on its own. With one attached
// it reads the trigger runtime every frame — the live colour table, the group
// transforms, the camera triggers and the shake — and without one it draws the
// level exactly as its header describes it.

import { GlContext } from "../engine/gl/context";
import { SpriteBatch, INSTANCE_BYTES, SHEET_BACKGROUND, SHEET_GROUND, SHEET_GROUND_DETAIL, SHEET_PLAYER, SHEET_PLAYER_2, UPLOAD_UNIT } from "../engine/gl/spriteBatch";
import { AnimSet, type AnimEntity } from "../assets/anims";
import { IconSet } from "../assets/icons";
import { PlayerRenderer } from "./player";
import { backgroundArtId, groundArtId, middlegroundArtId, type Scenery } from "../assets/scenery";
import { frameSourceSize } from "../assets/atlasTypes";
import {
  BackdropDrift,
  MiddlegroundDrift,
  middlegroundScale,
  GROUND_SHADOW_FRAME,
  MIDDLEGROUND_SPEED,
  SceneryRenderer,
  TRIGGER_GROUND_LINE,
  groundLineFrame,
  groundLineIndex,
  groundLineScale,
  type GroundLine,
  type GroundShadowArt,
} from "./scenery";
import { releaseSource, uploadTexture } from "../engine/gl/texture";
import { AtlasSet } from "../assets/atlas";
import type { ObjectRecord } from "../assets/objectTypes";
import type { GameMode, Level } from "../level/types";
import { STREAK_OFF, STREAK_ON, STREAK_SOFT_OFF, TICK_RATE, type PlayerState, type Sim, type SimWave } from "../physics/types";
import { streakHead, streakStyle, TrailRenderer } from "./trail";
import { MINI_SCALE } from "../physics/constants";
import { drawnSize } from "../physics/sizeTween";
import { affine, lerp, lerpAngle } from "../engine/math";
import { easedValue } from "../triggers/easing";
import { Camera, artMirroredAt, corridorArt, viewPointOf } from "./camera";
import { GRADIENT_SLOT, GradientPainter } from "./gradients";
import { applyHsv, CHANNEL, ColorTable, describeChannel, playerChannelColours, type Rgb } from "./colors";
import { coinNumbers, coinsWithoutSparkle, ownedCoins } from "./coins";
import { DrawList, linkedExitOffset, orbBounces, objectChannels, slotOf, type DrawListStats, type LiveScene } from "./drawList";
import { batchZ, drawLayerRuns, drawParticleRuns, parentMode, type CountedRuns } from "./batchNodes";
import { opacityGroups } from "./colourGroups";
import { CircleWaves, completeEffectOrigin, completeEffectWaves, shownOpacity, spawnEffectWaves, SPIDER_DASH_SLOT, wavesFor, type WaveContext, type WaveScene } from "./circleWaves";
import { ShaderBand, bandUniforms, newBandUniforms, updateMotionBlurSpeed, type BandScene } from "./post";
import {
  objectZLayer,
  effectiveZOrder,
  LAYERS_BEHIND,
  layerOfPart,
  lowDetailShader,
  OBJECT_Z,
  SCENE_PART,
  SCENE_PARTS,
  sceneOrder,
  SHADER_LAYER,
  shaderActive,
  type BandSide,
  type ShaderState,
} from "../triggers/shaderState";
import type { LevelFont } from "./text";
import { ParticleField } from "./particles";
import { frameQuad } from "./frameQuad";
import { EFFECT_FRAMES, type EffectArt } from "./effects";
import { HardStreak, StreakBlend } from "./hardStreak";
import { GhostTrail, type GhostPlayer } from "./ghostTrail";
import { SpiderDashes } from "./spiderDash";
import { SpiderJumpLooks } from "./playerFlash";
import { SwingFires } from "./swingFire";
import { PickupAnims, pickupCopy, type PickupObject } from "./pickupAnims";
import { CheckpointMarkers, type CheckpointMarker } from "./checkpointMarkers";
import { DEATH_SHAKE_SECONDS, DEATH_SHAKE_STRENGTH, DeathEffects, deathShakeOffset } from "./deathEffect";
import { objectFlag, OBJECT_KEY } from "../level/decode";
import type { ParticleDef, BakedQuad, ParticleScene } from "./particles";
import type { TriggerRuntime } from "../triggers/runtime";
import type { TriggerIndex } from "../triggers/spec";
import { PlayerParticles, defFromPlist } from "./playerParticles";
import { CHECKPOINT_BOLT, CHECKPOINT_BOLT_ABOVE, CHECKPOINT_BOLT_LEFT, CHECKPOINT_BOLT_RIGHT, Lightning, SIZE_BOLT, SIZE_BOLT_MINI, SIZE_BOLT_NORMAL, TELEPORT_BOLT, flashColour } from "./lightning";
import { SPEED_BURST_RIGHT, SpeedBursts, speedEffectName } from "./speedBurst";
import { GRAVITY_LINE_FRAME, GravityEffect } from "./gravityEffect";
import { Glitter, glitterEmits } from "./glitter";
import { FIREWORK_EFFECT, Fireworks, fireworkPlace, fireworkWave } from "./fireworks";
import { EXIT_GHOST_MIRROR_SHIFT, ExitGhosts, exitGhostMode } from "./exitGhost";
import { fetchAsset } from "../assets/paths";
import type { ParticleFile } from "../assets/miscTypes";

export interface FrameStats {
  sprites: number;
  drawCalls: number;
  buildMs: number;
  gatherMs: number;
}

/** The death's render texture: pixels per unit (the uhd sheets' density), and the most it may take. */
const DEATH_CAPTURE_PX_PER_UNIT = 4;
const DEATH_CAPTURE_MAX_PX = 256;

/** How fast the shake re-rolls when the trigger asks for no interval. [gdp applyShake :431250] */
const SHAKE_DEFAULT_INTERVAL = 0;
/** How long a mirror portal takes to turn the level over. [gdp toggleFlipped :449158] */
const MIRROR_FLIP_SECONDS = 0.4;
/** PlayerObject::isFlying's four modes. [gdp :144427-144443] */
const FLYING_MODES: ReadonlySet<GameMode> = new Set<GameMode>(["ship", "ufo", "wave", "swing"]);

/** B1's draw layer: the last behind the player, whose top the streak and the objects' own particle systems share. */
const B1_SLOT = LAYERS_BEHIND - 1;

/**
 * The ground line's art, looked up in the sheets. The game clamps the header's
 * index into 1..3 before it uses it, so a level that leaves the key at zero
 * still gets a line — which is most of them.
 */
function groundLineFor(index: number, atlas: AtlasSet): GroundLine | null {
  const clamped = groundLineIndex(index);
  const found = atlas.frame(groundLineFrame(clamped));
  if (!found) return null;
  const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
  return {
    u0: quad.u0,
    v0: quad.v0,
    du: quad.du,
    dv: quad.dv,
    unit: found.atlasIndex,
    height: quad.hh * 2,
    // [gdp GJGroundLayer::updateGroundWidth :382338-382352; 2209 :754549-754556]
    width: quad.hw * 2,
    stretch: clamped >= 2,
    rotated: quad.rotated,
    scaleY: groundLineScale(clamped),
  };
}

/** The ground's edge shadow art, looked up in the sheets. [gdp GJGroundLayer::init :382138-382147] */
function groundShadowFor(atlas: AtlasSet): GroundShadowArt | null {
  const found = atlas.frame(GROUND_SHADOW_FRAME);
  if (!found) return null;
  const quad = frameQuad(found.atlas, found.frame, atlas.pxPerUnit);
  const src = frameSourceSize(found.frame);
  return {
    u0: quad.u0,
    v0: quad.v0,
    du: quad.du,
    dv: quad.dv,
    unit: found.atlasIndex,
    rotated: quad.rotated,
    cx: quad.cx,
    cy: quad.cy,
    hw: quad.hw,
    hh: quad.hh,
    width: src.w / atlas.pxPerUnit,
    height: src.h / atlas.pxPerUnit,
  };
}

/**
 * Whether an object has a sprite on its detail colour — the colour sprite
 * (+748) its getColor reads — once the record's swap flag is applied, as the
 * draw list applies it.
 */
function colourSpriteSlot(record: ObjectRecord): boolean {
  return (record.ch ?? []).some((c) => slotOf(record, c.ct) === "D");
}

const VIEW_SIZE: [number, number] = [1, 1];

export class Scene {
  readonly camera = new Camera();
  private batch: SpriteBatch | null = null;
  private textures: (WebGLTexture | null)[] = [];
  private list: DrawList | null = null;
  private scenery: SceneryRenderer | null = null;
  private sceneryFile: Scenery | null = null;
  private band: ShaderBand | null = null;
  readonly player = new PlayerRenderer();
  private icons: IconSet | null = null;
  private anims: AnimSet | null = null;
  private font: LevelFont | null = null;
  private fontTexture: WebGLTexture | null = null;
  private effects: EffectArt | null = null;
  private effectsTexture: WebGLTexture | null = null;
  /** The wave's band, one per player. */
  readonly bands = [new HardStreak(), new HardStreak()] as const;
  /** The streak, one per player (trail.ts). */
  readonly trails = [new TrailRenderer(), new TrailRenderer()] as const;
  /** Which of the seven streaks the player wears. The icon kit has no streak tab yet, so it is the first. */
  streakId = 1;
  /** Each streak's colour, and the blend, as the last tick left them. */
  private readonly trailColours: [Rgb, Rgb] = [DEFAULT_ICON_2, DEFAULT_ICON_1];
  private streakAdditive = true;
  /** The Ghost Trail's copies of both players. */
  readonly ghosts = new GhostTrail();
  /** The gusts the spider leaves when it jumps (spiderDash.ts). */
  private readonly spiderDashes = new SpiderDashes();
  /** The copies a destroyed pickup leaves where it was (pickupAnims.ts). */
  private readonly pickups = new PickupAnims();
  /** The sim tick whose collect and break events were last looked at. */
  private destroyTick = -1;
  /**
   * Whether the level already owned the coin with this number (coins.ts
   * coinNumbers). Asked as the level loads (setLevel), which fixes the coin's
   * own look for the stay: owned, it is drawn dull and has no sparkle. Asked
   * again each time a coin is taken, for the copy it leaves. None known, none
   * owned. [gdp GJBaseGameLayer::hasUniqueCoin :420798-420863;
   *  EnhancedGameObject::updateUserCoin :181643-181646;
   *  playDestroyObjectAnim :622605]
   */
  coinOwned: ((coin: number) => boolean) | null = null;
  /** The level's coins the player had when it loaded, by object index (coins.ts). */
  private ownedCoinSet: Set<number> = new Set();
  /** Each coin's number (+1600), by object index (coins.ts coinNumbers). */
  private coinNumberOf: Map<number, number> = new Map();
  /** The white flash and the spider's pop a spider jump gives the player (playerFlash.ts). */
  private readonly spiderLooks = new SpiderJumpLooks();
  /** The swing's thrusters, one set per player (swingFire.ts). */
  private readonly swingFires = new SwingFires();
  /** The default death effect's explosion, shatter and icon fade (deathEffect.ts). */
  private readonly deaths = new DeathEffects();
  /**
   * The layer's one shake from the death on, which the scene carries itself
   * because the sim, and with it the Shake trigger's countdown, stops at the
   * death: destroyPlayer's own shake, or in practice a Shake trigger still
   * running. Seconds left (as the layer counts them, before this frame's
   * step), strength and re-roll interval; null before a death.
   */
  private deathShake: { remaining: number; strength: number; interval: number } | null = null;
  /** The render texture the death's pieces are cut from, and its framebuffer. */
  private deathTexture: WebGLTexture | null = null;
  private deathFbo: WebGLFramebuffer | null = null;
  /** The death effect's runs this frame, drawn among the batches; null for none. */
  private frameDeaths: CountedRuns | null = null;
  /**
   * The run's checkpoints, whose markers stand in the level: the game's own
   * list, read every frame, so a checkpoint taken away takes its marker
   * with it. [gdp PlayLayer::storeCheckpoint :93930-93932; removeCheckpoint
   *  :93854-93857]
   */
  checkpointMarkers: readonly CheckpointMarker[] = [];
  private readonly markers = new CheckpointMarkers();
  private frameMarkers: CountedRuns | null = null;
  /** The level's sheets, which the spider's gust is drawn from. */
  private sheetAtlas: AtlasSet | null = null;
  /** The bands' blend, made when the level's first tick sees the player's colours. */
  private streakBlend: StreakBlend | null = null;
  /**
   * Seconds since the player died or finished, while the simulation stands
   * still: the band's fade and the Ghost Trail's run on it, as the game's
   * actions go on running under the death. A pause holds it.
   */
  private afterlife = 0;
  readonly playerParticles = new PlayerParticles();
  /** The ghosts of players a dual has left behind (exitGhost.ts). */
  readonly exitGhosts = new ExitGhosts();
  /**
   * Player 2's own set: the game gives each player its systems, and a dual's
   * second player has them from the moment it is made until the dual ends.
   * [gdp GJBaseGameLayer::removePlayer2 :420913-420922 (removeAllParticles);
   *  :420890-420891 (addAllParticles for player 2)]
   */
  readonly playerParticles2 = new PlayerParticles();
  /** The squares that fill the screen while a player flies (glitter.ts). */
  readonly glitter = new Glitter();
  /** How many of them this frame draws. */
  private frameGlitter = 0;
  /** The player's own effects, which the settings screen can turn off. */
  particlesEnabled = true;
  /** Enable Orb Guide (gv 0130); off by default. */
  orbGuide = false;
  /** Orbs bounce when taken unless Disable Orb Scale (gv 0140) is on. */
  orbScale = true;
  /** Trigger orbs bounce when taken unless Disable Trigger Orb Scale (gv 0141) is on. */
  triggerOrbScale = true;
  /** Portal mode icons show unless Disable Portal Guide (gv 0129) is on. */
  portalGuide = true;
  /** The shader triggers' screen effects, which the settings screen can turn off. */
  effectsEnabled = true;
  /** The mod menu's look switches; none of them changes what the player hits. */
  readonly mods = {
    hidePlayer: false,
    noShake: false,
    noWaveTrail: false,
    noTrail: false,
    alwaysTrail: false,
    noDeathEffect: false,
    sameDualColour: false,
    /** Turns a second the icon's colours go round the colour wheel; 0 is off. */
    rainbow: 0,
  };
  /** The circles alive in the level (circleWaves.ts). */
  private readonly waves = new CircleWaves();
  /** The bolts alive in the level and their flash (lightning.ts). */
  private readonly lightning = new Lightning();
  /** The streaks a speed change throws across the screen (speedBurst.ts). */
  private readonly speedBursts = new SpeedBursts();
  /**
   * Performance Mode (performanceModeOn), set by the game every frame and
   * before setLevel. It is the game's own box, GameManager +669 (saved as
   * "performanceMode"), which leaves out the gravity effect, the spider dash's
   * extras, the teleport bolts, the built-in particle systems and the glitter;
   * the port's mode also draws a plain sky, fewer screen effects
   * (lowDetailShader) and, from the next setLevel, no high-detail decoration
   * and less glow. All of it is how things look: nothing the player plays
   * against moves or goes.
   */
  lowDetail = false;
  /** The lines a gravity change sweeps across the screen (gravityEffect.ts). */
  readonly gravityEffect = new GravityEffect();
  /**
   * Off with Disable Gravity Effect (gv 0072), which the level reads once as
   * it loads (+12032). [gdp PlayLayer::setupHasCompleted :106428-106429;
   *  playGravityEffect :94067]
   */
  gravityEffectEnabled = true;
  /** The level the gravity effect's sprites were made for. */
  private gravityLevel: unknown = null;
  /** A finished level's fireworks (fireworks.ts). */
  readonly fireworks = new Fireworks();
  /**
   * Whether a mirror portal has the level's art turned over (+10924 at -1):
   * set when the flip has run all its way, cleared when it has run all the
   * way back, and left as it is in between. What stands in the object layer
   * with its text kept readable — the attempt count — goes by it.
   * [gdp GJBaseGameLayer::updateCamera :450594-450608 -> PlayLayer::flipArt
   *  :86786-86796]
   */
  private artMirrored = false;
  /** Whether this finish has already made its level-complete circles. */
  private completeWavesMade = false;
  /**
   * The corner of the view (+852) and the zoom (+328) the last tick's step
   * ran under, before the tick's follow moved the camera on: where the game
   * puts a circle it adds to its own layer (WaveContext.toScreen).
   */
  private readonly stepView = { x: 0, y: 0, zoom: 1 };
  /** Skeletal entities this level's objects need, loaded before the bake. */
  private readonly entities = new Map<string, AnimEntity>();
  private iconTextures = new Map<number, WebGLTexture | null>();
  /** Icon page uploads still loading, so a page is only ever uploaded once. */
  private readonly iconUploads = new Map<number, Promise<void>>();
  /**
   * Pages whose image would not load, which are not asked for again frame
   * after frame. Forgotten when a level is entered or left (releaseLevelArt):
   * a page is decoded afresh each time it is brought back, so one bad try
   * must not leave that mode's player undrawn for as long as the tab lives.
   */
  private readonly failedPages = new Set<number>();
  private boundPages: number[] = [];
  /** The pages the players last needed, and the modes that answer was for. */
  private wantedPages: readonly number[] = [];
  private lastMode2: GameMode | null = null;
  private particles: ParticleField | null = null;
  private sim: Sim | null = null;
  private lastMode: GameMode | null = null;
  private colors: ColorTable | null = null;
  private live: LiveScene | null = null;
  /** The music pulse (audio/pulse.ts) this frame draws with; 0.5 when nothing sets it. */
  pulse = 0.5;
  private level: Level | null = null;
  private background = { r: 0.1, g: 0.11, b: 0.16 };
  private shakeX = 0;
  private shakeY = 0;
  private shakeAt = 0;
  private shakeSeed = 0x2545f491;
  private lastDelta = 0;
  /** Wall clock, for a scene with no simulation to take the time from. */
  private wallClock = 0;
  /** The player's pose at the end of the previous tick, for interpolation. */
  private readonly prevPose = { x: 0, y: 0, rotation: 0, has: false };
  private readonly pose = { x: 0, y: 0, rotation: 0 };
  /**
   * A mirror portal's flip of the level (+864): 0 as placed, 1 mirrored,
   * tweened between over 0.4 s, Ease In Out at 1.2. `prev`/`now` are the last
   * two ticks' values, for the frame to interpolate. [gdp
   * GJBaseGameLayer::toggleFlipped :449092-449158 (tweenValue slot 7)]
   */
  private readonly flip = { from: 0, to: 0, elapsed: MIRROR_FLIP_SECONDS, prev: 0, now: 0, has: false };
  /** Each player's streakResets as last seen, or -1 before the first look. */
  private readonly streakResetsSeen: [number, number] = [-1, -1];
  /** The flip this frame, applied to the object layer and the players. */
  private frameFlip = 0;
  readonly stats: FrameStats = { sprites: 0, drawCalls: 0, buildMs: 0, gatherMs: 0 };

  constructor(readonly gl: GlContext) {}

  /** Uploads every sheet once. Safe to call again after a context loss. */
  async loadSheets(atlas: AtlasSet): Promise<void> {
    const gl = this.gl.gl;
    this.batch ??= new SpriteBatch(gl);
    // Only the sheets that have a unit: the ones before the scenery's
    // (SHEET_BACKGROUND). A list can go on past them — the hd one does, with
    // the death effect's nineteen sheets, which nothing here draws from — and
    // one uploaded past them would be 16 MB that setLevel's scenery then
    // takes the unit of, or that no unit ever shows.
    const count = sheetCount(atlas.atlases.length);
    // Decoded for the upload alone (AtlasSet.bitmap), uploaded as each
    // arrives, then let go: a sheet is tens of megabytes decoded, so at most
    // SHEET_DECODES are held at once rather than all of them. Each lands in its
    // own slot whatever order they finish in.
    this.textures = await decodeSheets(count, (i) => atlas.bitmap(i), (source) => {
      const texture = uploadTexture(gl, source);
      releaseSource(source);
      return texture;
    });
    this.batch.bindSheets(this.textures);
    // Again after a context loss: the scenery's textures went with it.
    this.scenery?.forgetTextures();
    this.scenery ??= new SceneryRenderer(gl);
    this.band ??= new ShaderBand(this.gl);
    void this.band.load();
  }

  /**
   * The player's icons and the two skeletal animations. Separate from the
   * sheets because the icon pages are bound per mode rather than for good:
   * there are 23 of them and only two units to hold them.
   */
  async loadPlayer(): Promise<void> {
    const icons = await IconSet.load();
    const anims = await AnimSet.load();
    this.icons = icons;
    this.anims = anims;
    await this.player.load(icons, anims);
  }

  /**
   * Puts one icon page on the GPU, once. A second request while the first is
   * still loading shares it, so a page is never uploaded twice.
   */
  private uploadPage(page: number): Promise<void> {
    const icons = this.icons;
    if (!icons || this.iconTextures.has(page) || this.failedPages.has(page)) return Promise.resolve();
    let pending = this.iconUploads.get(page);
    if (!pending) {
      // Decoded for this upload alone, off the main thread (IconSet.bitmap),
      // and let go after it: nothing else holds a page decoded, and an image
      // decoded where the upload asks for it stops the frame it lands on.
      pending = icons
        .bitmap(page)
        .then((source) => {
          try {
            this.iconTextures.set(page, uploadTexture(this.gl.gl, source));
          } finally {
            releaseSource(source);
          }
        })
        // A page that will not load leaves that mode's player undrawn, which
        // is all there is to do without the image; it must not also throw from
        // a draw call that did not wait for it.
        .catch((e: unknown) => {
          this.failedPages.add(page);
          console.warn(`Icon page ${page} could not be loaded`, e);
        })
        .finally(() => this.iconUploads.delete(page));
      this.iconUploads.set(page, pending);
    }
    return pending;
  }

  /**
   * Binds up to two icon pages to the two units kept for them — immediately,
   * and only if every one of them is already on the GPU. When one is not,
   * this starts its upload and binds nothing, rather than binding a page that
   * is missing and leaving whatever was there before in its place.
   *
   * Immediate matters because the old version awaited the upload before it
   * bound, so two requests could finish in the wrong order and leave the older
   * one's pages bound — a player drawing against a page it does not have,
   * which draws nothing at all.
   */
  private bindUploaded(pages: readonly number[]): boolean {
    const wanted = pages.length > 2 ? pages.slice(0, 2) : pages;
    if (samePages(wanted, this.boundPages)) return true;
    let ready = true;
    for (const page of wanted) {
      if (this.iconTextures.has(page)) continue;
      ready = false;
      void this.uploadPage(page);
    }
    if (!ready || !this.batch) return false;
    const gl = this.gl.gl;
    const units = new Map<number, number>();
    const slots = [SHEET_PLAYER, SHEET_PLAYER_2];
    for (let i = 0; i < wanted.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + slots[i]);
      gl.bindTexture(gl.TEXTURE_2D, this.iconTextures.get(wanted[i]) ?? null);
      units.set(wanted[i], slots[i]);
    }
    this.player.setUnits(units);
    this.iconUnits = units;
    this.boundPages = [...wanted];
    return true;
  }

  /**
   * Binds up to two icon pages, loading them first if they need it, and says
   * which unit each landed on. For the menus and the icon kit, which share the
   * two units with the player; the level puts the player's own pages back on
   * the very next frame it draws, so a menu can no longer leave it without.
   */
  async bindPages(pages: readonly number[]): Promise<ReadonlyMap<number, number>> {
    if (!this.icons || !this.batch) return this.iconUnits;
    const wanted = pages.slice(0, 2);
    this.menuPages = wanted;
    await Promise.all(wanted.map((p) => this.uploadPage(p)));
    this.bindUploaded(wanted);
    return this.iconUnits;
  }

  /** The pages a menu last asked bindPages for, which releaseLevelArt leaves in place. */
  private menuPages: readonly number[] = [];

  /**
   * Lets go of the art a level brought in, for when the level is left: the
   * icon pages its modes needed and the scenery its header and triggers
   * asked for stay on the GPU otherwise, 16 MB a page and a background, for
   * as long as the tab lives — a few hundred megabytes after a handful of
   * levels.
   *
   * What stays is what something may draw before it could be loaded again:
   * the pages on the two units now, the pages a menu last asked for (the
   * main menu's runner, the icon kit's grid), the player's own cube, which
   * nearly every level starts as, and the scenery now shown. A page still
   * loading is not here to let go. The next level loads what it needs again
   * before its first attempt (preloadPlayerPages, setLevel), as it does the
   * first time it is entered.
   */
  releaseLevelArt(): void {
    const gl = this.gl.gl;
    const keep = pagesToKeep(this.iconUnits.keys(), this.menuPages, this.player.pagesFor("cube"));
    for (const [page, texture] of this.iconTextures) {
      if (keep.has(page)) continue;
      gl.deleteTexture(texture);
      this.iconTextures.delete(page);
    }
    // A page that would not load gets another try the next time it is asked
    // for: what went here is loaded again, and a load can fail once.
    this.failedPages.clear();
    // The units hold nothing that went, but the players' pages are asked for
    // again all the same, so the next level's first frame binds its own.
    this.refreshPlayerPages();
    // The scene's own three stay too, should a swap that lost a race have
    // left the scenery showing other art than the units hold.
    this.scenery?.releaseUnshown([this.textures[SHEET_BACKGROUND], this.textures[SHEET_GROUND], this.textures[SHEET_GROUND_DETAIL]]);
  }

  /**
   * Loads every icon page a level can ask for before its first attempt, so the
   * player never blinks out on entering a mode for the first time while that
   * mode's image downloads. Only the modes the level actually uses: each page
   * is a 2048-square texture, and holding all of them would cost 16 MB apiece.
   */
  async preloadPlayerPages(modes: Iterable<GameMode>): Promise<void> {
    const pages = new Set<number>();
    for (const mode of modes) for (const page of this.player.pagesFor(mode)) pages.add(page);
    await Promise.all([...pages].map((p) => this.uploadPage(p)));
  }

  /** Which unit each bound icon page is on right now. */
  iconUnits: ReadonlyMap<number, number> = new Map();

  /**
   * Forgets which pages the player has, so the next frame binds them again —
   * for after the icon kit has changed the choice while the pages the level
   * last asked for are still the ones bound.
   */
  refreshPlayerPages(): void {
    this.forgetPlayerPages();
    this.boundPages = [];
  }

  /** Drops the cached answer to "which pages do the players need". */
  private forgetPlayerPages(): void {
    this.lastMode = null;
    this.lastMode2 = null;
  }

  /**
   * The icon pages both players need, player 1's first. Worked out again only
   * when a mode changes, because the draw path runs every frame and this
   * allocates. Two units hold them, so a dual whose two players need three
   * pages between them — a ship's rider plus a ball, say — loses the third,
   * and player 1 always keeps its own.
   */
  private playerPages(mode1: GameMode, mode2: GameMode | null): readonly number[] {
    if (mode1 === this.lastMode && mode2 === this.lastMode2) return this.wantedPages;
    const pages = this.player.pagesFor(mode1);
    if (mode2 !== null) for (const page of this.player.pagesFor(mode2)) if (!pages.includes(page)) pages.push(page);
    this.lastMode = mode1;
    this.lastMode2 = mode2;
    this.wantedPages = pages;
    return pages;
  }

  /** The skeletal animations, for a menu that wants to pose a robot. */
  get animations(): AnimSet | null {
    return this.anims;
  }

  /** The backgrounds and grounds, loaded once and shared by every level. */
  useScenery(scenery: Scenery): void {
    this.sceneryFile = scenery;
  }

  /**
   * Attaches the simulation whose triggers drive this scene. Passing null goes
   * back to drawing the level as its header describes it.
   */
  useSim(sim: Sim | null): void {
    this.sim = sim;
    // A platformer's ship is the jetpack, whose page the players then need.
    // [gdp PlayerObject::toggleFlyMode :152828-152841]
    this.player.platformer = sim?.platformer === true;
    this.playerParticles.platformer = this.player.platformer;
    this.playerParticles2.platformer = this.player.platformer;
    this.forgetPlayerPages();
    // Forget which pages are bound: a level change rebinds the sheets, and the
    // icon units have to be claimed again after it.
    this.boundPages = [];
    this.particles?.reset();
    this.particleCursor = sim ? sim.triggers.events.length : 0;
    this.list?.reset();
    this.waves.clear();
    this.lightning.clear();
    this.speedBursts.clear();
    this.fireworks.clear();
    this.glitter.clear();
    // The gravity sprites are made once for a level. [gdp :106964-106976]
    const gravityLevel = sim ? sim.level : null;
    if (gravityLevel !== this.gravityLevel) this.gravityEffect.forget();
    else this.gravityEffect.clear();
    this.gravityLevel = gravityLevel;
    this.exitGhosts.clear();
    this.spiderDashes.clear();
    this.spiderLooks.clear();
    this.pickups.clear();
    this.deaths.clear();
    this.deathShake = null;
    this.destroyTick = sim ? sim.tick : -1;
    this.restartSwingFires();
    this.live = sim
      ? {
          colors: sim.triggers.colors,
          triggers: sim.triggers,
          playerDead: () => sim.state.dead,
          playerFlipped: () => sim.state.flipped,
          pulse: () => this.pulse,
          destroyed: (o) => sim.objectDestroyed(o),
          checkpointLit: (o) => sim.checkpointLit(o),
        }
      : null;
    if (sim) this.colors = sim.triggers.colors;
  }

  /**
   * The face a level's text objects draw in, shared with the interface. Has to
   * be set before a level is built: the glyphs are baked into the same sorted
   * array as every other sprite.
   */
  setFont(supplied: { levelFont: LevelFont; texture: WebGLTexture } | null): void {
    this.font = supplied?.levelFont ?? null;
    this.fontTexture = supplied?.texture ?? null;
  }

  /** The packed page the trail and the other loose art come off. */
  setEffects(supplied: { art: EffectArt; texture: WebGLTexture } | null): void {
    this.effects = supplied?.art ?? null;
    this.effectsTexture = supplied?.texture ?? null;
    this.player.setEffects(this.effects);
    void this.loadPlayerParticles();
  }

  /**
   * The player's own four effects. They come out of `particles.json`, which the
   * asset build has been writing all along with nothing reading it, and they
   * are drawn with the flat square on the interface's page.
   */
  private async loadPlayerParticles(): Promise<void> {
    const art = this.effects;
    if (!art || this.playerParticles.ready) return;
    const quad = art.quad(EFFECT_FRAMES.white);
    if (!quad) return;
    // One fetch however many callers ask before it lands. A failed one is
    // forgotten so a later call asks again.
    const file = (this.particleFetch ??= fetchAsset<ParticleFile>("particles.json").catch((e: unknown) => {
      this.particleFetch = null;
      throw e;
    }));
    this.particleFile = await file;
    this.playerParticles.load(this.particleFile, quad);
    this.playerParticles2.load(this.particleFile, quad);
    this.glitter.load(this.particleFile, quad);
    this.addBuiltInParticles();
  }

  /** particles.json, once loaded: the player's effects and the objects' built-in systems come from it. */
  private particleFile: ParticleFile | null = null;
  /** The particles.json fetch, shared by every loadPlayerParticles. */
  private particleFetch: Promise<ParticleFile> | null = null;
  /** The level's object table, for the built-in systems. */
  private levelRender: ((id: number) => ObjectRecord | undefined) | null = null;

  /**
   * The systems the level's objects carry of their own (ParticleField.
   * addBuiltIn), once the level, particles.json and the interface's page,
   * whose square and circle they are drawn with, are all in hand.
   */
  private addBuiltInParticles(): void {
    const field = this.particles;
    const file = this.particleFile;
    const art = this.effects;
    const level = this.level;
    const render = this.levelRender;
    if (!field || !file || !art || !level || !render || field.hasBuiltIn) return;
    field.addBuiltIn(
      level,
      render,
      (name) => {
        const p = file.effects[name];
        return p ? { def: defFromPlist(p), texture: String(p.textureFileName ?? "") } : null;
      },
      (texture) => {
        const q = art.quad(texture.replace(/\.png$/, ""));
        return q ? { u0: q.u0, v0: q.v0, du: q.du, dv: q.dv, sheet: q.unit, rotated: 0 } : null;
      },
      coinsWithoutSparkle(level, this.ownedCoinSet),
    );
  }

  /** Loads the skeletal entities this level places, once each. */
  private async loadEntitiesFor(level: Level, render: (id: number) => ObjectRecord | undefined): Promise<void> {
    const anims = this.anims;
    if (!anims) return;
    const wanted = new Set<string>();
    for (const object of level.objects) {
      const name = render(object.id)?.ent;
      if (name && !this.entities.has(name) && anims.has(name)) wanted.add(name);
    }
    await Promise.all(
      [...wanted].map(async (name) => {
        const entity = await anims.entity(name);
        if (entity) this.entities.set(name, entity);
      }),
    );
  }

  /**
   * Expands a level into sprites. The slow part of changing level, about a frame's worth.
   *
   * `index` is the level's trigger index for a caller with no sim to hand it
   * (the play screen keeps its sim to itself): without one the draw list
   * takes every object as fixed and culls one a trigger moves in from
   * off-screen by where it was placed. A sim's own index wins.
   *
   * What lowDetail is now decides the list's detail (DrawDetail): Performance
   * Mode leaves out the creator's high-detail decoration, most glow and the
   * soft light of the gradient objects that lights no hazard until the next
   * setLevel, since the list is baked here.
   */
  async setLevel(
    level: Level,
    render: (id: number) => ObjectRecord | undefined,
    atlas: AtlasSet,
    sim?: Sim | null,
    index?: TriggerIndex,
  ): Promise<DrawListStats> {
    const started = performance.now();
    this.level = level;
    this.pickups.forgetLevel();
    this.effectSystems.clear();
    this.useSim(sim ?? null);
    // A new level builds its players afresh, and their bands' blend with them.
    this.streakBlend = null;
    // A new level makes its background afresh, at the screen's foot.
    this.backgroundDrift.reset();
    this.middlegroundDrift.reset();
    this.colors ??= ColorTable.resolve(level.header);
    const idx = sim?.triggers.index ?? index;
    // The beasts have to be in hand before the bake: their limbs are baked into
    // the same sorted array as everything else, so they cannot arrive later
    // without rebuilding it.
    await this.loadEntitiesFor(level, render);
    // Which coins the player already has is asked once, as the level loads.
    // [gdp EnhancedGameObject::updateUserCoin :181643-181646;
    //  PlayLayer::createObjectsFromSetupFinished :102143-102156]
    this.ownedCoinSet = ownedCoins(level, this.coinOwned);
    this.coinNumberOf = coinNumbers(level);
    this.list = DrawList.build(
      level,
      render,
      atlas,
      this.colors,
      idx?.movingGroups,
      this.entities,
      this.font,
      {
        orb: this.orbGuide,
        portal: this.portalGuide,
      },
      idx?.carriedObjects,
      this.ownedCoinSet,
      { highDetail: !this.lowDetail, glow: !this.lowDetail, softGlow: !this.lowDetail },
    );
    this.player.setAtlas(atlas);
    this.sheetAtlas = atlas;
    // Custom Particles carry their own definition in the level string, so the
    // emitters come out of the level rather than out of the asset build.
    this.particles = new ParticleField(
      level,
      atlas,
      (o) => objectZLayer(o, render(o.id)?.zl),
      (o) => effectiveZOrder(o.zOrder, render(o.id)?.zo),
    );
    this.levelRender = render;
    this.addBuiltInParticles();
    if (this.particles.missingFrames > 0) {
      console.warn(`${this.particles.missingFrames} particle emitter(s) had no frame`);
    }
    const bg = this.colors.get(CHANNEL.BG);
    this.background = { r: bg.r / 255, g: bg.g / 255, b: bg.b / 255 };
    this.stats.buildMs = performance.now() - started;
    if (this.scenery && this.sceneryFile) {
      this.scenery.setLine(groundLineFor(level.header.groundLine, atlas));
      this.scenery.setShadow(groundShadowFor(atlas));
      this.scenery.shadows.reset();
      this.sceneryHeaderLine = level.header.groundLine;
      this.sceneryLine = level.header.groundLine;
      // kA25 picks the middleground; it shares the scratch unit, so nothing
      // may assume its binding survives a frame and each pass rebinds it.
      const mg = Number(level.header.raw.kA25 ?? 0);
      // Before the uploads, which is when a background is measured.
      this.scenery.wantMean = this.lowDetail;
      await this.scenery.setMiddleground(this.sceneryFile, mg, UPLOAD_UNIT);
      const extra = await this.scenery.setLevel(this.sceneryFile, level.header);
      for (let i = 0; i < extra.length; i++) if (extra[i] !== undefined) this.textures[i] = extra[i];
      this.batch?.bindSheets(this.textures);
      this.sceneryBackground = backgroundArtId(level.header.background);
      this.sceneryGround = groundArtId(level.header.ground);
      this.sceneryMiddleground = middlegroundArtId(mg);
      this.sceneryBgGen++;
      this.sceneryGndGen++;
      this.sceneryMgGen++;
    }
    return this.list.stats;
  }

  /**
   * Change Background / Ground / Middleground (3029–3031): swap the scenery
   * textures when the trigger runtime's recorded indices move. Two ids that
   * show the same art (0 and 1; 59 and anything over it for a background, 22
   * for a ground) are no change, as the game loads nothing then.
   *
   * A ground a trigger loads while the level runs is made with the thin
   * first line, whatever the header's; one a restart or a checkpoint puts
   * back is made with the header's, and a ground that is already the one
   * shown keeps the line it has. The trigger runtime says which it was
   * (visual.groundSwapped).
   * [gdp GJBaseGameLayer::swapBackground :418822-418847 → GameManager::
   *  loadBackgroundAsync :111662-111675 → asyncBGLoaded :418802-418806;
   *  swapGround :418154-418170 → loadGroundAsync :112046-112057 →
   *  asyncGLoaded :418864-418868 (createGroundLayer(id, 0));
   *  syncBGTextures :430711-430726 (the header's line, +336)]
   */
  private syncSceneryArt(): void {
    const v = this.live?.triggers.visual;
    const scenery = this.scenery;
    const file = this.sceneryFile;
    if (!v || !scenery || !file) return;
    const background = backgroundArtId(v.background);
    if (background !== this.sceneryBackground) {
      const want = background;
      this.sceneryBackground = want;
      const gen = ++this.sceneryBgGen;
      void scenery.setBackground(file, want).then((tex) => {
        if (gen !== this.sceneryBgGen) return;
        this.textures[SHEET_BACKGROUND] = tex;
        this.batch?.bindSheets(this.textures);
      });
    }
    const ground = groundArtId(v.ground);
    if (ground !== this.sceneryGround) {
      const want = ground;
      this.sceneryGround = want;
      const gen = ++this.sceneryGndGen;
      this.sceneryLine = v.groundSwapped ? TRIGGER_GROUND_LINE : this.sceneryHeaderLine;
      void scenery.setGround(file, want).then(({ base, detail }) => {
        if (gen !== this.sceneryGndGen) return;
        this.textures[SHEET_GROUND] = base;
        this.textures[SHEET_GROUND_DETAIL] = detail;
        this.batch?.bindSheets(this.textures);
        if (this.sheetAtlas) scenery.setLine(groundLineFor(this.sceneryLine, this.sheetAtlas));
      });
    } else if (v.groundSwapped && this.sceneryLine !== TRIGGER_GROUND_LINE) {
      // A trigger put this ground back after a restart took it away, all
      // within one frame: it is the trigger's ground, with its line.
      this.sceneryLine = TRIGGER_GROUND_LINE;
      if (this.sheetAtlas) scenery.setLine(groundLineFor(TRIGGER_GROUND_LINE, this.sheetAtlas));
    }
    // Past the third is the third, so 3 and 4 are one and nothing reloads.
    // [gdp GJBaseGameLayer::createMiddleground :418223-418236]
    const middleground = middlegroundArtId(v.middleground);
    if (middleground !== this.sceneryMiddleground) {
      const want = middleground;
      this.sceneryMiddleground = want;
      // A middleground changed in play is a new layer: its place across and
      // its remembered scale start again.
      // [gdp GJBaseGameLayer::createMiddleground from :430732/:430735;
      //  GJMGLayer::create :383068-383074]
      this.middlegroundDrift.reset();
      const gen = ++this.sceneryMgGen;
      void scenery.setMiddleground(file, want, UPLOAD_UNIT).then(() => {
        if (gen !== this.sceneryMgGen) return;
      });
    }
  }

  /**
   * One simulation tick's worth of camera and player bookkeeping.
   *
   * Called from the fixed-step tick rather than from the frame, so the camera
   * follows at a rate that does not depend on the refresh rate, and so the
   * previous pose is there for the frame to interpolate from.
   */
  tick(sim: Sim): void {
    this.prevPose.x = this.pose.x;
    this.prevPose.y = this.pose.y;
    this.prevPose.rotation = this.pose.rotation;
    const p = sim.state;
    this.pose.x = p.x;
    this.pose.y = p.y;
    this.pose.rotation = p.rotation;
    if (!this.prevPose.has) {
      this.prevPose.x = p.x;
      this.prevPose.y = p.y;
      this.prevPose.rotation = p.rotation;
      this.prevPose.has = true;
    }
    this.stepFlip(p.mirrored, p.flipping === false);
    // The camera triggers' tweens have been stepped in the sim's tick; the
    // follow needs this tick's zoom for the gameplay offset and the padding.
    this.camera.applyTriggers(sim.triggers.camera);
    const before = this.camera.centre();
    this.stepView.x = before.x - this.camera.unitsWide / 2;
    this.stepView.y = before.y - this.camera.unitsHigh / 2;
    this.stepView.zoom = this.camera.zoom;
    this.camera.follow(p);
    this.stepPlayer2(sim.state2);
    // The background and the middleground move by the camera's step, on the
    // screen. [gdp updateCameraBGArt :431053-431165]
    const after = this.camera.centre();
    this.cameraStep[0] = after.x - before.x;
    this.cameraStep[1] = after.y - before.y;
    const zoom = this.camera.zoom;
    const scenery = this.scenery;
    if (scenery) {
      const speeds = sim.triggers.camera;
      this.backgroundDrift.step(after.x - before.x, after.y - before.y, zoom, speeds.bgSpeedX, speeds.bgSpeedY, scenery.backgroundWidth(this.camera));
      // A middleground whose scale changed keeps the middle of the screen
      // where it was. [gdp updateCameraBGArt :431129-431133 (inside the
      //  'if (+2536)' block); GJMGLayer::scaleGround :383203-383223]
      if (scenery.middlegroundWidth(zoom) > 0) this.middlegroundDrift.rescale(middlegroundScale(zoom), this.camera.unitsWide * zoom);
      this.middlegroundDrift.step(after.x - before.x, 0, zoom, speeds.mgSpeedX, 0, scenery.middlegroundWidth(zoom));
    }
    this.trackStreaks(sim);
    // The swing's thrusters go on, swap and go out with the tick that did it.
    this.swingFires.of(1).step(p, sim.tick / TICK_RATE);
    if (sim.state2) this.swingFires.of(2).step(sim.state2, sim.tick / TICK_RATE);
    else this.swingFires.of(2).clear();
    // The orbs this tick's step fired bounce, unless the options say not.
    // [gdp EffectGameObject::playTriggerEffect :308610-308619 (3643, game
    //  variables 0141 and 0140)]
    if (sim.ringHits.length > 0 && this.list) {
      for (const o of sim.ringHits) {
        const id = sim.level.objects[o]?.id ?? 0;
        if (orbBounces(id, this.orbScale, this.triggerOrbScale)) this.list.orbHit(o, this.pulse);
      }
    }
    // The circles this tick's step made.
    if (sim.waves.length > 0) {
      const ctx = this.waveContext(sim);
      for (const w of sim.waves) {
        if (w.cause === "death") this.playerDied(sim, w, ctx);
        if (this.mods.noDeathEffect && w.cause === "death") continue;
        for (const made of wavesFor(w, ctx)) this.waves.add(made);
        if (w.cause === "exitDual") this.addExitGhost(w, ctx);
        if (w.cause === "spiderDash") this.spiderLooks.add(w.player, sim.tick / TICK_RATE);
        if (w.cause === "spiderDash" && ctx.playerShown(w.player) && !this.mods.hidePlayer) {
          const jump = { x: w.x, y: w.y, x2: w.x2, y2: w.y2, reversed: w.variant === "reversed", lowDetail: false };
          this.spiderDashes.add(jump, sim.tick / TICK_RATE, ctx.playerColour(w.player, SPIDER_DASH_SLOT), this.sheetAtlas);
        }
      }
    }
    if (sim.screenEffects.length > 0) this.playScreenEffects(sim);
    this.spawnCompleteWaves(sim);
    this.spawnDestroyEffects(sim);
    this.spawnTriggerParticles(sim);
    this.syncSceneryArt();
  }

  /**
   * The game layer's own effects this tick's step made (SimScreenEffect).
   *
   * A speed change's streaks, unless Low Detail Mode is on.
   * [gdp GJBaseGameLayer::playSpeedParticle :431548-431610]
   *
   * A teleport's bolt in the player's colour 1 (+2122), with the flash; a
   * checkpoint's from above the screen, somewhere from 50 left of it to 100
   * right, in the checkpoint's colour, with none. Low Detail Mode leaves
   * the bolt out and keeps the flash.
   * [gdp GJBaseGameLayer::lightningFlash :433247-433306; teleportPlayer
   *  :462430-462447; checkpointActivated :433324-433361 (+856 the view's
   *  bottom, the object layer's scale)]
   */
  private playScreenEffects(sim: Sim): void {
    // The window's height in the game's units.
    const SCREEN_UNITS_HIGH = 320;
    let ctx: WaveContext | null = null;
    for (const e of sim.screenEffects) {
      if (e.kind === "gravity") {
        // Not with Disable Gravity Effect, nor in Low Detail Mode (+669).
        // [gdp PlayLayer::playGravityEffect :94067-94071]
        if (this.gravityEffectEnabled && !this.lowDetail) this.gravityEffect.play(e.flipped === true, e.turned === true);
        continue;
      }
      if (e.kind === "speed") {
        // A particle system, so the particles setting turns it off too.
        if (this.lowDetail || !this.particlesEnabled) continue;
        const sys = this.effectSystem(speedEffectName(e.speed));
        if (sys) this.speedBursts.add(sys.def, sys.quad);
        continue;
      }
      ctx ??= this.waveContext(sim);
      const seed = Math.trunc(this.nextRandom() * 0x7fffffff);
      if (e.kind === "bolt") {
        if (!this.lowDetail) this.lightning.add({ x: e.x, y: e.y, x2: e.x2, y2: e.y2, colour: ctx.playerColour(e.player, 1), ...TELEPORT_BOLT, seed });
        // A displacement was given, so the flash does not blink. [:433293-433297]
        this.lightning.flash(false);
      } else {
        // A size portal's comes down the same way, green or pink, and its
        // flash blinks; Low Detail Mode leaves only the flash.
        // [gdp lightningFlash (3 arguments) :433394-433403;
        //  PlayerObject::togglePlayerScale :150483-150494]
        const size = e.kind === "sizeBolt";
        if (size) this.lightning.flash(true);
        if (this.lowDetail) continue;
        const view = this.stepView;
        const x = e.x - CHECKPOINT_BOLT_LEFT + this.nextRandom() * (CHECKPOINT_BOLT_LEFT + CHECKPOINT_BOLT_RIGHT);
        const y = view.y + (SCREEN_UNITS_HIGH + CHECKPOINT_BOLT_ABOVE) / view.zoom;
        if (size) this.lightning.add({ x, y, x2: e.x2, y2: e.y2, colour: e.mini ? SIZE_BOLT_MINI : SIZE_BOLT_NORMAL, ...SIZE_BOLT, seed });
        else this.lightning.add({ x, y, x2: e.x2, y2: e.y2, colour: ctx.objectColour(e.object), ...CHECKPOINT_BOLT, seed });
      }
    }
  }

  /**
   * A player died (SimWave "death", made for the player that died only; a
   * dual's other player vanishes with its ring). destroyPlayer's shake —
   * not in practice, and not with the mod's No Shake — and
   * playDeathEffect's default case past its circle: the icon's fade, the
   * explosion and the shatter (deathEffect.ts). Nothing of it for a hidden
   * player, nor with the mod's No Death Effect. The explosion and the
   * pieces' trails are particles, which the particles setting turns off;
   * the game's own Low Detail Mode does not touch any of it.
   * [gdp PlayLayer::destroyPlayer :93159-93164; PlayerObject::
   *  playerDestroyed :149956-149962 (+1483 → setOpacity(0), no effect);
   *  playDeathEffect :685500-685592]
   */
  private playerDied(sim: Sim, w: SimWave, ctx: WaveContext): void {
    // shakeCamera overwrites the layer's one shake, so a Shake trigger still
    // running ends here; in practice it is skipped and the trigger's shake
    // goes on, now rolled to corners too (+10976 is set either way).
    // [gdp GJBaseGameLayer::shakeCamera :430753-430774; destroyPlayer
    //  :93171-93177]
    const v = this.live?.triggers.visual;
    if (!sim.practiceMode) {
      this.deathShake = { remaining: DEATH_SHAKE_SECONDS, strength: DEATH_SHAKE_STRENGTH, interval: 0 };
    } else if (v && v.shakeRemaining > 0 && v.shakeStrength > 0) {
      const interval = v.shakeInterval > SHAKE_DEFAULT_INTERVAL ? v.shakeInterval : 0;
      this.deathShake = { remaining: v.shakeRemaining, strength: v.shakeStrength, interval };
    } else {
      this.deathShake = { remaining: 0, strength: 0, interval: 0 };
    }
    this.deaths.clear();
    if (this.mods.noDeathEffect || this.mods.hidePlayer || !ctx.playerShown(w.player)) return;
    const p = w.player === 2 ? sim.state2 : sim.state;
    if (!p) return;
    const particles = this.particlesEnabled;
    this.deaths.start({
      which: w.player,
      x: w.x,
      y: w.y,
      size: w.size,
      // The colour the icon wears, as its fade and its pieces are drawn:
      // the mod's rainbow and Same Dual Colour included.
      colour: this.deathColour(w.player),
      xVelocity: sim.platformer ? p.xVel : p.xSpeed,
      born: sim.tick / TICK_RATE,
      explosion: particles ? this.effectSystem("explodeEffect") : null,
      fire: particles ? this.effectSystem("fireballEffect") : null,
      // gv 0153, the icon kit's Explode toggle, is not offered: off, as on
      // a fresh save, so the player always shatters.
      shatter: true,
    });
  }

  /**
   * The level-complete circles, once, when the run finishes and its End
   * trigger (if any) did not set key 460. [gdp PlayLayer::levelComplete
   *  :92891-92904 → showCompleteEffect; EndTrigger key 460]
   */
  private spawnCompleteWaves(sim: Sim): void {
    if (!sim.state.finished || this.completeWavesMade) return;
    if (sim.end && !sim.end.effects) return;
    this.completeWavesMade = true;
    const ctx = this.waveContext(sim);
    // showCompleteText's own circles and its ten fireworks are not for
    // practice. [gdp PlayLayer::showCompleteText :88660, :88708-88727]
    const text = !sim.practiceMode;
    if (text) this.fireworks.schedule();
    // getEndPosition: an End trigger's point, else the end portal where it
    // stands; the players' own discs stay on the players.
    // [gdp PlayLayer::getEndPosition :88489-88507]
    const end = completeEffectOrigin(sim.end, sim.endPortal, sim.state);
    const endX = end.x;
    const endY = end.y;
    const players: { which: 1 | 2; x: number; y: number }[] = [{ which: 1, x: sim.state.x, y: sim.state.y }];
    if (sim.state2) players.push({ which: 2, x: sim.state2.x, y: sim.state2.y });
    for (const made of completeEffectWaves(endX, endY, players, ctx, text)) this.waves.add(made);
  }

  /**
   * PlayLayer::spawnFirework: a disc in player 1's second colour and the
   * sparks in its first, at one point of the screen. The sparks are a
   * particle system, which the particles setting turns off.
   * [gdp PlayLayer::spawnFirework :87191-87270]
   */
  private spawnFirework(sim: Sim): void {
    const ctx = this.waveContext(sim);
    const place = fireworkPlace(this.waveScreenWide, this.waveScreenHigh);
    this.waves.add(fireworkWave(place, ctx.playerColour(1, 2)));
    if (!this.particlesEnabled) return;
    const sys = this.effectSystem(FIREWORK_EFFECT);
    if (sys) this.fireworks.addSparks(sys.def, sys.quad, place.x, place.y, ctx.playerColour(1, 1));
  }

  /** How many of the trigger events the Spawn Particle pass has seen. */
  private particleCursor = 0;
  private readonly spawnM = new Float64Array(9);

  /**
   * The systems this tick's Spawn Particle triggers made. The place is the
   * key 71 group's object (else the trigger's own), moved by keys 547/548
   * and a random share of 549/550; the turn keys 552/553, plus that object's
   * own with key 551; the scale keys 554/555, a 0 counting as 1. Each Custom
   * Particles object in the particle group is spawned where it sits relative
   * to its group's main object, turned and scaled about the place with it,
   * or at the place itself when the group has no main object.
   *
   * The variances use an unseeded signed uniform, as the game does: it calls
   * C `rand()` with the cocos `(r+r)*4.6566e-10 - 1` form, not the attempt's
   * `GameToolbox::fast_rand`. [gdp GJBaseGameLayer::spawnParticleTrigger
   *  :431433-431494, then :431315-431416]
   */
  private spawnTriggerParticles(sim: Sim): void {
    const events = sim.triggers.events;
    if (this.particleCursor > events.length) this.particleCursor = events.length;
    if (this.particleCursor === events.length) return;
    // Between steps nothing objectTransform reads changes, so a batch lets
    // the objects sharing a list of groups compose it once.
    const trig = sim.triggers;
    if (trig.transformBatchOpen) {
      this.spawnTriggerEvents(sim);
      return;
    }
    trig.beginTransformBatch();
    try {
      this.spawnTriggerEvents(sim);
    } finally {
      trig.endTransformBatch();
    }
  }

  private spawnTriggerEvents(sim: Sim): void {
    const events = sim.triggers.events;
    const field = this.particles;
    const level = this.level;
    for (; this.particleCursor < events.length; this.particleCursor++) {
      const e = events[this.particleCursor];
      if (e.kind !== "particle" || e.group === undefined || !field || !level || !this.particlesEnabled) continue;
      const trig = sim.triggers;
      const props = level.objects[e.id].props;
      const key = (k: number): number => Number(props[k] ?? 0) || 0;
      const vary = (k: number): number => (Math.random() * 2 - 1) * key(k);
      const m = this.spawnM;
      let angle = key(552) + vary(553);
      const scale = key(554) + vary(555) || 1;
      const anchor = e.anchor !== undefined && e.anchor >= 0 ? e.anchor : e.id;
      const [ax, ay] = trig.objectPosition(anchor);
      if (anchor !== e.id && key(551) !== 0) {
        trig.objectTransform(anchor, m);
        angle += level.objects[anchor].rotation + m[6];
      }
      this.spawnParticleGroup(sim, e.group, ax + key(547) + vary(549), ay + key(548) + vary(550), angle, scale);
    }
  }

  /**
   * Every Custom Particles object in `group`, spawned where it sits relative
   * to the group's main object, turned and scaled about (bx, by) with it, or
   * at (bx, by) itself when the group has no main object.
   * [gdp GJBaseGameLayer::spawnParticleTrigger :431315-431416]
   */
  private spawnParticleGroup(sim: Sim, group: number, bx: number, by: number, angle: number, scale: number): void {
    const field = this.particles;
    const level = this.level;
    if (!field || !level) return;
    const trig = sim.triggers;
    const main = trig.mainObjectOf(group);
    const [mx, my] = main >= 0 ? trig.objectPosition(main) : [0, 0];
    const t = (-angle * Math.PI) / 180;
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    // Between steps nothing objectTransform reads changes (see
    // spawnTriggerParticles), so the members share a batch.
    const opened = !trig.transformBatchOpen;
    if (opened) trig.beginTransformBatch();
    try {
      this.spawnMembers(sim, group, bx, by, angle, scale, main, mx, my, cos, sin);
    } finally {
      if (opened) trig.endTransformBatch();
    }
  }

  private spawnMembers(
    sim: Sim,
    group: number,
    bx: number,
    by: number,
    angle: number,
    scale: number,
    main: number,
    mx: number,
    my: number,
    cos: number,
    sin: number,
  ): void {
    const field = this.particles!;
    const level = this.level!;
    const trig = sim.triggers;
    const m = this.spawnM;
    for (const i of trig.groupMembers(group)) {
      const o = level.objects[i];
      if (o.id !== 2065) continue;
      let x = bx;
      let y = by;
      if (main >= 0) {
        const [ox, oy] = trig.objectPosition(i);
        // rotateCCPoint turns counter-clockwise; −angle undoes a clockwise turn.
        const dx = ox - mx;
        const dy = oy - my;
        x += (dx * cos - dy * sin) * scale;
        y += (dx * sin + dy * cos) * scale;
      }
      const moved = trig.objectTransform(i, m);
      const sx = (o.flipX ? -1 : 1) * o.scaleX * (moved ? m[7] : 1) * scale;
      const sy = (o.flipY ? -1 : 1) * o.scaleY * (moved ? m[8] : 1) * scale;
      field.spawn(o, x, y, o.rotation + (moved ? m[6] : 0) + angle, sx, sy);
    }
  }

  /** The effect files' systems, by name, as spawnEffect wants them; null for one that cannot be drawn. */
  private readonly effectSystems = new Map<string, { def: ParticleDef; quad: BakedQuad } | null>();

  private effectSystem(name: string): { def: ParticleDef; quad: BakedQuad } | null {
    const known = this.effectSystems.get(name);
    if (known !== undefined) return known;
    const file = this.particleFile;
    const art = this.effects;
    if (!file || !art) return null;
    const p = file.effects[name];
    const q = p ? art.quad(String(p.textureFileName ?? "").replace(/\.png$/, "")) : null;
    const made = p && q ? { def: defFromPlist(p), quad: { u0: q.u0, v0: q.v0, du: q.du, dv: q.dv, sheet: q.unit, rotated: 0 } } : null;
    this.effectSystems.set(name, made);
    return made;
  }

  /**
   * What this tick's pickups and broken blocks leave as GJBaseGameLayer::
   * destroyObject takes them away: the copy that hops off (pickupAnims.ts)
   * and the particles. The circles are the simulation's (SimWave "pickup",
   * "coin"). Each tick's events are looked at once.
   * [gdp GJBaseGameLayer::destroyObject :463125-463146]
   */
  private spawnDestroyEffects(sim: Sim): void {
    if (sim.tick === this.destroyTick) return;
    this.destroyTick = sim.tick;
    const events = sim.events;
    let first = events.length;
    while (first > 0 && events[first - 1].tick === sim.tick) first--;
    for (let k = first; k < events.length; k++) {
      const e = events[k];
      if (e.object === undefined) continue;
      if (e.type === "collect") this.pickupDestroyed(sim, e.object, e.detail);
      else if (e.type === "break") this.blockBroken(sim, e.object);
    }
  }

  /**
   * Whether spawnParticle makes anything: particles on. The game's own Low
   * Detail Mode would stop it too, but the port's Low Detail checkbox is not
   * the game's (game.ts applyLowDetail), so that is never on. [:431523-431525]
   */
  private get spawnsParticles(): boolean {
    return this.particlesEnabled;
  }

  /**
   * A breakable block (143) broken: glassDestroy01, as the effect file has
   * it, where it was. [gdp GameObject::playDestroyObjectAnim :622431-622441]
   */
  private blockBroken(sim: Sim, i: number): void {
    const o = sim.level.objects[i];
    if (!o || o.id !== 143 || !this.spawnsParticles || !this.particles) return;
    const system = this.effectSystem("glassDestroy01");
    if (!system) return;
    const [x, y] = sim.triggers.objectPosition(i);
    this.particles.spawnEffect(o, system.def, system.quad, x, y, 0);
  }

  /**
   * A pickup picked up: its copy, and its particles.
   * [gdp GJBaseGameLayer::destroyObject :463125-463146 → spawnDefaultPickupParticle
   *  :622129-622200 (type 30), playDestroyObjectAnim :622603-622631 (coins)]
   */
  private pickupDestroyed(sim: Sim, i: number, kind: string | undefined): void {
    const level = sim.level;
    const o = level.objects[i];
    const record = o ? this.levelRender?.(o.id) : undefined;
    if (!o || !record || !kind) return;
    const ctx = this.waveContext(sim);
    const colours = this.colors;
    const list = this.list;
    const [x, y] = sim.triggers.objectPosition(i);
    // Its opacity as the last frame drew it (v5), and its colour sprite's.
    // Right after a reset no frame has drawn it yet; the game's object keeps
    // its opacity through the reset, so it counts as fully shown then.
    const fade = list ? (list.lastFade(i) ?? 1) : 1;
    const opacity = ctx.spriteOpacity(i, false) * fade;
    const channels = objectChannels(o, record);
    const hasColourSprite = record.dc !== undefined || colourSpriteSlot(record);
    const colourSprite = hasColourSprite
      ? {
          colour: colours ? applyHsv(colours.get(channels.detail), o.detailHsv) : WHITE_RGB,
          opacity: shownOpacity(colours && channels.detail > 0 ? colours.get(channels.detail).a : 1, opacityGroups(o), (g) => sim.triggers.groupAlphaOf(g)) * fade,
        }
      : null;
    // The object's own getColor (vtable+464 on itself), which is the main
    // sprite's colour; only ringJump reads the colour sprite's, through +748.
    // [playDestroyObjectAnim :622510-622511; spawnDefaultPickupParticle
    //  :622153-622166; PlayerObject::ringJump :159983-159987]
    const mainSlot = slotOf(record, record.ct);
    const mainColour =
      mainSlot === "K"
        ? { r: 0, g: 0, b: 0 }
        : colours
          ? applyHsv(colours.get(mainSlot === "D" ? channels.detail : channels.base), mainSlot === "D" ? o.detailHsv : o.baseHsv)
          : WHITE_RGB;
    const coin = kind === "secretCoin" || kind === "userCoin";
    const hidden = objectFlag(o, OBJECT_KEY.hide);
    const [r1, r2] = coin || o.id === 1614 ? [Math.random() * 2 - 1, Math.random()] : this.pickups.randomsAt(x, y);
    const node = list?.mainNode(i, colours) ?? { z: ctx.objectBatchZ(i), additive: false };
    const atlas = this.sheetAtlas;
    const input: PickupObject = {
      id: o.id,
      kind: kind as PickupObject["kind"],
      x,
      y,
      scaleX: o.scaleX,
      scaleY: o.scaleY,
      frame: record.f ?? null,
      colour: mainColour,
      opacity,
      colourSprite,
      hidden,
      // Asked afresh as the coin is taken, not read from the look it loaded
      // with. [gdp playDestroyObjectAnim :622605, :622668-622682]
      owned: coin && (this.coinOwned?.(this.coinNumberOf.get(i) ?? 0) ?? false),
      // +909: set by commonInteractiveSetup; the keys 1598 and 3601 clear it.
      // [GameObject::customSetup LABEL_1035 :177291; commonInteractiveSetup :171263]
      colourInFront: o.id !== 1598 && o.id !== 3601,
      node,
      r1,
      r2,
      hasFrame: (name) => atlas?.frame(name) !== undefined,
    };
    const copy = pickupCopy(input);
    if (copy) this.pickups.add(copy, sim.tick / TICK_RATE);
    this.pickupParticles(sim, i, input, coin, kind === "userCoin");
  }

  /** The particles destroyObject and playDestroyObjectAnim spawn for a pickup. */
  private pickupParticles(sim: Sim, i: number, p: PickupObject, coin: boolean, user: boolean): void {
    const field = this.particles;
    const o = sim.level.objects[i];
    if (!field || !this.particlesEnabled) return;
    if (coin) {
      // coinPickupEffect, a user coin's in white to grey at the effect's own
      // alphas. [:622603-622631]
      const system = this.effectSystem("coinPickupEffect");
      if (!system) return;
      const d = system.def;
      const colours = user ? { start: [1, 1, 1, d.startColor[3]], end: [0.5, 0.5, 0.5, d.endColor[3]] } : null;
      field.spawnEffect(o, system.def, system.quad, p.x, p.y, 0, colours);
      return;
    }
    // shouldShowPickupEffects: not key 116, not hidden, and something of it
    // drawn. [:622095-622109]
    if (objectFlag(o, OBJECT_KEY.noEffects) || p.hidden) return;
    if (!(p.opacity > 0 || (p.colourSprite !== null && p.colourSprite.opacity !== 0))) return;
    // Key 440: its own particle group, spawned where it was, unturned and at
    // its size. [:463133-463137 (+1504) → spawnParticleTrigger(id, pos, 0, 1)]
    const own = Math.trunc(Number(o.props[440] ?? 0)) || 0;
    if (own > 0) {
      this.spawnParticleGroup(sim, own, p.x, p.y, 0, 1);
      return;
    }
    // spawnDefaultPickupParticle: glassDestroy01 (the small coin's
    // coinPickupEffect, at 0.6 of its size) from its colour at its opacity to
    // its colour clear. [:622129-622200]
    const small = o.id === 1614;
    const system = this.effectSystem(small ? "coinPickupEffect" : "glassDestroy01");
    if (!system) return;
    const c = p.colour;
    const start = [c.r / 255, c.g / 255, c.b / 255, Math.trunc(p.opacity) / 255];
    const end = [c.r / 255, c.g / 255, c.b / 255, 0];
    field.spawnEffect(o, system.def, system.quad, p.x, p.y, 0, { start, end }, small ? 0.6 : 1);
  }

  /**
   * The rings a player makes as it is put back after a reset — any attempt
   * but the level's first, and a practice respawn — around each player there
   * is. [gdp PlayLayer::resetLevel :105947-105951 (+10958, set only by the
   *  load's own reset: setupHasCompleted :106344, resetLevelVariables
   *  :463044); PlayerObject::playSpawnEffect :143028-143070]
   */
  playSpawnEffect(): void {
    const sim = this.sim;
    if (!sim) return;
    const ctx = this.waveContext(sim);
    for (const made of spawnEffectWaves(1, sim.state.x, sim.state.y, ctx)) this.waves.add(made);
    const p2 = sim.state2;
    if (p2) for (const made of spawnEffectWaves(2, p2.x, p2.y, ctx)) this.waves.add(made);
  }

  /**
   * The leaving player's ghost, made with its ring: where the player is on
   * the screen, at its scale times the zoom, in its own two colours.
   * [gdp GJBaseGameLayer::playExitDualEffect :421099-421136]
   */
  private addExitGhost(w: SimWave, ctx: WaveContext): void {
    const mirrored = w.variant === "mirrored";
    const [x, y] = ctx.toScreen(w.x + (mirrored ? EXIT_GHOST_MIRROR_SHIFT : 0), w.y);
    this.exitGhosts.add({
      mode: w.mode ?? "cube",
      x,
      y,
      scale: w.size * this.stepView.zoom,
      rotation: w.rotation ?? 0,
      mirrored,
      colour1: ctx.playerColour(w.player, 1),
      colour2: ctx.playerColour(w.player, 2),
    });
  }

  /**
   * The ghosts, over the game layer's circles (z 100 over the ring's 0), on
   * the screen: the view's centre, zoom and turn are undone for each.
   * [gdp GJBaseGameLayer::playExitDualEffect :421122]
   */
  private drawExitGhosts(): void {
    if (!this.batch || this.exitGhosts.size === 0 || !this.player.ready) return;
    const zoom = this.waveScene.zoom;
    const point = this.ghostPoint;
    this.exitGhosts.each((start, pose) => {
      this.waveScene.screenToLevel(pose.x, pose.y, point);
      const matrix = affine(point[0], point[1], pose.rotation - this.frameTurn, pose.scaleX / zoom, pose.scaleY / zoom);
      const n = this.player.buildSimple(exitGhostMode(start.mode), matrix, start.colour1, start.colour2, pose.alpha);
      if (n > 0) this.batch?.draw(this.player.data, n);
    });
  }

  private readonly ghostPoint: number[] = [0, 0];

  /** What the circles read off the scene when they are made. */
  private waveContext(sim: Sim): WaveContext {
    const colours = this.colors;
    const level = sim.level;
    const render = this.levelRender;
    const visual = sim.triggers.visual;
    const view = this.stepView;
    return {
      // The game's Low Detail Mode (GameManager +669, "performanceMode"),
      // which leaves out most of the circles. The port has no switch for it,
      // so it is off, as the game's is unless the player turns it on.
      // [gdp GameManager +669, saved as "performanceMode" :118927, :119711;
      //  SupportLayer::onLowDetail :372726-372742]
      performanceMode: false,
      playerColour: (which, slot) => {
        // Player 2 wears the pair the other way round. [gdp spawnPlayer2's
        //  colours, gd-ida-decomp.cpp:417963-417976]
        const own: 1 | 2 = which === 1 ? slot : slot === 1 ? 2 : 1;
        return colours ? colours.iconColour(own) : own === 1 ? DEFAULT_ICON_1 : DEFAULT_ICON_2;
      },
      channelColour: (id) => (colours ? colours.get(id) : WHITE_RGB),
      objectColour: (i) => {
        const o = level.objects[i];
        const record = o ? render?.(o.id) : undefined;
        if (!o || !record || !colours) return WHITE_RGB;
        // getColor: the colour sprite's (+748) when the object has one, the
        // object's own otherwise. [PlayerObject::ringJump :159983-159987;
        //  GameObject::spawnDefaultPickupParticle :622192]
        const channels = objectChannels(o, record);
        const slot = colourSpriteSlot(record) ? "D" : slotOf(record, record.ct);
        if (slot === "K") return { r: 0, g: 0, b: 0 };
        return applyHsv(colours.get(slot === "D" ? channels.detail : channels.base), slot === "D" ? o.detailHsv : o.baseHsv);
      },
      objectPosition: (i) => sim.triggers.objectPosition(i),
      objectBatchZ: (i) => {
        const o = level.objects[i];
        return batchZ(objectZLayer(o, render?.(o.id)?.zl), false, parentMode(o.id));
      },
      linkedExitOffset: (i) => linkedExitOffset(level.objects[i]),
      playerShown: (which) => !(which === 1 ? visual.hidden1 : visual.hidden2),
      spriteOpacity: (i, detail) => {
        const o = level.objects[i];
        if (!o) return detail ? -1 : 255;
        const record = render?.(o.id);
        // The colour sprite (+748) is the child the detail colour is on.
        if (detail && !(record && colourSpriteSlot(record))) return -1;
        const channels = record ? objectChannels(o, record) : { base: o.baseColor ?? 0, detail: o.detailColor ?? 0 };
        const channel = detail ? channels.detail : channels.base;
        const alpha = channel > 0 && colours ? colours.get(channel).a : 1;
        return shownOpacity(alpha, opacityGroups(o), (g) => sim.triggers.groupAlphaOf(g));
      },
      toScreen: (x, y) => [(x - view.x) * view.zoom, (y - view.y) * view.zoom],
    };
  }

  /**
   * The wave's bands and the Ghost Trail, a tick on: each band takes the
   * player's position, the Ghost Trail takes a copy when one is due.
   */
  private trackStreaks(sim: Sim): void {
    const seconds = sim.tick / TICK_RATE;
    const visual = sim.triggers.visual;
    const colours = this.colors;
    const icon1 = colours ? colours.iconColour(1) : DEFAULT_ICON_1;
    const icon2 = colours ? colours.iconColour(2) : DEFAULT_ICON_2;
    this.streakBlend ??= new StreakBlend(isBlack(icon1));
    const additive = this.streakBlend.follow(visual.options.streakAdditive);
    this.streakAdditive = additive;
    const view = this.camera.coverBounds(0);
    const players = [sim.state, sim.state2] as const;
    const style = streakStyle(this.streakId);
    for (let i = 0; i < 2; i++) {
      const p = players[i];
      // Player 2 wears the pair the other way round.
      const own = i === 0 ? icon1 : icon2;
      const other = i === 0 ? icon2 : icon1;
      const hidden = i === 0 ? visual.hidden1 : visual.hidden2;
      // The streak takes colour 2, unless it is one of the white ones.
      // [gdp PlayerObject::updateGlowColor :146213-146216 (+1816)]
      this.trailColours[i] = other;
      const trail = this.trails[i];
      if (p) {
        // resetStreak: the ribbon is emptied before it lays again, as when
        // a mirror portal's flip ends — for a flyer, or for a streak that
        // ignores a soft stop. [gdp PlayerObject::levelFlipFinished
        //  :148283-148293; resetStreak :145170-145185]
        const resets = p.streakResets ?? 0;
        const seen = this.streakResetsSeen[i];
        if (seen >= 0 && resets > seen && (FLYING_MODES.has(p.mode) || style.ignoresSoftStop)) trail.reset();
        this.streakResetsSeen[i] = resets;
        const on = p.streak === STREAK_ON || (p.streak === STREAK_SOFT_OFF && style.ignoresSoftStop) || this.mods.alwaysTrail;
        trail.track(streakHead(p, p.mini ? MINI_SCALE : 1, this.player.platformer, drawnSize(p)), seconds, on && !p.dead && !hidden && !this.mods.noTrail, style);
      } else if (!trail.empty) {
        trail.track({ x: 0, y: 0 }, seconds, false, style);
      }
      const band = this.bands[i];
      if (p) {
        band.track(
          // A hard stop — a mirror portal turning the view — takes the band
          // away until the streak is started again, when the flip ends.
          // [gdp PlayerObject::deactivateStreak :147775-147782 (+1896, then
          //  fadeOutStreak2); placeStreakPoint :148167-148175;
          //  levelFlipFinished :148275-148296]
          { x: p.x, y: p.y, laying: p.mode === "wave" && p.streak !== STREAK_OFF && !p.dead && !hidden, reversed: p.reversed, rotated: p.rotated, cut: p.streakCut ?? 0 },
          seconds,
          view,
          p.mini ? MINI_SCALE : 1,
          additive,
          own,
        );
      } else if (!band.empty) {
        band.track({ x: 0, y: 0, laying: false, reversed: false, rotated: false }, seconds, view, 1, additive, own);
      }
      const ghostOn = i === 0 ? visual.ghostTrail : visual.ghostTrail2;
      const ghost: GhostPlayer | null = p && ghostOn
        ? { x: p.x, y: p.y, rotation: p.rotated ? p.rotation - 90 : p.rotation, mode: p.mode, scale: p.mini ? MINI_SCALE : 1, dead: p.dead, icon: own, strong: playerChannelColours(own, other).p1 }
        : null;
      this.ghosts.step(i as 0 | 1, ghostOn, ghost, 1 / TICK_RATE, seconds, this.player);
    }
  }

  /**
   * Forgets the previous pose, so a restart does not slide into place, and
   * what the level's objects carried from frame to frame, as the game's reset
   * starts them afresh.
   */
  resetInterpolation(): void {
    this.prevPose.has = false;
    // A reset puts the flip where the player is at once (toggleFlipped's
    // instant path). [gdp :449105-449110, :449130-449133]
    this.flip.has = false;
    this.afterlife = 0;
    this.completeWavesMade = false;
    // The reset puts the ground's edge shadows back at the screen's edges.
    // [gdp GJBaseGameLayer::resetLevelVariables :463021-463028]
    this.scenery?.shadows.reset();
    for (const band of this.bands) band.reset();
    for (const trail of this.trails) trail.reset();
    this.streakResetsSeen[0] = this.streakResetsSeen[1] = -1;
    this.ghosts.reset();
    this.lightning.clear();
    this.speedBursts.clear();
    this.fireworks.clear();
    // A practice respawn comes here without useSim: the last attempt's exit
    // ghosts and gravity lines go with it, and player 2's step starts over.
    this.exitGhosts.clear();
    this.gravityEffect.clear();
    this.player2Step.has = false;
    this.spiderDashes.clear();
    this.spiderLooks.clear();
    this.pickups.clear();
    this.deaths.clear();
    this.deathShake = null;
    this.destroyTick = this.sim ? this.sim.tick : -1;
    this.restartSwingFires();
    this.playerParticles.reset();
    this.playerParticles2.reset();
    this.list?.reset();
  }

  /**
   * Puts the swing's thrusters back as a reset leaves them: cleared, then lit
   * at once from the restored player, as loading the player's state runs
   * toggleSwingMode and shows the back flame and the burning side straight
   * away. Without this a platformer's start hold, which runs no ticks, drew
   * the swing with no flames. [gdp :153324 (toggleSwingMode on load);
   * toggleSwingMode :152613-152623]
   */
  private restartSwingFires(): void {
    this.swingFires.clear();
    const sim = this.sim;
    if (!sim) return;
    const seconds = sim.tick / TICK_RATE;
    this.swingFires.of(1).step(sim.state, seconds);
    if (sim.state2) this.swingFires.of(2).step(sim.state2, seconds);
  }

  /**
   * One tick of the mirror flip. A new target starts a 0.4 s tween from
   * wherever the flip is now, as tweenValue does from +864; the first tick
   * after a load or reset jumps straight there. So does a view that turned
   * with no flip under way (`instant`): a mirror portal with no effects, or
   * a checkpoint's view, sets the flip outright.
   * [gdp GJBaseGameLayer::toggleFlipped :449106-449129 (a3)]
   */
  private stepFlip(mirrored: boolean, instant = false): void {
    const f = this.flip;
    const target = mirrored ? 1 : 0;
    if (!f.has || (instant && target !== f.to)) {
      f.from = f.to = f.prev = f.now = target;
      f.elapsed = MIRROR_FLIP_SECONDS;
      f.has = true;
      this.artMirrored = target === 1;
      return;
    }
    f.prev = f.now;
    if (target !== f.to) {
      f.from = f.now;
      f.to = target;
      f.elapsed = 0;
    }
    if (f.elapsed < MIRROR_FLIP_SECONDS) {
      f.elapsed = Math.min(MIRROR_FLIP_SECONDS, f.elapsed + 1 / TICK_RATE);
      const t = easedValue(f.elapsed / MIRROR_FLIP_SECONDS, 1, 1.2);
      f.now = f.from + (f.to - f.from) * t;
    } else {
      f.now = f.to;
    }
    // The art is turned over only once the flip is all the way there, and
    // back only once it is all the way back.
    // [gdp GJBaseGameLayer::updateCamera :450594-450608]
    this.artMirrored = artMirroredAt(f.now, this.artMirrored);
  }

  /**
   * Advances everything that moves with wall-clock time rather than with the
   * simulation: the colour fades, the pulses, the screen effects, the shake
   * and, at the next draw, the particles. The camera moves with the
   * simulation's ticks (`tick`).
   *
   * A `dt` of 0 is a frozen frame, which is what a caller passes while the
   * level is paused: nothing moves, nothing is rolled again, and the next
   * draw shows the same picture. The game pauses the whole level layer, so
   * none of these run under its pause menu.
   * [PlayLayer::pauseGame :93439-93477 ends in the layer's own onExit
   *  (vfunc 352, as CCNode::detachChild :789946 calls it), which stops its
   *  scheduler and with it GJBaseGameLayer::update :469606ff — the colours,
   *  the shader and, through updateVisibility, the particles; PlayLayer::
   *  resume :93497ff calls onEnter (344) to start them again]
   */
  update(dt: number): void {
    this.lastDelta = Math.max(0, dt);
    if (dt <= 0) return;
    this.wallClock += dt;
    this.waves.update(dt);
    this.gravityEffect.update(dt);
    // The fireworks whose delay ran out this frame.
    for (let due = this.fireworks.update(dt); due > 0; due--) if (this.sim) this.spawnFirework(this.sim);
    this.list?.stepBounces(dt);
    this.lightning.update(dt);
    this.exitGhosts.update(dt);
    const sim = this.sim;
    if (sim && (sim.state.dead || sim.state.finished)) this.afterlife += dt;
    const live = this.live;
    if (!live) return;
    live.triggers.updateVisuals(dt);
    const v = live.triggers.visual;
    const death = this.deathShake;
    if (death) {
      // From the death on the layer's one shake is the scene's: rolled while
      // the time left at the start of the frame is above 0, counted down
      // after, and to a corner each roll.
      // [gdp GJBaseGameLayer::update :470046-470052, :450788-450789;
      //  applyShake :431250-431295]
      const shaking = death.remaining > 0 && death.strength > 0;
      if (death.remaining > 0) death.remaining -= dt;
      if (shaking) {
        this.shakeAt -= dt;
        if (death.interval <= 0 || this.shakeAt <= 0) {
          this.shakeAt = death.interval;
          const [x, y] = deathShakeOffset(() => this.nextRandom());
          this.shakeX = x * death.strength;
          this.shakeY = y * death.strength;
        }
      } else {
        this.shakeX = 0;
        this.shakeY = 0;
      }
    } else if (v.shakeRemaining > 0 && v.shakeStrength > 0) {
      const interval = v.shakeInterval > SHAKE_DEFAULT_INTERVAL ? v.shakeInterval : 0;
      this.shakeAt -= dt;
      if (interval <= 0 || this.shakeAt <= 0) {
        this.shakeAt = interval;
        // The game's own shake uses libc rand and is not reproducible, so this
        // may use anything; it never feeds back into the simulation.
        // [gdp GJBaseGameLayer::applyShake :431250-431295]
        this.shakeX = (this.nextRandom() * 2 - 1) * v.shakeStrength;
        this.shakeY = (this.nextRandom() * 2 - 1) * v.shakeStrength;
      }
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
  }

  private nextRandom(): number {
    let s = this.shakeSeed;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.shakeSeed = s;
    return ((s >>> 0) % 65536) / 65536;
  }

  draw(alpha = 1): void {
    const { gl } = this;
    if (gl.isLost || !this.batch) return;
    const size = gl.dimensions;
    this.camera.setAspect(size.width, size.height);
    // The background channel is one a colour trigger changes constantly, so the
    // clear colour is read now rather than at load.
    if (this.colors) {
      const flash = this.lightning.flashing;
      if (this.scenery) this.scenery.flash = flash;
      const bg = flash ? flashColour(this.colors.get(CHANNEL.BG), false) : this.colors.get(CHANNEL.BG);
      // Performance Mode's plain sky (drawPart) is this colour alone, shaded
      // by the background art's mean so it stays about as bright as the art.
      // The scenery measures a background as it uploads it while the mode is
      // on; one uploaded before the mode was turned on is measured when first
      // asked for here, and the art is drawn until its mean is in (skyArt).
      if (this.scenery) this.scenery.wantMean = this.lowDetail;
      const mean = this.lowDetail ? this.scenery?.backdropMean : null;
      this.skyArt = !this.lowDetail || this.scenery?.backdropMeanPending === true;
      this.background = mean ? plainSky(bg, mean) : { r: bg.r / 255, g: bg.g / 255, b: bg.b / 255 };
    }
    gl.clear(this.background.r, this.background.g, this.background.b);
    if (!this.list) return;

    // Bound every frame rather than remembered: a menu borrows the two scenery
    // units for its own sky and ground while no level is drawing, and the
    // interface's rule — bind what you use, every time — is the one that has
    // held up. Eleven bind calls a frame is nothing.
    this.batch.bindSheets(this.textures);

    const started = performance.now();
    // A turned view culls to the box its corners reach, as the game grows its
    // cull rect. [gdp GJBaseGameLayer::preUpdateVisibility :452608-452650]
    const view = this.camera.coverBounds(30, alpha);
    // The simulation's clock drives every animation, so a pause holds them and
    // two runs of one macro draw the same frames.
    const seconds = this.sim ? this.sim.tick / TICK_RATE : this.wallClock;
    // The screen effects, when any is on: the band of layers they reach is
    // drawn into a texture of its own and back through the shader, between
    // what lies below it and what lies above. Performance Mode keeps fewer
    // (lowDetailShader), asked once a frame: the band and its composite both
    // read the reduced state through this.split. Settled before the gather,
    // which is told what this frame's band will read of the sprites' alpha.
    const raw = this.effectsEnabled && this.band?.ready ? this.live?.triggers.visual.shader : undefined;
    const st = raw && this.lowDetail ? lowDetailShader(raw) : raw;
    this.split = st && shaderActive(st) ? st : null;
    this.phase = 0;
    this.list.skipBlackAdditive = blackAdditiveIdle(this.split);
    // The cull box is padded; the enter effects measure from the real edge,
    // of the view as it would be unturned. [:452589-452592]
    const data = this.list.visible(view, this.live, seconds, this.camera.bounds(0, alpha));
    this.stats.gatherMs = performance.now() - started;

    this.bindLevelPages();

    // The death's render texture, before the frame's own view is set.
    this.captureDeath(alpha);

    const centre = this.camera.centre(alpha);
    const shake = this.mods.noShake ? 0 : 1;
    this.frameCentreX = centre.x + this.shakeX * shake;
    this.frameCentreY = centre.y + this.shakeY * shake;
    this.frameAlpha = alpha;
    // The whole level turns about the screen's centre, after the zoom, the
    // scroll and the shake; the interface does not. [gdp GJBaseGameLayer::
    // visit :434055-434079 (setRotation on the three game-layer wrappers;
    // the UILayer is a child of its own, :462107-462109)]
    this.frameTurn = this.camera.rotationAt(alpha);
    // The size part-way too: a zoom steps once a tick, like the centre and
    // the turn.
    this.batch.beginFrame(this.frameCentreX, this.frameCentreY, this.camera.unitsWideAt(alpha), this.camera.unitsHighAt(alpha), this.frameTurn);
    this.frameFlip = this.flip.has ? lerp(this.flip.prev, this.flip.now, Math.min(1, alpha)) : 0;

    // Every particle system is stepped once, before anything is drawn: their
    // runs are drawn at different depths below.
    this.stepPlayerParticles(alpha);
    this.stepGlitter(alpha);
    this.frameCustom = this.stepCustomParticles(view, seconds);
    this.frameOverlay = this.frameCustom ? this.particles : null;
    this.buildWaves(view, alpha);
    this.frameData = data;
    this.frameSeconds = seconds;
    this.framePickups = this.pickups.build(seconds + this.afterlife, this.sheetAtlas) > 0 ? this.pickups : null;
    this.frameDeaths = this.deaths.build(seconds + this.afterlife) > 0 ? this.deaths : null;
    this.frameMarkers = this.markers.build(this.checkpointMarkers, this.sheetAtlas, this.camera.bounds(0, alpha)) > 0 ? this.markers : null;
    this.placeGradients(alpha);

    // Back to front, in the game's order (SCENE_PART): the background, the
    // middleground, the object layer, the ground. Inside the object layer the
    // nine batch layers, with the player's own things at their z between B1
    // and T1 — the streak, the dust and dash spray under the player, the
    // Ghost Trail's copies just under it, the landing puffs and exhaust over
    // it — and inside each layer its batches
    // with its particle systems between them by z (batchNodes.ts). The
    // objects' own particle systems sit over the streak, still in B1. The
    // ground covers the whole object layer, which is what hides decoration
    // placed below the floor. With a band, sceneOrder puts what is below it
    // first and what is above it last.
    // [gdp GJBaseGameLayer::createBackground :418114-418117 (z -60),
    //  createMiddleground :418229-418236 (z -39), the object layer
    //  :434837-434838 (z 1), createGroundLayer :418297-418309 (z 40);
    //  the batch z orders :434848-435720; createPlayer :417925-417928]
    try {
      const split = this.split;
      if (split) sceneOrder(split, this.order, this.orderSides);
      for (let i = 0; i < SCENE_PARTS; i++) {
        if (split) this.moveTo(this.orderSides[i] as BandSide);
        this.drawPart(split ? this.order[i] : i);
      }
    } finally {
      // Never left drawing into the band's texture, even by a draw that
      // throws: the interface draws straight after this.
      if (this.phase === 1) this.closeBand();
      this.split = null;
      this.batch.setMirror(0);
    }
    // The game layer's own circles, over the whole level and outside any
    // band: the layers the level is in are its children at z -1, and the
    // circle is added at z 0. [gdp GJBaseGameLayer::init :461958-461960
    //  (+624 at -1); playExitDualEffect :421177]
    const game = this.waves.gameCount;
    if (game > 0) this.batch.draw(this.waves.buffer, game, this.waves.gameStart);
    this.drawGravityEffect();
    this.drawFireworks();
    this.drawExitGhosts();
    this.drawSpeedBursts();
    this.stats.sprites = this.batch.instances;
    this.stats.drawCalls = this.batch.drawCalls;
  }

  /**
   * Whether this frame draws the background's art: always outside
   * Performance Mode, and in it only for the few frames a background's mean
   * is still being measured (SceneryRenderer.backdropMeanPending).
   */
  private skyArt = true;
  /** The layer being split this frame, or null to draw straight to the screen. */
  private split: ShaderState | null = null;
  /** 0 below the band, 1 inside it, 2 above it. */
  private phase = 0;
  /** This frame's draw order and each part's side, from sceneOrder while a band splits the scene. */
  private readonly order = new Uint8Array(SCENE_PARTS);
  private readonly orderSides = new Int8Array(SCENE_PARTS);
  private frameCentreX = 0;
  private frameCentreY = 0;
  private frameAlpha = 1;
  /** The view's turn this frame, in degrees clockwise. */
  private frameTurn = 0;
  /** What the parts draw from this frame: the level's sprites, the particle runs, the clock. */
  private frameData: Float32Array | null = null;
  private frameCustom: Float32Array | null = null;
  /** frameCustom's runs: the particle systems'. */
  private frameOverlay: CountedRuns | null = null;
  /** The circles' object-layer runs this frame, drawn among the batches with the particle systems; null for none. */
  private frameWaves: CountedRuns | null = null;
  /** The pickup copies' runs this frame, each drawn after its batch; null for none. */
  private framePickups: CountedRuns | null = null;
  private frameSeconds = 0;
  /** The player's particle instances, and how many of them go under the player. */
  private frameParticles = 0;
  private frameUnder = 0;
  /** The same for player 2's. */
  private frameParticles2 = 0;
  private frameUnder2 = 0;
  private readonly uniforms = newBandUniforms();
  /** What the band's uniforms read from the scene; built once and refreshed per frame. */
  private readonly bandScene: BandScene = {
    width: 1,
    height: 1,
    zoom: 1,
    angle: 0,
    colourOf: (channel) => (this.colors ? this.colors.get(channel) : { r: 255, g: 255, b: 255, blending: false }),
    targetOnScreen: (target, out) => this.targetOnScreen(target, out),
    targetSpeed: (target, out) => this.targetSpeed(target, out),
    motionSpeed: [0, 0],
  };

  /** How far the view's centre went over the last step. */
  private readonly cameraStep: [number, number] = [0, 0];
  /** Player 2's place after the last step and how far that step took it. */
  private readonly player2Step = { has: false, x: 0, y: 0, dx: 0, dy: 0 };

  private stepPlayer2(p: PlayerState | null | undefined): void {
    const s = this.player2Step;
    if (!p) {
      s.has = false;
      s.dx = s.dy = 0;
      return;
    }
    s.dx = s.has ? p.x - s.x : 0;
    s.dy = s.has ? p.y - s.y : 0;
    s.x = p.x;
    s.y = p.y;
    s.has = true;
  }

  /**
   * How far a shader target moved: player 1 over its last step for -1,
   * player 2 for -2 (player 1 with no dual), the view's centre over its last
   * step for any other id of 0 or less, and a group's main object since the
   * place it last moved from.
   * [gdp GJBaseGameLayer::speedForShaderTarget :424376-424426; a player's
   *  lastPosition is where its step began, PlayerObject::update
   *  :161022-161026; the camera's, updateCameraBGArt :431071-431079]
   */
  private targetSpeed(target: number, out: [number, number]): void {
    out[0] = out[1] = 0;
    if (target === -1 || target === -2) {
      const sim = this.sim;
      if (!sim) return;
      if (target === -2 && sim.state2) {
        out[0] = this.player2Step.dx;
        out[1] = this.player2Step.dy;
      } else if (this.prevPose.has) {
        out[0] = this.pose.x - this.prevPose.x;
        out[1] = this.pose.y - this.prevPose.y;
      }
    } else if (target <= 0) {
      out[0] = this.cameraStep[0];
      out[1] = this.cameraStep[1];
    } else {
      this.live?.triggers.groupStepMove(target, out);
    }
  }

  /** Where the background and the middleground have got to on the screen (BackdropDrift). */
  private readonly backgroundDrift = new BackdropDrift();
  private readonly middlegroundDrift = new MiddlegroundDrift();
  /** Last Change Background / Ground / MG indices applied to the scenery textures. */
  private sceneryBackground = -1;
  private sceneryGround = -1;
  private sceneryMiddleground = -1;
  /** The header's ground line (kA17), which a ground put back by a restart is made with. */
  private sceneryHeaderLine = 0;
  /** The line index the ground shown was made with: the header's, or a trigger's. */
  private sceneryLine = 0;
  /** Per-channel gens so overlapping swaps do not cancel each other. */
  private sceneryBgGen = 0;
  private sceneryGndGen = 0;
  private sceneryMgGen = 0;

  /** The Gradient triggers' layers this frame, placed for the view; drawn by drawPart after their parts. */
  private readonly gradients = new GradientPainter();

  private placeGradients(alpha: number): void {
    const live = this.live;
    const white = this.effects?.quad(EFFECT_FRAMES.white);
    const level = this.level;
    if (!live || !white || !level || !this.colors) {
      this.gradients.layerCount.fill(0);
      return;
    }
    const v = this.camera.bounds(0, alpha);
    // Turn centre must match beginFrame (includes shake), or the inverse
    // rotation for screen-space layers misses the batch's pivot.
    this.gradients.update(
      live.triggers.visual.gradients,
      {
        level,
        triggers: live.triggers,
        colors: this.colors,
        view: v,
        turn: this.frameTurn,
        centre: { x: this.frameCentreX, y: this.frameCentreY },
      },
      white,
    );
  }

  /** The gradients whose layer draws after slot `slot` (GRADIENT_SLOT). */
  private drawGradients(slot: number): void {
    const g = this.gradients;
    if (!this.batch || g.layerCount[slot] === 0) return;
    if (this.effects && this.effectsTexture) {
      const gl2 = this.gl.gl;
      gl2.activeTexture(gl2.TEXTURE0 + this.effects.unit);
      gl2.bindTexture(gl2.TEXTURE_2D, this.effectsTexture);
    }
    this.batch.draw(g.buffer, g.layerCount[slot], g.layerStart[slot]);
  }

  /** One of the scene's parts, by SCENE_PART, from what this frame gathered. */
  private drawPart(part: number): void {
    const batch = this.batch;
    if (!batch) return;
    // A mirror portal turns over the object layer and the players; the sky,
    // the middleground and the ground stay as they are.
    const scenery = part === SCENE_PART.BACKGROUND || part === SCENE_PART.MIDDLEGROUND || part === SCENE_PART.GROUND;
    batch.setMirror(scenery ? 0 : this.frameFlip);
    switch (part) {
      case SCENE_PART.BACKGROUND:
        // Performance Mode leaves the art out: the clear colour (or an opaque
        // band's) is the sky. Its drift still steps, so turning the mode off
        // puts the art where it would have been.
        if (this.skyArt) this.drawBackdrop();
        this.drawGradients(GRADIENT_SLOT.BACKGROUND);
        return;
      case SCENE_PART.MIDDLEGROUND:
        // Left out with the sky in Performance Mode: far silhouettes between
        // a sky that is already plain and the level, which nothing is played
        // against. Its drift steps on as the background's does.
        if (!this.lowDetail) this.drawMiddleground();
        this.drawGradients(GRADIENT_SLOT.MIDDLEGROUND);
        return;
      case SCENE_PART.STREAK:
        // The streak at −3, then what of B1 lies over it: the objects' own
        // particle systems (−2 to 4) and B1's gradients whose node z is still
        // under the player's particles (z order ≤ 0 → ≤ 38). Gradients at
        // z ≥ 39 wait for after PARTICLES_UNDER (B1_OVER_PARTICLES).
        // [GJBaseGameLayer::claimParticle :431656-431700; triggerGradientCommand
        //  :436394-436486 (added to the object layer, the containers' parent,
        //  at maxZOrderForShaderZ plus its z order held to ±5)]
        this.drawBands(this.frameSeconds + this.afterlife);
        drawParticleRuns(this.frameOverlay, B1_SLOT, OBJECT_Z.STREAK, this.drawRun, this.frameWaves, this.framePickups, this.frameDeaths, this.frameMarkers);
        // The glitter, in the object layer at z 0 from the level's start.
        // [gdp PlayLayer::init :107013-107016]
        if (this.frameGlitter > 0) batch.draw(this.glitter.data, this.frameGlitter);
        // The bolts, in the object layer at z 0: over the streak, among
        // B1's particle systems. [gdp lightningFlash :433284-433287]
        this.drawLightning();
        this.drawGradients(GRADIENT_SLOT.BEHIND + B1_SLOT);
        return;
      case SCENE_PART.PARTICLES_UNDER:
        batch.draw(this.playerParticles.data, this.frameUnder);
        batch.draw(this.playerParticles2.data, this.frameUnder2);
        // The spider's gust at 40, just over them.
        this.drawSpiderDashes(this.frameSeconds + this.afterlife);
        // B1 gradients with z order ≥ 1 sit at ≥ 39, over these particles.
        this.drawGradients(GRADIENT_SLOT.B1_OVER_PARTICLES);
        return;
      case SCENE_PART.PLAYER:
        // The Ghost Trail's copies at 58, then the player at 59. No band edge
        // falls between them, so the copies always go with the player.
        this.drawGhosts(this.frameSeconds + this.afterlife);
        this.drawPlayer(this.frameAlpha);
        return;
      case SCENE_PART.PARTICLES_OVER:
        batch.draw(this.playerParticles.data, this.frameParticles - this.frameUnder, this.frameUnder);
        batch.draw(this.playerParticles2.data, this.frameParticles2 - this.frameUnder2, this.frameUnder2);
        this.drawGradients(GRADIENT_SLOT.PLAYER);
        return;
      case SCENE_PART.GROUND:
        this.drawGround();
        this.drawGradients(GRADIENT_SLOT.GROUND);
        return;
      default: {
        const slot = layerOfPart(part);
        this.drawLayer(slot);
        // B1's gradients go over the streak, with its last particle systems.
        if (slot >= 0 && slot !== B1_SLOT) {
          this.drawGradients(slot < LAYERS_BEHIND ? GRADIENT_SLOT.BEHIND + slot : GRADIENT_SLOT.FRONT + slot - LAYERS_BEHIND);
        }
      }
    }
  }

  /**
   * One batch layer: the level's sprites in it batch by batch, with its
   * particle systems between them at their own z (drawLayerRuns). B1's from
   * the streak up wait for the streak (drawPart).
   */
  private drawLayer(slot: number): void {
    const list = this.list;
    if (!this.batch || !list || !this.frameData || slot < 0) return;
    drawLayerRuns(list, this.frameOverlay, slot, this.drawRun, slot === B1_SLOT ? OBJECT_Z.STREAK : undefined, this.frameWaves, this.framePickups, this.frameDeaths, this.frameMarkers);
  }

  /**
   * Draws one run of this frame's sprites (0), particles (1), circles (2),
   * pickup copies (3), death effect (4) or checkpoint markers (5); made once, as it runs nine times
   * a frame.
   */
  private readonly drawRun = (buffer: 0 | 1 | 2 | 3 | 4 | 5, count: number, start: number): void => {
    if (buffer === 4) {
      this.drawDeathRun(count, start);
      return;
    }
    const data =
      buffer === 0 ? this.frameData : buffer === 1 ? this.frameCustom : buffer === 2 ? this.waves.buffer : buffer === 3 ? this.pickups.data : this.markers.data;
    if (data && this.batch) this.batch.draw(data, count, start);
  };

  /**
   * The death effect's run: its pieces sample the render texture on the
   * scratch unit, bound just for this draw and taken off again.
   */
  private drawDeathRun(count: number, start: number): void {
    const batch = this.batch;
    if (!batch) return;
    const gl = this.gl.gl;
    gl.activeTexture(gl.TEXTURE0 + UPLOAD_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.deathTexture);
    batch.draw(this.deaths.data, count, start);
    gl.activeTexture(gl.TEXTURE0 + UPLOAD_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /**
   * Moves the draw on to the side of the band the next part falls on.
   * sceneOrder sorts the parts by side, so the sides only ever go forward —
   * below, in, above; a band nothing falls in is skipped.
   */
  private moveTo(side: BandSide): void {
    const st = this.split;
    if (!st) return;
    const want = side + 1;
    if (want <= this.phase) return;
    if (this.phase === 0 && want === 1) {
      this.openBand(st);
      return;
    }
    if (this.phase === 1) this.closeBand();
    this.phase = want;
  }

  private openBand(st: ShaderState): void {
    const band = this.band;
    const size = this.gl.dimensions;
    // A band that holds the background is opaque; any other starts empty
    // (bandIsPartial, which the gather was told by before this frame's draw).
    const opaque = !bandIsPartial(st);
    const bg = this.background;
    if (!band || !this.batch || !band.begin(size.width, size.height, opaque ? bg.r : 0, opaque ? bg.g : 0, opaque ? bg.b : 0, opaque ? 1 : 0)) {
      // Nothing to draw into: go on drawing the scene as it is.
      this.split = null;
      return;
    }
    this.batch.bandAlpha = !opaque;
    this.phase = 1;
  }

  private closeBand(): void {
    const st = this.split;
    const band = this.band;
    this.phase = 2;
    if (!st || !band || !this.batch) return;
    band.end();
    this.batch.bandAlpha = false;
    const size = this.gl.dimensions;
    const bs = this.bandScene;
    bs.width = size.width;
    bs.height = size.height;
    bs.zoom = this.camera.zoomAt(this.frameAlpha);
    bs.angle = this.frameTurn;
    // Once a drawn frame, and not at all while the level is held.
    // [gdp GJBaseGameLayer::updateShaderLayer :424662-424683]
    if (this.lastDelta > 0) updateMotionBlurSpeed(st, bs, this.lastDelta * 60);
    band.composite(bandUniforms(st, bs, this.uniforms), st.layerMin <= 1);
    this.batch.resume();
    // The composite took the scratch unit, which the second font page may
    // be on.
    this.bindLevelPages();
  }

  /**
   * Where a shader target is on screen with the view unturned, 0..1 from the
   * bottom left: player 1 for -1, player 2 for -2 (player 1 when there is
   * none), a group's main object for a group. The band turns that point about
   * the screen middle by the camera's angle. [GJBaseGameLayer::
   * positionForShaderTarget :424325-424361; updateEffectOffsets rotatePoint
   * :656738-656756]
   */
  private targetOnScreen(target: number, out: [number, number]): boolean {
    const sim = this.sim;
    const triggers = this.live?.triggers;
    let x: number;
    let y: number;
    if (target === -1 || target === -2) {
      if (!sim) return false;
      const p = target === -2 && sim.state2 ? sim.state2 : this.interpolated(sim.state, this.frameAlpha);
      x = p.x;
      y = p.y;
    } else if (target > 0 && triggers) {
      const main = triggers.mainObjectOf(target);
      if (main < 0) return false;
      [x, y] = triggers.objectPosition(main);
    } else {
      return false;
    }
    out[0] = (x - this.frameCentreX) / this.camera.unitsWideAt(this.frameAlpha) + 0.5;
    out[1] = (y - this.frameCentreY) / this.camera.unitsHighAt(this.frameAlpha) + 0.5;
    return true;
  }

  /** What the level's particle systems may hold between them, as the info label counts it. [gdp PlayLayer::updateInfoLabel :102939 (+10744)] */
  get claimedParticles(): number {
    return this.particles?.claimedParticles ?? 0;
  }

  /** The alpha the last frame was drawn at: how far it fell between the last two ticks. */
  get drawnAlpha(): number {
    return this.frameAlpha;
  }

  /**
   * Where a world point is in the frame last drawn, 0..1 from the bottom
   * left: through that frame's centre, shake, turn and size, so whatever is
   * placed there moves exactly with the level.
   *
   * With `inArt`, for what stands in the object layer with its text kept
   * readable, the attempt count: while a mirror portal has the art turned
   * over, the layer carries it across the view's centre — before the view's
   * turn — and the label is turned back over (scaleX -1) so it still reads.
   * It jumps there when the flip ends rather than sliding with it.
   * [gdp PlayLayer::flipArt :86786-86796; GJBaseGameLayer::updateCamera
   *  :450594-450608, :450786-450796]
   */
  viewPoint(x: number, y: number, out: [number, number], inArt = false): void {
    const size = VIEW_SIZE;
    size[0] = this.camera.unitsWideAt(this.frameAlpha);
    size[1] = this.camera.unitsHighAt(this.frameAlpha);
    viewPointOf(x, y, this.frameCentreX, this.frameCentreY, this.frameTurn, size, inArt && this.artMirrored, out);
  }

  /** Whether the level's art is turned over by a mirror portal (viewPoint). */
  get mirroredArt(): boolean {
    return this.artMirrored;
  }

  /**
   * The font page and the interface's packed page, bound here rather than
   * trusted: the interface binds them too but draws after this does, so last
   * frame's binding is all there would be.
   */
  private bindLevelPages(): void {
    const gl2 = this.gl.gl;
    if (this.font && this.fontTexture) {
      gl2.activeTexture(gl2.TEXTURE0 + this.font.unit);
      gl2.bindTexture(gl2.TEXTURE_2D, this.fontTexture);
    }
    if (this.effects && this.effectsTexture) {
      gl2.activeTexture(gl2.TEXTURE0 + this.effects.unit);
      gl2.bindTexture(gl2.TEXTURE_2D, this.effectsTexture);
    }
  }

  /**
   * The sky. Art with no pixel under full alpha (SceneryImage.opaque), at
   * the background channel's full opacity, replaces all it is drawn over, so
   * it goes through the batch's plain program with blending off
   * (SpriteBatch.drawOpaque): the same pixels for a fraction of the sprite
   * shader, over the whole screen. Inside a partial band every draw is still
   * the usual one.
   */
  private drawBackdrop(): void {
    if (!this.scenery || !this.colors || !this.batch) return;
    const n = this.scenery.buildBackground(this.camera, this.colors, this.backgroundDrift, this.frameAlpha);
    if (n > 0 && backdropCovers(this.scenery.backgroundOpaque, this.scenery.backgroundTintAlpha, this.batch.bandAlpha)) this.batch.drawOpaque(this.scenery.data, n);
    else this.batch.draw(this.scenery.data, n);
  }

  /**
   * The middleground, over the sky and under the level. Its two images take
   * turns on one unit, so each is bound immediately before its pass.
   */
  private drawMiddleground(): void {
    if (!this.scenery || !this.colors || !this.batch) return;
    if (this.live?.triggers.visual.options.hideMiddleground) return;
    const gl2 = this.gl.gl;
    for (const pass of this.scenery.middlegroundPasses) {
      const cam = this.live?.triggers.camera;
      const count = this.scenery.buildMiddleground(
        this.camera,
        this.colors,
        pass.detail,
        this.middlegroundDrift,
        cam?.mgOffsetY ?? 0,
        this.frameAlpha,
        cam?.mgSpeedY ?? MIDDLEGROUND_SPEED.y,
      );
      if (count === 0) continue;
      gl2.activeTexture(gl2.TEXTURE0 + UPLOAD_UNIT);
      gl2.bindTexture(gl2.TEXTURE_2D, pass.texture);
      this.batch.draw(this.scenery.data, count);
    }
  }

  /** The ground and, when the mode has one, the ceiling. */
  private drawGround(): void {
    if (!this.scenery || !this.colors || !this.batch) return;
    if (this.live?.triggers.visual.options.hideGround) return;
    // The corridor's ground layers, where they stand on the screen: a flying
    // corridor can sit above the ground, and its layers slide in from the
    // screen's edges and stay centred on it, so the art can lead the band
    // while the camera makes its way to the corridor.
    const sim = this.sim;
    const art = sim ? corridorArt(this.camera, sim.corridorHeight, sim.corridorSlide, this.frameAlpha) : { floor: 0, ceiling: null };
    // The layers' edge shadows, where this frame's view puts them.
    // [gdp GJBaseGameLayer::preUpdateVisibility :452640-452661]
    this.scenery.placeShadows(this.camera, art.floor, this.frameAlpha, this.frameCentreX);
    const n = this.scenery.buildGround(this.camera, this.colors, art.floor, this.frameAlpha);
    this.batch.draw(this.scenery.data, n);
    // The corridor's ceiling, when it is on the screen. Drawn with the ground
    // and for the same reason: it is what hides everything above the play
    // area, and the option that hides one hides both.
    const ceiling = art.ceiling ?? Number.POSITIVE_INFINITY;
    const c = this.scenery.buildCeiling(this.camera, this.colors, ceiling, this.frameAlpha);
    if (c > 0) this.batch.draw(this.scenery.data, c);
  }

  /**
   * Bakes the circles. The object layer's are drawn among its batches by z,
   * between the particle systems' runs (frameWaves); the game layer's over
   * the whole level once it is drawn. The circles are drawn on the flat white
   * square, whose page the effects art binds; without it they are not
   * drawn. A ring's line is so many pixels of the target wide, whatever the
   * zoom.
   */
  private buildWaves(view: { x0: number; y0: number; x1: number; y1: number }, alpha: number): void {
    this.frameWaves = null;
    const white = this.effects?.quad(EFFECT_FRAMES.white);
    // The screen's measure first: a dual's ghost is placed by it too, with
    // or without a circle alive.
    const scene = this.waveScene;
    scene.view = view;
    const wide = this.camera.unitsWideAt(alpha);
    scene.unitsPerPixel = wide / Math.max(1, this.gl.dimensions.width);
    scene.zoom = this.camera.zoomAt(alpha);
    this.waveScreenWide = wide * scene.zoom;
    this.waveScreenHigh = this.camera.unitsHighAt(alpha) * scene.zoom;
    this.waveAlpha = alpha;
    if (!white || !this.sim || this.waves.size === 0) {
      this.waves.clearBuild();
      return;
    }
    this.waves.build(white, scene);
    if (this.waves.runs > 0) this.frameWaves = this.waves;
  }

  /** The frame alpha the circles that follow a player are placed at. */
  private waveAlpha = 1;
  /** The screen's size in the game layer's units this frame. */
  private waveScreenWide = 1;
  private waveScreenHigh = 1;
  /** Where an object is, for the circles; one pair, refilled per call. */
  private readonly wavePoint: [number, number] = [0, 0];
  /** Where the circles' followed things are this frame; one object, refilled per frame. */
  private readonly waveScene: WaveScene = {
    objectPosition: (i) => {
      const p = this.wavePoint;
      if (this.sim) this.sim.triggers.objectPositionTo(i, p);
      else p[0] = p[1] = 0;
      return p;
    },
    playerPosition: (which) => {
      const sim = this.sim;
      if (!sim) return null;
      return which === 1 ? this.interpolated(sim.state, this.waveAlpha) : sim.state2;
    },
    // The batch draws d = R(world − centre) × zoom about the screen's centre
    // (spriteBatch's vertex shader, R the turn clockwise), the shake in the
    // centre; this is that undone.
    screenToLevel: (sx, sy, out) => {
      const zoom = this.waveScene.zoom;
      const dx = (sx - this.waveScreenWide / 2) / zoom;
      const dy = (sy - this.waveScreenHigh / 2) / zoom;
      const r = (this.frameTurn * Math.PI) / 180;
      const c = Math.cos(r);
      const sn = Math.sin(r);
      out[0] = this.frameCentreX + dx * c - dy * sn;
      out[1] = this.frameCentreY + dx * sn + dy * c;
    },
    zoom: 1,
    unitsPerPixel: 1,
    view: { x0: 0, y0: 0, x1: 0, y1: 0 },
  };

  /**
   * The level's own particle systems, stepped and baked in z order: the
   * buffer, whose runs `particles.runZ`, `runStart` and `runCount` give, or
   * null for a level with none.
   */
  private stepCustomParticles(view: { x0: number; y0: number; x1: number; y1: number }, seconds: number): Float32Array | null {
    const field = this.particles;
    if (!field) return null;
    const triggers = this.live?.triggers;
    const scene = this.particleScene;
    scene.levelTime = seconds;
    scene.colors = this.colors;
    // What this frame's gather showed each object at, so its own system
    // starts and stops with it.
    scene.objectFade = this.list ? this.particleFade : undefined;
    scene.groupAlphaOf = triggers ? this.particleGroupAlpha : undefined;
    // [gdp GJBaseGameLayer::createParticle :458879-458880]
    scene.lowDetail = this.lowDetail;
    // Nothing the field reads changes while it updates, so each list of
    // groups is composed once for all its objects (beginTransformBatch).
    if (!triggers || triggers.transformBatchOpen) return field.update(this.lastDelta, view, scene).data;
    triggers.beginTransformBatch();
    try {
      return field.update(this.lastDelta, view, scene).data;
    } finally {
      triggers.endTransformBatch();
    }
  }

  /**
   * What the level's systems ask of the live level, one object for every
   * frame: the closures read the live triggers when called, and
   * stepCustomParticles refreshes the rest.
   */
  private readonly particleScene: ParticleScene = {
    levelTime: 0,
    colors: null,
    animationsOf: (i) => this.live?.triggers.animationsOf(i) ?? 0,
    objectTransform: (i, out) => this.live?.triggers.objectTransform(i, out) ?? false,
    mayHaveMoved: (i) => this.live?.triggers.mayHaveMoved(i) ?? false,
    motionGen: () => this.particleMotionGen(),
    objectDisabled: (i) => {
      const triggers = this.live?.triggers;
      return triggers ? triggers.hasToggles && triggers.objectDisabled(i) : false;
    },
  };
  private readonly particleFade = (i: number): number => this.list?.objectFade(i) ?? 1;
  private readonly particleGroupAlpha = (g: number): number => this.live?.triggers.groupAlphaOf(g) ?? 1;
  /** The triggers and their motionGen particleMotionGen last saw, and the number it gave for them. */
  private motionTriggers: TriggerRuntime | null = null;
  private motionTriggersGen = 0;
  private motionGenSeen = 0;

  /**
   * The live triggers' motionGen, as a number of the scene's own that also
   * changes when the triggers are replaced: a new attempt's start from
   * nothing may reach the old one's count with other objects marked.
   */
  private particleMotionGen(): number {
    const triggers = this.live?.triggers ?? null;
    const gen = triggers ? triggers.motionGen : 0;
    if (triggers !== this.motionTriggers || gen !== this.motionTriggersGen) {
      this.motionTriggers = triggers;
      this.motionTriggersGen = gen;
      this.motionGenSeen++;
    }
    return this.motionGenSeen;
  }

  /**
   * The wave's bands, at the streak's z (−3), drawn under the player so it is
   * never hidden by its own trail; player 1's first, as it was built first.
   * Each wears its player's colour 1 as chosen, set when the player is built,
   * so a colour trigger on P1 changes neither. The game's "Switch Wave Trail
   * Color" option (0096) gives the band the strengthened colour 2 instead;
   * the port has no such option. [gdp PlayerObject::setupStreak
   *  :160808-160811 (z -3); updateGlowColor :146213-146224 (the band's
   *  colour read off the icon :146100-146105); 0096 at :162175-162176]
   */
  private drawBands(seconds: number): void {
    const art = this.effects;
    const sim = this.sim;
    if (!art || !this.batch || !sim || this.mods.hidePlayer) return;
    this.drawTrails(art, sim, seconds);
    if (this.mods.noWaveTrail) return;
    const quad = art.quad(EFFECT_FRAMES.white);
    if (!quad) return;
    const heads = [this.interpolated(sim.state, this.frameAlpha), sim.state2] as const;
    for (let i = 0; i < 2; i++) {
      const band = this.bands[i];
      if (band.empty) continue;
      const head = heads[i];
      const n = band.build(quad, seconds, this.pulse, head ? { x: head.x, y: head.y } : undefined);
      if (n > 0) this.batch.draw(band.data, n);
    }
  }

  /**
   * The streaks, under the bands. The width is the streak's stroke times the
   * player's size, and 0.8 of that in the wave.
   * [gdp PlayerObject::toggleDartMode :153086-153092 (setStroke)]
   */
  private drawTrails(art: EffectArt, sim: Sim, seconds: number): void {
    if (!this.batch) return;
    const style = streakStyle(this.streakId);
    const quad = art.quad(style.frame);
    if (!quad) return;
    const players = [sim.state, sim.state2] as const;
    for (let i = 0; i < 2; i++) {
      const trail = this.trails[i];
      if (trail.empty) continue;
      const p = players[i];
      const width = style.stroke * (p?.mini ? MINI_SCALE : 1) * (p?.mode === "wave" ? 0.8 : 1);
      const colour = style.white ? WHITE : this.trailColours[i];
      const n = trail.build(quad, colour, seconds, this.streakAdditive, width, style.fade);
      if (n > 0) this.batch.draw(trail.data, n);
    }
  }

  /**
   * The lightning bolts, additive lines in the object layer at z 0.
   * [gdp GJBaseGameLayer::lightningFlash :433269-433287; cocos2d::
   *  CCLightning::draw :34158-34207]
   */
  private drawLightning(): void {
    const white = this.effects?.quad(EFFECT_FRAMES.white);
    if (!this.batch || !white || this.lightning.size === 0) return;
    const n = this.lightning.build(white, this.waveScene.unitsPerPixel);
    if (n > 0) this.batch.draw(this.lightning.buffer, n);
  }

  /**
   * The speed streaks, on the game layer itself at z 100: over the level
   * and its own circles, standing on the screen whatever the camera does.
   * Its node sits 10 past the screen's right edge, half way up.
   * [gdp GJBaseGameLayer::playSpeedParticle :431590-431606]
   */
  private drawSpeedBursts(): void {
    if (!this.batch || this.speedBursts.size === 0) return;
    const at = this.wavePoint;
    this.waveScene.screenToLevel(this.waveScreenWide + SPEED_BURST_RIGHT, this.waveScreenHigh / 2, at);
    const n = this.speedBursts.build(this.lastDelta, at[0], at[1], 1 / this.waveScene.zoom, -this.frameTurn);
    if (n > 0) this.batch.draw(this.speedBursts.data, n);
  }

  /**
   * The gravity lines, the play layer's own children at z 0: on the screen
   * over the whole level, whatever the camera does.
   * [gdp PlayLayer::playGravityEffect :94121]
   */
  private drawGravityEffect(): void {
    if (!this.batch || this.gravityEffect.size === 0) return;
    const quad = this.effects?.quad(GRAVITY_LINE_FRAME);
    if (!quad) return;
    const n = this.gravityEffect.build(quad, this.waveScreenWide, this.waveScreenHigh, this.waveScene.screenToLevel);
    if (n > 0) this.batch.draw(this.gravityEffect.data, n);
  }

  /**
   * The fireworks' sparks, on the play layer at z 13: over its circles,
   * standing on the screen. [gdp PlayLayer::spawnFirework :87258-87260]
   */
  private drawFireworks(): void {
    if (!this.batch || this.fireworks.size === 0) return;
    const n = this.fireworks.build(this.lastDelta, this.waveScene.screenToLevel, 1 / this.waveScene.zoom, -this.frameTurn);
    if (n > 0) this.batch.draw(this.fireworks.data, n);
  }

  private drawSpiderDashes(seconds: number): void {
    if (!this.batch || this.spiderDashes.size === 0) return;
    const n = this.spiderDashes.build(seconds, this.sheetAtlas);
    if (n > 0) this.batch.draw(this.spiderDashes.data, n);
  }

  /**
   * The Ghost Trail's copies. Each goes into the object layer one under the
   * player's own z of 59 — z 58, over B1 with its particle systems and
   * gradients, the particles under the player and the dash sprite, and just
   * under the player (OBJECT_Z). [GhostTrailEffect::trailSnapshot
   *  :59230-59233, :59276-59281 (the PlayerObject's z − 1);
   *  GJBaseGameLayer::createPlayer :417928-417931 (z 59)]
   */
  private drawGhosts(seconds: number): void {
    if (!this.batch || !this.player.ready) return;
    const n = this.ghosts.build(seconds, this.player);
    if (n > 0) this.batch.draw(this.ghosts.data, n);
  }

  /**
   * The level's glitter, stepped and baked at the middle of the view: it
   * emits while a player has been put in a flying mode, BG Effect Off has
   * not hidden it and Low Detail Mode is off.
   * [gdp PlayLayer::updateEffectPositions :91821-91835; toggleGlitter
   *  :87773-87788; toggleBGEffectVisibility :92292-92303]
   */
  private stepGlitter(alpha: number): void {
    this.frameGlitter = 0;
    const sim = this.sim;
    if (!sim || !this.glitter.ready) return;
    const visual = this.live?.triggers.visual;
    const colours = this.colors;
    const c1 = colours ? colours.iconColour(1) : DEFAULT_ICON_1;
    const c2 = colours ? colours.iconColour(2) : DEFAULT_ICON_2;
    const centre = this.camera.centre(alpha);
    const zoom = this.camera.zoomAt(alpha);
    this.frameGlitter = this.glitter.frame({
      dt: this.lastDelta,
      x: centre.x,
      y: centre.y,
      screenWide: this.camera.unitsWideAt(alpha) * zoom,
      screenHigh: this.camera.unitsHighAt(alpha) * zoom,
      emitting: this.particlesEnabled && glitterEmits(!!visual?.glitter, !!visual?.bgEffectHidden, this.lowDetail),
      colour: playerChannelColours(c1, c2).p1,
    });
  }

  /**
   * The dust, the landing puff, the exhaust and the dash spray of each
   * player, stepped and baked: `frameParticles` instances for player 1,
   * `frameUnder` of them drawn under the players and the rest over them, and
   * the same for player 2.
   *
   * Hiding a player clears its own particles and stops them until it shows
   * again, and the end of a dual takes player 2's away at once. Player 2 is
   * fed as it stands, not part-way between ticks: the scene draws it so.
   * [gdp PlayerObject::toggleVisibility :148249-148255 (resetAllParticles
   *  :142181-142198), per player from the layer :429686-429698;
   *  removeAllParticles :141897-141916]
   */
  private stepPlayerParticles(alpha: number): void {
    this.frameParticles = 0;
    this.frameUnder = 0;
    this.frameParticles2 = 0;
    this.frameUnder2 = 0;
    const sim = this.sim;
    if (!sim || !this.playerParticles.ready) return;
    const second = sim.state2;
    if (!second) this.playerParticles2.frame(null, false, 0);
    const visual = this.live?.triggers.visual;
    // One flag per player. [gdp PlayerObject::toggleVisibility :148214-148219]
    const hide1 = this.mods.hidePlayer || !!visual?.hidden1;
    const hide2 = this.mods.hidePlayer || !!visual?.hidden2;
    // BG Effect Off is the glitter's alone (stepGlitter): the game's
    // toggleBGEffectVisibility touches no system of the player's.
    // [gdp PlayLayer::toggleBGEffectVisibility :92292-92303]
    const off = !this.particlesEnabled;
    const colours = this.colors;
    const c1 = colours ? colours.iconColour(1) : DEFAULT_ICON_1;
    const c2 = colours ? colours.iconColour(2) : DEFAULT_ICON_2;
    if (hide1 || !off) {
      const strong = playerChannelColours(c1, c2);
      this.playerParticles.tint(strong.p1, strong.p2);
      const state = this.interpolated(sim.state, alpha);
      this.frameParticles = this.playerParticles.frame(state, hide1, this.lastDelta, this.swingFires.of(1).burning);
      this.frameUnder = Math.min(this.frameParticles, this.playerParticles.underCount);
    }
    if (second && (hide2 || !off)) {
      // Player 2 wears the pair the other way round, as its icon does.
      const strong = this.mods.sameDualColour ? playerChannelColours(c1, c2) : playerChannelColours(c2, c1);
      this.playerParticles2.tint(strong.p1, strong.p2);
      this.frameParticles2 = this.playerParticles2.frame(second, hide2, this.lastDelta, this.swingFires.of(2).burning);
      this.frameUnder2 = Math.min(this.frameParticles2, this.playerParticles2.underCount);
    }
  }

  /**
   * The player, at its own z among the object layer's children: over B1 and
   * its streak, under T1 to T4, and under the ground, which the game draws
   * over the whole object layer. [gdp GJBaseGameLayer::createPlayer
   * :417925-417928 (z 59); createGroundLayer :418297-418309]
   */
  private drawPlayer(alpha: number): void {
    const sim = this.sim;
    if (!sim || !this.batch || !this.player.ready) return;
    if (this.mods.hidePlayer) return;
    const state = this.interpolated(sim.state, alpha);
    const second = sim.state2;
    // Every frame, not only when the mode changes. The menus and the icon kit
    // bind their own pages into the same two units, and a level that only
    // looked on a mode change never took them back: the main menu's running
    // cube, still alive under the level, kept swapping in a random icon's page
    // and the player drew nothing for seconds at a time. When the right pages
    // are already bound this returns at once.
    // A dual's ghost, once its player is gone, takes that player's place.
    this.bindUploaded(this.playerPages(state.mode, second ? second.mode : this.exitGhosts.mode));
    // The icon wears the colours as chosen, not the level's P1 and P2, which
    // are strengthened copies; only its outline is strengthened, which the
    // renderer works out from the pair. [gdp createPlayer :417905-417930]
    const [p1, p2] = this.playerIconColours();
    const seconds = sim.tick / TICK_RATE;
    // One flag per player. [gdp PlayerObject::toggleVisibility :148214-148219]
    const shown = this.live?.triggers.visual;
    // A spider jump's flash and pop, on the same clock as its gust.
    const looks = this.spiderLooks;
    const lookAt = this.frameSeconds + this.afterlife;
    if (!shown?.hidden1) {
      const look = looks.active(1, lookAt) ? looks.look(1, p1, p2, lookAt) : undefined;
      const n = state.dead
        ? this.buildDying(1, state, p1, p2, seconds, lookAt)
        : this.player.build(state, p1, p2, seconds, look, this.swingFires.of(1).look(lookAt));
      if (n > 0) this.batch.draw(this.player.data, n);
    }
    if (second && !shown?.hidden2) {
      // Player 2 wears the same icons with the two colours the other way round:
      // its first colour is the player's second and its second the first. The
      // game builds it from the same two lookups in the opposite order.
      // [gdp GJBaseGameLayer's player setup, gd-ida-decomp.cpp:417905-417918
      //  for player 1 and :417963-417976 for player 2]
      const [c1, c2] = this.mods.sameDualColour ? [p1, p2] : [p2, p1];
      const look = looks.active(2, lookAt) ? looks.look(2, c1, c2, lookAt) : undefined;
      const n = second.dead
        ? this.buildDying(2, second, c1, c2, seconds, lookAt)
        : this.player.build(second, c1, c2, seconds, look, this.swingFires.of(2).look(lookAt), 2);
      if (n > 0) this.batch.draw(this.player.data, n);
    }
  }

  /** The player's instances' bytes, for the death's fade. */
  private playerBytes: Uint8Array | null = null;

  /**
   * A dead player as the death effect leaves it: the one exploding fading
   * to nothing over 0.05 s, the swing's flames already out (disableSwingFire)
   * and no spider flash; any other not drawn at all, as setOpacity(0) leaves
   * it. Returns how many instances were written. [gdp PlayerObject::
   * playerDestroyed :149938-149963; playDeathEffect :685501-685503
   * (CCFadeTo 0.05 s to 0, tag 4); setOpacity :140485-140500]
   */
  private buildDying(which: 1 | 2, state: PlayerState, c1: Rgb, c2: Rgb, seconds: number, clock: number): number {
    const fade = this.deaths.iconOpacity(which, clock);
    if (fade <= 0) return 0;
    const n = this.player.build({ ...state, dead: false }, c1, c2, seconds, undefined, null, which);
    if (fade >= 1) return n;
    const data = this.player.data;
    if (!this.playerBytes || this.playerBytes.buffer !== data.buffer) this.playerBytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const bytes = this.playerBytes;
    for (let i = 0; i < n; i++) {
      const o = i * INSTANCE_BYTES + 43;
      bytes[o] = Math.round(bytes[o] * fade);
    }
    return n;
  }

  /**
   * The render texture the death's pieces are cut from: the player that
   * died drawn into an N × N square around itself, turned as it was, at
   * full opacity (the fade has not ticked yet), in its own colours, and
   * cut off at the square's edges. Done once, at the first frame after the
   * death, before anything else is drawn, so no band's framebuffer is open.
   * [gdp PlayerObject::playDeathEffect :685537-685549 (CCRenderTexture of
   *  (int)(s × 40), the player moved to its middle, beginWithClear(0, 0,
   *  0, 0), the glow node (+1540) visited, then the player)]
   */
  private captureDeath(alpha: number): void {
    const want = this.deaths.wantsCapture();
    if (!want) return;
    const sim = this.sim;
    const batch = this.batch;
    const raw = sim ? (want.which === 2 ? sim.state2 : sim.state) : null;
    if (!sim || !batch || !raw || !this.player.ready) {
      this.deaths.abandonCapture();
      return;
    }
    const state = { ...(want.which === 1 ? this.interpolated(raw, alpha) : raw), dead: false };
    const second = sim.state2;
    // The pages are not in yet: try again next frame.
    if (!this.bindUploaded(this.playerPages(sim.state.mode, second ? second.mode : null))) return;
    const [p1, p2] = this.playerIconColours();
    const [c1, c2] = want.which === 2 && !this.mods.sameDualColour ? [p2, p1] : [p1, p2];
    const n = this.player.build(state, c1, c2, sim.tick / TICK_RATE, undefined, null, want.which);
    const gl = this.gl.gl;
    const px = Math.max(1, Math.min(DEATH_CAPTURE_MAX_PX, Math.ceil(want.size * DEATH_CAPTURE_PX_PER_UNIT)));
    // A lost context takes both with it.
    if (this.deathTexture && !gl.isTexture(this.deathTexture)) this.deathTexture = null;
    if (this.deathFbo && !gl.isFramebuffer(this.deathFbo)) this.deathFbo = null;
    if (!this.deathTexture) this.deathTexture = gl.createTexture();
    if (!this.deathFbo) this.deathFbo = gl.createFramebuffer();
    if (!this.deathTexture || !this.deathFbo) {
      this.deaths.abandonCapture();
      return;
    }
    // On the scratch unit, as every allocation is, and off it again before
    // the draw: the sprite shader samples every unit, and a texture it is
    // drawing into must not be one of them.
    gl.activeTexture(gl.TEXTURE0 + UPLOAD_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, this.deathTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, px, px, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    const before = gl.getParameter(gl.FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    const viewport = gl.getParameter(gl.VIEWPORT) as Int32Array;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.deathFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.deathTexture, 0);
    gl.viewport(0, 0, px, px);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    batch.beginFrame(state.x, state.y, want.size, want.size, 0);
    if (n > 0) batch.draw(this.player.data, n);
    gl.bindFramebuffer(gl.FRAMEBUFFER, before);
    gl.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
    this.deaths.captured();
  }

  /** The colour 1 player `which`'s icon wears this frame, as captureDeath and drawPlayer pair them. */
  private deathColour(which: 1 | 2): Rgb {
    const [p1, p2] = this.playerIconColours();
    return which === 2 && !this.mods.sameDualColour ? p2 : p1;
  }

  /** The two colours player 1's icon wears this frame: as chosen, or the mod's rainbow. */
  private playerIconColours(): [Rgb, Rgb] {
    const colours = this.colors;
    if (this.mods.rainbow > 0) {
      const turn = this.wallClock * this.mods.rainbow;
      return [hueColour(turn), hueColour(turn + 0.5)];
    }
    return [colours ? colours.iconColour(1) : { r: 0, g: 255, b: 119 }, colours ? colours.iconColour(2) : { r: 0, g: 187, b: 255 }];
  }

  /**
   * The player as it looks part-way between the last two ticks. Only the three
   * fields that move are blended; everything else is this tick's, because a
   * mode or a flip is a step change rather than something to slide through.
   */
  private readonly lerpedState = { } as PlayerState;

  private interpolated(state: PlayerState, alpha: number): PlayerState {
    if (alpha >= 1 || !this.prevPose.has) return state;
    Object.assign(this.lerpedState, state);
    this.lerpedState.x = lerp(this.prevPose.x, this.pose.x, alpha);
    this.lerpedState.y = lerp(this.prevPose.y, this.pose.y, alpha);
    this.lerpedState.rotation = lerpAngle(this.prevPose.rotation, this.pose.rotation, alpha);
    // Not a plain field on the simulation's player, so the copy above misses it.
    this.lerpedState.flipping = state.flipping;
    return this.lerpedState;
  }

  /** Background colour, so the page can clear to it before the first frame. */
  get backgroundColor(): { r: number; g: number; b: number } {
    return this.background;
  }

  /** One line for the debug HUD. */
  describe(): string {
    if (!this.list || !this.colors) return "no level";
    const cycles = this.colors.cycles.length;
    const shader = this.live?.triggers.visual.shader;
    return [
      `${this.stats.sprites.toLocaleString()} of ${this.list.count.toLocaleString()} sprites  ${this.stats.drawCalls} draw call${this.stats.drawCalls === 1 ? "" : "s"}`,
      `gather ${this.stats.gatherMs.toFixed(2)} ms  build ${this.stats.buildMs.toFixed(0)} ms  ${this.list.stats.dynamic} movable  ${this.list.stats.animated} animated  ${this.list.stats.spinning} turning  ${this.list.stats.hidden} hidden  ${this.list.stats.skeletons} beasts  ${this.list.stats.texts} texts`,
      this.particles && this.particles.emitterCount > 0
        ? `${this.particles.particleCount} particles from ${this.particles.emitterCount} emitters`
        : "",
      `bg ${describeChannel(this.colors.get(CHANNEL.BG))}  obj ${describeChannel(this.colors.get(CHANNEL.OBJECT))}`,
      this.live ? this.live.triggers.describe() : "",
      shader && shaderActive(shader) ? `screen effects on ${layerName(shader.layerMin)} to ${layerName(shader.layerMax)}` : "",
      cycles > 0 ? `${cycles} colour channel(s) copy in a loop` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }
}

/** The icon colours a scene with no colour table falls back on: the game's defaults. */
const DEFAULT_ICON_1: Rgb = { r: 0, g: 255, b: 119 };
const DEFAULT_ICON_2: Rgb = { r: 0, g: 187, b: 255 };
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const WHITE_RGB: Rgb = { r: 255, g: 255, b: 255 };

/** How many sheets loadSheets decodes at once. */
export const SHEET_DECODES = 3;

/**
 * Decodes `count` sheets with at most `limit` in flight, handing each to
 * `upload` as it arrives and keeping the result in its own slot by index. A
 * failed decode rejects the whole load, as Promise.all did, and stops the
 * rest from starting.
 */
export async function decodeSheets<S, T>(
  count: number,
  decode: (i: number) => Promise<S>,
  upload: (source: S, i: number) => T,
  limit: number = SHEET_DECODES,
): Promise<T[]> {
  const out = new Array<T>(count);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (next < count && !failed) {
      const i = next++;
      try {
        out[i] = upload(await decode(i), i);
      } catch (e) {
        // The others start no new decode once one has failed.
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, count) }, worker));
  return out;
}

/** How many of a list of `listed` sheets are uploaded: those with a unit of their own, before the scenery's. */
export function sheetCount(listed: number): number {
  return Math.min(listed, SHEET_BACKGROUND);
}

/**
 * The icon pages releaseLevelArt leaves on the GPU: those on a unit now,
 * those a menu last asked for and the player's own.
 */
export function pagesToKeep(bound: Iterable<number>, menu: Iterable<number>, own: Iterable<number>): Set<number> {
  return new Set([...bound, ...menu, ...own]);
}

/**
 * Whether a frame's band is one the sprites' alpha is read from: a band
 * that does not hold the background starts empty and is laid over the screen
 * by its alpha, so every draw into it is followed by the additive sprites'
 * alpha pass (SpriteBatch.bandAlpha). One that holds the background is
 * opaque from its first pixel.
 */
export function bandIsPartial(split: { layerMin: number }): boolean {
  return !(split.layerMin <= 1);
}

/**
 * Whether an additive sprite tinted black changes nothing this frame
 * (DrawList.skipBlackAdditive): it adds (0, 0, 0) to the colour and nothing
 * to the alpha wherever it is drawn, except inside a partial band, whose
 * alpha pass adds its coverage whatever its colour. `split` is the frame's
 * screen-effect state, null for none. A band that then fails to open draws
 * the frame without one, where the sprite would have added nothing either.
 */
export function blackAdditiveIdle(split: { layerMin: number } | null): boolean {
  return !split || !bandIsPartial(split);
}

/**
 * Whether the background may be drawn as covering (SpriteBatch.drawOpaque):
 * its image marked opaque, its tint's alpha byte full, and no partial band
 * open, whose alpha the usual draw is what keeps.
 */
export function backdropCovers(artOpaque: boolean, tintAlpha: number, bandAlpha: boolean): boolean {
  return artOpaque && tintAlpha === 255 && !bandAlpha;
}

/**
 * Performance Mode's sky: the background channel (0..255, flash already
 * applied) times the background art's mean (SceneryRenderer.backdropMean),
 * 0..1 — the colour the textured sky averages to, since the sprite shader
 * multiplies the art by the same tint.
 */
export function plainSky(bg: Rgb, mean: { r: number; g: number; b: number }): { r: number; g: number; b: number } {
  return { r: (bg.r / 255) * mean.r, g: (bg.g / 255) * mean.g, b: (bg.b / 255) * mean.b };
}

function isBlack(c: Rgb): boolean {
  return c.r === 0 && c.g === 0 && c.b === 0;
}

/** A fully bright, fully saturated colour `turn` of the way round the colour wheel. */
function hueColour(turn: number): Rgb {
  const h = (((turn % 1) + 1) % 1) * 6;
  const x = Math.round(255 * (1 - Math.abs((h % 2) - 1)));
  const sector = Math.floor(h);
  if (sector === 0) return { r: 255, g: x, b: 0 };
  if (sector === 1) return { r: x, g: 255, b: 0 };
  if (sector === 2) return { r: 0, g: 255, b: x };
  if (sector === 3) return { r: 0, g: x, b: 255 };
  if (sector === 4) return { r: x, g: 0, b: 255 };
  return { r: 255, g: 0, b: x };
}

/** A draw layer's name as the editor shows it: BG, MG, B5 … T4, G, UI, Max. */
function layerName(layer: number): string {
  for (const [name, n] of Object.entries(SHADER_LAYER)) if (n === layer) return name === "MAX" ? "Max" : name;
  return String(layer);
}

/** Whether two short page lists name the same pages in the same order. */
function samePages(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
