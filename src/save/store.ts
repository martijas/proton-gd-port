// Reading and writing the save, and never losing it to a bad value.
//
// Two rules. Nothing here throws: a missing, truncated, mistyped or
// from-the-future save yields a fresh one rather than a broken game, and the
// unreadable text is kept aside once so it can be looked at. And every field is
// merged against the defaults, so a save written by an older version gains the
// new fields and one written by a newer version loses only what this version
// does not understand.

import type { OnlineLevel, OnlineSong } from "../online/api";
import type { IconKind } from "../assets/iconTypes";
import { mergeDeathData } from "../deathTracker/data";
import { mergeDeathOptions } from "../deathTracker/options";
import {
  DEFAULT_PLAYER_NAME,
  defaultSave,
  defaultOnlineExtras,
  defaultSecrets,
  emptyProgress,
  SAVE_KEY,
  SAVED_LEVELS_MAX,
  GV_FIELDS,
  GV_KEY,
  TEXTURE_QUALITIES,
  type LevelProgress,
  type MenuOpened,
  type OnlineExtras,
  type SaveV1,
  type SearchFilters,
  type SecretsState,
  type Settings,
  type TextureQuality,
} from "./schema";

/** The slice of `Storage` this needs, so a test can hand it a plain object. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** A save bigger than this is a bug, and writing it risks the per-game quota. */
// The death tracker keeps every level's deaths and marker cells in the save
// (src/deathTracker/data.ts), so the cap leaves room for them while staying
// well under the catalog's 6 MB per-game quota.
const MAX_BYTES = 4 * 1024 * 1024;
const WRITE_DELAY_MS = 1000;
const CORRUPT_KEY = `${SAVE_KEY}:unreadable`;
/** The official platformer levels, whose deaths the game keeps no percentage for. */
const TOWER_FLOORS: ReadonlySet<number> = new Set([5001, 5002, 5003, 5004]);

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = typeof v === "number" && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, n));
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === "boolean" ? v : fallback;
}

/** A save from before the three qualities kept only `lowQuality`, which loaded the hd sheets. */
function quality(raw: Record<string, unknown>, fallback: TextureQuality): TextureQuality {
  const q = raw.textureQuality;
  if (typeof q === "string" && (TEXTURE_QUALITIES as readonly string[]).includes(q)) return q as TextureQuality;
  if (raw.lowQuality === true) return "medium";
  return fallback;
}

/** Practice's button spot and opacity: numbers, the opacity 0 to 1. */
function mergePracticeButtons(raw: unknown, base: Settings["practiceButtons"]): Settings["practiceButtons"] {
  if (!isObject(raw)) return { ...base };
  return { x: num(raw.x, base.x), y: num(raw.y, base.y), opacity: num(raw.opacity, base.opacity, 0, 1) };
}

function mergeSettings(raw: unknown, base: Settings): Settings {
  if (!isObject(raw)) return base;
  return {
    musicVolume: num(raw.musicVolume, base.musicVolume, 0, 1),
    sfxVolume: num(raw.sfxVolume, base.sfxVolume, 0, 1),
    showPercentage: bool(raw.showPercentage, base.showPercentage),
    showProgressBar: bool(raw.showProgressBar, base.showProgressBar),
    autoRetry: bool(raw.autoRetry, base.autoRetry),
    textureQuality: quality(raw, base.textureQuality),
    particles: bool(raw.particles, base.particles),
    shaders: bool(raw.shaders, base.shaders),
    performanceMode: bool(raw.performanceMode, base.performanceMode),
    performanceAsked: bool(raw.performanceAsked, base.performanceAsked),
    menuMusic: bool(raw.menuMusic, base.menuMusic),
    orbGuide: bool(raw.orbGuide, base.orbGuide),
    disablePortalGuide: bool(raw.disablePortalGuide, base.disablePortalGuide),
    noExplode: bool(raw.noExplode, base.noExplode),
    flipPauseButton: bool(raw.flipPauseButton, base.flipPauseButton),
    confirmExit: bool(raw.confirmExit, base.confirmExit),
    percentDecimals: bool(raw.percentDecimals, base.percentDecimals),
    showPlayTime: bool(raw.showPlayTime, base.showPlayTime),
    doNot: bool(raw.doNot, base.doNot),
    practiceButtons: mergePracticeButtons(raw.practiceButtons, base.practiceButtons),
    gv: mergeGv(raw.gv),
    musicOffsetMs: Math.trunc(num(raw.musicOffsetMs, base.musicOffsetMs, -10000, 10000)),
    practiceMusicSync: bool(raw.practiceMusicSync, base.practiceMusicSync),
  };
}

/** The Options boxes set so far: four-digit ids to true or false. Empty for a save from before they were kept. */
function mergeGv(raw: unknown): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (!isObject(raw)) return out;
  for (const [key, on] of Object.entries(raw)) {
    if (GV_KEY.test(key) && typeof on === "boolean" && !(key in GV_FIELDS)) out[key] = on;
  }
  return out;
}

/** Key bindings by action id, each a list of chords; undefined (the defaults) when there are none to keep. */
function mergeKeybinds(raw: unknown): Record<string, string[]> | undefined {
  if (!isObject(raw)) return undefined;
  const out: Record<string, string[]> = {};
  for (const [id, chords] of Object.entries(raw)) {
    if (!/^\d{1,6}$/.test(id) || !Array.isArray(chords)) continue;
    out[id] = [...new Set(chords.filter((c): c is string => typeof c === "string" && CHORD.test(c)))].slice(0, 8);
  }
  return out;
}

/** A chord as the save writes it: modifiers, then a KeyboardEvent.code. */
const CHORD = /^(Ctrl\+)?(Alt\+)?(Shift\+)?[A-Za-z0-9]{1,24}$/;

function mergeProgress(raw: unknown): LevelProgress {
  const base = emptyProgress();
  if (!isObject(raw)) return base;
  const coins = Array.isArray(raw.coins) ? raw.coins : [];
  return {
    best: num(raw.best, base.best, 0, 100),
    practiceBest: num(raw.practiceBest, base.practiceBest, 0, 100),
    attempts: Math.trunc(num(raw.attempts, base.attempts, 0)),
    completions: Math.trunc(num(raw.completions, base.completions, 0)),
    coins: [coins[0] === true, coins[1] === true, coins[2] === true],
    firstCompletedAt: typeof raw.firstCompletedAt === "string" ? raw.firstCompletedAt : undefined,
    ...(raw.deathTracker !== undefined && mergeDeathData(raw.deathTracker) ? { deathTracker: mergeDeathData(raw.deathTracker) } : {}),
    ...(raw.jumps !== undefined ? { jumps: Math.trunc(num(raw.jumps, 0, 0)) } : {}),
    ...(raw.practiceAttempts !== undefined ? { practiceAttempts: Math.trunc(num(raw.practiceAttempts, 0, 0)) } : {}),
    ...(raw.bestTime !== undefined ? { bestTime: Math.trunc(num(raw.bestTime, 0, 0)) } : {}),
    ...(raw.bestPoints !== undefined ? { bestPoints: Math.trunc(num(raw.bestPoints, 0)) } : {}),
    ...(Array.isArray(raw.localTimes) ? { localTimes: scoreList(raw.localTimes) } : {}),
    ...(Array.isArray(raw.localPoints) ? { localPoints: scoreList(raw.localPoints) } : {}),
  };
}

/** How many scores a level's local list keeps. [gdp GJGameLevel::scoreVectorToString :287363-287455 (more than 43 bytes drops the last)] */
export const LOCAL_SCORES_MAX = 10;

/**
 * A level's local score list with `value` added: unchanged when it is already
 * there, otherwise sorted best first (points high to low, times low to high)
 * and cut to 10.
 * [gdp GJGameLevel::storeNewLocalScore :287505-287517, :287545-287548 →
 *  scoreVectorToString :287363-287455 (std::greater for points, less for times)]
 */
export function addLocalScore(list: readonly number[], value: number, points: boolean): number[] {
  if (list.includes(value)) return [...list];
  const out = [...list, value].sort((a, b) => (points ? b - a : a - b));
  return out.slice(0, LOCAL_SCORES_MAX);
}

/** A saved local score list: whole numbers, at most the 10 the game keeps. */
function scoreList(raw: unknown[]): number[] {
  return raw.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).map((v) => Math.trunc(v)).slice(0, LOCAL_SCORES_MAX);
}

/** A saved name, kept to what the field lets in; an empty one is the default. */
export function playerName(v: unknown): string {
  const clean = typeof v === "string" ? v.replace(/[^A-Za-z0-9]/g, "").slice(0, PLAYER_NAME_MAX) : "";
  return clean || DEFAULT_PLAYER_NAME;
}

/** The name field's limit. [2209 GJGarageLayer::init: +600 = 15] */
export const PLAYER_NAME_MAX = 15;

function text(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function mergeSong(raw: unknown): OnlineSong {
  if (isObject(raw) && raw.kind === "custom") {
    return {
      kind: "custom",
      id: Math.trunc(num(raw.id, 0, 0)),
      name: text(raw.name, 60),
      artist: text(raw.artist, 40),
      available: bool(raw.available, true),
      ...(raw.unknown === true ? { unknown: true } : {}),
    };
  }
  return { kind: "official", index: Math.trunc(num(isObject(raw) ? raw.index : 0, 0, 0, 100)) };
}

/** A saved online level's description, or null when it is not one. */
function mergeOnlineLevel(raw: unknown): OnlineLevel | null {
  if (!isObject(raw)) return null;
  const id = Math.trunc(num(raw.id, 0));
  if (id <= 0) return null;
  const original = Math.trunc(num(raw.original, 0, 0));
  const dailyId = Math.trunc(num(raw.dailyId, 0, 0));
  return {
    id,
    name: text(raw.name, 40) || "Unnamed",
    description: text(raw.description, 300),
    author: text(raw.author, 20),
    face: Math.trunc(num(raw.face, 0, -1, 10)),
    stars: Math.trunc(num(raw.stars, 0, 0, 100)),
    demon: bool(raw.demon, false),
    featured: bool(raw.featured, false),
    epic: Math.trunc(num(raw.epic, 0, 0, 3)),
    downloads: Math.trunc(num(raw.downloads, 0, 0)),
    likes: Math.trunc(num(raw.likes, 0)),
    // Unclamped: an unknown length reads "XL". [gdp GJGameLevel::lengthKeyToString :269836-269869]
    length: Math.trunc(num(raw.length, 0)),
    coins: Math.trunc(num(raw.coins, 0, 0, 3)),
    verifiedCoins: bool(raw.verifiedCoins, false),
    twoPlayer: bool(raw.twoPlayer, false),
    objects: Math.trunc(num(raw.objects, 0, 0)),
    version: Math.trunc(num(raw.version, 0, 0)),
    song: mergeSong(raw.song),
    // A saved level keeps how it may be copied and the level it was copied
    // from. [gdp GJGameLevel::encodeWithCoder :272318-272322, k41 and k42;
    //  dataLoaded :272632-272637; setOriginalLevel :261238-261249]
    ...(raw.copy === 0 || raw.copy === 1 || raw.copy === 2 ? { copy: raw.copy } : {}),
    ...(original > 0 ? { original } : {}),
    // A daily, weekly or event copy keeps its number, which its progress is
    // kept under (progressKey).
    ...(dailyId > 0 ? { dailyId } : {}),
  };
}

/**
 * Anything at all, turned into a save. The version is a chain: each step takes
 * the previous shape to the next, and the merge at the end fills in whatever is
 * still missing.
 */
export function migrate(raw: unknown): SaveV1 {
  const base = defaultSave();
  if (!isObject(raw)) return base;
  // A value from the future is not guessed at — the fields this version
  // understands are taken and the rest dropped.
  const version = Math.trunc(num(raw.version, 0, 0));
  const settings = mergeSettings(raw.settings, base.settings);
  // Version 2: nothing in a version-1 save could turn the bar or the
  // percentage on — an early build did, by default — so both go back to the
  // game's default, off. From version 2 they are the player's own choice.
  if (version < 2) {
    settings.showProgressBar = base.settings.showProgressBar;
    settings.showPercentage = base.settings.showPercentage;
  }
  // Version 3: the Support page's Low Detail Mode box was exactly particles
  // and shader effects both off, and it wrote both. Performance Mode takes its
  // place and never writes them, so a player who had the box ticked gets the
  // mode on and their two choices back on: unticking the mode later gives back
  // everything, as unticking the old box did.
  if (version < 3 && !settings.particles && !settings.shaders) {
    settings.performanceMode = true;
    settings.particles = true;
    settings.shaders = true;
  }
  // Version 4: a new save's texture quality became Auto, which loads the
  // same sheets as High until Performance Mode is on and smaller ones with
  // it. Every save before this had High as its default, and one left at the
  // default cannot be told from one set to High on purpose, so High moves to
  // Auto once: the picture is the same with the mode off, and High can be
  // chosen again and is then kept.
  if (version < 4 && settings.textureQuality === "high") settings.textureQuality = "auto";
  const player = isObject(raw.player) ? raw.player : {};
  const icons = isObject(player.icons) ? player.icons : {};
  const levels: Record<string, LevelProgress> = {};
  if (isObject(raw.levels)) {
    for (const [id, progress] of Object.entries(raw.levels)) {
      if (!/^\d+$/.test(id)) continue;
      levels[id] = mergeProgress(progress);
    }
  }
  const online: Record<string, LevelProgress> = {};
  if (isObject(raw.online)) {
    for (const [id, progress] of Object.entries(raw.online)) {
      // "d" and a number is a daily, weekly or event copy's own progress.
      // [gdp GameStatsManager::getLevelKey :353581-353620 ("d_")]
      if (!/^d?\d+$/.test(id)) continue;
      online[id] = mergeProgress(progress);
    }
  }
  const savedLevels: OnlineLevel[] = [];
  if (Array.isArray(raw.savedLevels)) {
    for (const entry of raw.savedLevels) {
      const level = mergeOnlineLevel(entry);
      if (level && !savedLevels.some((l) => l.id === level.id)) savedLevels.push(level);
      if (savedLevels.length >= SAVED_LEVELS_MAX) break;
    }
  }
  const mergedIcons = { ...base.player.icons };
  for (const kind of Object.keys(mergedIcons) as (keyof typeof mergedIcons)[]) {
    mergedIcons[kind] = Math.trunc(num(icons[kind], mergedIcons[kind], 1));
  }
  const totals = isObject(raw.totals) ? raw.totals : {};
  return {
    version: 4,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : base.createdAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt,
    levels,
    online,
    savedLevels,
    player: {
      icons: mergedIcons,
      colour1: Math.trunc(num(player.colour1, base.player.colour1, 0)),
      colour2: Math.trunc(num(player.colour2, base.player.colour2, 0)),
      glow: bool(player.glow, base.player.glow),
      glowColour: Math.trunc(num(player.glowColour, base.player.glowColour, -1)),
      kind: typeof player.kind === "string" && player.kind in base.player.icons ? (player.kind as IconKind) : base.player.kind,
      trail: Math.trunc(num(player.trail, base.player.trail, 1)),
      shipFire: Math.trunc(num(player.shipFire, base.player.shipFire, 1)),
      deathEffect: Math.trunc(num(player.deathEffect, base.player.deathEffect, 1)),
      items: Array.isArray(player.items)
        ? [...new Set(player.items.filter((n): n is number => Number.isInteger(n) && n >= 1 && n <= 100))].slice(0, 16)
        : [],
      name: playerName(player.name),
      nameSet: bool(player.nameSet, base.player.nameSet),
    },
    settings,
    totals: {
      jumps: Math.max(0, Math.trunc(num(totals.jumps, 0, 0))),
      // A save from before the flag was kept already shows such a death in a
      // normal best of 95 to 99 %. Not a tower floor's: this port once kept a
      // platformer death's percentage too, and the game reports none.
      // [gdp PlayLayer::destroyPlayer :93205-93211 skips :93240-93254]
      nearMiss:
        bool(totals.nearMiss, false) ||
        Object.entries(levels).some(([id, l]) => !TOWER_FLOORS.has(Number(id)) && l.best >= 95 && l.best < 100),
      menuKills: Math.max(0, Math.trunc(num(totals.menuKills, 0, 0))),
      orbs: Math.trunc(num(totals.orbs, -1, -1)),
      earned: Array.isArray(totals.earned)
        ? [...new Set(totals.earned.filter((id): id is string => typeof id === "string" && /^geometry\.ach\.[\w.]+$/.test(id)))].slice(0, 64)
        : [],
    },
    newsReadId: Math.max(0, Math.trunc(num(raw.newsReadId, 0, 0))),
    menuOpened: mergeMenuOpened(raw.menuOpened),
    secrets: mergeSecrets(raw.secrets),
    onlineExtras: mergeOnlineExtras(raw.onlineExtras),
    deathOptions: mergeDeathOptions(raw.deathOptions),
    ...keybindsField(raw.keybinds),
    ...(Array.isArray(raw.shopItems)
      ? { shopItems: [...new Set(raw.shopItems.filter((k): k is string => typeof k === "string" && /^\d{1,3}:\d{1,4}$/.test(k)))].slice(0, 256) }
      : {}),
  };
}

function keybindsField(raw: unknown): { keybinds?: Record<string, string[]> } {
  const keybinds = mergeKeybinds(raw);
  return keybinds ? { keybinds } : {};
}

/** Favourites and search filters, the defaults for a save from before they were kept. */
export function mergeOnlineExtras(raw: unknown): OnlineExtras {
  const base = defaultOnlineExtras();
  if (!isObject(raw)) return base;
  const ids = (v: unknown, max: number, lo: number, hi: number): number[] =>
    Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n >= lo && n <= hi))].slice(0, max) : [];
  const f = isObject(raw.searchFilters) ? raw.searchFilters : {};
  const d = base.searchFilters;
  const flag = (k: keyof SearchFilters): boolean => bool(f[k], d[k] as boolean);
  return {
    favourites: ids(raw.favourites, SAVED_LEVELS_MAX, 1, 2 ** 31),
    searchFilters: {
      faces: ids(f.faces, 8, 0, 7),
      demon: Math.trunc(num(f.demon, 0, 0, 5)),
      lengths: ids(f.lengths, 6, 0, 5),
      star: flag("star"),
      noStar: flag("noStar"),
      uncompleted: flag("uncompleted"),
      completed: flag("completed"),
      original: flag("original"),
      coins: flag("coins"),
      twoPlayer: flag("twoPlayer"),
      songFilter: flag("songFilter"),
      customSong: flag("customSong"),
      officialSong: Math.trunc(num(f.officialSong, 0, 0, 999)),
      customSongId: Math.trunc(num(f.customSongId, 0, 0, 999_999_999)),
      featured: flag("featured"),
      epic: flag("epic"),
      legendary: flag("legendary"),
      mythic: flag("mythic"),
    },
  };
}

/** The secret rooms' flags and coins, empty for a save from before they were kept. */
function mergeSecrets(raw: unknown): SecretsState {
  const base = defaultSecrets();
  if (!isObject(raw)) return base;
  return {
    flags: Array.isArray(raw.flags)
      ? [...new Set(raw.flags.filter((f): f is string => typeof f === "string" && /^\d{1,3}$/.test(f)))].slice(0, 64)
      : base.flags,
    vaultCoins: Math.max(0, Math.min(16, Math.trunc(num(raw.vaultCoins, 0, 0)))),
  };
}

/**
 * The menu's hint arrows are for a new player. A save written before the
 * flags were kept belongs to someone who has already found the kit and the
 * creator, so it counts both as opened.
 */
function mergeMenuOpened(raw: unknown): MenuOpened {
  if (!isObject(raw)) return { garage: true, creator: true };
  return { garage: bool(raw.garage, true), creator: bool(raw.creator, true) };
}

export class SaveStore {
  private value: SaveV1;
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly storage: KeyValueStore) {
    this.value = this.read();
  }

  get(): SaveV1 {
    return this.value;
  }

  private readonly settingsListeners = new Set<(key: string) => void>();

  /**
   * Calls `listener` whenever the Options change a setting, with what changed:
   * a game variable ("0040"), or a name ("bar", "offset", "practiceMusicSync",
   * "keybinds"). How a level reacts to a box ticked from its pause menu without
   * the options screen knowing about the level. Returns the unsubscribe.
   * [2209 GameSettingsLayer::didChangeGV]
   */
  onSettingsChange(listener: (key: string) => void): () => void {
    this.settingsListeners.add(listener);
    return () => void this.settingsListeners.delete(listener);
  }

  /** Tells every `onSettingsChange` listener that `key` changed. */
  settingsChanged(key: string): void {
    for (const listener of [...this.settingsListeners]) {
      try {
        listener(key);
      } catch (e) {
        console.error(e);
      }
    }
  }

  /** The stored progress for a level, or a fresh one. Never undefined. */
  level(id: number): LevelProgress {
    return this.value.levels[String(id)] ?? emptyProgress();
  }

  /** The same for an online level, by its server id. */
  onlineLevel(id: number | string): LevelProgress {
    return this.value.online[String(id)] ?? emptyProgress();
  }

  /** Whether an online level is on the saved list. */
  isSaved(id: number): boolean {
    return this.value.savedLevels.some((l) => l.id === id);
  }

  /**
   * Puts an online level at the top of the saved list, as downloading one
   * does in the game, with the description it has now. The oldest drops off
   * the end once the list is full.
   */
  saveOnlineLevel(level: OnlineLevel): void {
    this.set((save) => {
      const rest = save.savedLevels.filter((l) => l.id !== level.id);
      save.savedLevels = [level, ...rest].slice(0, SAVED_LEVELS_MAX);
    });
  }

  /** The online screens' memory, filled in for a save that has none. */
  onlineExtras(): OnlineExtras {
    if (!this.value.onlineExtras) this.value.onlineExtras = defaultOnlineExtras();
    return this.value.onlineExtras;
  }

  isFavourite(id: number): boolean {
    return this.onlineExtras().favourites.includes(id);
  }

  /** Marks a saved level as a favourite, or not. [2209 LevelInfoLayer::onFavorite] */
  setFavourite(id: number, on: boolean): void {
    this.set((save) => {
      const extras = save.onlineExtras ?? defaultOnlineExtras();
      const rest = extras.favourites.filter((f) => f !== id);
      extras.favourites = on ? [id, ...rest] : rest;
      save.onlineExtras = extras;
    });
  }

  /** Keeps the search page's filters. */
  setSearchFilters(change: (f: SearchFilters) => void): void {
    this.set((save) => {
      const extras = save.onlineExtras ?? defaultOnlineExtras();
      change(extras.searchFilters);
      save.onlineExtras = extras;
    });
  }

  /** Takes a level off the saved list. Its progress stays, as the game's does. */
  forgetOnlineLevel(id: number): void {
    this.set((save) => {
      save.savedLevels = save.savedLevels.filter((l) => l.id !== id);
      if (save.onlineExtras) save.onlineExtras.favourites = save.onlineExtras.favourites.filter((f) => f !== id);
    });
  }

  /**
   * Changes the save. The mutation runs against the live object and the write
   * is debounced, so a level that records an attempt every restart does not
   * serialise the whole save each time.
   */
  set(mutate: (save: SaveV1) => void): void {
    mutate(this.value);
    this.value.updatedAt = new Date().toISOString();
    this.dirty = true;
    if (this.timer === null) this.timer = setTimeout(() => this.flush(), WRITE_DELAY_MS);
  }

  /**
   * Records an attempt and a new best, and returns whether the best moved.
   * `percent` is what the attempt leaves: a death's whole percentage, below
   * 100; 100 for a completion; 0 when the game keeps nothing (a run from a
   * start position, a platformer's death). A normal-mode death at 95 to 99 %
   * is noted for the one achievement it earns. A completion outside practice
   * also keeps the secret coins the run picked up, by their own number (1
   * to 3); anything else drops them, as the game does.
   * [gdp PlayLayer::destroyPlayer :93198-93254; levelComplete :92772-92848
   *  (processItems :420676-420763); GameManager::reportPercentageForLevel
   *  :116839-116843]
   */
  recordAttempt(id: number | string, percent: number, practice: boolean, coins: readonly number[] = [], online = false): boolean {
    let improved = false;
    this.set((save) => {
      const key = String(id);
      const table = online ? save.online : save.levels;
      const progress = table[key] ?? emptyProgress();
      progress.attempts++;
      if (practice) progress.practiceAttempts = (progress.practiceAttempts ?? 0) + 1;
      const field = practice ? "practiceBest" : "best";
      if (percent > progress[field]) {
        progress[field] = percent;
        improved = true;
      }
      if (!practice && percent >= 95 && percent < 100) save.totals.nearMiss = true;
      if (!practice && percent >= 100) {
        progress.completions++;
        progress.firstCompletedAt ??= new Date().toISOString();
        for (const n of coins) if (n >= 1 && n <= 3) progress.coins[n - 1] = true;
      }
      table[key] = progress;
    });
    return improved;
  }

  /**
   * Keeps a platformer finish's score: `points` true for its points, false
   * for its time in milliseconds. A time is the best when it is above 0 and
   * below the kept one (or none is kept); points are the best when above the
   * kept ones or none are kept. Either way the score joins the level's own
   * list unless it is already there, which then keeps its best 10.
   * [gdp GJGameLevel::saveNewScore :287569-287600; storeNewLocalScore
   *  :287488-287552]
   */
  recordScore(id: number | string, value: number, points: boolean, online = false): void {
    this.set((save) => {
      const key = String(id);
      const table = online ? save.online : save.levels;
      const progress = table[key] ?? emptyProgress();
      const v = Math.trunc(value);
      if (points) {
        const kept = progress.bestPoints ?? 0;
        if (v > kept || kept === 0) progress.bestPoints = v;
      } else if (v > 0) {
        const kept = progress.bestTime ?? 0;
        if (v < kept || kept === 0) progress.bestTime = v;
      }
      const field = points ? "localPoints" : "localTimes";
      progress[field] = addLocalScore(progress[field] ?? [], v, points);
      table[key] = progress;
    });
  }

  /**
   * An icon destroyed on the main menu, and the one-off achievement it earned
   * when it was cube 55 or cube 50.
   */
  recordMenuKill(secret: string | null): void {
    this.set((save) => {
      save.totals.menuKills++;
      if (secret && !save.totals.earned.includes(secret)) save.totals.earned.push(secret);
    });
  }

  /** Jumps made in one level, added to its own count as well as the total. */
  recordLevelJumps(id: number, jumps: number, online = false): void {
    if (!(jumps > 0)) return;
    this.set((save) => {
      save.totals.jumps += jumps;
      const table = online ? save.online : save.levels;
      const progress = (table[String(id)] ??= emptyProgress());
      progress.jumps = (progress.jumps ?? 0) + jumps;
    });
  }

  /** An achievement earned by something that happened once, such as opening the News. */
  recordEarned(id: string): void {
    if (this.value.totals.earned.includes(id)) return;
    this.set((save) => {
      save.totals.earned.push(id);
    });
  }

  /** The icon kit or the creator has been opened: its hint arrow is gone for good. [2209 MenuLayer::onGarage, onCreator] */
  markMenuOpened(which: keyof MenuOpened): void {
    if (this.value.menuOpened[which]) return;
    this.set((save) => {
      save.menuOpened[which] = true;
    });
  }

  /**
   * An achievement earned in a secret room by a code. False when it was
   * already earned, which is how the rooms know to answer as usual instead.
   */
  earnSecret(id: string): boolean {
    if (!/^geometry\.ach\.[\w.]+$/.test(id) || this.value.totals.earned.includes(id)) return false;
    this.set((save) => {
      save.totals.earned.push(id);
    });
    return true;
  }

  /** Whether one of the game's unlock flags is set. [2209 GameManager::getUGV] */
  secretFlag(key: string): boolean {
    return this.value.secrets?.flags.includes(key) ?? false;
  }

  /** Sets one of the game's unlock flags for good. [2209 GameManager::setUGV] */
  setSecretFlag(key: string): void {
    if (this.secretFlag(key)) return;
    this.set((save) => {
      save.secrets ??= defaultSecrets();
      save.secrets.flags.push(key);
    });
  }

  /** A secret coin handed out in a vault. [2209 GameStatsManager::storeSecretCoin, incrementStat "8"] */
  addVaultCoin(): void {
    this.set((save) => {
      save.secrets ??= defaultSecrets();
      save.secrets.vaultCoins++;
    });
  }

  /** The news up to `id` has been seen. Never goes back. [2209 NewsPopup::refreshFromManager] */
  markNewsRead(id: number): void {
    if (!(id > this.value.newsReadId)) return;
    this.set((save) => {
      save.newsReadId = Math.trunc(id);
    });
  }

  /** Writes now. Called on level end, on settings change, and on leaving. */
  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    try {
      const text = JSON.stringify(this.value);
      if (text.length > MAX_BYTES) {
        console.warn(`the save is ${text.length} bytes, which is too big to be right; not writing it`);
        return;
      }
      this.storage.setItem(SAVE_KEY, text);
    } catch {
      // A full or blocked store is the player's problem to see, not a crash.
    }
  }

  /** Back to a new save. The host's reset button ends up here. */
  reset(): void {
    this.value = defaultSave();
    this.dirty = true;
    this.flush();
    try {
      this.storage.removeItem(SAVE_KEY);
    } catch {
      // Nothing to do; the defaults are already in memory.
    }
  }

  private read(): SaveV1 {
    let text: string | null = null;
    try {
      text = this.storage.getItem(SAVE_KEY);
    } catch {
      return defaultSave();
    }
    if (text === null || text === "") return defaultSave();
    try {
      return migrate(JSON.parse(text));
    } catch {
      // Keep the unreadable text once so it can be looked at, and carry on.
      try {
        if (this.storage.getItem(CORRUPT_KEY) === null) this.storage.setItem(CORRUPT_KEY, text);
      } catch {
        // Not worth failing over.
      }
      console.warn("the saved progress could not be read; starting fresh");
      return defaultSave();
    }
  }
}
