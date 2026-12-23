// What the game remembers.
//
// One object under one key. The catalog replaces `localStorage` wholesale with
// a store it keeps per account on its own side, so a plain write here *is* the
// save — there is no sync layer to build and no API to call. The per-game cap
// is 6 MB and this is a few kilobytes, but the store still refuses anything
// absurd rather than risk wedging the quota.

import type { OnlineLevel } from "../online/api";
import type { DeathTrackerData } from "../deathTracker/data";
import { defaultDeathOptions, type DeathOptions } from "../deathTracker/options";
import type { IconKind } from "../assets/iconTypes";
import type { IconChoice } from "../render/player";
import { DEFAULT_ICONS } from "../render/player";
import { VIEW_UNITS_HIGH, VIEW_UNITS_WIDE } from "../ui/viewport";

export const SAVE_KEY = "gd:save";

/**
 * How many online levels the saved list keeps. The game keeps every level it
 * downloads; this keeps the description of each, not its data, and stops
 * where the per-game quota would start to matter. [guess]
 */
export const SAVED_LEVELS_MAX = 100;

/** One level's history. Percentages are 0–100. */
export interface LevelProgress {
  best: number;
  practiceBest: number;
  attempts: number;
  completions: number;
  /**
   * The three secret coins, by the coin's own number (object key 12):
   * `coins[0]` is coin 1. Set by a completion outside practice.
   * [gdp GJBaseGameLayer::processItems :420676-420763; getCoinKey
   *  :269911-269930]
   */
  coins: [boolean, boolean, boolean];
  firstCompletedAt?: string;
  /**
   * The death tracker's record of the level: its deaths, sessions, play time
   * and marker cells. Absent until the level's first tracked death.
   * [2209 GJGameLevel k133..k146; src/deathTracker/data.ts]
   */
  deathTracker?: DeathTrackerData;
  /**
   * The jumps made in this level, and how many of its attempts were in
   * practice; the level select's info alert lists both. Absent in a save
   * from before they were kept, which reads as 0.
   * [2209 LevelPage::onInfo: GJGameLevel +0x328 jumps, +0x5fc practice attempts]
   */
  jumps?: number;
  practiceAttempts?: number;
  /**
   * A platformer's best time in milliseconds and best points; absent or 0 is
   * none. [gdp GJGameLevel::saveNewScore :287569-287600 (+804 time, +808
   *  points)]
   */
  bestTime?: number;
  bestPoints?: number;
  /**
   * The level's own list of the distinct times (ms) and points its finishes
   * have scored, best first, at most 10 each.
   * [gdp GJGameLevel::storeNewLocalScore :287488-287552 (+816 times, +820
   *  points)]
   */
  localTimes?: number[];
  localPoints?: number[];
}

export interface Settings {
  musicVolume: number;
  sfxVolume: number;
  showPercentage: boolean;
  showProgressBar: boolean;
  autoRetry: boolean;
  /**
   * Which sprite sheets load, as the game's Low, Medium and High: sd, hd and
   * uhd. Auto, a new save's, leaves it to `pickTextureRes`.
   */
  textureQuality: TextureQuality;
  particles: boolean;
  shaders: boolean;
  /**
   * Performance Mode, the Support page's box: the port's own savings for a
   * slower device, all in how the game looks and none in how it plays. It
   * never writes `particles` or `shaders`; while it is on, the game reads past
   * them (Game.applyPerformance, Game.applyMods). See `performanceModeOn`.
   */
  performanceMode: boolean;
  /**
   * Whether the game has offered Performance Mode on its own, which it does
   * once for a save: when levels run slowly, or when the browser draws
   * without the graphics card (Game.offerPerformance). The answer does not
   * matter, No included.
   */
  performanceAsked: boolean;
  /** Whether the menus play their loop. [gdp OptionsLayer::onMenuMusic, gv 0122 inverted] */
  menuMusic: boolean;
  /**
   * Extra icons on orbs (Enable Orb Guide, gv 0130). Off on a fresh save.
   * [gdp MoreOptionsLayer :363441; GJBaseGameLayer init +11165 :461924]
   */
  orbGuide: boolean;
  /**
   * Hide the mode icons on portals (Disable Portal Guide, gv 0129). Off means
   * the icons show, as they do in the game.
   * [gdp MoreOptionsLayer :363440; GJBaseGameLayer init +11164 :461921]
   */
  disablePortalGuide: boolean;
  /**
   * The icon kit's Explode box unticked (gv 0153): a death leaves out the
   * shatter. Off on a fresh save. [2209 GJGarageLayer::setupPage, onSpecial]
   */
  noExplode: boolean;
  /**
   * Flip Pause Button (gv 0015): the pause button in the top-left corner
   * instead of the top-right. [2209 UILayer::init]
   */
  flipPauseButton: boolean;
  /**
   * Confirm Exit (gv 0167): quitting a level from the pause menu asks first.
   * [2209 PauseLayer::tryQuit]
   */
  confirmExit: boolean;
  /** Percentage Decimals (gv 0126): the level's percentage to two places. [2209 PlayLayer::updateProgressbar] */
  percentDecimals: boolean;
  /** Show Time (gv 0145): a platformer shows its run's time at the top. [2209 PlayLayer::toggleProgressbar] */
  showPlayTime: boolean;
  /** Do Not... (gv 0095): the end screen's joke phrases and its banner flipped. [2209 EndLevelLayer::getEndText, customSetup] */
  doNot: boolean;
  /**
   * Where practice's two checkpoint buttons sit, in design units from the
   * bottom-left, and how opaque they are; (0, 0) is the default spot.
   * [2209 GameManager +0x6a8, +0x6b0; UILayer::updateCheckState; UIPOptionsLayer]
   */
  practiceButtons: { x: number; y: number; opacity: number };
  /**
   * Every other Options box, by the game variable it sets ("0052", "0172"
   * ...): true or false once set, and absent for a box never touched, which
   * reads as the game's first-load value (GV_FIRST_LOAD). The boxes the port already kept a field for (GV_FIELDS) live in that
   * field instead. Read with `gvOn`. [2209 GameSettingsLayer::valueDidChange
   * -> GameManager::setGameVariable]
   */
  gv: Record<string, boolean>;
  /**
   * The Audio tab's Offset, in milliseconds: how far the level's music is
   * moved against the level, -100..100 on the slider and any whole number
   * typed. [2209 GameSettingsLayer::getValue/valueDidChange -3, FMODAudioEngine +0x224]
   */
  musicOffsetMs: number;
  /**
   * Practice Music Sync switched on: the level's own music plays in practice.
   * Only takes effect once the Music Unlocker is owned (`shopItemOwned(save,
   * 12, 17)`). [2209 GameSettingsLayer::valueDidChange -2, GameStatsManager::toggleEnableItem(12, 17)]
   */
  practiceMusicSync: boolean;
}

/**
 * The Options boxes the port kept a field of its own for before every box was
 * kept, by game variable. `gvOn` and `setGv` read and write these fields, so
 * the rest of the game can keep reading them by name.
 */
export const GV_FIELDS = {
  "0026": "autoRetry",
  "0040": "showPercentage",
  "0129": "disablePortalGuide",
  "0130": "orbGuide",
  "0015": "flipPauseButton",
  "0167": "confirmExit",
  "0126": "percentDecimals",
  "0145": "showPlayTime",
  "0095": "doNot",
} as const satisfies Record<string, keyof Settings>;

/**
 * The game variables a new save starts with ticked; every other one starts
 * off. ("0026", Auto-Retry, is among them, but lives in its own field.)
 * [2209 GameManager::firstLoad]
 */
export const GV_FIRST_LOAD: ReadonlySet<string> = new Set([
  "0001", "0002", "0023", "0027", "0036", "0037", "0038", "0043", "0044",
  "0046", "0117", "0118", "0121", "0158", "0184", "0200", "0202",
]);

/** Whether an Options box is ticked, by its game variable ("0052"). [2209 GameManager::getGameVariable] */
export function gvOn(s: Settings, key: string): boolean {
  const field = (GV_FIELDS as Record<string, keyof Settings>)[key];
  if (field) return s[field] === true;
  const set = s.gv?.[key];
  return set === undefined ? GV_FIRST_LOAD.has(key) : set;
}

/**
 * Whether a level's "Attempt N" label is hidden: by the level's Options
 * trigger (`levelHides`), by Hide Attempts in practice mode (0134) while in
 * practice, or by Hide Attempts (0135).
 * [gdp PlayLayer::updateAttempts :92488-92492; toggleHideAttempts :87711-87716]
 */
export function attemptLabelHidden(s: Settings, levelHides: boolean, practice: boolean): boolean {
  return levelHides || (practice && gvOn(s, "0134")) || gvOn(s, "0135");
}

/** Ticks or unticks an Options box, by its game variable. [2209 GameManager::setGameVariable] */
export function setGv(s: Settings, key: string, on: boolean): void {
  const field = (GV_FIELDS as Record<string, keyof Settings>)[key];
  if (field) {
    (s as unknown as Record<string, unknown>)[field] = on;
    return;
  }
  s.gv ??= {};
  s.gv[key] = on;
}

/** A game variable's id as the save keeps it: four digits. */
export const GV_KEY = /^\d{4}$/;

export type TextureQuality = "auto" | "low" | "medium" | "high";

/** The order the arrows step through. [gdp VideoOptionsLayer::updateTextureQuality :364084] */
export const TEXTURE_QUALITIES: readonly TextureQuality[] = ["auto", "low", "medium", "high"];

/** A set of sprite sheets by the pixels each has to a unit: sd 1, hd 2, uhd 4. */
export type TextureRes = "sd" | "hd" | "uhd";

/** The sets from the smallest up, which is the order a step down walks back. */
const TEXTURE_TIERS: readonly TextureRes[] = ["sd", "hd", "uhd"];

/**
 * The side a set's largest sheet stays within: a graphics card that cannot
 * hold one that size cannot show the set.
 */
export const TEXTURE_SHEET_MAX: Readonly<Record<TextureRes, number>> = { sd: 1024, hd: 2048, uhd: 4096 };

/**
 * How much of its size the art that exists only at uhd (the interface's page,
 * the fonts, the icon pages, the backgrounds and grounds) is decoded at for
 * each set, so the whole picture is one sharpness.
 */
export const TEXTURE_LOOSE_SCALE: Readonly<Record<TextureRes, number>> = { sd: 0.25, hd: 0.5, uhd: 1 };

/** What `pickTextureRes` needs to know about the device. */
export interface TextureEnv {
  /**
   * The picture's size in device pixels: the larger of the canvas and the
   * screen, with the device pixel ratio capped at 2 as the canvas caps it.
   */
  pxWidth: number;
  pxHeight: number;
  /** The graphics card's largest texture side (gl.MAX_TEXTURE_SIZE). */
  maxTextureSize: number;
  /** Sets to come down by: the session's count of lost graphics contexts that asked for less (Game.onContextLost). */
  stepDown: number;
}

/** Performance Mode's usual drawing scale (FrameBudget's second step), which Auto sizes its sheets for. */
const PERFORMANCE_DRAW_SCALE = 0.75;

/**
 * The set of sheets to load. It is chosen once, as the game boots: every
 * sheet is uploaded then, so a change needs a reload (Game.textureResStale).
 *
 *  - Low, Medium and High are the player's own choice: sd, hd, uhd, with
 *    Performance Mode on or off.
 *  - Auto with the mode off is uhd on every screen: the picture the game has
 *    always drawn.
 *  - Auto with the mode on is hd: a quarter of the memory, and at the mode's
 *    drawing scale still at least as dense as what a 1080p screen is given
 *    (1080 x 0.75 / 320 = 2.5 pixels a unit against hd's 2, where uhd's 4
 *    would be minified either way). It is sd where even sd covers what is
 *    drawn: a picture of one pixel a unit or less.
 *  - Then `stepDown` sets lower, and never a set whose largest sheet the
 *    graphics card cannot hold.
 *
 * The view is 320 units high, or 480 wide on a screen narrower than 3:2
 * (ui/viewport.ts designSize), so the smaller of the two ratios is the
 * picture's pixels to a unit.
 */
export function pickTextureRes(settings: Pick<Settings, "textureQuality" | "performanceMode">, env: TextureEnv): TextureRes {
  let tier: number;
  switch (settings.textureQuality) {
    case "low":
      tier = 0;
      break;
    case "medium":
      tier = 1;
      break;
    case "high":
      tier = 2;
      break;
    default: {
      if (!settings.performanceMode) tier = 2;
      else {
        const pxPerUnit = Math.min(env.pxHeight / VIEW_UNITS_HIGH, env.pxWidth / VIEW_UNITS_WIDE) * PERFORMANCE_DRAW_SCALE;
        // A size that cannot be read (0, NaN) is not a small screen.
        tier = pxPerUnit > 0 && pxPerUnit <= 1 ? 0 : 1;
      }
    }
  }
  const down = Number.isFinite(env.stepDown) ? Math.max(0, Math.trunc(env.stepDown)) : 0;
  tier = Math.max(0, tier - down);
  // A card that reports no size (a lost context reads 0) is not held to one.
  if (env.maxTextureSize > 0) {
    while (tier > 0 && TEXTURE_SHEET_MAX[TEXTURE_TIERS[tier]] > env.maxTextureSize) tier--;
  }
  return TEXTURE_TIERS[tier];
}

export interface PlayerLook {
  icons: IconChoice;
  /** Indices into the game's own colour table, not RGB. */
  colour1: number;
  colour2: number;
  glow: boolean;
  /**
   * The glow's own colour, by the same table, or -1 for none: the glow then
   * follows colour 2. [2209 CharacterColorPage::updateIconColors, GameManager
   *  +0x344, disableCustomGlowColor below 0]
   */
  glowColour: number;
  /**
   * Which kind the icon kit shows standing on its line: the kind of the icon
   * last picked. [2209 GJGarageLayer::onSelect, GameManager +0x394]
   */
  kind: IconKind;
  /** The trail, the ship's fire and the death effect, by their numbers; 1 is each one's first. [2209 GJGarageLayer::onSelect] */
  trail: number;
  shipFire: number;
  deathEffect: number;
  /** The extras switched on, by item number (18 to 20). [2209 GJGarageLayer::onToggleItem] */
  items: number[];
  /** The name over the icon kit, at most 15 letters and digits. [2209 GJGarageLayer::textInputClosed] */
  name: string;
  /** Whether the name field has ever been opened, which hides its hint. [2209 GJGarageLayer::textInputOpened, +0x3a1] */
  nameSet: boolean;
}

/** The icon kit's name: what an empty one becomes. [2209 GJGarageLayer::textInputClosed] */
export const DEFAULT_PLAYER_NAME = "Player";

/** Counts nothing in `levels` can give back. */
export interface Totals {
  /**
   * Every jump the game counts — a cube, ball or robot leaving the ground,
   * and every orb taken — added at each death and finish; eleven
   * achievements count it. [gdp PlayLayer::commitJumps :92555-92562]
   */
  jumps: number;
  /**
   * Whether a normal-mode run has ever died at 95 to 99 %, which one
   * achievement is for. `levels` keeps only the best, which a completion
   * turns into 100. [gdp GameManager::reportPercentageForLevel :116839-116843]
   */
  nearMiss: boolean;
  /**
   * Icons destroyed by tapping them on the main menu, the game's stat 9; six
   * achievements count it. [gdp MenuGameLayer::destroyPlayer :237553;
   *  GameStatsManager::checkAchievement case 9 :351820]
   */
  menuKills: number;
  /**
   * Mana orbs earned, the game's stat 14, which the reward counter shows.
   * −1 in a save from before it was kept, until the game counts it up from
   * the levels' bests. [gdp GameStatsManager::awardCurrencyForLevel
   *  (incrementStat "14")]
   */
  orbs: number;
  /**
   * Achievements earned by something that happened once rather than by a
   * count: tapping cube 55 or cube 50 on the menu.
   * [gdp MenuGameLayer::ccTouchBegan :237637-237655]
   */
  earned: string[];
}

export interface SaveV1 {
  /**
   * 2 since the pause menu's options could set the bar and the percentage, 3
   * since Performance Mode took over from the old Low Detail Mode box, 4
   * since a new save's texture quality is Auto; see `migrate`.
   */
  version: 4;
  createdAt: string;
  updatedAt: string;
  levels: Record<string, LevelProgress>;
  /**
   * Online levels' progress, by their server id. Kept apart from `levels`
   * because the two sets of ids overlap (online level 3001 is not The
   * Challenge), and because the totals and unlocks read `levels` as the
   * official set. A user coin lands in `coins` here and is no secret coin.
   */
  online: Record<string, LevelProgress>;
  /** The online levels played or downloaded, newest first, as the Saved tile lists them. */
  savedLevels: OnlineLevel[];
  player: PlayerLook;
  settings: Settings;
  totals: Totals;
  /**
   * The newest news item the player has seen, the game's last-read news id.
   * The News button wears a badge while the feed has a newer one.
   * [2209 GameManager+0x480; MusicDownloadManager::hasUnreadNews;
   *  NewsPopup::refreshFromManager]
   */
  newsReadId: number;
  /**
   * Whether the icon kit and the creator have been opened, which takes their
   * hint arrows off the main menu for good.
   * [2209 GameManager+0x39f, +0x3a0; MenuLayer::onGarage, onCreator, init]
   */
  menuOpened: MenuOpened;
  /**
   * What the secret rooms remember between visits. Optional so a save from
   * another version of the port still loads; `migrate` always fills it in.
   */
  secrets?: SecretsState;
  /**
   * The online screens' own memory: favourite levels and the search filters.
   * Optional so a save from before it was kept still loads; `migrate` always
   * fills it in.
   */
  onlineExtras?: OnlineExtras;
  /**
   * The death tracker's and death markers' settings (game variables 0199 to
   * 0216). Optional so an older save loads; `migrate` always fills it in.
   */
  deathOptions?: DeathOptions;
  /**
   * The player's own key bindings, by action id ("10001" is Jump P1), each a
   * list of chords such as "Ctrl+KeyR". Absent until the player changes one,
   * which means the game's defaults (src/input/keybinds.ts).
   * [2209 GJKeybindManager::encodeDataTo/parseBindsBlob]
   */
  keybinds?: Record<string, string[]>;
  /**
   * Shop items bought, as "type:id" ("12:17" is the Music Unlocker). Absent in
   * a save from before the port had a shop. Read with `shopItemOwned`.
   * [2209 GameStatsManager::isItemUnlocked(type, id)]
   */
  shopItems?: string[];
}

/** Whether a shop item is owned. [2209 GameStatsManager::isItemUnlocked] */
export function shopItemOwned(save: Pick<SaveV1, "shopItems">, type: number, id: number): boolean {
  return save.shopItems?.includes(`${type}:${id}`) ?? false;
}

/**
 * The secret rooms' own memory.
 * [2209 GameManager::setUGV/getUGV; SecretLayer::onSubmit storeSecretCoin + incrementStat "8"]
 */
export interface SecretsState {
  /** The game's unlock flags (UGV keys such as "1".."8", "38") that have been set. */
  flags: string[];
  /** Secret coins handed out in the vaults, counted into the secret coin total (stat 8) beside the levels'. */
  vaultCoins: number;
}

/**
 * The level search's filters, kept between visits as the game keeps them in
 * its GameLevelManager keys (star_filter, nostar_filter, demon_filter, the
 * difficulty and length keys, and the Advanced Options' *_filter keys).
 * [2209 LevelSearchLayer::init, MoreSearchLayer::init]
 */
export interface SearchFilters {
  /** Indexes of the eight faces: 0 unrated, 1-5, 6 demon, 7 auto. */
  faces: number[];
  /** The demon filter: 0 any, 1-5 easy to extreme. */
  demon: number;
  /** 0 tiny to 5 platformer. */
  lengths: number[];
  star: boolean;
  noStar: boolean;
  uncompleted: boolean;
  completed: boolean;
  original: boolean;
  coins: boolean;
  twoPlayer: boolean;
  /** The song filter is on. */
  songFilter: boolean;
  /** The song filter's kind: an official song or a custom one by id. */
  customSong: boolean;
  /** The official song's index, from 0. */
  officialSong: number;
  customSongId: number;
  featured: boolean;
  epic: boolean;
  legendary: boolean;
  mythic: boolean;
}

export function defaultSearchFilters(): SearchFilters {
  return {
    faces: [],
    demon: 0,
    lengths: [],
    star: false,
    noStar: false,
    uncompleted: false,
    completed: false,
    original: false,
    coins: false,
    twoPlayer: false,
    songFilter: false,
    customSong: false,
    officialSong: 0,
    customSongId: 0,
    featured: false,
    epic: false,
    legendary: false,
    mythic: false,
  };
}

export interface OnlineExtras {
  /** Saved online levels marked as favourites, by id. [2209 LevelInfoLayer::onFavorite] */
  favourites: number[];
  searchFilters: SearchFilters;
}

export function defaultOnlineExtras(): OnlineExtras {
  return { favourites: [], searchFilters: defaultSearchFilters() };
}

export function defaultSecrets(): SecretsState {
  return { flags: [], vaultCoins: 0 };
}

export interface MenuOpened {
  garage: boolean;
  creator: boolean;
}

export function emptyProgress(): LevelProgress {
  return { best: 0, practiceBest: 0, attempts: 0, completions: 0, coins: [false, false, false] };
}

/**
 * Performance Mode, as the Support page's box shows it. It is the port's own,
 * not the game's box of the same save name (+669, which the renderer's
 * `Scene.lowDetail` copies): on top of what that one leaves out, it hides the
 * level's flagged decoration, drops most glow and screen effects, plains the
 * sky, draws at most PERFORMANCE_FPS frames a second and at the screen's base
 * resolution or lower (Game.applyPerformance). Nothing it does reaches the sim.
 */
export function performanceModeOn(s: Settings): boolean {
  return s.performanceMode;
}

/** Performance Mode's frame cap: a fast screen is drawn no faster than this. Every refresh still steps the game. */
export const PERFORMANCE_FPS = 60;

export function defaultSettings(): Settings {
  return {
    musicVolume: 1,
    sfxVolume: 1,
    // A fresh game shows neither. [gdp GameManager::firstLoad :114397-114426:
    //  +668, the bar, = 0; gv 0040, the percentage, never set]
    showPercentage: false,
    showProgressBar: false,
    autoRetry: true,
    // Auto, not the game's High: the same sheets until Performance Mode is
    // on, which then loads smaller ones (pickTextureRes).
    textureQuality: "auto",
    particles: true,
    shaders: true,
    performanceMode: false,
    performanceAsked: false,
    menuMusic: true,
    orbGuide: false,
    disablePortalGuide: false,
    noExplode: false,
    flipPauseButton: false,
    confirmExit: false,
    percentDecimals: false,
    showPlayTime: false,
    doNot: false,
    practiceButtons: { x: 0, y: 0, opacity: 1 },
    gv: {},
    musicOffsetMs: 0,
    practiceMusicSync: false,
  };
}

export function defaultSave(): SaveV1 {
  const now = new Date().toISOString();
  return {
    version: 4,
    createdAt: now,
    updatedAt: now,
    levels: {},
    online: {},
    savedLevels: [],
    // The game's own starting colours: 0 is the first swatch, 3 the fourth.
    player: {
      icons: { ...DEFAULT_ICONS },
      colour1: 0,
      colour2: 3,
      glow: false,
      glowColour: -1,
      kind: "cube",
      trail: 1,
      shipFire: 1,
      deathEffect: 1,
      items: [],
      name: DEFAULT_PLAYER_NAME,
      nameSet: false,
    },
    settings: defaultSettings(),
    totals: { jumps: 0, nearMiss: false, menuKills: 0, orbs: 0, earned: [] },
    newsReadId: 0,
    menuOpened: { garage: false, creator: false },
    secrets: defaultSecrets(),
    onlineExtras: defaultOnlineExtras(),
    deathOptions: defaultDeathOptions(),
  };
}

/** Every attempt, online levels' included, as the game's attempt stat counts them. */
export function totalAttempts(save: SaveV1): number {
  let total = 0;
  for (const progress of Object.values(save.levels)) total += progress.attempts;
  for (const progress of Object.values(save.online)) total += progress.attempts;
  return total;
}

/**
 * Stars and coins are *not* stored: they are counted from `levels` crossed with
 * what the game says each level awards. A total that is derived cannot drift
 * from the levels that produced it, and a corrupt one heals on the next load.
 */
export function totalStars(save: SaveV1, starsFor: (levelId: number) => number): number {
  let total = 0;
  for (const [id, progress] of Object.entries(save.levels)) {
    if (progress.completions > 0) total += starsFor(Number(id));
  }
  return total;
}

export function totalCoins(save: SaveV1): number {
  let total = 0;
  for (const progress of Object.values(save.levels)) {
    for (const got of progress.coins) if (got) total++;
  }
  return total;
}
