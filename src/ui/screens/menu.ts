// The loading screen and the main menu, laid out where the game lays them.
//
// Every position here is the game's own, from `MenuLayer::init` and
// `LoadingLayer::init`, measured from the window's edges the way the game
// measures them: the logo hangs 50 under the top, the three big buttons sit
// 10 above the centre and 110 apart, the row of round buttons stands 45 off
// the bottom, the social icons 22 in from the left. The sky behind cycles
// through the game's own sequence of colours and an icon in a random mode runs
// along the ground — tap it and it explodes, because that is what the menu is.

import type { IconKind } from "../../assets/iconTypes";
import { OFFICIAL_LEVELS } from "../../assets/levels";
import type { Game } from "../../game/game";
import { parseLevel } from "../../level/decode";
import type { GameMode, Level, Speed } from "../../level/types";
import { xSpeedFor } from "../../physics/constants";
import { createSim } from "../../physics/index";
import { STREAK_ON, TICK_RATE, type Sim } from "../../physics/types";
import { MINI_SCALE } from "../../physics/constants";
import { drawnSize } from "../../physics/sizeTween";
import { fetchAsset } from "../../assets/paths";
import type { ParticleFile } from "../../assets/miscTypes";
import { INSTANCE_FLOATS } from "../../engine/gl/spriteBatch";
import { playerChannelColours } from "../../render/colors";
import { EFFECT_FRAMES, type EffectArt, type EffectQuad } from "../../render/effects";
import { HardStreak } from "../../render/hardStreak";
import { PlayerParticles } from "../../render/playerParticles";
import { SwingFire } from "../../render/swingFire";
import { streakHead, streakStyle, TrailRenderer } from "../../render/trail";
import { clipFor, gravitySign, skeletalRate } from "../../render/player";
import { MENU_CUBE_SECRETS } from "../../save/unlocks";
import { FRAMES } from "../art";
import { hostConfig } from "../../online/hostConfig";
import { news } from "../../online/news";
import { NEWS_ACHIEVEMENT } from "../../save/unlocks";
import { picture } from "../pictures";
import { backArrow, label, openLink, spriteButton, type ArtLookup } from "../chrome";
import type { Tint } from "../draw";
import { groundEdge } from "../groundEdge";
import { UI_COLOURS } from "../render";
import type { Screen } from "../screen";
import type { UiViewport } from "../viewport";
import type { Widget } from "../widgets";
import { ConfirmScreen, richText } from "./alert";
import { CreatorScreen } from "./creator";
import { IconKitScreen } from "./iconKit";
import { LevelSelectScreen } from "./levelSelect";
import { NewsScreen } from "./news";
import { RewardsScreen } from "./rewards";
import { SettingsScreen } from "./settings";
import { AchievementsScreen, StatsScreen } from "./stats";

/** Where the menu's ground line is. [gdp MenuGameLayer::init :237826, GJGroundLayer at y 90] */
export const MENU_GROUND_TOP = 90;

/**
 * The sky's colours, in the order the menu cycles them: the game's blue first,
 * then seven entries of the player colour table, round and round.
 * [gdp MenuGameLayer::getBGColor, gd-ida-decomp.cpp:237020-237070]
 */
export const MENU_SKY_SEQUENCE: ReadonlyArray<number | null> = [null, 7, 8, 9, 10, 11, 1, 3];

/** How long each tint takes, and how long it stays. [gdp MenuGameLayer::updateColor, CCTintTo over 4 s] */
const SKY_STEP_SECONDS = 4;

/** The ground is the sky's colour at four fifths. [gdp MenuGameLayer::updateColor :237106] */
const GROUND_SHADE = 0.8;

/**
 * The game's links, which its buttons open in the browser.
 * [2209 MenuLayer::onRobTop, onFacebook, onTwitter, onYouTube, onTwitch,
 *  onDiscord; FLAlert_Clicked tag 3 for Newgrounds]
 */
export const MENU_LINKS = {
  robtop: "https://www.geometrydash.com",
  facebook: "https://www.facebook.com/geometrydash",
  twitter: "https://twitter.com/robtopgames",
  youtube: "https://www.youtube.com/user/RobTopGames",
  twitch: "https://www.twitch.tv/directory/category/geometry-dash",
  discord: "https://discord.com/invite/geometrydash",
  newgrounds: "https://www.newgrounds.com/audio",
} as const;

/**
 * The News button: the globe at 0.85, and where the red "!" sits on it — in
 * the sprite's own box, 163 x 140 px at hd, which is 81.5 x 70.
 * [2209 MenuLayer::init (scale 0x3f59999a); MenuLayer::updateNewsBadge:
 *  ((w - 8) * 0.8, h - 7), scale 0.8, z 10]
 */
export const NEWS_BUTTON = { scale: 0.85, w: 81.5, h: 70 };

/** Where the badge goes from the button's centre, on screen, and how big it is drawn. */
export function newsBadgeOffset(): { x: number; y: number; scale: number } {
  const { scale, w, h } = NEWS_BUTTON;
  return { x: ((w - 8) * 0.8 - w / 2) * scale, y: (h - 7 - h / 2) * scale, scale: 0.8 * scale };
}

/**
 * The hint arrows on a new save: 50 out and 50 down from the kit's and the
 * creator's buttons. [2209 MenuLayer::init]
 */
export const MENU_HINT = { dx: 50, dy: -50 };

function lerpTint(a: Tint, b: Tint, t: number): Tint {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

function shaded(c: Tint, by: number): Tint {
  return { r: c.r * by, g: c.g * by, b: c.b * by };
}

/**
 * Where the loading screen puts its pieces, from the window's centre: the bar
 * 60 under it, the tip 100 under it in gold at 0.7, wrapped at 440 before
 * scaling with 28 between lines, and the cocos2d-x mark in the bottom-right
 * corner at 0.6, RobTop's logo 80 over the title and fmod's mark 20 over
 * cocos2d-x's, at 0.6 too. [2209 LoadingLayer::init]
 */
export const LOADING_LAYOUT = {
  barDy: -60,
  tipDy: -100,
  tipScale: 0.7,
  tipWidth: 440,
  tipLine: 28,
  cocosRight: 34,
  cocosY: 13,
  cocosScale: 0.6,
  robtopDy: 80,
  fmodDy: 20,
  fmodScale: 0.6,
};

/** The loading screen's two marks that are pictures of their own, not on the interface page. */
export const LOADING_PICTURES = { robtop: "RobTopLogoBig_001", fmod: "fmodLogo" } as const;

/**
 * What the game shows while it decodes 142 MiB of art: the logo over the
 * blue sky, a bar, and one of the game's own loading tips picked the way the
 * game picks them, with RobTop's logo over the title and the fmod and
 * cocos2d-x marks in the corner. The first two come from the launch sheet as
 * pictures of their own (the interface page is full), and appear once fetched.
 * [2209 LoadingLayer::init, updateProgress]
 */
export class LoadingScreen implements Screen {
  readonly name = "loading";
  readonly opaque = true;
  private tip = "Loading resources";
  private progress = 0;

  constructor(private readonly game: Game) {}

  /** `what` names the step for whoever is loading; the game's screen shows only the bar and the tip. */
  step(_what: string, fraction: number): void {
    this.progress = fraction;
    // The tips only exist once the strings have loaded, which is most of the way
    // through; before that the game's own "Loading resources" is right anyway.
    this.tip = this.game.strings?.loadingTip(Math.floor(Math.random() * 100)) ?? this.tip;
  }

  build(view: UiViewport): Widget[] {
    const cx = view.width / 2;
    const cy = view.height / 2;
    const art = this.game.ui?.art;
    const logoWidth = art?.quad(FRAMES.logo)?.w ?? 425;
    const out: Widget[] = [];
    const L = LOADING_LAYOUT;
    // The sky alone, in the game's blue; the loading screen has no ground.
    out.push({ kind: "backdrop", tint: UI_COLOURS.menuBlue, groundTint: UI_COLOURS.menuBlue, offset: 0, groundTop: -1000 });
    out.push({ kind: "sprite", x: cx, y: cy, frame: FRAMES.logo, scale: Math.min(1, (view.width - 40) / logoWidth) });
    out.push({ kind: "sprite", x: view.width - L.cocosRight, y: L.cocosY, frame: FRAMES.cocosLogo, scale: L.cocosScale });
    const placed = (name: string, x: number, y: number, scale: number): void => {
      const pic = picture(name);
      if (!pic) return;
      const w = pic.w * scale;
      const h = pic.h * scale;
      out.push({ kind: "image", rect: { x: x - w / 2, y: y - h / 2, w, h }, image: pic.image });
    };
    placed(LOADING_PICTURES.robtop, cx, cy + L.robtopDy, 1);
    placed(LOADING_PICTURES.fmod, view.width - L.cocosRight, L.cocosY + L.fmodDy, L.fmodScale);
    out.push({
      kind: "progress",
      x: cx,
      y: cy + L.barDy,
      frame: FRAMES.sliderGroove,
      fillFrame: FRAMES.sliderBar,
      fillInset: { x: 2, y: 4 },
      value: this.progress,
      fill: { r: 255, g: 255, b: 255 },
    });
    // A TextArea centred on its point: each line centred, the block's middle at the point.
    const tip = richText(art ?? { quad: () => null }, this.tip, cx, cy + L.tipDy + 0, {
      font: "goldFont",
      scale: L.tipScale,
      maxWidth: L.tipWidth * L.tipScale,
      lineHeight: L.tipLine * L.tipScale,
      align: "center",
    });
    const lines = new Set(tip.map((w) => (w.kind === "text" ? w.y : 0))).size || 1;
    const lift = (lines * L.tipLine * L.tipScale) / 2;
    out.push(...tip.map((w) => (w.kind === "text" ? { ...w, y: w.y + lift } : w)));
    return out;
  }
}

/**
 * The icon that runs along the menu's ground: a player of the game's own, in
 * one of its eight modes, on a level with nothing in it.
 */
interface Runner {
  sim: Sim;
  /** Where the player's x of 0 is on the screen. */
  x0: number;
  mode: GameMode;
  /** The mode's own icon, and the cube a ship or UFO carries. */
  icon: number;
  cube: number;
  colour1: number;
  colour2: number;
  glow: boolean;
  /** Whether the button is down, as the last roll left it. */
  hold: boolean;
  /** Seconds alive, for the robot's and spider's animation. */
  clock: number;
}

/**
 * The modes a fresh runner can roll, in order, each with the roll it has to
 * come in under. One the runner already is is passed over for the next, and
 * past the last it is a cube. [gdp MenuGameLayer::resetPlayer :237246-237336]
 */
const MODE_ROLL: ReadonlyArray<readonly [number, GameMode]> = [
  [0.12, "ship"],
  [0.24, "ball"],
  [0.36, "ufo"],
  [0.48, "wave"],
  [0.6, "robot"],
  [0.7, "spider"],
  [0.8, "swing"],
];

/**
 * The speed a fresh runner rolls: 3x, 2x, half, 4x, else 1x.
 * [gdp MenuGameLayer::resetPlayer :237373-237403, the five speeds' time mods]
 */
function rollSpeed(): Speed {
  const r = Math.random();
  if (r < 0.2) return 3;
  if (r < 0.4) return 2;
  if (r < 0.6) return 0;
  if (r < 0.65) return 4;
  return 1;
}

/** How often the runner decides whether to hold the button. [gdp MenuGameLayer::init :237884, every 0.25 s] */
const JUMP_ROLL_SECONDS = 0.25;

/** How near a tap has to land to the runner to destroy it. [gdp MenuGameLayer::ccTouchBegan :237625-237628] */
const TAP_RADIUS = 30;
/** Taps this close to the left edge never count. */
const TAP_MIN_X = 50;

/** A square of the explosion. */
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  tint: Tint;
  alpha: number;
}

/** The music pulse the menu's player keeps. [gdp MenuGameLayer::init :237864] */
const MENU_PULSE = 0.5;

/**
 * The streak the menu's player wears: always the first, whatever the icon kit
 * says. MenuGameLayer::init sets the save's streak to 1 (and its glow off)
 * just to build the player, and puts them back straight after, so setupStreak
 * reads 1: streak_01_001, fading over 0.3 s, 10 wide, in colour 2, additive.
 * [gdp MenuGameLayer::init :237829-237838, :237874-237880; PlayerObject::
 *  setupStreak :160680-160696 (+1808), :160708-160766, blend :160803-160806]
 */
export const MENU_STREAK = streakStyle(1);

/** The disc that grows where the runner was destroyed. */
interface Burst {
  x: number;
  y: number;
  age: number;
  tint: Tint;
}

/**
 * The explosion: `explodeEffect.plist`, a hundred squares at once in the
 * runner's colour, and a disc from 10 to 90 over half a second.
 * [gdp MenuGameLayer::destroyPlayer :237559-237592; particles.json explodeEffect]
 */
const SPARKS = 100;
const SPARK_SPEED = 250;
const SPARK_SPEED_VARIANCE = 150;
const SPARK_LIFE_VARIANCE = 0.8;
const SPARK_SIZE = 10;
const SPARK_SIZE_VARIANCE = 5;
const SPARK_SPREAD = 10;
const BURST_FROM = 10;
const BURST_TO = 90;
const BURST_SECONDS = 0.5;

/** The icon kind that draws each mode. */
const MODE_ICON: Record<GameMode, IconKind> = {
  cube: "cube",
  ship: "ship",
  ball: "ball",
  ufo: "ufo",
  wave: "wave",
  robot: "robot",
  spider: "spider",
  swing: "swing",
};

/** A level with nothing in it, which the runner's player runs along. */
function emptyLevel(): Level {
  const level = parseLevel("kA13,0;");
  level.lengthUnits = 1e9;
  return level;
}

/** -1 to 1. */
function spread(): number {
  return Math.random() * 2 - 1;
}

export class MainMenuScreen implements Screen {
  readonly name = "menu";
  readonly opaque = true;
  /** How far the ground has scrolled, in units. */
  private travelled = 0;
  private skyIndex = Math.floor(Math.random() * MENU_SKY_SEQUENCE.length);
  private skyClock = 0;
  private runner: Runner | null = null;
  /** Steps of the runner's player owed to the clock, in 240ths of a second. */
  private runnerSteps = 0;
  private jumpClock = 0;
  /**
   * Set once a runner has been destroyed: a cube or robot jumps twice as
   * often from then on. [gdp MenuGameLayer::destroyPlayer :237552 (+324),
   *  read by tryJump :236822-236823]
   */
  private destroyedOne = false;
  private sparks: Spark[] = [];
  private bursts: Burst[] = [];
  /**
   * The runner's wave band. The menu's player keeps one HardStreak, laid each
   * step while it is a wave and redrawn every frame.
   * [gdp MenuGameLayer::update :237510 -> PlayerObject::updateEffects
   *  :142132-142135 (HardStreak::updateStroke)]
   */
  private readonly band = new HardStreak();
  /**
   * The runner's ribbon, laid in screen units like the band, so a ribbon left
   * behind by a destroyed runner fades where it was. A flying mode's toggle
   * turns it on (ship, UFO, wave, swing); the cube, ball, robot and spider
   * never get it on the menu's empty level. [gdp resetPlayer :237238-237336;
   *  toggleFlyMode :152875, toggleBirdMode :152975, toggleDartMode :153054,
   *  toggleSwingMode :152612]
   */
  private readonly trail = new TrailRenderer();
  /** The runner's pose as trackTrail hands it to streakHead, overwritten every step. */
  private readonly trailPose: Parameters<typeof streakHead>[0] = { x: 0, y: 0, mode: "cube", reversed: false, rotated: false, rotation: 0, flipped: false };
  /** The ribbon's clock: seconds of the runners' steps, across runners. */
  private trailClock = 0;
  /**
   * The runner's dust, fire, sparks, landing puffs and UFO burst: the
   * gameplay systems, which addAllParticles puts on the MenuGameLayer under
   * the player (z 39) and over it (z 61). [gdp MenuGameLayer::init :237843;
   *  PlayerObject::addAllParticles :141835-141890]
   */
  private readonly particles = new PlayerParticles();
  /** How many of the particles were baked this frame, and how many of them go under the icon. */
  private particleCount = 0;
  private particleUnder = 0;
  /** Only for which side a swing burns on, which its sparks follow; the icon draws no flames. */
  private readonly swing = new SwingFire();
  /** The interface page as effect art (the streaks and the square), once it is up. */
  private effects: EffectArt | null = null;
  private particlesLoading = false;

  constructor(private readonly game: Game) {}

  /** The streak and particle art, and particles.json once, when the interface's page is up. */
  private effectArt(): EffectArt | null {
    if (this.effects) return this.effects;
    const art = this.game.ui?.levelArt?.()?.art ?? null;
    if (!art) return null;
    this.effects = art;
    const square = art.quad(EFFECT_FRAMES.white);
    if (square && !this.particlesLoading) {
      this.particlesLoading = true;
      fetchAsset<ParticleFile>("particles.json")
        .then((file) => this.loadParticles(file, square))
        .catch(() => undefined);
    }
    return art;
  }

  /** Builds the runner's particle systems. */
  loadParticles(file: ParticleFile, square: EffectQuad): void {
    this.particles.load(file, square);
  }

  enter(): void {
    void this.game.audio.playMenuMusic("menu");
    this.runner = this.newRunner();
    this.bindRunnerPages();
    // Checks for news once a session, for the badge. [2209 MenuLayer::init: tryUpdateNewsFeed]
    void news.update();
  }

  /** The kinds a runner draws: its mode's own and, in a ship or UFO, the cube. */
  private runnerIcons(r: Runner): Array<{ kind: IconKind; id: number }> {
    const kind = MODE_ICON[r.mode];
    const out = [{ kind, id: r.icon }];
    if (r.mode === "ship" || r.mode === "ufo") out.push({ kind: "cube", id: r.cube });
    return out;
  }

  private runnerPages(r: Runner): number[] {
    const pages: number[] = [];
    for (const { kind, id } of this.runnerIcons(r)) {
      const icon = this.game.icons?.icon(kind, id);
      if (icon && !pages.includes(icon.page)) pages.push(icon.page);
    }
    return pages;
  }

  /** The runner's icon pages have to be on a unit before it can be drawn. */
  private bindRunnerPages(): void {
    const r = this.runner;
    if (r) void this.game.scene.bindPages(this.runnerPages(r));
  }

  /** A random icon of `kind`, as the game rolls one from the whole set. */
  private randomIcon(kind: IconKind): number {
    const ids = this.game.icons?.file.kinds[kind]?.icons.map((i) => i.id).filter((id) => id >= 1) ?? [1];
    return ids[Math.floor(Math.random() * ids.length)] ?? 1;
  }

  /**
   * A fresh runner off the left edge: a random mode, icon and pair of
   * colours, one in five with its glow, one in ten mini, at a random speed.
   * [gdp MenuGameLayer::resetPlayer, gd-ida-decomp.cpp:237215-237410]
   */
  private newRunner(): Runner {
    const colours = this.game.strings?.playerColourCount ?? 1;
    const glow = Math.random() > 0.8;
    const colour1 = Math.floor(Math.random() * colours);
    const colour2 = Math.floor(Math.random() * colours);
    const roll = Math.random();
    const previous = this.runner?.mode;
    let mode: GameMode = "cube";
    for (const [limit, candidate] of MODE_ROLL) {
      if (roll < limit && candidate !== previous) {
        mode = candidate;
        break;
      }
    }
    const mini = Math.random() <= 0.1;
    // The old runner's band goes with it; a wave starts its own where it
    // comes in. [gdp MenuGameLayer::resetPlayer :237405-237410 (resetStreak,
    //  placeStreakPoint, updateEffects(0))]
    this.band.reset();
    // resetAllParticles: what is in the air goes at once, and each system
    // starts over for the new mode and size. The ribbon is not touched: the
    // old one stops laying and fades where it is, or is dropped at once by
    // a flyer's first point, more than 50 away.
    // [gdp resetPlayer :237203-237214 (deactivateStreak, deactivateParticle,
    //  resetAllParticles :142181-142198); CCMotionStreak::update :836485-836500]
    this.particles.reset();
    this.particleCount = 0;
    this.particleUnder = 0;
    this.swing.clear();
    const sim = createSim(emptyLevel(), this.game.objectTable, {
      visuals: false,
      start: { x: 0, y: 15, mode, speed: rollSpeed(), mini },
    });
    this.runnerSteps = 0;
    return {
      sim,
      x0: -100 - Math.random() * 500,
      mode,
      icon: this.randomIcon(MODE_ICON[mode]),
      cube: this.randomIcon("cube"),
      colour1,
      colour2,
      glow,
      hold: false,
      clock: 0,
    };
  }

  /**
   * Whether the runner holds the button for the next quarter second: a chance
   * per mode, by how high it is. The ball and the spider never press; a ship
   * only low down, a wave always at the bottom and never at the top.
   * [gdp MenuGameLayer::tryJump :236798-236891]
   */
  private rollJump(r: Runner): void {
    const s = r.sim.state;
    const top = this.game.view.height - MENU_GROUND_TOP;
    let chance = this.destroyedOne ? 0.4 : 0.2;
    switch (s.mode) {
      case "ship":
        chance = s.y < 115 ? 0.3 : 0;
        break;
      case "ball":
      case "spider":
        chance = -1;
        break;
      case "ufo":
        chance = s.y < 215 ? 0.4 : 0;
        break;
      case "wave":
        chance = s.y < 75 ? 1 : s.y > top - 75 ? 0 : 0.5;
        break;
      case "swing":
        chance = (!s.flipped && s.y < 60) || (s.flipped && s.y > 120) ? 0.9 : 0;
        break;
    }
    const flying = s.mode === "ship" || s.mode === "ufo" || s.mode === "wave" || s.mode === "swing";
    r.hold = Math.random() <= chance && (s.onGround || flying);
  }

  update(dt: number): void {
    // The ground travels at the cube's own 1x speed, and the sky at a tenth of
    // it. [gdp MenuGameLayer::update :237490-237509]
    this.travelled += xSpeedFor(1) * 60 * dt;
    this.skyClock += dt;
    if (this.skyClock >= SKY_STEP_SECONDS) {
      this.skyClock -= SKY_STEP_SECONDS;
      this.skyIndex = (this.skyIndex + 1) % MENU_SKY_SEQUENCE.length;
    }
    this.stepRunner(dt);
    this.stepEffects(dt);
    // The level draws its player off the same units. Coming back from one
    // uncovers this screen without entering it again, so the runner's pages
    // have to be checked for rather than assumed.
    const r = this.runner;
    if (r && this.runnerPages(r).some((page) => !this.game.scene.iconUnits.has(page))) this.bindRunnerPages();
  }

  private stepRunner(dt: number): void {
    const r = this.runner;
    if (!r) return;
    // A long stall (a hidden tab) is not caught up step by step.
    const wall = Math.min(dt, 0.1);
    r.clock += wall;
    this.jumpClock += wall;
    if (this.jumpClock >= JUMP_ROLL_SECONDS) {
      this.jumpClock %= JUMP_ROLL_SECONDS;
      this.rollJump(r);
    }
    this.runnerSteps += wall * TICK_RATE;
    while (this.runnerSteps >= 1) {
      this.runnerSteps -= 1;
      r.sim.step({ jump: r.hold, left: false, right: false });
      this.trailClock += 1 / TICK_RATE;
      this.trackBand(r);
      this.trackTrail(r);
    }
    this.stepParticles(r, wall);
    if (r.x0 + r.sim.state.x > this.game.view.width + 100) {
      this.runner = this.newRunner();
      this.bindRunnerPages();
    }
  }

  private stepEffects(dt: number): void {
    for (const s of this.sparks) {
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    this.sparks = this.sparks.filter((s) => s.age < s.life);
    for (const b of this.bursts) b.age += dt;
    this.bursts = this.bursts.filter((b) => b.age < BURST_SECONDS);
  }

  /**
   * One step of the band, on the screen: a wave lays it, nothing else does.
   * It wears the runner's colour 1, and draws additive unless the saved
   * colour 1 is black, as the menu's player is built from the save.
   * [gdp PlayerObject::setupStreak :160812-160818; updateGlowColor
   *  :146213-146224 (the band's colour off the icon)]
   */
  private trackBand(r: Runner): void {
    const at = this.runnerAt(r);
    const strings = this.game.strings;
    const colour = strings ? strings.playerColour(r.colour1) : { r: 255, g: 255, b: 255 };
    const saved = strings ? strings.playerColour(this.game.save.get().player.colour1) : colour;
    const additive = !(saved.r === 0 && saved.g === 0 && saved.b === 0);
    this.band.track(
      { x: at.x, y: at.y, laying: r.mode === "wave", reversed: false },
      r.clock,
      { x0: 0, x1: this.game.view.width },
      r.sim.state.mini ? 0.6 : 1,
      additive,
      colour,
    );
  }

  /**
   * One step of the ribbon, from the same point a level lays it from. A
   * runner in a mode the menu turns it on for lays; any other lets what is
   * there fade.
   */
  private trackTrail(r: Runner): void {
    const s = r.sim.state;
    const at = this.runnerAt(r);
    // Only what streakHead reads, rather than a copy of the whole state 240 times a second.
    const pose = this.trailPose;
    pose.x = at.x;
    pose.y = at.y;
    pose.mode = s.mode;
    pose.reversed = s.reversed;
    pose.rotated = s.rotated;
    pose.rotation = s.rotation;
    pose.flipped = s.flipped;
    const head = streakHead(pose, s.mini ? MINI_SCALE : 1, false, drawnSize(s));
    this.trail.track(head, this.trailClock, s.streak === STREAK_ON && !s.dead, MENU_STREAK);
    this.swing.step(s, this.trailClock);
  }

  /**
   * A frame of the runner's particles, in its own colours strengthened as a
   * level's P1 and P2 are, in the player's own units (drawn moved onto the
   * screen). [gdp MenuGameLayer::update :237461-237481 (PlayerObject::update,
   *  hitGround); updateGlowColor :146162-146212]
   */
  private stepParticles(r: Runner, dt: number): void {
    this.particleCount = 0;
    this.particleUnder = 0;
    this.effectArt();
    if (!this.particles.ready) return;
    const strings = this.game.strings;
    if (strings) {
      const strong = playerChannelColours(strings.playerColour(r.colour1), strings.playerColour(r.colour2));
      this.particles.tint(strong.p1, strong.p2);
    }
    this.particleCount = this.particles.frame(r.sim.state, false, dt, this.swing.burning);
    this.particleUnder = Math.min(this.particleCount, this.particles.underCount);
  }

  /** Where the runner is on the screen. */
  private runnerAt(r: Runner): { x: number; y: number } {
    return { x: r.x0 + r.sim.state.x, y: MENU_GROUND_TOP + r.sim.state.y };
  }

  /**
   * A tap on the runner destroys it. Cube 55 and cube 50, full size, each
   * earn an achievement of their own as well.
   * [gdp MenuGameLayer::ccTouchBegan :237610-237659]
   */
  onTouch(x: number, y: number): boolean {
    const r = this.runner;
    if (!r || x <= TAP_MIN_X) return false;
    const at = this.runnerAt(r);
    if (Math.hypot(at.x - x, at.y - y) > TAP_RADIUS) return false;
    const s = r.sim.state;
    const secret = s.mode === "cube" && !s.mini ? (MENU_CUBE_SECRETS[r.cube] ?? null) : null;
    this.destroyRunner(r, at, secret);
    return true;
  }

  /** [gdp MenuGameLayer::destroyPlayer :237527-237594] */
  private destroyRunner(r: Runner, at: { x: number; y: number }, secret: string | null): void {
    const before = this.game.earnedAchievements();
    this.destroyedOne = true;
    this.game.save.recordMenuKill(secret);
    this.game.audio.ui("menuDeath", 0.5);
    const base = this.game.strings.playerColour(r.colour1);
    const channel = (v: number): number => Math.max(0, Math.min(255, v + spread() * 0.1 * 255));
    for (let i = 0; i < SPARKS; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = SPARK_SPEED + spread() * SPARK_SPEED_VARIANCE;
      this.sparks.push({
        x: at.x + spread() * SPARK_SPREAD,
        y: at.y + spread() * SPARK_SPREAD,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        age: 0,
        life: Math.max(0, spread() * SPARK_LIFE_VARIANCE),
        size: Math.max(0, SPARK_SIZE + spread() * SPARK_SIZE_VARIANCE),
        tint: { r: channel(base.r), g: channel(base.g), b: channel(base.b), additive: true },
        alpha: Math.max(0, Math.min(1, 1 + spread() * 0.5)),
      });
    }
    this.bursts.push({ x: at.x, y: at.y, age: 0, tint: { r: base.r, g: base.g, b: base.b, additive: true } });
    this.runner = this.newRunner();
    this.bindRunnerPages();
    this.game.announceAchievements(before);
  }

  /**
   * The disc and the squares of the last destructions. The disc fades as it
   * grows; each square fades to nothing and shrinks to nothing over its
   * life, which is what the plist's black, size-0 finish does under additive
   * blending.
   */
  private explosion(art: ArtLookup): Widget[] {
    const out: Widget[] = [];
    const circle = art.quad(FRAMES.circle)?.w ?? 1;
    for (const b of this.bursts) {
      const t = b.age / BURST_SECONDS;
      const radius = BURST_FROM + (BURST_TO - BURST_FROM) * t;
      out.push({ kind: "sprite", x: b.x, y: b.y, frame: FRAMES.circle, scale: (radius * 2) / circle, tint: b.tint, alpha: 1 - t });
    }
    const square = art.quad(FRAMES.white)?.w ?? 1;
    for (const p of this.sparks) {
      const left = 1 - p.age / p.life;
      const tint = { r: p.tint.r * left, g: p.tint.g * left, b: p.tint.b * left, additive: true };
      out.push({ kind: "sprite", x: p.x, y: p.y, frame: FRAMES.white, scale: (p.size * left) / square, tint, alpha: p.alpha });
    }
    return out;
  }

  /** The sky right now: the colour it is leaving blended into the one it is reaching. */
  private skyTint(): Tint {
    const pick = (i: number): Tint => {
      const entry = MENU_SKY_SEQUENCE[i % MENU_SKY_SEQUENCE.length];
      if (entry === null || !this.game.strings) return UI_COLOURS.menuBlue;
      return this.game.strings.playerColour(entry);
    };
    const from = pick((this.skyIndex + MENU_SKY_SEQUENCE.length - 1) % MENU_SKY_SEQUENCE.length);
    const to = pick(this.skyIndex);
    return lerpTint(from, to, Math.min(1, this.skyClock / SKY_STEP_SECONDS));
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? { quad: () => null };
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const cy = h / 2;
    const sky = this.skyTint();
    const out: Widget[] = [];

    // The sky first; the ground goes over the runner and everything it leaves,
    // as the ground layer is at z 100 in the MenuGameLayer, over the player
    // (60), its particles (39, 61), its streaks and the explosion.
    // [gdp MenuGameLayer::init :237771 (background, z -100), :237819-237826
    //  (ground, z 100), :237842 (player, z 60)]
    const groundTint = shaded(sky, GROUND_SHADE);
    out.push({ kind: "backdrop", tint: sky, groundTint, offset: this.travelled, groundTop: MENU_GROUND_TOP, noGround: true });

    const r = this.runner;
    if (r) {
      const s = r.sim.state;
      const at = this.runnerAt(r);
      // The ribbon, then the band, both under the icon. The ribbon takes the
      // runner's colour 2 and adds; the menu holds its player's pulse at 0.5.
      // [gdp setupStreak :160769-160772, :160803-160818; updateGlowColor
      //  :146213-146216; MenuGameLayer::init :237864 (+2156 = 0.5);
      //  PlayerObject::update :161151-161153; toggleDartMode :153086-153092]
      const effects = this.effects;
      const streakQuad = effects?.quad(MENU_STREAK.frame);
      if (streakQuad && !this.trail.empty) {
        const colour = this.game.strings ? this.game.strings.playerColour(r.colour2) : { r: 255, g: 255, b: 255 };
        const width = MENU_STREAK.stroke * (s.mini ? MINI_SCALE : 1) * (s.mode === "wave" ? 0.8 : 1);
        const count = this.trail.build(streakQuad, colour, this.trailClock, true, width, MENU_STREAK.fade);
        if (count > 0) out.push({ kind: "instances", x: 0, y: 0, data: this.trail.data, count });
      }
      const white = art.quad(FRAMES.white);
      if (white && !this.band.empty) {
        const count = this.band.build(white, r.clock, MENU_PULSE, at);
        if (count > 0) out.push({ kind: "instances", x: 0, y: 0, data: this.band.data, count });
      }
      // The particles under the player, in its own units moved onto the screen.
      const data = this.particles.data;
      if (this.particleUnder > 0) out.push({ kind: "instances", x: r.x0, y: MENU_GROUND_TOP, data, count: this.particleUnder });
      // The explosion is z 0 and 1, under the player too. [gdp destroyPlayer :237559-237591]
      out.push(...this.explosion(art));
      const kind = MODE_ICON[r.mode];
      const entity = kind === "robot" || kind === "spider" ? this.game.scene.player.entityFor(kind) : undefined;
      out.push({
        kind: "icon",
        x: at.x,
        y: at.y,
        iconKind: kind,
        iconId: r.icon,
        scale: s.mini ? 0.6 : 1,
        rotation: s.rotation,
        // The swing stays upright when gravity flips, as it does in a level.
        flipY: gravitySign(r.mode, s.flipped) < 0,
        rider: r.mode === "ship" || r.mode === "ufo" ? r.cube : undefined,
        clip: entity ? clipFor(s, entity) : undefined,
        // A mini robot's or spider's clips play faster, as in a level.
        // [gdp PlayerObject::updateRobotAnimationSpeed :150268-150302]
        clipSeconds: r.clock * (entity ? skeletalRate(s.mode, s.speed, s.mini) : 1),
        colour1: r.colour1,
        colour2: r.colour2,
        glow: r.glow,
      });
      // The rest over it: the ship's floor sparks and the landing puffs.
      const over = this.particleCount - this.particleUnder;
      if (over > 0) {
        out.push({ kind: "instances", x: r.x0, y: MENU_GROUND_TOP, data: data.subarray(this.particleUnder * INSTANCE_FLOATS), count: over });
      }
    } else {
      out.push(...this.explosion(art));
    }

    out.push({ kind: "backdrop", tint: sky, groundTint, offset: this.travelled, groundTop: MENU_GROUND_TOP, noSky: true });
    out.push(...groundEdge(view, MENU_GROUND_TOP));

    const logoWidth = art.quad(FRAMES.logo)?.w ?? 425;
    out.push({ kind: "sprite", x: cx, y: h - 50, frame: FRAMES.logo, scale: Math.min(1, (w - 20) / logoWidth) });

    // A new save's hints, until the kit and the creator have each been opened. [2209 MenuLayer::init]
    const opened = this.game.save.get().menuOpened;
    if (!opened.garage) out.push({ kind: "sprite", x: cx - 110 - MENU_HINT.dx, y: cy + 10 + MENU_HINT.dy, frame: FRAMES.hintCharacterSelect });
    if (!opened.creator) out.push({ kind: "sprite", x: cx + 110 + MENU_HINT.dx, y: cy + 10 + MENU_HINT.dy, frame: FRAMES.hintLevelEditor });

    // The three big buttons. [gdp MenuLayer::init :81936-81975]
    out.push(...spriteButton(art, "play", cx, cy + 10, FRAMES.play));
    out.push(...spriteButton(art, "icons", cx - 110, cy + 10, FRAMES.garage));
    out.push(...spriteButton(art, "creator", cx + 110, cy + 10, FRAMES.creator));

    // Who hosts this copy, under the play button (host-config.json). Not the game's own.
    const { hostedBy } = hostConfig();
    if (hostedBy) {
      const playHalf = (art.quad(FRAMES.play)?.h ?? 110) / 2;
      out.push(label(art, `Hosted by ${hostedBy}`, cx, cy + 10 - playHalf - 12, { font: "goldFont", scale: 0.5, maxWidth: 200 }));
    }

    // The row along the bottom, 5 apart and centred. [:81996-82024]
    const row: Array<{ id: string; frame: string }> = [
      { id: "achievements", frame: FRAMES.achievements },
      { id: "settings", frame: FRAMES.options },
      { id: "stats", frame: FRAMES.stats },
      { id: "newgrounds", frame: FRAMES.newgrounds },
    ];
    const widths = row.map((b) => art.quad(b.frame)?.w ?? 50);
    const total = widths.reduce((a, b) => a + b, 0) + 5 * (row.length - 1);
    let x = cx - total / 2;
    row.forEach((b, i) => {
      out.push(...spriteButton(art, b.id, x + widths[i] / 2, 45, b.frame));
      x += widths[i] + 5;
    });

    // RobTop's mark and the five social buttons, bottom left. [:82026-82090]
    out.push(...spriteButton(art, "robtop", 50, 25, FRAMES.robtop, { scale: 0.8, sizeMult: 1.1 }));
    const social = { scale: 0.8, sizeMult: 1.5 };
    out.push(...spriteButton(art, "facebook", 22, 55, FRAMES.facebook, social));
    out.push(...spriteButton(art, "twitter", 51, 55, FRAMES.twitter, social));
    out.push(...spriteButton(art, "youtube", 80, 55, FRAMES.youtube, social));
    out.push(...spriteButton(art, "twitch", 109, 55, FRAMES.twitch, social));
    out.push(...spriteButton(art, "discord", 109, 26, FRAMES.discord, social));

    // The News globe bottom right, with its "!" while there is news the
    // player has not seen; the daily chest at the right edge.
    // [2209 MenuLayer::init, updateNewsBadge; :82257-82268]
    out.push(...spriteButton(art, "news", w - 43, 45, FRAMES.news, { scale: NEWS_BUTTON.scale }));
    if (news.hasUnread(this.game.save.get().newsReadId)) {
      const badge = newsBadgeOffset();
      out.push({ kind: "sprite", x: w - 43 + badge.x, y: 45 + badge.y, frame: FRAMES.exMark, scale: badge.scale, pressedBy: "news" });
    }
    out.push(...spriteButton(art, "daily", w - 40, cy + 20, FRAMES.daily, { sizeMult: 1.5 }));
    return out;
  }

  onPress(id: string): boolean {
    const forward = (screen: Screen): boolean => {
      this.game.audio.ui("play");
      this.game.stack.push(screen);
      return true;
    };
    switch (id) {
      case "play":
        return forward(new LevelSelectScreen(this.game));
      case "icons":
        this.game.save.markMenuOpened("garage");
        return forward(new IconKitScreen(this.game));
      case "creator":
        this.game.save.markMenuOpened("creator");
        return forward(new CreatorScreen(this.game));
      case "settings":
        return forward(new SettingsScreen(this.game));
      case "achievements":
        return forward(new AchievementsScreen(this.game));
      case "stats":
        return forward(new StatsScreen(this.game));
      case "daily":
        this.game.stack.push(new RewardsScreen(this.game));
        return true;
      case "news": {
        // [2209 MenuLayer::onNews: NewsPopup, then the More Games achievement]
        this.game.stack.push(new NewsScreen(this.game));
        const before = this.game.earnedAchievements();
        this.game.save.recordEarned(NEWS_ACHIEVEMENT);
        this.game.announceAchievements(before);
        return true;
      }
      case "newgrounds":
        // [2209 MenuLayer::onNewgrounds, FLAlert_Clicked tag 3]
        this.game.stack.push(
          new ConfirmScreen(this.game, {
            title: "Newgrounds",
            text: "Visit Newgrounds to find awesome music?",
            cancel: "Cancel",
            ok: "Open",
            onOk: () => openLink(MENU_LINKS.newgrounds),
          }),
        );
        return true;
      case "robtop":
      case "facebook":
      case "twitter":
      case "youtube":
      case "twitch":
      case "discord":
        openLink(MENU_LINKS[id]);
        return true;
    }
    return false;
  }

  /** Enter or Space plays, as on the game's menu. [2209 MenuLayer::keyDown: 0x0d, 0x20] */
  onKey(code: string, down: boolean): boolean {
    // Only the menu itself: a popup over it (settings, the chest, stats) takes
    // the keyboard in the game, and keys fall through to here otherwise.
    if (!down || this.game.stack.top !== this) return false;
    if (code === "Enter" || code === "NumpadEnter" || code === "Space") return this.onPress("play");
    return false;
  }
}

export function countStars(game: Game): number {
  let total = 0;
  for (const [id, progress] of Object.entries(game.save.get().levels)) {
    // A level whose star count is not in the binary contributes nothing rather
    // than a guess.
    if (progress.completions > 0) total += game.strings.facts(Number(id))?.stars ?? 0;
  }
  return total;
}

/** Coins collected in online levels, which the game counts apart from the official ones. */
export function countUserCoins(game: Game): number {
  let total = 0;
  for (const progress of Object.values(game.save.get().online)) {
    for (const got of progress.coins) if (got) total++;
  }
  return total;
}

export function countCoins(game: Game): number {
  let total = 0;
  for (const progress of Object.values(game.save.get().levels)) {
    for (const got of progress.coins) if (got) total++;
  }
  return total;
}

/** How many of the official levels are done, for the stats. */
export function countCompleted(game: Game): number {
  let total = 0;
  for (const level of OFFICIAL_LEVELS) if (game.save.level(level.id).completions > 0) total++;
  return total;
}

/** Re-exported for screens that use the same back arrow. */
export { backArrow };
