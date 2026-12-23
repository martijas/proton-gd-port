// The whole game as one object: what every screen talks to.
//
// It owns the context, the batch, the level renderer, the simulation, the
// sound, the save and the screen stack, and it is the only place that knows how
// they fit together. A screen asks it to start a level or go back to the menu;
// it never reaches past this into GL or into the simulation.

import { AtlasSet } from "../assets/atlas";
import { IconSet } from "../assets/icons";
import { fetchLevel, OFFICIAL_LEVELS } from "../assets/levels";
import { loadObjects, type ObjectData } from "../assets/objectTable";
import { Scenery } from "../assets/scenery";
import { Strings } from "../assets/strings";
import { GameAudio, type LevelTrack } from "../audio/gameAudio";
import { LevelTap } from "../audio/levelMeter";
import { AudioVisualizer } from "../render/levelVisualizer";
import { awardedOrbs, baseOrbs, orbsFor } from "./orbs";
import { GlContext } from "../engine/gl/context";
import { SpriteBatch } from "../engine/gl/spriteBatch";
import { setLooseScale, uploadTexture } from "../engine/gl/texture";
import { GameLoop, InputState } from "../engine/loop";
import { FramePacer } from "../engine/gl/framePacer";
import { FrameBudget } from "../engine/frameBudget";
import { SlowWatch, softwareRenderer } from "../engine/slowWatch";
import type { Level } from "../level/types";
import { progressKey, type OnlineLevel } from "../online/api";
import { loadHostConfig } from "../online/hostConfig";
import { shouldExitHackedLevel } from "../physics/constants";
import { createSim } from "../physics/index";
import { prepareSim, triggerIndexOf } from "../physics/sim";
import { modesOf } from "../physics/levelModes";
import { Mods } from "../mods/index";
import { START_POS_ID } from "../physics/objectData";
import { countsAsJump, NO_INPUT, TICK_RATE, type Sim, type SimSnapshot } from "../physics/types";
import { ResumeHold } from "./resumeHold";
import { musicInPractice } from "./practiceMusic";
import { hidePreviousMarker, removeLastCheckpoint, storeCheckpoint, type Checkpoint } from "./checkpoints";
import { Scene } from "../render/scene";
import { levelFontName } from "../render/text";
import { attachHostBridge } from "../save/host";
import { demoLevel, loadDemoLevel } from "./demoLevel";
import { gvOn, performanceModeOn, pickTextureRes, shopItemOwned, TEXTURE_LOOSE_SCALE, type LevelProgress, type TextureEnv, type TextureRes } from "../save/schema";
import { SaveStore } from "../save/store";
import { DeathTrackerRun } from "../deathTracker/run";
import { achieved, describeAchievement, progressOf } from "../save/unlocks";
import { FRAMES, UiArt } from "../ui/art";
import { UI_COLOURS } from "../ui/render";
import { rewardLabel } from "../ui/screens/stats";
import { drawIcon, type IconArt } from "../ui/icons";
import { UiInput } from "../ui/input";
import { UiRenderer } from "../ui/render";
import { ScreenStack } from "../ui/screen";
import { ConfirmScreen } from "../ui/screens/alert";
import { PlayScreen } from "../ui/screens/play";
import { rect, viewportFor, type UiViewport } from "../ui/viewport";
import type { Widget } from "../ui/widgets";
import { PressCounter } from "../ui/infoLabel";

export interface LevelRun {
  id: number;
  name: string;
  level: Level;
  /** Set for a level from the online servers; `id` is then its server id. */
  online?: OnlineLevel;
  /** An online demo level (demoLevel.ts): bundled, its progress kept with the online levels'. */
  demo?: boolean;
  practice: boolean;
  /**
   * The whole percentage the last normal-mode death came at, for the death
   * screen. [gdp PlayLayer::destroyPlayer :93277-93281 (+11932);
   *  RetryLevelLayer::setupLastProgress :383912-383924]
   */
  lastPercent: number;
  attemptStartedAt: number;
  /**
   * This visit's jumps, restarts and practice included, for the end and
   * death screens. [gdp PlayLayer::incrementJumps :92531 (+11916), zeroed by
   *  PlayLayer::init :106960 and fullReset :107524;
   *  EndLevelLayer::customSetup :369525-369529]
   */
  jumps: number;
  /**
   * Every button press this attempt, for the info label: zeroed by each
   * reset. [gdp GJBaseGameLayer::handleButton :464007-464009 (+10704),
   *  zeroed by the constructor :98142 and PlayLayer::resetLevel :105833;
   *  PlayLayer::updateInfoLabel :102915]
   */
  taps?: number;
  /**
   * Whether player 1 has jumped, and has jumped off an orb, this visit: the
   * first levels' one-time hints ask. Set on the player when it jumps and
   * cleared only when it is made, as the level is entered.
   * [gdp PlayerObject::incrementJumps :142249 (+2120); ringJump :160273,
   *  :160379 (+2121); PlayerObject::create :163131-163132]
   */
  p1Jumped?: boolean;
  p1RingJumped?: boolean;
  /**
   * Where the level's "Attempt N" label stands, in world units. The game puts
   * it well above the camera's centre at the start of the attempt — a little
   * right of it after the first — and lets it scroll away with the level.
   * [gdp PlayLayer::updateAttempts, gd-ida-decomp.cpp:92478-92486;
   *  setupHasCompleted :106455-106461; fullReset :107531-107537]
   */
  attemptLabel: { x: number; y: number };
  /**
   * This visit's attempt number, 1 for the first: every restart and every
   * practice respawn counts, as the game's +10708 does, and the end screen's
   * replay starts it over. An Item Compare can read it.
   * [gdp PlayLayer::updateAttempts :92437-92457, from resetLevel :105983;
   *  fullReset :107523]
   */
  attempt: number;
  /**
   * From a start position: the sim the visit's first attempt warmed up and
   * where the warm-up left it. Every later attempt loads this back instead of
   * warming up again, as the game loads the checkpoint its first startMusic
   * made, so a Random trigger on the way is decided once a visit. Unset
   * without a start position.
   * [gdp PlayLayer::startMusic :105416-105421 (+11776); resetLevel
   *  :105898-105905 (loadFromCheckpoint), :105942-105944 (the warm-up only
   *  without one); released only with the layer :101875]
   */
  startState?: { sim: Sim; snapshot: SimSnapshot } | null;
  /**
   * A cheat or safe mode was on at some point in this attempt, so it saves
   * nothing. A fresh attempt clears it; a practice respawn does not.
   */
  cheated: boolean;
  /**
   * The level's own music plays in practice, worked out as the visit starts.
   * [gdp PlayLayer::toggleMusicInPractice :87472-87489 (+10909)]
   */
  musicInPractice: boolean;
  /** The death tracker for this visit (src/deathTracker/run.ts). */
  tracker?: DeathTrackerRun;
}

/** A start position the StartPos Spoofer laid: the run as it stood, to start from again. */
interface SpoofedStart {
  key: number;
  x: number;
  sim: Sim;
  snapshot: SimSnapshot;
}

export type { Checkpoint } from "./checkpoints";

/** How the interface draws an icon widget. */
type IconDrawer = (w: Parameters<typeof drawIcon>[0], out: Parameters<typeof drawIcon>[1]) => void;

/**
 * Practice's automatic checkpoints, in physics steps. A new one needs more
 * than GAP steps since the last checkpoint of any kind (QUICK_GAP with
 * Quick-Checkpoints, 0068); the first of a run needs none. A flying mode is
 * looked at every FLY_EVERY-th flying step.
 * [gdp PlayerObject::tryPlaceCheckpoint :150642-150747 (500 / 100);
 *  updateCheckpointTest :150777-150790 (20)]
 */
const AUTO_CHECKPOINT_GAP = 500;
const AUTO_CHECKPOINT_QUICK_GAP = 100;
const AUTO_CHECKPOINT_FLY_EVERY = 20;
/**
 * How long after an automatic checkpoint a death takes it back: the game's
 * 0.1 s of clock time, counted here in steps so a run replays the same.
 * [gdp PlayerObject::updateCheckpointTest :150791-150796]
 */
const AUTO_CHECKPOINT_UNDO_STEPS = Math.round(0.1 * TICK_RATE);

/** The ship, UFO, wave and swing. [gdp PlayerObject::isFlying :144427-144439] */
function isFlyingMode(mode: string): boolean {
  return mode === "ship" || mode === "ufo" || mode === "wave" || mode === "swing";
}

/** How long a notice stays up. [meas] */
const NOTICE_SECONDS = 2.5;

/** How long an achievement's bar stays up, and how long it takes to slide in and out. [guess] */
const ACHIEVEMENT_SECONDS = 3;
const ACHIEVEMENT_SLIDE = 0.3;

/**
 * A platformer's restart holds the level still this long before it runs and
 * its music starts: 0.2 s, in ticks. [gdp PlayLayer::resetLevel
 *  :106036-106050 (CCDelayTime 0x3E4CCCCD → startGameDelayed :105470-105474)]
 */
const PLATFORMER_START_HOLD = Math.round(0.2 * TICK_RATE);

/**
 * A level's opening hold: the first attempt of a visit is reset and then
 * held for a second before the game is started — the players shown, the
 * music started, the first step taken. A two-player level that shows its
 * guide holds for two. A pause holds the wait too, as it is an action on
 * the layer.
 *
 * The game still runs its effects while it waits and only steps no
 * physics; here the whole level stands still, as a platformer's restart
 * does.
 * [gdp PlayLayer::setupHasCompleted :106318-106340 (1.0, or 2.0 with the
 *  guide), :106465-106474 (resetLevel, +10992 = 0, CCDelayTime then
 *  startGame); startGame :105444-105453; GJBaseGameLayer::update
 *  :469725-469739 (effects only while +10992 is 0)]
 */
export const FIRST_START_HOLD = Math.round(1.0 * TICK_RATE);
/**
 * The fade into a level: the game opens it with a 0.5 s CCTransitionFade
 * (the screen before going to black over the first half, the level coming
 * up from black over the second), and the first attempt's hold starts with
 * it, so half the hold is spent fading in. [gdp LevelInfoLayer::playStep3
 * :245943, EditLevelLayer::playStep3 :250840 (CCTransitionFade 0.5)]
 */
export const ENTER_FADE_SECONDS = 0.5;

/** How black the screen is `seconds` into the fade into a level: 1 for the first half, fading to 0 over the second. */
export function enterFadeAlpha(seconds: number): number {
  const half = ENTER_FADE_SECONDS / 2;
  if (seconds < half) return 1;
  if (seconds >= ENTER_FADE_SECONDS) return 0;
  return 1 - (seconds - half) / half;
}

/**
 * How long the first attempt of a visit holds before it starts, in ticks.
 * `guide` is showsTwoPlayerGuide's answer for the level.
 */
export function firstStartHold(guide: boolean): number {
  return guide ? GUIDE_START_HOLD : FIRST_START_HOLD;
}

/**
 * The two-player guide a two-player level opens with: "Player 1" and
 * "Player 2" over their halves of the screen and a line between, each
 * fading in over 0.2 s, staying 0.8 s and fading out over 0.2 s.
 *
 * The game brings it up 0.5 s after the level loads and starts the level
 * 2 s after it loads, a second later than any other level, so the guide is
 * gone 0.3 s before anything moves.
 * [gdp PlayLayer::showTwoPlayerGuide :87084-87174; setupHasCompleted
 *  :106318-106341 (the 0.5 s and the 2 s), :106470-106474]
 */
export const GUIDE_FADE_SECONDS = 0.2;
export const GUIDE_STAY_SECONDS = 0.8;
export const GUIDE_SECONDS = GUIDE_FADE_SECONDS * 2 + GUIDE_STAY_SECONDS;
/** Seconds from the level's load to the guide coming up. [:106328 (0x3F000000)] */
export const GUIDE_DELAY_SECONDS = 0.5;
/** The two seconds a level with the guide holds, in ticks. [:106337 (0x40000000)] */
export const GUIDE_START_HOLD = Math.round(2.0 * TICK_RATE);

/**
 * The guide's opacity, 0 to 1, `seconds` after it came up; 0 once it is gone.
 * [gdp PlayLayer::showTwoPlayerGuide :87157-87164 (CCFadeTo 0.2 to 255,
 *  CCDelayTime 0.8, CCFadeTo 0.2 to 0, then removed)]
 */
export function twoPlayerGuideAlpha(seconds: number): number {
  if (!(seconds >= 0) || seconds >= GUIDE_SECONDS) return 0;
  if (seconds < GUIDE_FADE_SECONDS) return seconds / GUIDE_FADE_SECONDS;
  if (seconds < GUIDE_FADE_SECONDS + GUIDE_STAY_SECONDS) return 1;
  return 1 - (seconds - GUIDE_FADE_SECONDS - GUIDE_STAY_SECONDS) / GUIDE_FADE_SECONDS;
}

/**
 * Whether a level opens with the two-player guide: a two-player level that
 * is not a platformer, entered from its start and not from a start position.
 * [gdp PlayLayer::setupHasCompleted :106318-106321 (+280 two-player, +10956
 *  a start position, the level's type 2 an editor level, +10734 platformer)]
 */
export function showsTwoPlayerGuide(twoPlayer: boolean, platformer: boolean, fromStartPosition: boolean): boolean {
  return twoPlayer && !platformer && !fromStartPosition;
}

/** Told about every display refresh once its work is done: when it came, whether it drew, and how long the work took. */
export type FrameListener = (now: number, drawn: boolean, workMs: number) => void;

/**
 * The session's memory of lost graphics contexts, in sessionStorage so it
 * lasts through the reload a loss ends in and no longer than the tab: how
 * many sets of sheets smaller to load (schema.pickTextureRes's stepDown), and
 * how many losses there have been.
 */
const TEX_STEP_KEY = "gd.texStep";
const GL_LOST_KEY = "gd.glLost";
/** When the last loss was (Date.now), which says whether the next belongs with it. */
const GL_LOST_AT_KEY = "gd.glLostAt";
/**
 * Losses further apart than this are not counted together. The session is
 * the tab's, and inside the catalog that is the catalog's tab, which may stay
 * open for days: a driver restart one day and a laptop changing its graphics
 * card another are two first losses, not a device that keeps running out.
 */
const GL_LOST_APART_MS = 10 * 60_000;
/** How long a lost context is waited for before the page says the picture has stopped. */
const GL_LOST_WAIT_MS = 4000;
/**
 * A session that has lost its context more often than this, one loss soon
 * after another (GL_LOST_APART_MS), stops reloading for it and says so
 * instead: a device that loses it every time would otherwise reload for ever.
 */
const GL_LOST_RELOADS = 3;

/**
 * The watch that asks the page the game is framed in to keep still
 * (Game.hostWatch): three 2 s windows in a row under 40 pictures a second, a
 * window being at least four gaps between pictures, so 6 s on anything that
 * draws two a second or more.
 */
export const HOST_SLOW_WINDOWS = 3;
export const HOST_SLOW_GAPS = 4;

/** A whole number kept for the session; 0 when absent, unreadable or refused. */
function sessionCount(key: string): number {
  try {
    const n = Number(window.sessionStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
  } catch {
    return 0;
  }
}

function setSessionCount(key: string, n: number): void {
  try {
    window.sessionStorage.setItem(key, String(n));
  } catch {
    // A browser that refuses storage forgets the count, and nothing else.
  }
}

/**
 * The screens the offer of Performance Mode may come up over: the menus a
 * player lands on between runs or stops a run with, where nothing is being
 * played and nothing is being typed. Not the end screen: a level just beaten
 * is not the moment, and the page it leads back to is here.
 * [the port's own]
 */
const OFFER_OVER: ReadonlySet<string> = new Set(["menu", "levels", "onlineLevel", "pause"]);

/** The offer's panel width, the game's wide alert. [gdp FLAlertLayer::create(…, 380)] */
const OFFER_WIDTH = 380;

export class Game {
  readonly gl: GlContext;
  readonly batch: SpriteBatch;
  readonly scene: Scene;
  readonly stack = new ScreenStack();
  readonly save: SaveStore;
  readonly mods: Mods;
  readonly input = new InputState();
  readonly loop: GameLoop;
  /**
   * Performance Mode's own reckoning of how sharp and how often to draw.
   * Public so the benchmark can pin a step (`gd.budget.pin(0.75)`).
   */
  readonly budget = new FrameBudget();
  /** Whether Performance Mode was on at the last frame, to notice a change. */
  private performanceWas = false;
  /** What the page this one is framed in was last told about the mode; null: nothing yet. */
  private hostToldPerformance: boolean | null = null;
  /**
   * Whether levels are running slowly with the mode off, which is when the
   * game offers the mode (`offerPerformance`). Fed only until the offer has
   * been made.
   */
  private readonly slowWatch = new SlowWatch();
  /**
   * Whether the game is drawing slowly, at a menu or in a level, whatever the
   * mode: fed while the game is framed in another page, which is then asked
   * to keep still round the game as it is for Performance Mode (`tellHost`).
   * Inside the catalog's window the desktop's own moving background and the
   * blur of the windows behind are drawn by the same graphics chip for every
   * frame the game draws; on a small one they took the game from 14 pictures
   * a second to 2, and a press's picture from a tenth of a second late to
   * three quarters. Once asked, it stays asked until the page is loaded
   * again: a desktop that started moving again whenever the game caught up
   * would slow it straight back down.
   */
  private readonly hostWatch = new SlowWatch(HOST_SLOW_WINDOWS, HOST_SLOW_GAPS);
  private hostQuiet = false;
  private readonly frameListeners: FrameListener[] = [];
  /**
   * The sheets the game loaded, chosen once as it booted
   * (schema.pickTextureRes); null until then.
   */
  textureRes: TextureRes | null = null;
  /** What that choice was made from, kept so a later look asks the same question of the same device. */
  private textureEnv: TextureEnv | null = null;
  /** The graphics context has been taken away; nothing draws until the reload that follows its return. */
  private graphicsLost = false;
  private graphicsLostTimer = 0;
  /**
   * Set by the boot code: called when the graphics context is gone and is
   * not coming back by itself, for the page to say so.
   */
  onGraphicsLost: (() => void) | null = null;

  /**
   * These arrive during `boot`, and the loop is deliberately running before it
   * finishes so the loading screen can animate. So `render` has to cope with a
   * half-built game, and everything it might reach for while booting is either
   * built in the constructor or guarded.
   */
  ui: UiRenderer | null = null;
  audio!: GameAudio;
  strings!: Strings;
  icons!: IconSet;
  private atlas!: AtlasSet;
  private objects!: ObjectData;
  private readonly uiInput: UiInput;

  view: UiViewport;
  sim: Sim | null = null;
  run: LevelRun | null = null;
  /** Practice mode's checkpoints and the ones a platformer's checkpoint objects laid, oldest first. */
  readonly checkpoints: Checkpoint[] = [];
  /**
   * The step an automatic checkpoint was laid at once on, -1 when none is
   * fresh: a death within 0.1 s takes that checkpoint back.
   * [gdp PlayerObject::tryPlaceCheckpoint :150693 (+1609 set);
   *  removePlacedCheckpoint :143366-143379; updateCheckpointTest :150791-150796]
   */
  private autoPlacedTick = -1;
  /**
   * A flying mode's automatic checkpoint, taken but not kept yet: it joins
   * the list once the player has flown on long enough, and is thrown away by
   * a death, a mode change or the checkpoint button.
   * [gdp PlayerObject::tryPlaceCheckpoint :150699-150727 (+1732);
   *  removePendingCheckpoint :150611-150625]
   */
  private flightCheckpoint: Checkpoint | null = null;
  /** Flying steps since a flying mode was last looked at. [gdp PlayerObject::updateCheckpointTest :150777-150790 (+1736)] */
  private flySteps = 0;
  /** Quick-Checkpoints (0068), as it was when the attempt began. [gdp PlayerObject::updateCheckpointMode :150591-150595; PlayLayer :417940-417942] */
  private quickCheckpoints = false;
  /** The Audio Visualizer option's level taps, made with the sound. */
  levelTap: LevelTap | null = null;
  /** The Audio Visualizer's two meters, shown while the option is on in a level. */
  visualizer: AudioVisualizer | null = null;
  /**
   * The checkpoint button or key was pressed; the checkpoint is laid after
   * this frame's steps. [gdp PlayLayer::queueCheckpoint :91862-91866]
   */
  private checkpointQueued = false;
  /** How many of the simulation's events this has already counted. */
  private eventCursor = 0;
  /**
   * Jumps not yet in the save's total: the game adds them at a death or a
   * finish, so a run quit halfway keeps none, and a restart from the pause
   * menu carries them to the next. [gdp PlayLayer::incrementJumps :92529
   *  (+11924); commitJumps :92555-92562, from destroyPlayer :93168 and
   *  levelComplete :92858]
   */
  private jumpsPending = 0;
  /** Set while the level is being swapped, so a frame does not draw half of one. */
  loading = false;
  /**
   * Ticks the attempt still holds before its first step: a visit's first
   * attempt (FIRST_START_HOLD, GUIDE_START_HOLD) and a platformer's restart
   * (PLATFORMER_START_HOLD). Nothing steps and the buttons are not read.
   */
  private startHold = 0;
  /** Ticks into the fade into the level, or -1 once it's done. */
  private enterFadeTicks = -1;
  /**
   * The two frames nothing steps after a reset or the pause menu, and the
   * sound that waits for them. [gdp GJBaseGameLayer::preResumeGame
   *  :430083-430087; tryResumeAudio :430193-430207]
   */
  private readonly resume = new ResumeHold();
  /**
   * Ticks since the level that shows the two-player guide loaded, or -1 with
   * none to show; the guide comes up GUIDE_DELAY_SECONDS in. It is an action
   * on the level's layer, so it runs only while the level does.
   */
  private guideTicks = -1;
  /**
   * The level's own face by name while it is not the menus', for the attempt
   * label; null in bigFont. [gdp PlayLayer::setupHasCompleted :106295-106298]
   */
  levelFace: string | null = null;
  /** Set by fullReset for the restart it makes, as delayedFullReset sets +11736. */
  private replayPending = false;
  /**
   * The start position the StartPos Switcher picked: an object index, -1 for
   * none, or a spoofed one's key (-2 and down); unset is the level's own.
   */
  private startPosChoice: number | undefined;
  private startPosList: { level: Level; indices: number[] } | null = null;
  /** The StartPos Spoofer's start positions for this visit, which leaving the level drops. */
  private spoofedStarts: SpoofedStart[] = [];
  private nextSpoofKey = -2;
  /** The start the attempt in progress began from, in the switcher's terms: see startPosChoice. */
  currentStart = -1;
  /**
   * Set once the pause menu's StartPos picker has chosen a start for this
   * visit, so `startPosChoice` holds without the StartPos Switcher mod.
   */
  private startPosPicked = false;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.gl = new GlContext(canvas);
    this.batch = new SpriteBatch(this.gl.gl);
    this.scene = new Scene(this.gl);
    // The checkpoints' markers are drawn from the list itself.
    // [gdp PlayLayer::storeCheckpoint :93930-93932]
    this.scene.checkpointMarkers = this.checkpoints;
    const store = storage();
    this.save = new SaveStore(store);
    this.mods = new Mods(store);
    this.uiInput = new UiInput(this.stack, this.input);
    this.view = viewportFor(canvas.clientWidth || 960, canvas.clientHeight || 540);
    this.loop = new GameLoop(
      () => this.tick(),
      (alpha, dt, draw) => this.render(alpha, dt, draw),
    );
    // Drawing is paced on the graphics card: a frame is held back, its ticks
    // still run, while the card has not finished the ones before it.
    this.loop.pacer = new FramePacer(this.gl.gl);
    this.loop.onFrame = (now, drawn, workMs) => this.frameDone(now, drawn, workMs);
    this.gl.onLost = () => this.contextLost();
    this.gl.onRestored = () => this.contextRestored();
    this.tellHost(performanceModeOn(this.save.get().settings) || this.hostQuiet);
  }

  /**
   * Has `listener` told about every display refresh from now on; the
   * returned function stops it. The loop has one such callback (GameLoop
   * .onFrame) and this shares it out: the slow watch is one taker, the hidden
   * readout (debug/perfReadout.ts) another.
   */
  onFrame(listener: FrameListener): () => void {
    this.frameListeners.push(listener);
    return () => {
      const i = this.frameListeners.indexOf(listener);
      if (i >= 0) this.frameListeners.splice(i, 1);
    };
  }

  /** Whether a level is being played right now: loaded, on screen, and no menu over it. */
  get playing(): boolean {
    return !!this.sim && !this.loading && this.stack.top?.name === "play";
  }

  private frameDone(now: number, drawn: boolean, workMs: number): void {
    const settings = this.save.get().settings;
    // Only a save that has not been asked yet is watched, and only with the
    // mode off: with it on there is nothing left to offer.
    if (!settings.performanceAsked && !performanceModeOn(settings)) this.slowWatch.frame(now, drawn, this.playing);
    this.watchForHost(now, drawn);
    for (const listener of this.frameListeners) listener(now, drawn, workMs);
  }

  /** Whether the game is inside another page's frame. */
  private framed(): boolean {
    try {
      return !!window.parent && window.parent !== window;
    } catch {
      return false;
    }
  }

  /**
   * Feeds `hostWatch` and, the first time it finds the game slow, asks the
   * page round it to keep still. Every frame counts but a level's loading,
   * which is slow on any machine; a hidden page draws no frames at all.
   */
  private watchForHost(now: number, drawn: boolean): void {
    const watch = this.hostWatch;
    if (!watch || this.hostQuiet || !this.framed()) return;
    watch.frame(now, drawn, !this.loading);
    if (!watch.slow) return;
    this.hostQuiet = true;
    this.tellHost(true);
  }

  /**
   * Tells the page this one is framed in (the catalog's window) whether to
   * quieten its own drawing round the game: with Performance Mode on, or
   * once the game has found itself drawing slowly (`hostWatch`). Once as the
   * save is read and again at every change. Nothing is sent unframed, and a
   * parent that is not listening ignores it.
   */
  private tellHost(on: boolean): void {
    if (this.hostToldPerformance === on) return;
    this.hostToldPerformance = on;
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: "proton-game-performance", on }, window.location.origin);
      }
    } catch {
      // A parent that cannot be reached is no reason to stop the game.
    }
  }

  /** What the sheets are chosen from: the picture's size, the card's limit, and the session's step down. */
  private readTextureEnv(): TextureEnv {
    // The larger of the canvas and the screen: a window that starts small
    // may be made as large as the screen later, and the sheets are not chosen
    // again. In device pixels, the ratio capped where the canvas caps it
    // (GlContext.resize).
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = this.gl.dimensions;
    const scr = typeof screen === "undefined" ? null : screen;
    return {
      pxWidth: Math.max(size.cssWidth, scr?.width ?? 0) * dpr,
      pxHeight: Math.max(size.cssHeight, scr?.height ?? 0) * dpr,
      maxTextureSize: this.gl.maxTextureSize,
      stepDown: sessionCount(TEX_STEP_KEY),
    };
  }

  /**
   * Whether the sheets loaded are no longer the ones the settings ask for:
   * Performance Mode or the texture quality has changed since the game
   * booted. Only a reload changes them.
   */
  textureResStale(): boolean {
    if (!this.textureRes || !this.textureEnv) return false;
    return pickTextureRes(this.save.get().settings, this.textureEnv) !== this.textureRes;
  }

  /** Whether the page may reload without costing the player anything: no level is open or opening. */
  canReload(): boolean {
    return !this.sim && !this.run && !this.loading;
  }

  /**
   * Reloads the page when the sheets loaded are stale and nothing would be
   * lost by it (`canReload`). Returns whether it did.
   */
  reloadForTextures(): boolean {
    if (!this.canReload() || !this.textureResStale()) return false;
    this.save.flush();
    window.location.reload();
    return true;
  }

  /**
   * The graphics context was taken away (the driver reset, or the device ran
   * short of graphics memory). Every texture and program went with it, so the
   * game cannot draw again without loading everything anew: it stops where it
   * is, saves, and reloads when the context returns (`contextRestored`).
   * Left running, the level played on unseen behind one flat colour, sound
   * and all.
   */
  private contextLost(): void {
    if (this.graphicsLost) return;
    this.graphicsLost = true;
    this.loop.stop();
    this.loop.pacer?.reset();
    this.audio?.engine.pauseGame();
    this.save.flush();
    const now = Date.now();
    const last = sessionCount(GL_LOST_AT_KEY);
    const losses = (last > 0 && now - last < GL_LOST_APART_MS ? sessionCount(GL_LOST_KEY) : 0) + 1;
    setSessionCount(GL_LOST_KEY, losses);
    setSessionCount(GL_LOST_AT_KEY, now);
    // The reload loads smaller sheets where memory is the likely cause: a
    // device known to have 4 GB or less, or one already in Performance Mode.
    // A second loss soon after the first is taken as that whatever the device.
    const memory = (navigator as { deviceMemory?: number }).deviceMemory;
    const short = (typeof memory === "number" && memory <= 4) || performanceModeOn(this.save.get().settings);
    if (losses >= 2 || short) setSessionCount(TEX_STEP_KEY, Math.min(2, sessionCount(TEX_STEP_KEY) + 1));
    if (losses > GL_LOST_RELOADS) this.onGraphicsLost?.();
    else this.graphicsLostTimer = window.setTimeout(() => this.onGraphicsLost?.(), GL_LOST_WAIT_MS);
  }

  private contextRestored(): void {
    if (!this.graphicsLost) return;
    window.clearTimeout(this.graphicsLostTimer);
    // Past the limit the page has already said the picture stopped; the
    // player's own reload is the next try.
    if (sessionCount(GL_LOST_KEY) > GL_LOST_RELOADS) return;
    window.location.reload();
  }

  /** Loads everything the menus need. The level art is already part of it. */
  async boot(onProgress?: (what: string) => void): Promise<void> {
    // The interface comes first, and deliberately: the loading screen is drawn
    // by the same renderer as everything else, and until this is up the screen
    // is blank. Its own page and the fonts are all it needs — the panels and
    // the text on the loading screen touch no gameplay sheet — so this is a
    // couple of megabytes ahead of the forty the sheets cost.
    onProgress?.("Loading the interface");
    const host = loadHostConfig();
    // Which sheets, chosen once: every one is uploaded during boot. The art
    // that exists at one size only is decoded to match, so the interface,
    // the fonts and the backgrounds are as sharp as the sheets and no sharper.
    this.textureEnv = this.readTextureEnv();
    const res = pickTextureRes(this.save.get().settings, this.textureEnv);
    this.textureRes = res;
    setLooseScale(TEXTURE_LOOSE_SCALE[res]);
    this.atlas = await AtlasSet.load(res);
    const art = await UiArt.load(this.atlas);
    this.ui = new UiRenderer(this.gl, art);
    await this.ui.load(["bigFont", "goldFont", "chatFont"]);
    // The level's own text objects draw in the same face the menus do, off the
    // same upload and the same unit.
    this.scene.setFont(this.ui.levelFont("bigFont"));
    // The trail and the ground's loose art ride on the interface's packed page.
    this.scene.setEffects(this.ui.levelArt());
    this.uiInput.attach(this.canvas);

    // The rest of what the menus need asks nothing of the sheets, so it is
    // all requested now, behind the interface, rather than one round trip
    // after another; each is still taken in its turn below. A failure is
    // reported by its own await, as before.
    const scenery = Scenery.load();
    const objects = loadObjects();
    const strings = Strings.load();
    const icons = IconSet.load();
    for (const early of [scenery, objects, strings, icons]) early.catch(() => {});
    GameAudio.prefetchUi();

    onProgress?.("Loading art");
    await this.scene.loadSheets(this.atlas);
    this.scene.useScenery(await scenery);
    await this.scene.loadPlayer();

    onProgress?.("Loading objects");
    this.objects = await objects;
    this.strings = await strings;
    this.icons = await icons;
    await host;

    onProgress?.("Loading sound");
    this.audio = new GameAudio(this.strings, {
      music: this.save.get().settings.musicVolume,
      sfx: this.save.get().settings.sfxVolume,
    });
    this.audio.setMenuMusic(this.save.get().settings.menuMusic);
    this.levelTap = new LevelTap(this.audio.engine);
    this.visualizer = new AudioVisualizer(this.levelTap);
    // Not awaited: a browser that is blocking autoplay may never answer, and
    // the game has to reach its menu either way. The gesture listener resumes
    // it the moment the player touches anything.
    void this.audio.engine.ensureRunning();
    this.audio.engine.unlockOnGesture(this.canvas);
    await this.audio.loadUi();

    this.scene.particlesEnabled = this.save.get().settings.particles;
    this.scene.effectsEnabled = this.save.get().settings.shaders;
    this.scene.orbGuide = this.save.get().settings.orbGuide;
    this.scene.orbScale = !gvOn(this.save.get().settings, "0140");
    this.scene.triggerOrbScale = !gvOn(this.save.get().settings, "0141");
    this.scene.portalGuide = !this.save.get().settings.disablePortalGuide;

    // The key bindings are read live, so a change in Key Bindings applies at once.
    const save = this.save;
    this.input.binds = {
      get keybinds() {
        return save.get().keybinds;
      },
    };
    this.input.attach(this.canvas);
    this.mods.attach(this);
    attachHostBridge(this.save, { onReset: () => this.onSaveReset?.() });
    this.audio.engine.attachLifecycle({
      // A hidden pane still gets the occasional frame, and one frame is a
      // quarter second of simulation, so the loop stops rather than lurching.
      onHidden: () => {
        this.loop.stop();
        this.save.flush();
      },
      onVisible: () => {
        // Not over a lost graphics context: that waits for its reload.
        if (!this.graphicsLost) this.loop.start();
      },
      onLeave: () => this.save.flush(),
    });
    window.addEventListener("keydown", (e) => this.key(e, true));
    window.addEventListener("keyup", (e) => this.key(e, false));
  }

  /** Set by the boot code so a host reset can drop back to the menu. */
  onSaveReset: (() => void) | null = null;

  levelName(id: number): string {
    return OFFICIAL_LEVELS.find((l) => l.id === id)?.name ?? `Level ${id}`;
  }

  /** Loads a level and starts an attempt. */
  async startLevel(id: number, practice = false): Promise<void> {
    this.loading = true;
    let song: string | null = null;
    try {
      // The song decodes while the level downloads; loadLevel shares the decode.
      song = this.audio.prefetchTrack(this.strings.levelTrack(id) ?? null);
      const level = await fetchLevel(id);
      await this.begin({ id, name: this.levelName(id), level, practice }, undefined);
    } finally {
      if (song) this.audio.releaseTrack(song);
      this.loading = false;
    }
  }

  /**
   * Starts an online level already downloaded, and puts it at the top of the
   * saved list as the game does with every level it downloads. Its music is
   * the official track or custom song its own description names.
   */
  async startOnlineLevel(info: OnlineLevel, level: Level, practice = false): Promise<void> {
    this.loading = true;
    let song: string | null = null;
    try {
      this.save.saveOnlineLevel(info);
      const track = info.song.kind === "custom" ? { songId: info.song.id } : this.officialTrack(info.song.index);
      // The song decodes while the level is set up; loadLevel shares the decode.
      song = this.audio.prefetchTrack(track);
      await this.begin({ id: info.id, name: info.name, level, online: info, practice }, track);
    } finally {
      if (song) this.audio.releaseTrack(song);
      this.loading = false;
    }
  }

  /** An online demo level, from the bundle. */
  async startDemoLevel(id: number, practice = false): Promise<void> {
    const demo = demoLevel(id);
    if (!demo) return;
    this.loading = true;
    const track = { songId: demo.songId };
    let song: string | null = null;
    try {
      // The song decodes while the level loads; loadLevel shares the decode.
      song = this.audio.prefetchTrack(track);
      const level = await loadDemoLevel(id);
      await this.begin({ id, name: demo.name, level, demo: true, practice }, track);
    } finally {
      if (song) this.audio.releaseTrack(song);
      this.loading = false;
    }
  }

  /** An online level's official track by its index; out of range is the game's first. */
  private officialTrack(index: number): { file: string; index: number } | null {
    const own = this.strings.song(index);
    const song = own ?? this.strings.song(0);
    return song ? { file: song.file, index: own ? index : 0 } : null;
  }

  private async begin(start: Pick<LevelRun, "id" | "name" | "level" | "online" | "demo" | "practice">, track: LevelTrack | undefined): Promise<void> {
    const { level } = start;
    // A level built to choke the game, with too many objects in one place,
    // is left at once: no attempt, back where it was opened from.
    // [gdp PlayLayer::setupHasCompleted :106492-106496 ->
    //  GJBaseGameLayer::shouldExitHackedLevel :417770-417815]
    if (shouldExitHackedLevel(level)) return;
    // The icon pages upload while the level is built: they go into the
    // scene's page store and bind nothing, and they do not depend on what is
    // done in between. Only a platformer still attached (its ship is the
    // jetpack, until setLevel detaches it) waits for its usual turn below.
    // An early failure is the await's to report, as before.
    //
    // First the icon pages nothing shows any more are let go: the main menu's
    // runner brings in a page for every icon it has worn (16 MB apiece, some
    // 160 MB after a minute at the menu), and they would otherwise stay
    // through the whole level. Before the level's own are asked for, so none
    // of those is among them; what is on a unit now is kept.
    this.scene.releaseLevelArt?.();
    const pages = this.scene.player.platformer ? null : this.scene.preloadPlayerPages(modesOf(level, this.objects.table));
    pages?.catch(() => {});
    this.run = { ...start, lastPercent: 0, attemptStartedAt: performance.now(), jumps: 0, taps: 0, attemptLabel: { x: 0, y: 0 }, attempt: 0, cheated: false, musicInPractice: musicInPractice(this.save.get()) };
    this.run.tracker = new DeathTrackerRun(this.save, { id: start.id, online: start.online !== undefined || start.demo === true }, !level.header.platformer);
    this.jumpsPending = 0;
    this.presses?.reset();
    this.startPosChoice = undefined;
    this.startPosPicked = false;
    this.forgetSpoofedStarts();
    this.mods.levelEntered();
    // Guide art is baked into the draw list; read the options before the bake.
    const settings = this.save.get().settings;
    this.scene.lowDetail = performanceModeOn(settings);
    // Audio Visualizer (0144), as the level is set up.
    // [gdp PlayLayer setup :462123-462124 -> GJBaseGameLayer::toggleAudioVisualizer]
    this.visualizer?.toggle(gvOn(settings, "0144"));
    // Disable Gravity Effect is read once, as the level loads.
    // [gdp PlayLayer::setupHasCompleted :106428-106429 (gv 0072 -> +12032)]
    this.scene.gravityEffectEnabled = !gvOn(settings, "0072");
    this.scene.orbGuide = settings.orbGuide;
    this.scene.orbScale = !gvOn(settings, "0140");
    this.scene.triggerOrbScale = !gvOn(settings, "0141");
    this.scene.portalGuide = !settings.disablePortalGuide;
    // Which coins are already owned is asked as the level loads, and decides
    // their look for the whole stay. [gdp EnhancedGameObject::updateUserCoin
    //  :181643-181646; GJBaseGameLayer::hasUniqueCoin :420798-420863]
    const entered = this.run;
    this.scene.coinOwned = (coin) => coin >= 1 && coin <= 3 && this.runProgress(entered).coins[coin - 1] === true;
    // The level's own face, before its text is baked.
    // [gdp PlayLayer::prepareCreateObjectsFromSetup :102082-102083 ->
    //  GameManager::loadFont :111381-111401; getFontFile :111421-111433]
    const ui = this.ui;
    if (ui) {
      const face = await ui.loadLevelFace(levelFontName(level.header.font));
      this.scene.setFont(face);
      this.levelFace = face && face.levelFont.font !== ui.levelFont("bigFont")?.levelFont.font ? levelFontName(level.header.font) : null;
    }
    // No sim yet, but the draw list still needs the trigger index to gather
    // what triggers move in from off screen; it is the one prepareSim and
    // createSim take from the same memo below. A level it fails on is drawn
    // without it and fails where it always has, in restart's createSim.
    let index: ReturnType<typeof triggerIndexOf> | undefined;
    try {
      index = triggerIndexOf(level, this.objects.table);
    } catch {
      index = undefined;
    }
    await this.scene.setLevel(level, this.objects.render, this.atlas, null, index);
    // Every icon the level can turn the player into, loaded now rather than
    // on the first portal, so entering a mode never blinks the player out
    // while its image arrives.
    await (pages ?? this.scene.preloadPlayerPages(modesOf(level, this.objects.table)));
    // The sound is decoded before the first attempt starts, so the first
    // death or trigger is not a frame late. An online level's id is no
    // official level's, so it passes none.
    const sound = this.audio.loadLevel(level, start.online || start.demo ? 0 : start.id, track);
    // While the sound loads, the level's trigger index and object set are
    // built for the first createSim, which takes them from the same memo.
    // A level they fail on fails there instead, as it always has.
    try {
      prepareSim(level, this.objects.table);
    } catch {
      // restart's createSim meets the same error.
    }
    await sound;
    this.restart();
    if (!this.stack.has("play")) this.stack.push(new PlayScreen(this));
  }

  /** The progress kept for the level being played, official or online. */
  runProgress(run: LevelRun): LevelProgress {
    // A daily, weekly or event copy keeps its own. [gdp GameStatsManager::getLevelKey :353650-353657]
    if (run.online) return this.save.onlineLevel(progressKey(run.online));
    return run.demo ? this.save.onlineLevel(run.id) : this.save.level(run.id);
  }

  /** SaveStore.recordAttempt, against the right table for the run. */
  recordRun(run: LevelRun, percent: number, coins: readonly number[] = []): boolean {
    return this.save.recordAttempt(run.online ? progressKey(run.online) : run.id, percent, run.practice, coins, run.online !== undefined || run.demo === true);
  }

  /** Keeps a platformer finish's points (`points` true) or time in ms, in the same table as recordRun. [gdp GJGameLevel::saveNewScore :287569-287600] */
  recordScore(run: LevelRun, value: number, points: boolean): void {
    this.save.recordScore(run.online ? progressKey(run.online) : run.id, value, points, run.online !== undefined || run.demo === true);
  }

  /** The stars a run's level awards: the game's table for an official level, the rating for an online one. */
  runStars(run: LevelRun): number {
    if (run.demo) return demoLevel(run.id)?.stars ?? 0;
    return run.online ? run.online.stars : (this.strings.facts(run.id)?.stars ?? 0);
  }

  /** The orbs a run's level gives for its whole run, before a completion's quarter more. */
  runOrbBase(run: LevelRun): number {
    return baseOrbs(run.id, this.runStars(run), !run.online && !run.demo);
  }

  /**
   * Pays the orbs a normal-mode run has earned by reaching `percent` when its
   * best was `before`, adds them to the total, and returns them.
   * [gdp PlayLayer::destroyPlayer :93263-93268; levelComplete :92829;
   *  GameStatsManager::awardCurrencyForLevel :356267-356340]
   */
  awardOrbs(run: LevelRun, before: number, percent: number): number {
    if (run.practice) return 0;
    const orbs = orbsFor(this.runOrbBase(run), this.runStars(run), before, percent);
    if (orbs > 0) {
      const total = this.orbTotal();
      this.save.set((save) => {
        save.totals.orbs = total + orbs;
      });
    }
    return orbs;
  }

  /**
   * The orbs earned in all. A save from before the total was kept counts it
   * up once from the bests: the official levels', and the saved online ones'.
   */
  orbTotal(): number {
    const save = this.save.get();
    if (save.totals.orbs >= 0) return save.totals.orbs;
    let total = 0;
    for (const [id, progress] of Object.entries(save.levels)) {
      const stars = this.strings.facts(Number(id))?.stars ?? 0;
      if (stars > 0) total += awardedOrbs(baseOrbs(Number(id), stars, true), progress.best);
    }
    for (const level of save.savedLevels) {
      const progress = save.online[progressKey(level)];
      if (progress && level.stars > 0) total += awardedOrbs(baseOrbs(level.id, level.stars, false), progress.best);
    }
    this.save.set((s) => {
      s.totals.orbs = total;
    });
    return total;
  }

  /** A fresh attempt at the level already loaded. */
  restart(): void {
    const run = this.run;
    if (!run) return;
    // An attempt's start is a safe point for Performance Mode to try a
    // sharper picture or more frames again. (A test's stand-in game, made
    // without the constructor, has no budget.)
    this.budget?.settle();
    const look = this.save.get().player;
    this.scene.player.choice = { ...look.icons };
    this.scene.player.glow = look.glow;
    // The shop's other run clips for the robot and the spider.
    // [gdp PlayerObject::init :162190-162192 (isItemEnabled 12:18, 12:19, 12:20)]
    const owned = this.save.get();
    this.scene.player.runClips = {
      robotSlow: shopItemOwned(owned, 12, 18),
      robotFast: shopItemOwned(owned, 12, 19),
      spiderFast: shopItemOwned(owned, 12, 20),
    };
    // A glow colour picked in the icon kit is both players' outline.
    // [gdp GJBaseGameLayer::createPlayer :417921-417929, :417979-417987]
    this.scene.player.glowColour = look.glowColour >= 0 ? this.strings.playerColour(look.glowColour) : null;
    this.scene.refreshPlayerPages();
    // Whether the game had started, which the replay counts as.
    const started = run.attempt > 0 || this.replayPending;
    this.replayPending = false;
    run.attempt++;
    run.cheated = false;
    const seed = this.mods.seed() ?? (Math.random() * 0x7fffffff) | 0;
    let sim: Sim;
    const spoof = this.mods.on("startposSwitcher") ? this.spoofedStarts.find((s) => s.key === this.startPosChoice) : undefined;
    const warm = spoof ?? run.startState;
    if (warm) {
      // The attempt's own seed, drawn before the load, which does not carry
      // one. [gdp PlayLayer::resetLevel :105790-105797, then :105898-105905]
      sim = warm.sim;
      // What the last attempt of this visit marked persistent is not in the
      // saved start: read before the load, put back after it.
      // [gdp GJEffectManager::resetEffects :488249, :488255-488272;
      //  loadFromState :491366-491402]
      const persistent = this.sim?.level === run.level ? this.sim.triggers.persistentCarry() : undefined;
      // Nor is whether the middleground is hidden, which a reset leaves as
      // the last attempt's Options trigger put it.
      // [gdp PlayLayer::toggleMGVisibility :87583-87591; resetLevelVariables
      //  :463035-463036 (the ground only)]
      const middleground = this.sim?.level === run.level ? this.sim.triggers.middlegroundCarry() : undefined;
      // Nor whether the attempt label is hidden.
      // [gdp PlayLayer::toggleHideAttempts :87699-87726 (+11643)]
      const hideAttempts = this.sim?.level === run.level ? this.sim.triggers.hideAttemptsCarry() : undefined;
      sim.restore(warm.snapshot);
      if (persistent) sim.triggers.keepPersistent(persistent);
      if (middleground) sim.triggers.keepMiddleground(middleground);
      if (hideAttempts !== undefined) sim.triggers.keepHideAttempts(hideAttempts);
      sim.triggers.reseed(seed);
      // [gdp PlayLayer::resetLevel :105953 -> GJBaseGameLayer::stopCameraShake :430790-430797]
      sim.triggers.stopShake();
      sim.triggers.attempt = run.attempt;
      sim.setPractice(run.practice);
      sim.spoofedStart = spoof !== undefined;
      // A spoofed start is a snapshot from partway through a run, whose
      // events this attempt must not count again.
      if (spoof) sim.events.length = 0;
    } else {
      // The screen effects this visit's last attempt left, which the game
      // resets rather than rebuilds, so some of them carry over.
      // [gdp resetLevelVariables :462991-462996]
      const previous = this.sim?.level === run.level ? this.sim.triggers.visual.shader : undefined;
      const persistent = this.sim?.level === run.level ? this.sim.triggers.persistentCarry() : undefined;
      // [gdp PlayLayer::toggleMGVisibility :87583-87591; resetLevelVariables
      //  :463035-463036 (the ground only)]
      const middleground = this.sim?.level === run.level ? this.sim.triggers.middlegroundCarry() : undefined;
      // [gdp PlayLayer::toggleHideAttempts :87699-87726 (+11643)]
      const hideAttempts = this.sim?.level === run.level ? this.sim.triggers.hideAttemptsCarry() : undefined;
      // A checkpoint object a player lit stays lit through a restart, unless
      // checkpoints are disabled. [gdp CheckpointGameObject::resetObject
      //  :312400-312416 ("0146")]
      const noCheckpoints = gvOn(this.save.get().settings, "0146");
      const litCheckpoints = this.sim?.level === run.level && !noCheckpoints ? [...this.sim.triggers.litCheckpoints] : undefined;
      sim = createSim(run.level, this.objects.table, {
        visuals: true,
        attempt: run.attempt,
        seed,
        player1: this.strings.playerColour(look.colour1),
        player2: this.strings.playerColour(look.colour2),
        practice: run.practice,
        noCheckpoints,
        litCheckpoints,
        shader: previous,
        persistent,
        middleground,
        hideAttempts,
        startPosition: this.mods.on("startposSwitcher") || this.startPosPicked ? this.startPosChoice : undefined,
      });
      if (sim.startPosition >= 0) run.startState = { sim, snapshot: sim.snapshot() };
    }
    this.currentStart = spoof ? spoof.key : sim.startPosition;
    this.sim = sim;
    // Which keys move which player: the level's 2-player flag and the
    // option that flips them.
    this.input.setPlayers(run.level.header.twoPlayer, gvOn(this.save.get().settings, "0010"));
    this.eventCursor = 0;
    this.checkpoints.length = 0;
    // [gdp PlayLayer::resetLevel :105787]
    this.checkpointQueued = false;
    // [gdp PlayerObject::resetObject :153630-153634; init :162592 with PlayLayer :417940-417942]
    this.autoPlacedTick = -1;
    this.flightCheckpoint = null;
    this.flySteps = 0;
    this.quickCheckpoints = gvOn(this.save.get().settings, "0068");
    run.attemptStartedAt = performance.now();
    // [gdp PlayLayer::resetLevel :105833 (+10704, the info label's Taps)]
    run.taps = 0;
    this.scene.useSim(sim);
    this.scene.resetInterpolation();
    this.scene.camera.reset(sim.state, sim.triggers.camera);
    // Every reset but the level's first puts the player back with its rings.
    // [gdp PlayLayer::resetLevel :105947-105951]
    if (run.attempt > 1 && !this.mods.on("noRespawnFlash")) this.scene.playSpawnEffect();
    run.attemptLabel = this.attemptLabelAt(run.attempt === 1 && !run.level.header.platformer);
    this.mods.attemptStarted(sim, seed);
    this.trackAttempt(sim);
    // A platformer that had started holds still for a moment, then starts
    // its music; any other attempt starts at once. A start position has
    // warmed the level up; the music starts where it got to.
    // [gdp PlayLayer::resetLevel :105994-106050; startGameDelayed :105470-105474]
    // A restart while the game is still waiting to start starts nothing: the
    // wait it was in runs on, and so does the guide.
    // [gdp PlayLayer::resetLevel :105994-105998 (+10992 left at 0, no
    //  music), :106036 (v45 0: no new delay); the layer's delayed startGame
    //  :106468-106474 is not stopped]
    const waiting = started ? this.startHold : 0;
    this.startHold = run.level.header.platformer && started ? PLATFORMER_START_HOLD : 0;
    if (waiting > 0) this.startHold = waiting;
    // The first attempt of the visit holds for a second before the game
    // starts; a two-player level shows its guide half a second in and holds
    // for two. [gdp PlayLayer::setupHasCompleted :106318-106341,
    //  :106465-106474; startGame :105444-105453]
    if (waiting === 0) this.guideTicks = -1;
    if (!started) {
      this.enterFadeTicks = 0;
      const guide = showsTwoPlayerGuide(run.level.header.twoPlayer, run.level.header.platformer, sim.startPosition >= 0 || sim.spoofedStart);
      if (guide) this.guideTicks = 0;
      this.startHold = firstStartHold(guide);
    }
    // Every reset holds two frames, and the sound waits for them: the music
    // and the level start together on the third.
    // [gdp PlayLayer::resetLevel :105779 (preResumeGame), :106055 (+11602);
    //  GJBaseGameLayer::tryResumeAudio :430193-430207]
    this.resume.preResume();
    this.resume.dropDeferred();
    if (this.startHold === 0) this.startAttemptAudio(sim);
  }

  /** The attempt's sound, started on the first frame that moves. */
  private startAttemptAudio(sim: Sim): void {
    this.resume.defer("attempt", () => {
      if (this.sim === sim) this.audio.startAttempt(sim, this.practiceMusic());
    });
  }

  /**
   * The way out of the pause menu: the level holds two frames, and its
   * sound comes back on the third with the first step. A level already
   * complete, or one that has been left, gets its sound back at once.
   * [gdp PlayLayer::resume :93522-93534 (+10978: resumeAllAudio now;
   *  otherwise preResumeGame and +11602)]
   */
  resumeFromPause(): void {
    if (!this.sim || this.sim.state.finished) {
      this.resume.waiting = false;
      this.audio.resumeLevel();
      return;
    }
    this.resume.preResume();
    this.resume.waiting = true;
  }

  /**
   * The end of a frame, after its steps. While the level's update runs:
   * past the hold the waiting sound comes back (a frame too short for a
   * step still does it); in the hold a started game spends one of its
   * frames. [gdp GJBaseGameLayer::update :469716-469720; getModifiedDelta
   *  :430227-430232]
   */
  private endFrame(): void {
    if (!this.sim || this.loading || !this.stack.ticks) return;
    if (this.resume.holding) this.resume.frame(this.startHold === 0);
    else this.tryResumeAudio();
  }

  /** [gdp GJBaseGameLayer::tryResumeAudio :430193-430207, from update :469716] */
  private tryResumeAudio(): void {
    this.resume.tryResume((this.resumeLevelAudio ??= () => this.audio.resumeLevel()));
  }

  /** What tryResumeAudio resumes, made on first use rather than every tick. */
  private resumeLevelAudio?: () => void;

  /**
   * Whether the music is practice's: in practice, unless Practice Music Sync
   * or the Practice Music Hack plays the level's song.
   * [gdp PlayLayer::toggleMusicInPractice :87478-87487 (+10909), read at
   *  :105531, :105776, :107470]
   */
  practiceMusic(): boolean {
    const run = this.run;
    return (run?.practice ?? false) && !run?.musicInPractice && !this.mods.on("practiceMusic");
  }

  /**
   * Practice from the pause menu: the run goes on where it is, to the practice
   * track. Leaving practice starts the level over, which `restart` does.
   * [gdp PlayLayer::togglePracticeMode :107451-107490]
   */
  enterPractice(): void {
    const run = this.run;
    if (!run || run.practice) return;
    run.practice = true;
    this.sim?.setPractice(true);
    if (this.practiceMusic()) this.audio.enterPractice();
  }

  /** Whether the run in progress may save: no cheat or safe mode in this attempt, nor on now. */
  runSaves(): boolean {
    return !(this.run?.cheated ?? false) && !this.mods.blocksSaving();
  }

  /** The mod menu's Instant Complete: the level ends now, and saves nothing. */
  instantComplete(): void {
    const sim = this.sim;
    const run = this.run;
    if (!sim || !run || !this.canStep) return;
    run.cheated = true;
    sim.finishNow();
  }

  /**
   * The start positions the switcher steps through, left to right: the
   * level's own by object index, and the spoofed ones by key.
   */
  startPositions(): number[] {
    const level = this.run?.level;
    if (!level) return [];
    if (this.startPosList?.level !== level) {
      const found = level.objects.filter((o) => o.id === START_POS_ID).sort((a, b) => a.x - b.x || a.index - b.index);
      this.startPosList = { level, indices: found.map((o) => o.index) };
    }
    if (this.spoofedStarts.length === 0) return this.startPosList.indices;
    const all = [
      ...this.startPosList.indices.map((key) => ({ key, x: level.objects[key].x })),
      ...this.spoofedStarts.map(({ key, x }) => ({ key, x })),
    ];
    return all.sort((a, b) => a.x - b.x).map((s) => s.key);
  }

  /**
   * The StartPos Spoofer: a start position where the player is now, keeping
   * the whole run as it stands, for the switcher to start from. Refused while
   * dead, finished, or anywhere but in play. Returns where it sits in the
   * switcher's list, from 1, or 0 when refused.
   */
  addSpoofedStart(): number {
    const sim = this.sim;
    if (!sim || !this.run || this.stack.top?.name !== "play" || sim.state.dead || sim.state.finished) return 0;
    const key = this.nextSpoofKey--;
    this.spoofedStarts.push({ key, x: sim.state.x, sim, snapshot: sim.snapshot() });
    return this.startPositions().indexOf(key) + 1;
  }

  private forgetSpoofedStarts(): void {
    this.spoofedStarts = [];
    this.nextSpoofKey = -2;
    this.currentStart = -1;
  }

  /**
   * The StartPos Switcher: the next start position along, or back to the
   * level's start past either end, and a fresh attempt from it. False when
   * the level has none.
   */
  switchStartPos(step: 1 | -1): boolean {
    const run = this.run;
    const all = this.startPositions();
    if (!run || all.length === 0) return false;
    const choices = [-1, ...all];
    const current = choices.indexOf(this.currentStart);
    this.startPosChoice = choices[(current + step + choices.length) % choices.length];
    run.startState = null;
    this.restart();
    return true;
  }

  /**
   * The pause menu's StartPos picker: a fresh attempt from the start position
   * at this object index, or from the level's start for -1.
   * [2209 PauseLayer::onResume → PlayLayer::switchToStartPosObject]
   */
  pickStartPos(index: number): void {
    const run = this.run;
    if (!run) return;
    this.startPosChoice = index;
    this.startPosPicked = true;
    run.startState = null;
    this.restart();
  }

  /**
   * The end screen's replay: the visit's attempts and jumps start over, and
   * practice ends, before a fresh attempt from the start whose label stands
   * above the camera's centre.
   * [gdp EndLevelLayer::onReplay :367255-367287 → delayedFullReset →
   *  PlayLayer::fullReset :107506-107537]
   */
  fullReset(): void {
    const run = this.run;
    if (!run) return;
    run.attempt = 0;
    run.jumps = 0;
    run.practice = false;
    this.replayPending = true;
    this.restart();
    run.attemptLabel = this.attemptLabelAt(true);
  }

  /**
   * Where the attempt label goes for the camera as it stands now: above its
   * centre for a level's first attempt, and 50 to the right of that for every
   * later one and for any attempt of a platformer.
   * [gdp PlayLayer::setupHasCompleted :106455-106461; updateAttempts
   *  :92478-92486]
   */
  private attemptLabelAt(first: boolean): { x: number; y: number } {
    const camera = this.scene.camera;
    const b = camera.bounds(0);
    return { x: b.x0 + camera.unitsWide / 2 + (first ? 0 : 50), y: b.y0 + camera.unitsHigh / 2 + 85 };
  }

  /**
   * Lays a checkpoint where the player is. Refused while dead, finished, or
   * outside practice — the same refusal the game's own button gets. Its
   * marker stands where the player is; in a platformer the one before it
   * stops showing.
   * [gdp PlayLayer::markCheckpoint, gd-ida-decomp.cpp:105241-105268 (the
   *  refusal is player 1's +1968, :105250; the marker before :105256-105264)]
   */
  placeCheckpoint(): boolean {
    const sim = this.sim;
    const run = this.run;
    if (!sim || !run || !run.practice || sim.state.dead || sim.state.finished) return false;
    this.storeCheckpoint({ snapshot: sim.snapshot(), tick: sim.tick, x: sim.state.x, y: sim.state.y });
    hidePreviousMarker(this.checkpoints, sim.platformer === true);
    // A checkpoint laid answers any press still waiting. [gdp PlayLayer::markCheckpoint :105266]
    this.checkpointQueued = false;
    return true;
  }

  /**
   * The checkpoint button and key: they only ask for a checkpoint. It is laid
   * after the frame's steps, where the player then is, and not at all if the
   * player has died by then. The press also drops the wait for an automatic
   * checkpoint, so one is not laid on top of it.
   * [gdp UILayer::onCheck :83630-83645 (removePendingCheckpoint :83643);
   *  PlayLayer::queueCheckpoint :91862-91866]
   */
  queueCheckpoint(): void {
    if (!this.sim || !this.run?.practice) return;
    this.checkpointQueued = true;
    // [gdp PlayerObject::removePendingCheckpoint :150611-150625, from UILayer::onCheck :83643]
    this.flightCheckpoint = null;
  }

  /**
   * Lays the checkpoint a press asked for, once a drawn frame, after that
   * frame's steps. A pause holds it: the game's postUpdate does not run under
   * the pause menu, so it is laid after the first frame back. A dead player
   * gets none, and the press is spent all the same.
   * [gdp PlayLayer::postUpdate :105306-105310; markCheckpoint :105250-105251]
   */
  private layQueuedCheckpoint(): void {
    if (!this.checkpointQueued || !this.stack.ticks || this.loading) return;
    this.checkpointQueued = false;
    this.placeCheckpoint();
  }

  /**
   * Keeps a checkpoint, and forgets the oldest once there are more than 50.
   * [gdp PlayLayer::storeCheckpoint :93925-93937; removeCheckpoint(…, 1)
   *  :93850-93861]
   */
  private storeCheckpoint(c: Checkpoint): void {
    storeCheckpoint(this.checkpoints, c);
  }

  /**
   * Takes the last checkpoint away, so a bad one can be undone; its marker
   * goes with it, and in a platformer's practice the one before shows again.
   * [gdp UILayer::onDeleteCheck :83671 → PlayLayer::removeCheckpoint(…, 0)
   *  :93837-93876]
   */
  removeCheckpoint(): boolean {
    const sim = this.sim;
    return removeLastCheckpoint(this.checkpoints, sim?.platformer === true && this.run?.practice === true, sim?.tick ?? 0);
  }

  /**
   * Back to the last checkpoint, or to the start when there is none. The
   * simulation, the camera, the trails and the sound all rewind together —
   * the music to the checkpoint's music clock; the jumps already counted
   * stay counted, because they happened.
   */
  respawn(): void {
    const sim = this.sim;
    const run = this.run;
    const last = this.checkpoints[this.checkpoints.length - 1];
    if (!sim || !run || !last) {
      this.restart();
      return;
    }
    const kept = sim.respawnFrom(last.snapshot);
    // A checkpoint starts the game at once. [gdp PlayLayer::resetLevel :106040-106042]
    this.startHold = 0;
    this.guideTicks = -1;
    run.attempt++;
    sim.triggers.attempt = run.attempt;
    this.eventCursor = Math.min(this.eventCursor, sim.events.length);
    // [gdp PlayerObject::resetObject :153630 (removePendingCheckpoint), :153633]
    this.autoPlacedTick = -1;
    this.flightCheckpoint = null;
    // [gdp PlayLayer::resetLevel :105787]
    this.checkpointQueued = false;
    this.scene.resetInterpolation();
    this.scene.camera.reset(sim.state, sim.triggers.camera);
    if (!this.mods.on("noRespawnFlash")) this.scene.playSpawnEffect();
    run.attemptLabel = this.attemptLabelAt(false);
    this.mods.respawned(sim);
    // The reset holds two frames; the checkpoint's sound comes back with
    // the first step. Practice's own track is never paused and plays on.
    // [gdp PlayLayer::resetLevel :105775-105779; loadFromCheckpoint
    //  :105531-105544 (+11602)]
    this.resume.preResume();
    this.resume.defer("respawn", () => {
      if (this.sim === sim) this.audio.respawn(sim, this.practiceMusic(), kept);
    });
    this.trackAttempt(sim);
  }

  /**
   * Tells the death tracker an attempt began: where it starts, and whether a
   * button is already down. [2209 PlayLayer::resetLevel +0x3794, +0x7b0]
   */
  private trackAttempt(sim: Sim): void {
    const run = this.run;
    if (!run?.tracker) return;
    const held = this.input.held || this.input.held2 || this.input.left || this.input.right;
    run.tracker.attemptStarted(Math.min(99, Math.max(0, Math.floor(Math.fround(Math.fround(sim.progress()) * 100)))), held, !this.runSaves(), sim.tick);
    this.trackerJump = held;
  }

  /** Whether a button was down at the last step, so the tracker sees each press once. */
  private trackerJump = false;
  /** Counts the presses for the info label's Taps. */
  private readonly presses = new PressCounter();

  /**
   * A line at the bottom of the screen for a moment, for a button whose
   * feature is not in this version. The game has no such thing — its buttons
   * all do something — so this is the port's, and it is kept small.
   */
  say(text: string): void {
    this.notice = { text, until: performance.now() + NOTICE_SECONDS * 1000 };
  }

  private notice: { text: string; until: number } | null = null;

  /** The button the pointer is holding down, for a screen whose button moves while held. */
  get heldButton(): string | null {
    return this.uiInput.heldId;
  }

  /** The object table, for a screen that runs a player of its own. */
  get objectTable(): ObjectData["table"] {
    return this.objects.table;
  }

  /** The achievements this port can see the player has earned. */
  earnedAchievements(): Set<string> {
    const p = progressOf(
      this.save.get(),
      (id) => this.strings.facts(id)?.stars ?? 0,
      (id) => this.strings.facts(id)?.demon ?? false,
    );
    const out = new Set<string>();
    for (const a of this.strings.achievements()) if (achieved(a.id, a, p) === true) out.add(a.id);
    return out;
  }

  /**
   * Shows the bar for every achievement earned since `before`, one after
   * another, with the game's chime. [gdp AchievementNotifier, AchievementBar]
   */
  announceAchievements(before: ReadonlySet<string>): void {
    for (const id of this.earnedAchievements()) {
      if (!before.has(id) && !this.achievementQueue.includes(id)) this.achievementQueue.push(id);
    }
  }

  private achievementQueue: string[] = [];
  private achievementShownAt = 0;

  private achievementWidgets(): Widget[] {
    const id = this.achievementQueue[0];
    if (id === undefined) return [];
    const now = performance.now();
    if (this.achievementShownAt === 0) {
      this.achievementShownAt = now;
      this.audio.ui("achievement");
    }
    const t = (now - this.achievementShownAt) / 1000;
    if (t >= ACHIEVEMENT_SECONDS) {
      this.achievementQueue.shift();
      this.achievementShownAt = 0;
      return [];
    }
    const facts = this.strings.achievements().find((a) => a.id === id);
    if (!facts) return [];
    const slide = Math.min(1, t / ACHIEVEMENT_SLIDE, (ACHIEVEMENT_SECONDS - t) / ACHIEVEMENT_SLIDE);
    const view = this.view;
    const w = Math.min(300, view.width - 40);
    const h = 48;
    const y = view.height - slide * (h + 8);
    const text = describeAchievement(id, facts, (n) => this.levelName(n), true);
    const reward = rewardLabel(facts.reward);
    const out: Widget[] = [
      { kind: "panel", rect: rect(view.width / 2 - w / 2, y, w, h), frame: FRAMES.panelDark, alpha: 0.95 },
      { kind: "text", x: view.width / 2, y: y + h - 16, text: "Achievement earned", font: "goldFont", scale: 0.5, align: "center" },
      { kind: "text", x: view.width / 2, y: y + (reward ? 20 : 14), text, scale: 0.3, align: "center", maxWidth: w - 20 },
    ];
    if (reward) out.push({ kind: "text", x: view.width / 2, y: y + 8, text: reward, font: "goldFont", scale: 0.35, align: "center", tint: UI_COLOURS.dim });
    return out;
  }

  /** The notice as a widget, or nothing once it has gone. */
  private noticeWidgets(): Widget[] {
    const n = this.notice;
    if (!n) return [];
    const left = (n.until - performance.now()) / 1000;
    if (left <= 0) {
      this.notice = null;
      return [];
    }
    const alpha = Math.min(1, left / 0.4);
    const view = this.view;
    const width = Math.min(view.width - 40, 60 + n.text.length * 7);
    return [
      { kind: "panel", rect: rect(view.width / 2 - width / 2, 8, width, 26), frame: FRAMES.panelDark, alpha: alpha * 0.9 },
      { kind: "text", x: view.width / 2, y: 15, text: n.text, scale: 0.3, align: "center", maxWidth: width - 16, alpha },
    ];
  }

  /** Ends the run and goes back to wherever the player came from. */
  endLevel(): void {
    // Leaving counts the attempt's play time. [2209 PlayLayer::onQuit: dtFlushCells, dtCommitPlaytime]
    const run = this.run;
    if (run?.tracker && this.sim) run.tracker.commit((this.sim.tick - run.tracker.startTick) / TICK_RATE, run.practice, !this.runSaves());
    this.audio.stopLevel();
    this.audio.setMusicSpeed(1);
    this.loop.timeScale = 1;
    this.mods.levelEnded();
    this.visualizer?.toggle(false);
    this.sim = null;
    this.run = null;
    this.forgetSpoofedStarts();
    this.startHold = 0;
    if (this.resume.clear()) this.audio.resumeLevel();
    this.guideTicks = -1;
    // Leaving drops the jumps no death or finish has added yet.
    this.jumpsPending = 0;
    this.scene.useSim(null);
    // The art the level brought in (its modes' icon pages, its background
    // and ground) is freed now that nothing draws it.
    this.scene.releaseLevelArt?.();
    this.save.flush();
  }

  /**
   * Whether the simulation is advancing right now.
   *
   * Both the tick and the frame need this and they must agree. When it is false
   * the frame has to stop interpolating: the camera's previous and current
   * positions stay frozen one tick apart while the loop keeps sweeping `alpha`
   * from 0 to 1 every frame, so the view oscillates between the two — a violent
   * shake on death, and a permanent one with the pause menu open, because that
   * state never ends.
   */
  get stepping(): boolean {
    return this.canStep && !this.mods.frozen && !this.resume.holding;
  }

  /** Whether the simulation may advance, the frame stepper aside: a level running, nothing in the way. */
  private get canStep(): boolean {
    const sim = this.sim;
    if (!sim || this.loading || !this.stack.ticks || this.startHold > 0) return false;
    return !sim.state.dead && !sim.state.finished;
  }

  /**
   * The two-player guide's opacity now, 0 to 1; 0 with none showing.
   * [gdp PlayLayer::showTwoPlayerGuide :87084-87174]
   */
  get twoPlayerGuide(): number {
    return this.guideTicks < 0 ? 0 : twoPlayerGuideAlpha(this.guideTicks / TICK_RATE - GUIDE_DELAY_SECONDS);
  }

  /** How black the screen is for the fade into the level, 0 to 1. */
  get enterFade(): number {
    return this.enterFadeTicks < 0 ? 0 : enterFadeAlpha(this.enterFadeTicks / TICK_RATE);
  }

  private tick(): void {
    const sim = this.sim;
    if (sim && this.enterFadeTicks >= 0 && !this.loading && this.stack.ticks) {
      if (++this.enterFadeTicks >= ENTER_FADE_SECONDS * TICK_RATE) this.enterFadeTicks = -1;
    }
    // The guide's fades are the layer's actions: a pause holds them.
    if (sim && this.guideTicks >= 0 && !this.loading && this.stack.ticks) {
      if (++this.guideTicks >= (GUIDE_DELAY_SECONDS + GUIDE_SECONDS) * TICK_RATE) this.guideTicks = -1;
    }
    if (sim && this.startHold > 0 && !this.loading && this.stack.ticks) {
      // The game's delay is an action on the layer, so a pause holds it too.
      if (--this.startHold === 0) this.startAttemptAudio(sim);
      return;
    }
    if (sim && !this.loading && this.stack.ticks) {
      // The hold's frames step nothing, and keep the presses queued; the
      // first frame past it brings the sound back before its first step.
      // [gdp GJBaseGameLayer::update :469716-469720; getModifiedDelta
      //  :430227-430232 (the frame's time is 0)]
      if (this.resume.holding) return;
      this.tryResumeAudio();
    }
    if (!sim || !this.canStep) {
      // No level is stepping, so nothing is queued for it; a restart empties
      // the queue. [gdp GJBaseGameLayer::resetLevelVariables :462980-462981]
      this.input.drop();
      return;
    }
    if (!this.mods.takeStep()) return;
    // Only ever set here, so once set the question need not be asked again
    // this attempt; blocksSaving only reads the switches.
    if (this.run && !this.run.cheated && this.mods.blocksSaving()) this.run.cheated = true;
    this.mods.prepare(sim);
    const [p1, p2] = this.mods.inputs(sim, this.input.input(1), this.input.input(2));
    const down = p1.jump || p2.jump || p1.left || p1.right;
    if ((down && !this.trackerJump) || p1.tap || p2.tap || p1.buttons?.includes(true) || p2.buttons?.includes(true)) this.run?.tracker?.pressed();
    this.trackerJump = down;
    // Each press counts once: outside a two-player level the input queues
    // every press for both players too, so only player 1's are counted then.
    // [gdp GJBaseGameLayer::handleButton :464007-464009]
    if (this.run && this.presses) this.run.taps = (this.run.taps ?? 0) + this.presses.countStep(p1, sim.state2 && this.run.level.header.twoPlayer ? p2 : null);
    const modeBefore = sim.state.mode;
    sim.step(p1, sim.state2 ? p2 : NO_INPUT);
    // Going into or out of a flying mode throws the waiting checkpoint away.
    // [gdp PlayerObject::removePendingCheckpoint :150611-150625, from
    //  toggleFlyMode :152824, toggleBirdMode :152935, toggleDartMode :153037,
    //  toggleSwingMode :152591]
    if (sim.state.mode !== modeBefore && (isFlyingMode(modeBefore) || isFlyingMode(sim.state.mode))) this.flightCheckpoint = null;
    // Player 1 dying just after an automatic checkpoint takes it back.
    // [gdp GJBaseGameLayer::checkCollisions :465005-465007;
    //  PlayerObject::removePlacedCheckpoint :143366-143379]
    if (this.run?.practice && sim.state.dead) this.removePlacedCheckpoint(sim);
    this.mods.stepped(sim);
    // A platformer's checkpoint object lays one down in practice and in a
    // normal run alike; a death goes back to it.
    // It goes through markCheckpoint like any other, so in practice the
    // marker before it stops showing; its own marker is moved to where the
    // respawn will be and never shown.
    // [gdp PlayLayer::postUpdate :105316 (markCheckpoint), :105337-105340
    //  (the marker's place), :105345-105346 (makeInvisible)]
    const laid = sim.takePlatformerCheckpoint();
    if (laid) {
      const at = sim.platformerCheckpointAt ?? sim.state;
      this.storeCheckpoint({ snapshot: laid, tick: sim.tick, x: at.x, y: at.y, hidden: true });
      hidePreviousMarker(this.checkpoints, sim.platformer === true && (this.run?.practice ?? false));
    }
    this.scene.tick(sim);
    this.countJumps(sim);
    if (this.run?.practice) this.autoCheckpoint(sim);
  }

  /** The jumps the game counts, into this visit's count and the pending total. */
  private countJumps(sim: Sim): void {
    const events = sim.events;
    if (this.eventCursor > events.length) this.eventCursor = events.length;
    let jumps = 0;
    const run = this.run;
    for (let i = this.eventCursor; i < events.length; i++) {
      const e = events[i];
      if (!countsAsJump(e)) continue;
      jumps++;
      if (run && e.player === 1) {
        run.p1Jumped = true;
        // The toggle and teleport orbs do not set it. [gdp PlayerObject::ringJump :160273, :160379]
        if (e.type === "orb" && e.detail !== "toggle" && e.detail !== "teleport") run.p1RingJumped = true;
      }
    }
    this.eventCursor = events.length;
    this.jumpsPending += jumps;
    if (this.run) this.run.jumps += jumps;
  }

  /** A death or a finish: the pending jumps go into the save's total. */
  commitJumps(): void {
    const n = this.jumpsPending;
    this.jumpsPending = 0;
    if (!(n > 0) || !this.runSaves()) return;
    const run = this.run;
    if (run) this.save.recordLevelJumps(run.id, n, run.online !== undefined || run.demo === true);
    else this.save.set((save) => void (save.totals.jumps += n));
  }

  /**
   * A death no later than 0.1 s after an automatic checkpoint was laid takes
   * the newest checkpoint away, whichever that is by then.
   * [gdp PlayerObject::removePlacedCheckpoint :143366-143379 (+1609), which
   *  calls PlayLayer::removeCheckpoint(0) :93837-93861 (the last one);
   *  updateCheckpointTest :150791-150796 (the 0.1 s)]
   */
  private removePlacedCheckpoint(sim: Sim): void {
    const at = this.autoPlacedTick;
    if (at < 0) return;
    this.autoPlacedTick = -1;
    if (sim.tick - at > AUTO_CHECKPOINT_UNDO_STEPS) return;
    this.removeCheckpoint();
  }

  /**
   * Practice's automatic checkpoints, once a step for player 1: on a landing
   * off a jump, pad, orb or flip, and every 20th step of a flying mode.
   * [gdp PlayerObject::updateCheckpointTest :150764-150798, called from
   *  GJBaseGameLayer::update :469992-469993]
   */
  private autoCheckpoint(sim: Sim): void {
    if (sim.takeCheckpointLanding()) this.tryPlaceCheckpoint(sim, true);
    if (isFlyingMode(sim.state.mode) && ++this.flySteps >= AUTO_CHECKPOINT_FLY_EVERY) {
      this.flySteps = 0;
      this.tryPlaceCheckpoint(sim, false);
    }
    if (this.autoPlacedTick >= 0 && sim.tick - this.autoPlacedTick > AUTO_CHECKPOINT_UNDO_STEPS) this.autoPlacedTick = -1;
    // The game goes on looking every 20th step while a flyer lies dead, with
    // the step count it compares stopped at the death. So a waiting
    // checkpoint already older than the gap is kept at the next look, before
    // the respawn; the steps do not run here once dead, so it is kept now.
    // [gdp PlayLayer::destroyPlayer :93190 (+10978 set); GJBaseGameLayer::
    //  processCommands :464109-464115 (+824 stops, +816 goes on);
    //  update :469896-469900, :469992-469993 (the test still runs);
    //  tryPlaceCheckpoint :150713-150727]
    if (sim.state.dead && !sim.platformer && isFlyingMode(sim.state.mode) && gvOn(this.save.get().settings, "0027")) {
      const waiting = this.flightCheckpoint;
      const gap = this.quickCheckpoints ? AUTO_CHECKPOINT_QUICK_GAP : AUTO_CHECKPOINT_GAP;
      if (waiting && sim.tick - waiting.tick > gap) {
        this.flightCheckpoint = null;
        this.storeCheckpoint(waiting);
      }
    }
  }

  /**
   * The automatic checkpoint's rule, while Auto-Checkpoints (0027) is ticked.
   * A ground mode that has landed lays one if there is none yet or the last
   * is more than 500 steps old (100 with Quick-Checkpoints). A flying mode
   * takes one under the same rule and keeps it only after flying that long
   * again; in a platformer it lays one at once, always 500 apart.
   * [gdp PlayerObject::tryPlaceCheckpoint :150642-150747]
   */
  private tryPlaceCheckpoint(sim: Sim, landed: boolean): void {
    if (!gvOn(this.save.get().settings, "0027")) return;
    const gap = this.quickCheckpoints ? AUTO_CHECKPOINT_QUICK_GAP : AUTO_CHECKPOINT_GAP;
    const last = this.checkpoints[this.checkpoints.length - 1];
    let place = false;
    if (isFlyingMode(sim.state.mode)) {
      if (sim.platformer) {
        // [:150680-150690]
        place = !last || sim.tick - last.tick > AUTO_CHECKPOINT_GAP;
      } else {
        // [:150699-150727] One taken while dead is never kept: its stamp
        // (+816) runs on while the count it is compared with (+824) stands
        // still, and the respawn drops it. So none is taken then.
        // [PlayLayer::createCheckpoint :105115; processCommands :464109-464115]
        if (!this.flightCheckpoint && (!last || sim.tick - last.tick > gap) && !sim.state.dead && !sim.state.finished) {
          this.flightCheckpoint = { snapshot: sim.snapshot(), tick: sim.tick, x: sim.state.x, y: sim.state.y };
        }
        const waiting = this.flightCheckpoint;
        if (waiting && sim.tick - waiting.tick > gap) {
          this.flightCheckpoint = null;
          this.storeCheckpoint(waiting);
        }
      }
    } else if (landed) {
      // [:150730-150741] The look also spends the flag a jump, pad, orb or
      // flip set (+1603), so one set since the landing waits for nothing.
      // [:150732]
      sim.spendCheckpointJump();
      place = !last || sim.tick - last.tick > gap;
    }
    // [:150692-150697]
    if (place && this.placeCheckpoint()) this.autoPlacedTick = sim.tick;
  }

  /**
   * One display refresh, after its ticks. Everything that keeps time runs on
   * every one; with `draw` false (Performance Mode's frame cap) only the
   * picture is skipped, and the canvas keeps the last one drawn.
   */
  private render(frameAlpha: number, dt: number, draw = true): void {
    // Pinned to the latest tick whenever the simulation is not advancing, so a
    // frozen frame is drawn where the player actually is rather than sliding
    // back and forth between the last two ticks.
    this.layQueuedCheckpoint();
    const alpha = this.stepping ? frameAlpha : 1;
    this.applyPerformance(draw);
    this.view = viewportFor(this.gl.gl.drawingBufferWidth, this.gl.gl.drawingBufferHeight);
    this.uiInput.setViewport(this.view);
    this.scene.camera.setAspect(this.view.width, this.view.height);
    this.applyMods();
    this.stack.update(dt);

    this.endFrame();
    if (this.sim) {
      const c = this.scene.camera.centre();
      // An attempt's sound still waiting has not taken the level's triggers yet.
      if (!this.resume.pending) this.audio?.update(this.sim, [c.x, c.y]);
      // The engine meters the buses every update while the option is on.
      // [gdp FMODAudioEngine::update :74802, :74817-74818]
      this.levelTap?.update(dt);
      // Practice's pulse is flat, which is what No Pulse wants too.
      if (this.audio && !this.loading) this.scene.pulse = this.audio.pulse(this.stack.freezesLevel ? 0 : dt, this.practiceMusic() || this.mods.on("noPulse"));
    }
    // Under the pause menu the level's own clock stops too, not only the
    // run: the colours, pulses, screen effects and particles hold still.
    this.scene.update(this.stack.freezesLevel ? 0 : dt);
    if (draw) {
      if (this.sim && !this.loading) {
        // Scene.draw clears to the level's own background colour itself.
        this.scene.draw(alpha);
      } else {
        const bg = this.scene.backgroundColor;
        this.gl.clear(bg.r, bg.g, bg.b);
      }
      // After the level and its screen effects, so a shader trigger never warps
      // the pause menu. Absent until the interface has loaded, which is the first
      // thing boot does but still a few frames in.
      const widgets = this.stack.build(this.view);
      widgets.push(...this.noticeWidgets(), ...this.achievementWidgets());
      this.ui?.draw(this.batch, this.view, widgets, (this.drawIconWidget ??= this.makeIconDrawer()), this.uiInput.heldId);
    }
    this.offerPerformance();
    this.backAtMenu();
    this.mods.frame();
  }

  /** The top screen's name at the last frame, to notice the main menu coming back. */
  private topWas: string | null = null;

  /**
   * The main menu is back on top with no level open: the one place where
   * starting the game over costs the player nothing, not even their place.
   *
   * So art that went stale where no reload was possible is put right here:
   * Performance Mode taken from the offer over a pause menu keeps the level
   * and its full-size art, and loads the smaller art on the way back through
   * this menu rather than at the next visit to the page.
   *
   * Otherwise the icon pages the menus brought in are let go: the icon kit
   * and the achievements list load a page for every part of them that is
   * looked at, 16 MB apiece, and nothing else ever frees one. This runs after
   * the frame's screens have updated, so the main menu has already asked for
   * its own runner's pages, which are among those kept
   * (Scene.releaseLevelArt).
   */
  private backAtMenu(): void {
    const top = this.stack.top?.name ?? null;
    // Not from the loading screen: nothing has been brought in yet.
    const back = top === "menu" && this.topWas !== null && this.topWas !== "menu" && this.topWas !== "loading";
    this.topWas = top;
    if (!back || this.sim || this.loading) return;
    if (this.reloadForTextures()) return;
    this.scene.releaseLevelArt?.();
  }

  /**
   * Offers Performance Mode, once for a save: when levels have been running
   * slowly with it off (`slowWatch`), or at the main menu when the browser
   * draws without the graphics card, which is slow before any level shows it.
   * Only over a menu, never over a level being played, and never again
   * whatever the answer: the save is marked before the question is shown, so
   * No, Escape and a closed page all count.
   */
  private offerPerformance(): void {
    // A test's stand-in game, made without the constructor, has no watch.
    if (!this.slowWatch || !this.ui) return;
    const settings = this.save.get().settings;
    if (settings.performanceAsked || performanceModeOn(settings)) return;
    const top = this.stack.top?.name;
    if (!top || !OFFER_OVER.has(top) || this.loading || this.graphicsLost) return;
    // A level that is open must be standing still under its menu.
    if (this.sim && !this.stack.freezesLevel) return;
    if (!this.slowWatch.slow && !(top === "menu" && softwareRenderer(this.gl.rendererName))) return;
    this.save.set((s) => {
      s.settings.performanceAsked = true;
    });
    this.save.flush();
    this.slowWatch.reset();
    this.stack.push(
      new ConfirmScreen(this, {
        title: "Performance Mode",
        text: "The game is running slowly on this device. Turn on <cy>Performance Mode</c>? The visuals get simpler and levels play exactly the same. You can change this in Settings, under Help.",
        cancel: "No",
        ok: "Turn On",
        width: OFFER_WIDTH,
        onOk: () => {
          this.save.set((s) => {
            s.settings.performanceMode = true;
          });
          this.save.flush();
          // The mode's smaller art needs the game loaded again, which is
          // free at a menu and never done over an open level: there the
          // mode's other savings start at once and the art waits for the
          // main menu (backAtMenu).
          this.reloadForTextures();
        },
      }),
    );
  }

  /**
   * Performance Mode's picture and frame savings (what the renderer leaves
   * out is applyMods'): the picture drawn at the screen's base resolution
   * rather than its high-DPI one, or lower when the device cannot keep up,
   * and drawn at most PERFORMANCE_FPS times a second, or half the screen's
   * rate when even that is too much (`budget`). The loop still runs every
   * refresh and the sim its own steps, so nothing here changes how the level
   * plays: only how often and how sharply it is drawn.
   */
  private applyPerformance(draw: boolean): void {
    const perf = performanceModeOn(this.save.get().settings);
    // A fresh start each time the mode is turned on or off: what the budget
    // learned belongs to the last stretch with the mode on.
    if (perf !== this.performanceWas) {
      this.performanceWas = perf;
      this.budget.reset();
      this.slowWatch?.reset();
      this.tellHost(perf || this.hostQuiet === true);
    }
    // The budget measures a level being played, nothing else: a menu's or a
    // loading level's frames say nothing about what the level costs.
    this.budget.playing = this.playing;
    // The pause menu is a safe point: nothing is moving under the player, so
    // a sharper picture or more frames can be tried again (an attempt's start
    // is the other, in restart). Not the menus outside a level: they are so
    // light that every probe would pass there, and each level would then
    // start at full cost and have to learn its way back down.
    if (this.sim && this.stack.freezesLevel) this.budget.settle();
    this.loop.budget = perf ? this.budget : null;
    this.loop.drawFps = perf ? this.budget.drawFps : 0;
    // Only on a frame that draws: a resize clears the canvas, and a frame
    // that skips its picture would show that blank.
    if (draw) this.gl.resize(perf ? this.budget.scale : 2);
  }


  /** The mod menu's switches that the loop, the sound and the renderer read, set once a frame. */
  private applyMods(): void {
    const mods = this.mods;
    const inLevel = this.sim !== null;
    const speed = inLevel ? mods.speed : 1;
    // A time warp above 1 runs more steps to the real second, each a whole
    // 240th; below 1 the steps keep coming and the sim shrinks them.
    // [gdp GJBaseGameLayer::getModifiedDelta :430237-430243]
    const warp = this.sim?.triggers.timeWarp ?? 1;
    this.loop.timeScale = speed * Math.max(1, warp);
    this.audio?.setMusicSpeed(mods.on("speedhackMusic") ? speed : 1);
    const settings = this.save.get().settings;
    // Performance Mode turns particles off and cuts back the renderer
    // (`Scene.lowDetail`) without writing the player's own choices.
    const perf = performanceModeOn(settings);
    this.scene.particlesEnabled = settings.particles && !perf && !mods.on("noParticles");
    this.scene.effectsEnabled = settings.shaders && !mods.on("noShaders");
    this.scene.lowDetail = perf;
    this.scene.orbGuide = settings.orbGuide;
    this.scene.orbScale = !gvOn(settings, "0140");
    this.scene.triggerOrbScale = !gvOn(settings, "0141");
    this.scene.portalGuide = !settings.disablePortalGuide;
    // The option changed while a level is open shows or hides the meters at
    // once; unchanged, nothing happens. [gdp :496852-496856 ->
    //  GJBaseGameLayer::toggleAudioVisualizer :434284-434286]
    if (inLevel) this.visualizer?.toggle(gvOn(settings, "0144"));
    const look = this.scene.mods;
    look.hidePlayer = mods.on("hidePlayer");
    look.noShake = mods.on("noShake");
    look.noWaveTrail = mods.on("noWaveTrail");
    look.noTrail = mods.on("noTrail");
    look.alwaysTrail = mods.on("alwaysTrail");
    look.noDeathEffect = mods.on("noDeathEffect");
    look.sameDualColour = mods.on("sameDualColour");
    look.rainbow = mods.on("rainbowIcon") ? mods.value("rainbowIcon") : 0;
  }

  /**
   * What a menu needs to draw an icon: the pages, the units, the colours, the
   * poses. Made once: each member reads the game as it is when an icon is
   * drawn, so it never goes stale.
   */
  private makeIconDrawer(): IconDrawer {
    const game = this;
    const art: IconArt = {
      get icons() {
        return game.icons;
      },
      unitOf: (page) => game.scene.iconUnits.get(page),
      colour: (index) => game.strings.playerColour(index),
      entity: (kind) => (kind === "robot" || kind === "spider" ? game.scene.player.entityFor(kind) : undefined),
    };
    return (w, out) => drawIcon(w, out, art);
  }

  /** The interface's icon drawer, made on the first frame. */
  private drawIconWidget?: IconDrawer;

  private key(e: KeyboardEvent, down: boolean): void {
    if (e.repeat) return;
    // Typing in the search box belongs to the box, P and Escape included.
    if (e.target instanceof HTMLInputElement) return;
    if (this.uiInput.key(e.code, down)) e.preventDefault();
  }

  start(): void {
    this.loop.start();
  }
}

/** localStorage, or a memory stand-in when the browser refuses it. */
function storage(): Storage {
  try {
    const probe = "__gd_probe__";
    window.localStorage.setItem(probe, "1");
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      clear: () => map.clear(),
      key: (i: number) => [...map.keys()][i] ?? null,
      get length() {
        return map.size;
      },
    } as Storage;
  }
}

/** Re-exported so a screen does not have to reach for the loader itself. */
export { uploadTexture };
