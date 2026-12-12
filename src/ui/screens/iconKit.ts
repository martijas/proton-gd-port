// The icon kit: choosing what the player looks like, laid out as the game's
// garage is.
//
// The name across the top, a field the player taps to type into; the icon
// last picked standing on its line; a row of eleven round tabs, the nine
// kinds then the trails and the death effects; and a grid of twelve by three
// under the "Tap (lock) for more info!" hint, paged with green arrows and
// dots. Every grid icon is drawn in the kit's neutral grey and white; only the
// one on the line wears the player's colours. What has not been earned sits
// dim behind a lock, and tapping it — or tapping the icon just picked a second
// time — opens a window saying what it is and what earns it. The paint pot
// opens the colour page over the kit.
//
// The icon pages are bound to two texture units, like the level does for the
// player, so the grid asks for the pages its visible cells sit on and the
// preview takes whichever of those it can. A page swap is a frame late, which
// at this size is invisible.
//
// [2209 GJGarageLayer::init: the name 34 under the top, the line 50 above the
//  centre, the icon at 1.6 (1.5 for the jetpack) standing on it, the shards
//  button at (30, top - 80) and the paint pot at (30, top - 120), the seven
//  stat rows 18 in from the right and 12 under the top, 15 apart; the pink
//  arrow back]

import type { IconKind } from "../../assets/iconTypes";
import type { AchievementFacts } from "../../assets/stringTypes";
import type { Game } from "../../game/game";
import { DEFAULT_PLAYER_NAME } from "../../save/schema";
import { PLAYER_NAME_MAX, playerName } from "../../save/store";
import { achievementLevel, availability, describeAchievement, parseReward, progressOf, type Availability, type Progress, type RewardKind } from "../../save/unlocks";
import type { Tint } from "../draw";
import { FRAMES, type FontName } from "../art";
import { backArrow, corners, gradient, label, NO_ART, shade, spriteButton, TRANSPARENT, type ArtLookup } from "../chrome";
import type { Screen } from "../screen";
import { TextField } from "../textField";
import { rect, type Rect, type UiViewport } from "../viewport";
import { shifted, type Widget } from "../widgets";
import { countCoins, countStars, countUserCoins } from "./menu";
import { notInPort } from "../notInPort";
import { picture } from "../pictures";

/** A tab: one of the nine kinds, the special page (trails, ship fire, extras), or the death effects. */
export type KitTab = IconKind | "special" | "death";

interface Tab {
  id: KitTab;
  on: string;
  off: string;
}

/** The tabs in the game's order. [2209 GJGarageLayer::setupIconSelect: tags 0-8, then 99, then 98] */
const TABS: readonly Tab[] = [
  { id: "cube", on: FRAMES.tabCubeOn, off: FRAMES.tabCubeOff },
  { id: "ship", on: FRAMES.tabShipOn, off: FRAMES.tabShipOff },
  { id: "ball", on: FRAMES.tabBallOn, off: FRAMES.tabBallOff },
  { id: "ufo", on: FRAMES.tabUfoOn, off: FRAMES.tabUfoOff },
  { id: "wave", on: FRAMES.tabWaveOn, off: FRAMES.tabWaveOff },
  { id: "robot", on: FRAMES.tabRobotOn, off: FRAMES.tabRobotOff },
  { id: "spider", on: FRAMES.tabSpiderOn, off: FRAMES.tabSpiderOff },
  { id: "swing", on: FRAMES.tabSwingOn, off: FRAMES.tabSwingOff },
  { id: "jetpack", on: FRAMES.tabJetpackOn, off: FRAMES.tabJetpackOff },
  { id: "special", on: FRAMES.tabSpecialOn, off: FRAMES.tabSpecialOff },
  { id: "death", on: FRAMES.tabDeathOn, off: FRAMES.tabDeathOff },
];

const ICON_KINDS: readonly IconKind[] = ["cube", "ship", "ball", "ufo", "wave", "robot", "spider", "swing", "jetpack"];

function isIconKind(tab: KitTab): tab is IconKind {
  return (ICON_KINDS as readonly string[]).includes(tab);
}

/** How many of the kinds the kit has no icon page for. [2209 GameManager::countForType: 98 → 20, 99 → 7, 101 → 6] */
export const DEATH_EFFECTS = 20;
export const TRAILS = 7;
export const SHIP_FIRES = 6;
/** The Mechanic's three extras on the special page's last row. [2209 GJGarageLayer::setupSpecialPage: 18 to 20] */
export const EXTRA_ITEMS: readonly number[] = [18, 19, 20];

/** The line the icon stands on, and where the name and the tabs sit. [2209 GJGarageLayer::init] */
const LINE_ABOVE_CENTRE = 50;
const NAME_UNDER_TOP = 34;
/** The name's box, which the name is shrunk to fit. [2209 CCTextInputNode::create(180, 50, …)] */
const NAME_WIDTH = 180;
/** The placeholder an emptied field shows. [2209 GJGarageLayer::init: (120, 170, 240) at 0.7] */
const NAME_PLACEHOLDER: Tint = { r: 120, g: 170, b: 240 };
/** "What's your name?", beside the field. [2209 GJGarageLayer::init: field + (115, 10)] */
const NAME_HINT_OFFSET = { x: 115, y: 10 };

/** The preview on the line: 1.6, the jetpack 1.5. [2209 GJGarageLayer::init, onSelect] */
export function previewScale(kind: IconKind): number {
  return kind === "jetpack" ? 1.5 : 1.6;
}

/**
 * The tab row: each tab drawn at 0.9 but laid out by its unscaled width two
 * apart, as the menu aligns the toggles; 34 apart on the device.
 * [2209 GJGarageLayer::setupIconSelect: setScale(0.9), alignItemsHorizontallyWithPadding(2)]
 */
const TABS_ABOVE_CENTRE = 30;
export const TAB_SCALE = 0.9;
const TAB_GAP = 2;
/** The grid's backing, 75 of 255 opaque, and the hint 12 above it. [2209 GJGarageLayer::setupIconSelect] */
const GRID_PANEL: { w: number; h: number } = { w: 385, h: 100 };
/** The grid's centre, 5 + 60 under the screen's middle on the game's 320-high screen. */
const GRID_CENTRE_Y = 95;
const GRID_ALPHA = 75 / 255;
const HINT_Y = GRID_CENTRE_Y + GRID_PANEL.h / 2 + 12;
const GRID_COLUMNS = 12;
const GRID_ROWS = 3;
const CELL_PITCH = 30;
/** The arrows 220 either side of the grid at 0.8. [2209 GJGarageLayer::setupIconSelect] */
const ARROW_OFFSET = 220;
const ARROW_SCALE = 0.8;
/** The dots at 0.9, six apart, as buttons. [2209 GJGarageLayer::setupPage: alignItemsHorizontallyWithPadding(6)] */
const DOTS_Y = 25;
const DOT_SCALE = 0.9;
const DOT_GAP = 6;
/** How a locked icon is shown: black at 120 of 255, under a grey lock. [2209 GJItemIcon::changeToLockedState, darkenStoreItem] */
const LOCKED_TINT: Tint = { r: 0, g: 0, b: 0 };
const LOCKED_ALPHA = 120 / 255;
const LOCK_TINT: Tint = { r: 175, g: 175, b: 175 };
const LOCK_ALPHA = 200 / 255;
/** The kit's colours for every icon in a list: grey and white. [2209 GJItemIcon::createBrowserItem: 0xafafaf, 0xffffff] */
const BROWSER_1: Tint = { r: 175, g: 175, b: 175 };
const BROWSER_2: Tint = { r: 255, g: 255, b: 255 };
/** An extra switched off. [2209 GJItemIcon::toggleEnabledState] */
const ITEM_OFF: Tint = { r: 100, g: 100, b: 100 };
/** The wash behind the kit. [gdp GJGarageLayer::init :336162-336165] */
const BACKGROUND = { r: 150, g: 150, b: 150 };
/** The stat rows top right. [2209 GJGarageLayer::init] */
const STATS_INSET = { x: 18, y: 12 };
const STATS_PITCH = 15;
const STATS_TEXT_SCALE = 0.34;
/** The frame round the chosen icon. [2209 GJGarageLayer::setupIconSelect: 0.85] */
const SELECT_SCALE = 0.85;

const PER_PAGE = GRID_COLUMNS * GRID_ROWS;

/**
 * Each kind's size in a list, by the game's unlock type 1 to 15: the cube
 * 0.8, the ship 0.6, the ball 0.75, the UFO 0.68, the wave 0.8, the robot and
 * spider 0.65, the trail, death effect and extra 0.8, the swing 0.7, the
 * jetpack 0.6, the ship fire 0.8. [2209 GJItemIcon::scaleForType]
 */
const SCALE_FOR_TYPE: readonly number[] = [0.8, 1, 1, 0.6, 0.75, 0.68, 0.8, 0.65, 0.65, 0.8, 0.8, 0.8, 0.7, 0.6, 0.8];

/** The game's unlock types, by what the port calls each. [2209 GameManager::iconTypeToUnlockType] */
export const UNLOCK_TYPE: Readonly<Record<RewardKind, number>> = {
  cube: 1,
  colour1: 2,
  colour2: 3,
  ship: 4,
  ball: 5,
  ufo: 6,
  wave: 7,
  robot: 8,
  spider: 9,
  special: 10,
  death: 11,
  item: 12,
  swing: 13,
  jetpack: 14,
  shipFire: 15,
};

export function scaleForKind(kind: RewardKind): number {
  return SCALE_FOR_TYPE[UNLOCK_TYPE[kind] - 1] ?? 1;
}

/** What the info window calls each kind. [2209 ItemInfoPopup::nameForUnlockType] */
export const KIND_NAMES: Readonly<Record<RewardKind, string>> = {
  cube: "Cube",
  colour1: "Main Color",
  colour2: "Secondary Color",
  ship: "Ship",
  ball: "Ball",
  ufo: "UFO",
  wave: "Wave",
  robot: "Robot",
  spider: "Spider",
  special: "Trail",
  death: "Death Effect",
  item: "Item",
  swing: "Swing",
  jetpack: "Jetpack",
  shipFire: "Ship Fire",
};

/**
 * Whether the game gives this one to everyone: cubes 1 to 4, colours 0 to 3,
 * the first of everything else. [2209 ItemInfoPopup::isUnlockedByDefault]
 */
export function unlockedByDefault(kind: RewardKind, id: number): boolean {
  if (kind === "cube") return id < 5;
  if (kind === "colour1" || kind === "colour2") return id < 4;
  return id < 2;
}

/**
 * How many pages a tab has: one more than whole pages of 36, so a count that
 * is a multiple of 36 gets an empty last page, as the game's does. The arrows
 * and dots only show past 36. [2209 GJGarageLayer::setupPage]
 */
export function pageCountFor(count: number): number {
  return Math.trunc(count / PER_PAGE) + 1;
}

/** The page a tab opens on: the one holding the chosen icon. [2209 GJGarageLayer::setupPage: (active - 1) / 36] */
export function pageOf(position: number): number {
  return Math.max(0, Math.trunc((position - 1) / PER_PAGE));
}

/**
 * The page an arrow goes to: one along, past the last back to the first and
 * before the first to the last. [2209 GJGarageLayer::onArrow]
 */
export function arrowPage(page: number, step: 1 | -1, count: number): number {
  const last = Math.trunc(count / PER_PAGE);
  const next = page + step;
  if (next < 0) return last;
  if (next > last) return 0;
  return next;
}

// --- the colour page ------------------------------------------------------

/**
 * Which colour each of the colour page's 143 slots holds, -1 for a gap: four
 * blocks of four across, three rows deep, two bands of them, with the greys
 * along the bottom right. [2209 CharacterColorPage::colorForIndex, the table
 * at 0x1285570]
 */
export const COLOUR_SLOTS: readonly number[] = [
  51, 19, 48, 9, 62, 63, 10, 29, -1, 70, 42, 11, 27, 72, 73, 0, 1, -1,
  37, 53, 54, 55, 26, 59, 60, 61, -1, 71, 14, 31, 45, 105, 28, 32, 20, -1,
  25, 56, 57, 58, 30, 64, 65, 66, -1, 46, 67, 68, 69, 2, 38, 79, 80, -1,
  74, 75, 44, 3, 83, 16, 4, 5, -1, 52, 41, 6, 35, 98, 8, 36, 103, -1,
  40, 76, 77, 78, 22, 39, 84, 50, -1, 47, 23, 92, 93, 7, 13, 24, 104, -1,
  33, 21, 81, 82, 34, 85, 86, 87, -1, 49, 95, 96, 97, 43, 99, 100, 101, -1,
  -1, -1, -1, -1, 106, 88, 89, 90, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1,
  -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, 12, 91, 17, 102, 18, 94, 15,
];

/** The second and fourth block of each band sit 12 further right. [2209 CharacterColorPage::offsetForIndex] */
const SHIFTED_RIGHT: ReadonlySet<number> = new Set([
  4, 5, 6, 7, 13, 14, 15, 16, 22, 23, 24, 25, 31, 32, 33, 34, 40, 41, 42, 43, 49, 50, 51, 52, 58, 59, 60, 61, 67, 68, 69, 70, 76, 77,
  78, 79, 85, 86, 87, 88, 94, 95, 96, 97, 103, 104, 105, 106, 112, 113, 114, 115, 136, 137, 138, 139, 140, 141, 142,
]);

/**
 * Where slot `i` sits, from the page's centre: 24 apart in rows of 18, the
 * second band 9.6 lower and the greys 4.8 higher.
 * [2209 CharacterColorPage::createColorMenu: origin (cx, cy - 59), then
 *  (-204 + 6 + (i % 18) × 24, 96 - (i / 18) × 24) + offsetForIndex(i) × 12]
 */
export function colourSlotOffset(i: number): { x: number; y: number } {
  const dx = SHIFTED_RIGHT.has(i) ? 1 : 0;
  const dy = i - 54 >= 0 && i - 54 < 82 ? -0.8 : i > 135 ? 0.4 : 0;
  return { x: -198 + (i % 18) * 24 + dx * 12, y: -59 + 96 - Math.floor(i / 18) * 24 + dy * 12 };
}

/** The three things a swatch can set. [2209 CharacterColorPage::updateColorMode] */
export type ColourMode = 0 | 1 | 2;
const MODE_NAMES = ["Col1", "Col2", "Glow"] as const;
/** The colour page's panel. [2209 CharacterColorPage::init: GJ_square05, 450 × 300] */
const COLOUR_PANEL = { w: 450, h: 300 };
/** The panel slides in from 160 left, springing over half a second. [2209 CharacterColorPage::show] */
const SLIDE_FROM = -160;
const SLIDE_SECONDS = 0.5;
const SLIDE_PERIOD = 0.6;
/** The shade fades in. [2209 CharacterColorPage::show: CCFadeTo(0.14, 150)] */
const SHADE_ALPHA = 150 / 255;
const SHADE_SECONDS = 0.14;

/** cocos2d's elastic ease-out. */
export function elasticOut(t: number, period = SLIDE_PERIOD): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const s = period / 4;
  return Math.pow(2, -10 * t) * Math.sin(((t - s) * Math.PI * 2) / period) + 1;
}

// --- coloured text -----------------------------------------------------------

/** The colours a `<cX>` tag gives. [2209 MultilineBitmapFont::readColorInfo] */
const TAG_COLOURS: Readonly<Record<string, Tint>> = {
  b: { r: 74, g: 82, b: 225 },
  g: { r: 64, g: 227, b: 72 },
  l: { r: 96, g: 171, b: 239 },
  j: { r: 50, g: 200, b: 255 },
  y: { r: 255, g: 255, b: 0 },
  o: { r: 255, g: 165, b: 75 },
  r: { r: 255, g: 90, b: 90 },
  p: { r: 255, g: 0, b: 255 },
  a: { r: 150, g: 50, b: 255 },
  d: { r: 255, g: 150, b: 255 },
  c: { r: 255, g: 255, b: 150 },
  f: { r: 150, g: 255, b: 255 },
  s: { r: 255, g: 220, b: 65 },
  t: { r: 150, g: 255, b: 200 },
};
const TAG_UNKNOWN: Tint = { r: 255, g: 0, b: 0 };

export interface TextRun {
  text: string;
  tint?: Tint;
}

/** Splits RobTop's `<cg>…</c>` markup into runs of one colour. */
export function parseColourTags(text: string): TextRun[] {
  const out: TextRun[] = [];
  const re = /<c([a-z])>([\s\S]*?)<\/c>/g;
  let at = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    out.push({ text: m[2], tint: TAG_COLOURS[m[1]] ?? TAG_UNKNOWN });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at) });
  return out;
}

/** The text with its markup taken out. */
export function plainText(text: string): string {
  return parseColourTags(text)
    .map((r) => r.text)
    .join("");
}

/** A word of coloured text: the pieces of it in each colour, and whether a line break comes before it. */
interface Word {
  pieces: TextRun[];
  breakBefore: boolean;
}

/** Splits coloured text into words, keeping a word whole when its colour changes partway (`<cg>Cube</c>!`). */
export function colouredWords(text: string): Word[] {
  const words: Word[] = [];
  let current: Word | null = null;
  let pendingBreak = false;
  for (const run of parseColourTags(text)) {
    for (const part of run.text.split(/( |\n)/)) {
      if (part === "") continue;
      if (part === " " || part === "\n") {
        if (part === "\n") pendingBreak = true;
        current = null;
        continue;
      }
      if (!current) {
        current = { pieces: [], breakBefore: pendingBreak };
        pendingBreak = false;
        words.push(current);
      }
      current.pieces.push({ text: part, tint: run.tint });
    }
  }
  return words;
}

/**
 * Coloured text wrapped to `maxWidth` and centred on (x, y), a word at a time
 * so each piece can take its own colour.
 */
function colouredText(
  art: ArtLookup,
  text: string,
  x: number,
  y: number,
  opts: { font?: FontName; scale: number; maxWidth: number; lineHeight: number },
): Widget[] {
  const font = opts.font ?? "bigFont";
  const width = (s: string): number => art.measure?.(font, s, { scale: opts.scale }).width ?? s.length * 16 * opts.scale;
  const space = Math.max(0, width("i i") - width("ii")) || 8 * opts.scale;
  const lines: Array<{ words: Word[]; w: number }> = [{ words: [], w: 0 }];
  for (const word of colouredWords(text)) {
    const w = word.pieces.reduce((sum, p) => sum + width(p.text), 0);
    let line = lines[lines.length - 1];
    if (line.words.length > 0 && (word.breakBefore || line.w + space + w > opts.maxWidth)) {
      line = { words: [], w: 0 };
      lines.push(line);
    }
    line.w += (line.words.length > 0 ? space : 0) + w;
    line.words.push(word);
  }
  const out: Widget[] = [];
  const top = y + ((lines.length - 1) * opts.lineHeight) / 2;
  lines.forEach((line, i) => {
    let pen = x - line.w / 2;
    const ly = top - i * opts.lineHeight;
    line.words.forEach((word, j) => {
      if (j > 0) pen += space;
      for (const piece of word.pieces) {
        out.push(label(art, piece.text, pen, ly, { font, scale: opts.scale, anchorX: 0, tint: piece.tint }));
        pen += width(piece.text);
      }
    });
  });
  return out;
}

// --- what the info window says ----------------------------------------------

/** What the info window shows under the icon. */
export interface UnlockInfo {
  /** The gold line in the inner box: the achievement's title, or where it comes from. */
  title: string;
  /** The sentence under it, in RobTop's colour markup. */
  body: string;
}

/** What a stat counts, for an achievement the save cannot count. Plain wording of the port's own. */
const STAT_WORDS: Readonly<Record<number, (n: string, one: boolean) => string>> = {
  4: (n, one) => `Complete ${n} online level${one ? "" : "s"}`,
  7: (n, one) => `Complete ${n} Map Pack${one ? "" : "s"}`,
  10: (n, one) => `Like or dislike ${n} online level${one ? "" : "s"}`,
  11: (n, one) => `Rate ${n} online level${one ? "" : "s"}`,
  12: (n, one) => `Collect ${n} user coin${one ? "" : "s"}`,
  13: (n, one) => `Collect ${n} diamond${one ? "" : "s"}`,
  15: (n, one) => `Complete ${n} daily level${one ? "" : "s"}`,
  16: (n) => `Collect ${n} shadow shards`,
  17: (n) => `Collect ${n} poison shards`,
  18: (n) => `Collect ${n} fire shards`,
  19: (n) => `Collect ${n} ice shards`,
  20: (n) => `Collect ${n} lava shards`,
  23: (n) => `Collect ${n} earth shards`,
  24: (n) => `Collect ${n} blood shards`,
  25: (n) => `Collect ${n} metal shards`,
  26: (n) => `Collect ${n} light shards`,
  27: (n) => `Collect ${n} soul shards`,
  28: (n, one) => `Collect ${n} moon${one ? "" : "s"}`,
  40: (n, one) => `Complete ${n} gauntlet${one ? "" : "s"}`,
  41: (n, one) => `Complete ${n} list${one ? "" : "s"}`,
};

const ELSEWHERE = "Earned elsewhere in the game";

/** A sentence for what earns an achievement, the stats the save cannot count included. */
export function unlockSentence(id: string, facts: AchievementFacts, levelName: (id: number) => string): string {
  // The game's own wording when the build carries it. [2209 GJGarageLayer::descriptionForUnlock: "unachievedDescription"]
  const own = (facts as { unachievedDescription?: unknown }).unachievedDescription;
  if (typeof own === "string" && own) return own;
  // A main level's: "Complete 'Stereo Madness' in Normal mode". [2209 AchievementManager::addManualAchievements]
  const level = achievementLevel(id);
  if (level && level.kind !== "coins" && level.level < 5000) return `Complete '${levelName(level.level)}' in ${level.kind === "practice" ? "Practice" : "Normal"} mode`;
  const said = describeAchievement(id, facts, levelName);
  if (said !== ELSEWHERE) return said;
  const words = facts.stat !== null ? STAT_WORDS[facts.stat] : undefined;
  if (words && facts.threshold !== null) return words(facts.threshold.toLocaleString(), facts.threshold === 1);
  return "";
}

/**
 * What the info window says about one icon, colour, trail or effect.
 * [2209 ItemInfoPopup::init: "Default" and "This <cg>%s</c> is <cl>unlocked</c>
 *  by default." for the free ones; the achievement's title and "%s to
 *  <cl>unlock</c> this <cg>%s</c>!" for an achievement's reward; the
 *  Mechanic's line for the extras]
 */
export function unlockInfo(
  kind: RewardKind,
  id: number,
  achievements: ReadonlyArray<{ id: string } & AchievementFacts>,
  levelName: (id: number) => string,
): UnlockInfo {
  const name = KIND_NAMES[kind];
  if (unlockedByDefault(kind, id)) return { title: "Default", body: `This <cg>${name}</c> is <cl>unlocked</c> by default.` };
  if (kind === "item") return { title: "Mechanic Shop", body: `You can <cl>buy</c> this <cg>${name}</c> at the <cp>Mechanic</c>!` };
  for (const a of achievements) {
    const reward = parseReward(a.reward);
    if (!reward || reward.kind !== kind || reward.index !== id) continue;
    const sentence = unlockSentence(a.id, a, levelName);
    if (!sentence) continue;
    // The achievement's own title, when the build has it; a main level's
    // normal-mode one is the level's name. [2209 AchievementManager::addManualAchievements: "Stereo Madness!"]
    const own = (a as { title?: unknown }).title;
    const level = achievementLevel(a.id);
    const title = typeof own === "string" ? own : level?.kind === "normal" && level.level < 5000 ? `${levelName(level.level)}!` : "";
    return { title, body: `${sentence} to <cl>unlock</c> this <cg>${name}</c>!` };
  }
  return { title: "", body: `This <cg>${name}</c> is <cl>unlocked</c> somewhere else in the game.` };
}

// --- drawing one item ---------------------------------------------------------

/** The frame for a kind the kit draws from a sheet rather than the icon pages. [2209 GJItemIcon::init] */
function itemFrame(kind: RewardKind, id: number): string | null {
  const two = String(id).padStart(2, "0");
  switch (kind) {
    case "special":
      return `player_special_${two}_001.png`;
    case "death":
      return `explosionIcon_${two}_001.png`;
    case "item":
      return `gjItem_${two}_001.png`;
    case "shipFire":
      return `shipfireIcon_${two}_001.png`;
    case "colour1":
    case "colour2":
      return "player_special_01_001.png";
    default:
      return null;
  }
}

interface ItemLook {
  /** Dimmed, as something not yet earned. */
  locked?: boolean;
  /** The lock over a dimmed one. */
  lock?: boolean;
  /** An extra switched off, drawn grey. */
  off?: boolean;
  /** A colour's swatch colour. */
  colour?: Tint;
}

/** One item as the game's GJItemIcon draws it in a list: grey and white, dimmed and locked when not earned. */
function itemWidgets(kind: RewardKind, id: number, x: number, y: number, scale: number, look: ItemLook = {}): Widget[] {
  const out: Widget[] = [];
  const frame = itemFrame(kind, id);
  if (frame === null) {
    out.push({
      kind: "icon",
      x,
      y,
      iconKind: kind as IconKind,
      iconId: id,
      scale,
      colour1: 0,
      colour2: 0,
      tint1: BROWSER_1,
      tint2: BROWSER_2,
      glow: false,
      darken: look.locked ? LOCKED_TINT : undefined,
      alpha: look.locked ? LOCKED_ALPHA : 1,
    });
  } else {
    const tint = look.locked ? LOCKED_TINT : look.colour ?? (look.off ? ITEM_OFF : undefined);
    out.push({ kind: "sprite", x, y, frame, scale, tint, alpha: look.locked ? LOCKED_ALPHA : 1 });
  }
  if (look.locked && look.lock !== false) out.push({ kind: "sprite", x, y, frame: FRAMES.lockGrey, scale: 0.8, tint: LOCK_TINT, alpha: LOCK_ALPHA });
  return out;
}

/** An invisible press area. */
function hit(id: string, r: Rect): Widget {
  return { kind: "button", id, rect: r, label: { text: "", scale: 0 }, tint: TRANSPARENT };
}

/** The game's green text button: a gold caption on GJ_button_01. [2209 ButtonSprite::create("OK")] */
function okButton(art: ArtLookup, id: string, x: number, y: number): Widget {
  const text = "OK";
  const scale = 1;
  const w = Math.max(40, (art.measure?.("goldFont", text, { scale }).width ?? 40) + 22);
  const h = 30;
  return { kind: "button", id, rect: rect(x - w / 2, y - h / 2, w, h), frame: FRAMES.button, label: { text, font: "goldFont", scale }, labelOffset: { x: -1, y: 1.5 } };
}

// --- the kit ----------------------------------------------------------------

export class IconKitScreen implements Screen {
  readonly name = "icons";
  readonly opaque = true;
  private tab: KitTab = "cube";
  /**
   * The last tab whose page was set up with arrows and dots. The special page
   * leaves them as that tab had them, pressable but doing nothing.
   * [2209 GJGarageLayer::setupSpecialPage: the arrows and dots are not touched]
   */
  private pagedTab: KitTab = "cube";
  /** Each tab's page while the kit is open; a tab not yet visited opens on its chosen icon's. [2209 GJGarageLayer +0x208] */
  private readonly pages = new Map<KitTab, number>();
  /** The last thing picked this visit, so a second tap on it opens its window. Starts at nothing. [2209 GJGarageLayer::scene: +600, +0x25c = 0] */
  private last: { kind: RewardKind; id: number } = { kind: "cube", id: 0 };
  /** Pages a window over the kit needs, asked for ahead of the grid's. */
  overlayPages: number[] = [];
  private field: TextField | null = null;
  private wasFocused = false;
  /** How far the shop's sign has slid down while held, 0 to 1 of SHOP_ROPE.drop. */
  private ropeDrop = 0;

  constructor(private readonly game: Game) {}

  enter(): void {
    // The grid's first cells, and the chosen icon, before the first frame.
    this.bindPages();
  }

  exit(): void {
    this.commitName();
    this.field?.dispose();
    this.field = null;
    this.game.save.flush();
  }

  update(dt = 0): void {
    // The shop's sign slides down while held and back up when let go.
    // [2209 CCMenuItemSpriteExtra::selected / unselected, animation type 1]
    const held = this.game.heldButton === "shop";
    const step = dt / SHOP_ROPE.seconds;
    this.ropeDrop = held ? Math.min(1, this.ropeDrop + step) : Math.max(0, this.ropeDrop - step);
    // The field closing — Enter, a tap elsewhere — is where the name is kept. [2209 GJGarageLayer::textInputClosed]
    const focused = this.field?.focused ?? false;
    if (this.wasFocused && !focused) this.commitName();
    this.wasFocused = focused;
    this.bindPages();
  }

  get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  progress(): Progress {
    const save = this.game.save.get();
    return progressOf(save, (id) => this.game.strings.facts(id)?.stars ?? 0, (id) => this.game.strings.facts(id)?.demon ?? false);
  }

  /** Whether an icon or colour can be worn: everything can with the mod menu's Unlock All Icons. */
  available(kind: RewardKind, id: number, progress: Progress = this.progress()): Availability {
    if (this.game.mods.on("unlockIcons")) return { state: "unlocked" };
    return availability(kind, id, this.game.strings.achievements(), progress);
  }

  /** The page of the icon pages one icon is on, for a window that shows it. */
  pageOfIcon(kind: IconKind, id: number): number | undefined {
    return this.game.icons.icon(kind, id)?.page;
  }

  /** Asks the scene for the pages the visible part of the grid is on. */
  private bindPages(): void {
    const pages: number[] = [];
    const add = (page: number | undefined): void => {
      if (page !== undefined && !pages.includes(page)) pages.push(page);
    };
    for (const p of this.overlayPages) add(p);
    // The icon on the line first: a grid whose cells straddle two pages loses
    // a few cells for a frame or so rather than the player losing their icon.
    const look = this.game.save.get().player;
    add(this.pageOfIcon(look.kind, look.icons[look.kind]));
    if (this.overlayPages.length === 0 && isIconKind(this.tab)) {
      const kind = this.tab;
      const page = this.pageFor(kind);
      const cells = new Map<number, number>();
      for (const id of this.ids(kind).slice(page * PER_PAGE, (page + 1) * PER_PAGE)) {
        const at = this.pageOfIcon(kind, id);
        if (at !== undefined) cells.set(at, (cells.get(at) ?? 0) + 1);
      }
      for (const [p] of [...cells].sort((a, b) => b[1] - a[1])) add(p);
    }
    void this.game.scene.bindPages(pages);
  }

  /** Every icon of a kind the kit offers. Cube and ball skip their 0. */
  private ids(kind: IconKind): number[] {
    const set = this.game.icons.file.kinds[kind];
    if (!set) return [];
    return set.icons.map((i) => i.id).filter((id) => id >= 1);
  }

  /** How many a tab lists. [2209 GameManager::countForType] */
  private count(tab: KitTab): number {
    if (tab === "death") return DEATH_EFFECTS;
    if (tab === "special") return TRAILS;
    return this.ids(tab).length;
  }

  /** The chosen one on a tab. */
  private chosen(tab: KitTab): number {
    const look = this.game.save.get().player;
    if (tab === "death") return look.deathEffect;
    if (tab === "special") return look.trail;
    return look.icons[tab];
  }

  private pageFor(tab: KitTab): number {
    const known = this.pages.get(tab);
    if (known !== undefined) return known;
    const position = isIconKind(tab) ? this.ids(tab).indexOf(this.chosen(tab)) + 1 : this.chosen(tab);
    return Math.min(pageOf(position), pageCountFor(this.count(tab)) - 1);
  }

  private tabs(): readonly Tab[] {
    return TABS.filter((t) => !isIconKind(t.id) || (this.game.icons.file.kinds[t.id]?.count ?? 0) > 0);
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const look = this.game.save.get().player;
    const out: Widget[] = [];

    out.push(gradient(view, BACKGROUND));
    out.push(...corners(view, ["topLeft", "bottomLeft", "bottomRight"]));
    out.push(...backArrow(art, view, "pink"));

    out.push(...this.nameWidgets(view));

    // The line and the icon last picked standing on it.
    const lineY = h / 2 + LINE_ABOVE_CENTRE;
    out.push({ kind: "sprite", x: cx, y: lineY, frame: FRAMES.floorLine });
    const scale = previewScale(look.kind);
    out.push({
      kind: "icon",
      x: cx,
      y: lineY + (scale * 30) / 2 + 1,
      iconKind: look.kind,
      iconId: look.icons[look.kind],
      scale,
      colour1: look.colour1,
      colour2: look.colour2,
      glow: look.glow,
      glowColour: look.glowColour,
    });

    // The shop's sign hanging from the top, the shards button over the paint
    // pot, and the stats top right. The port has no shop and no shards page,
    // so the first two say so. [2209 GJGarageLayer::init, onShop, onShards]
    out.push(...shopRope(cx + SHOP_ROPE.x, h + SHOP_ROPE.y, SHOP_ROPE.drop * easeInOut(this.ropeDrop)));
    out.push(...spriteButton(art, "shards", 30, h - 80, FRAMES.shards));
    out.push(...spriteButton(art, "paint", 30, h - 120, FRAMES.paint));
    out.push(...this.statWidgets(view));

    out.push(...this.tabRow(view));
    out.push({ kind: "sprite", x: cx, y: HINT_Y, frame: FRAMES.unlockText });

    // The grid and its paging. The arrows and dots only show past one page.
    out.push({ kind: "panel", rect: this.gridRect(view), frame: FRAMES.squareBlack, alpha: GRID_ALPHA });
    if (this.tab === "special") out.push(...this.specialCells(view));
    else out.push(...this.cells(view));
    const paged = this.tab === "special" ? this.pagedTab : this.tab;
    const count = this.count(paged);
    if (count > PER_PAGE) {
      const pages = pageCountFor(count);
      const page = this.pageFor(paged);
      out.push(...spriteButton(art, "prev", cx - ARROW_OFFSET, GRID_CENTRE_Y, FRAMES.arrowGreen, { scale: ARROW_SCALE, sizeMult: 2.2 }));
      out.push(...spriteButton(art, "next", cx + ARROW_OFFSET, GRID_CENTRE_Y, FRAMES.arrowGreen, { scale: ARROW_SCALE, sizeMult: 2.2, flipX: true }));
      const dot = art.quad(FRAMES.dotOff)?.w ?? 19;
      const pitch = dot * DOT_SCALE + DOT_GAP;
      const left = cx - ((pages - 1) * pitch) / 2;
      for (let i = 0; i < pages; i++) {
        out.push(...spriteButton(art, `dot:${i}`, left + i * pitch, DOTS_Y, i === page ? FRAMES.dotOn : FRAMES.dotOff, { scale: DOT_SCALE, sizeMult: 1.1 }));
      }
    }
    return out;
  }

  /** The name, or the field being typed in, and the hint beside a name never set. */
  private nameWidgets(view: UiViewport): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const y = view.height - NAME_UNDER_TOP;
    const look = this.game.save.get().player;
    const out: Widget[] = [];
    const focused = this.field?.focused ?? false;
    const value = focused ? this.field?.value ?? "" : look.name;
    const caret = focused && Math.floor(performance.now() / 500) % 2 === 0 ? "|" : "";
    if (value || !focused) {
      const shown = (value || DEFAULT_PLAYER_NAME) + caret;
      out.push(label(art, shown, cx, y, { scale: art.fit?.("bigFont", value || DEFAULT_PLAYER_NAME, NAME_WIDTH, 1) ?? 1 }));
    } else {
      out.push(label(art, DEFAULT_PLAYER_NAME + caret, cx, y, { scale: 0.7, tint: NAME_PLACEHOLDER }));
    }
    out.push(hit("name", rect(cx - NAME_WIDTH / 2, y - 25, NAME_WIDTH, 50)));
    if (!look.nameSet) out.push({ kind: "sprite", x: cx + NAME_HINT_OFFSET.x, y: y + NAME_HINT_OFFSET.y, frame: FRAMES.nameHint });
    return out;
  }

  /**
   * The seven counters: stars, moons, secret coins, user coins, orbs,
   * diamonds and diamond shards. The port keeps no moons, diamonds or
   * shards, so those stay at 0, as on a fresh save. [2209 GJGarageLayer::init:
   * stats 6, 28, 8, 12, 14, 13, 29]
   */
  private statWidgets(view: UiViewport): Widget[] {
    const art = this.art;
    const rows: Array<{ frame: string; scale: number; value: number }> = [
      { frame: FRAMES.star, scale: 0.54, value: countStars(this.game) },
      { frame: FRAMES.moon, scale: 0.54, value: 0 },
      { frame: FRAMES.coin, scale: 0.51, value: countCoins(this.game) },
      { frame: FRAMES.userCoin, scale: 0.51, value: countUserCoins(this.game) },
      { frame: FRAMES.orb, scale: 0.54, value: this.game.orbTotal() },
      { frame: FRAMES.diamond, scale: 0.6, value: 0 },
      { frame: FRAMES.diamondShard, scale: 0.54, value: 0 },
    ];
    const out: Widget[] = [];
    rows.forEach((row, i) => {
      const y = view.height - STATS_INSET.y - i * STATS_PITCH;
      const x = view.width - STATS_INSET.x;
      out.push({ kind: "sprite", x, y, frame: row.frame, scale: row.scale });
      out.push(label(art, String(row.value), x - 12, y + 0.5, { scale: STATS_TEXT_SCALE, anchorX: 1 }));
    });
    return out;
  }

  private gridRect(view: UiViewport): Rect {
    return rect(view.width / 2 - GRID_PANEL.w / 2, GRID_CENTRE_Y - GRID_PANEL.h / 2, GRID_PANEL.w, GRID_PANEL.h);
  }

  /** Where cell `i` of the page is. */
  private cellAt(view: UiViewport, i: number): { x: number; y: number } {
    const col = i % GRID_COLUMNS;
    const row = Math.floor(i / GRID_COLUMNS);
    return { x: view.width / 2 + (col - (GRID_COLUMNS - 1) / 2) * CELL_PITCH, y: GRID_CENTRE_Y + (1 - row) * CELL_PITCH };
  }

  private tabRow(view: UiViewport): Widget[] {
    const art = this.art;
    const tabs = this.tabs();
    const y = view.height / 2 + TABS_ABOVE_CENTRE;
    const pitch = (art.quad(FRAMES.tabCubeOff)?.w ?? 32) + TAB_GAP;
    const left = view.width / 2 - ((tabs.length - 1) * pitch) / 2;
    const out: Widget[] = [];
    tabs.forEach((tab, i) => {
      const on = tab.id === this.tab;
      // The open tab is switched on and can't be pressed. [2209 GJGarageLayer::selectTab]
      out.push(...spriteButton(art, `tab:${tab.id}`, left + i * pitch, y, on ? tab.on : tab.off, { scale: TAB_SCALE, sizeMult: 1.2, enabled: !on }));
    });
    return out;
  }

  /** The icon kinds' pages and the death effects'. */
  private cells(view: UiViewport): Widget[] {
    const art = this.art;
    const tab = this.tab;
    const kind: RewardKind = tab === "death" ? "death" : (tab as IconKind);
    const ids = isIconKind(tab) ? this.ids(tab) : Array.from({ length: DEATH_EFFECTS }, (_, i) => i + 1);
    const progress = this.progress();
    const chosen = this.chosen(tab);
    const page = this.pageFor(tab);
    const scale = scaleForKind(kind);
    const out: Widget[] = [];
    for (let i = 0; i < PER_PAGE; i++) {
      const id = ids[page * PER_PAGE + i];
      if (id === undefined) break;
      const { x, y } = this.cellAt(view, i);
      const locked = this.available(kind, id, progress).state !== "unlocked";
      out.push(...itemWidgets(kind, id, x, y, scale, { locked }));
      if (id === chosen) out.push({ kind: "sprite", x, y, frame: FRAMES.select, scale: SELECT_SCALE });
      out.push(hit(`item:${id}`, rect(x - CELL_PITCH / 2, y - CELL_PITCH / 2, CELL_PITCH, CELL_PITCH)));
    }
    if (tab === "death") {
      // "Explode", ticked unless gv 0153 is set. [2209 GJGarageLayer::setupPage:
      //  createToggleButton("Explode", 0.6, 0.5, 80, goldFont) at (cx - 165, grid - 30)]
      const on = !this.game.save.get().settings.noExplode;
      const bx = view.width / 2 - 165;
      const by = GRID_CENTRE_Y - 30;
      const box = (art.quad(FRAMES.checkOn)?.w ?? 35) * 0.6;
      out.push({ kind: "sprite", x: bx, y: by, frame: on ? FRAMES.checkOn : FRAMES.checkOff, scale: 0.6, pressedBy: "explode" });
      out.push(label(art, "Explode", bx + box / 2 + 8, by, { font: "goldFont", scale: 0.5, anchorX: 0 }));
      out.push(hit("explode", rect(bx - box * 0.75, by - box * 0.75, box * 1.5, box * 1.5)));
    }
    return out;
  }

  /**
   * The special page: the trails on the first row, the ship's fires on the
   * second, and the three extras on the third, which switch on and off
   * rather than being picked. [2209 GJGarageLayer::setupSpecialPage]
   */
  private specialCells(view: UiViewport): Widget[] {
    const look = this.game.save.get().player;
    const progress = this.progress();
    const out: Widget[] = [];
    const row = (kind: RewardKind, count: number, r: number, chosen: number): void => {
      for (let id = 1; id <= count; id++) {
        const { x, y } = this.cellAt(view, r * GRID_COLUMNS + id - 1);
        const locked = this.available(kind, id, progress).state !== "unlocked";
        out.push(...itemWidgets(kind, id, x, y, scaleForKind(kind), { locked }));
        if (id === chosen) out.push({ kind: "sprite", x, y, frame: FRAMES.select, scale: SELECT_SCALE });
        out.push(hit(`${kind}:${id}`, rect(x - CELL_PITCH / 2, y - CELL_PITCH / 2, CELL_PITCH, CELL_PITCH)));
      }
    };
    row("special", TRAILS, 0, look.trail);
    row("shipFire", SHIP_FIRES, 1, look.shipFire);
    EXTRA_ITEMS.forEach((id, k) => {
      const { x, y } = this.cellAt(view, 2 * GRID_COLUMNS + k);
      const locked = this.available("item", id, progress).state !== "unlocked";
      out.push(...itemWidgets("item", id, x, y, scaleForKind("item"), { locked, off: !look.items.includes(id) }));
      out.push(hit(`item18:${id}`, rect(x - CELL_PITCH / 2, y - CELL_PITCH / 2, CELL_PITCH, CELL_PITCH)));
    });
    return out;
  }

  /** Opens the window about one item. [2209 GJGarageLayer::showUnlockPopup] */
  showInfo(kind: RewardKind, id: number): void {
    this.game.stack.push(new ItemInfoPopup(this.game, this, kind, id));
  }

  /**
   * Picks an item, or says why it can't be. A second tap on the one just
   * picked opens its window too. [2209 GJGarageLayer::onSelect]
   */
  private select(kind: RewardKind, id: number): void {
    if (this.available(kind, id).state !== "unlocked") {
      this.showInfo(kind, id);
      return;
    }
    this.game.save.set((s) => {
      const p = s.player;
      if (kind === "death") p.deathEffect = id;
      else if (kind === "special") p.trail = id;
      else if (kind === "shipFire") p.shipFire = id;
      else if (isIconKind(kind as KitTab)) {
        p.icons[kind as IconKind] = id;
        // The line shows the kind just picked, and keeps showing it. [+0x394]
        p.kind = kind as IconKind;
      }
    });
    if (isIconKind(kind as KitTab)) this.game.scene.refreshPlayerPages();
    if (this.last.kind === kind && this.last.id === id) this.showInfo(kind, id);
    this.last = { kind, id };
  }

  /** Switches an extra on or off. [2209 GJGarageLayer::onToggleItem] */
  private toggleItem(id: number): void {
    if (this.available("item", id).state !== "unlocked") {
      this.showInfo("item", id);
      return;
    }
    this.game.save.set((s) => {
      const on = s.player.items.includes(id);
      s.player.items = on ? s.player.items.filter((n) => n !== id) : [...s.player.items, id].sort((a, b) => a - b);
    });
  }

  /** Keeps what was typed; an empty name is the default. [2209 GJGarageLayer::textInputClosed] */
  private commitName(): void {
    if (!this.field) return;
    const name = playerName(this.field.value);
    this.field.value = name;
    if (name !== this.game.save.get().player.name) this.game.save.set((s) => void (s.player.name = name));
  }

  onPress(id: string): boolean {
    if (id !== "name" && this.field?.focused) this.field.blur();
    if (id === "back") {
      this.game.audio.ui("back");
      this.game.stack.pop();
      return true;
    }
    if (id === "name") {
      if (!this.field) {
        this.field = new TextField({ maxLength: PLAYER_NAME_MAX, onSubmit: () => this.commitName(), allowed: /[A-Za-z0-9]/ });
      }
      // The default name is cleared so the player types over it. [2209 GJGarageLayer::textInputOpened]
      const name = this.game.save.get().player.name;
      this.field.value = name === DEFAULT_PLAYER_NAME ? "" : name;
      this.field.focus();
      this.wasFocused = true;
      if (!this.game.save.get().player.nameSet) this.game.save.set((s) => void (s.player.nameSet = true));
      return true;
    }
    // On the special page the arrows and dots left from the last tab do nothing:
    // its one page is set up again as it was. [2209 GJGarageLayer::onArrow, onNavigate]
    if (this.tab === "special" && (id === "prev" || id === "next" || id.startsWith("dot:"))) return true;
    if (id === "prev" || id === "next") {
      this.pages.set(this.tab, arrowPage(this.pageFor(this.tab), id === "next" ? 1 : -1, this.count(this.tab)));
      return true;
    }
    if (id.startsWith("dot:")) {
      this.pages.set(this.tab, Number(id.slice(4)));
      return true;
    }
    if (id === "shop" || id === "shards") {
      notInPort(this.game);
      return true;
    }
    if (id === "paint") {
      this.game.stack.push(new ColourPage(this.game, this));
      return true;
    }
    if (id.startsWith("tab:")) {
      // The line keeps its icon; only picking one changes it. [2209 GJGarageLayer::selectTab]
      this.tab = id.slice(4) as KitTab;
      if (this.tab !== "special") this.pagedTab = this.tab;
      return true;
    }
    if (id === "explode") {
      this.game.save.set((s) => void (s.settings.noExplode = !s.settings.noExplode));
      return true;
    }
    if (id.startsWith("item18:")) {
      this.toggleItem(Number(id.slice(7)));
      return true;
    }
    if (id.startsWith("item:")) {
      const n = Number(id.slice(5));
      this.select(this.tab === "death" ? "death" : (this.tab as IconKind), n);
      return true;
    }
    if (id.startsWith("special:")) {
      this.select("special", Number(id.slice(8)));
      return true;
    }
    if (id.startsWith("shipFire:")) {
      this.select("shipFire", Number(id.slice(9)));
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    // Typing a name is the field's, not the kit's.
    if (this.field?.focused) return false;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    if (code === "ArrowLeft") return this.tab !== "special" && this.count(this.tab) > PER_PAGE && this.onPress("prev");
    if (code === "ArrowRight") return this.tab !== "special" && this.count(this.tab) > PER_PAGE && this.onPress("next");
    return false;
  }
}

/**
 * Where the shop's rope hangs, from the top centre: its middle 135 left of
 * centre and 25 under the top, so most of the rope runs off the screen.
 * Held, it slides 15 down over 0.3 s, eased in and out, and back when let
 * go, rather than swelling as most buttons do.
 * [2209 GJGarageLayer::init: shopRope_001 at (w/2 - 135, top - 25),
 *  useAnimationType 1, offset (0, -15), 0.3 s each way;
 *  CCMenuItemSpriteExtra::selected: CCMoveTo in CCEaseInOut 1.5]
 */
export const SHOP_ROPE = { x: -135, y: -25, frame: "shopRope_001", drop: 15, seconds: 0.3 } as const;

/** cocos2d's CCEaseInOut at rate 1.5, which the sign's slide uses. */
function easeInOut(t: number): number {
  const u = t * 2;
  return u < 1 ? 0.5 * u ** 1.5 : 1 - 0.5 * (2 - u) ** 1.5;
}

/**
 * The rope with its sign, a loose picture (its sheet is not in the packed
 * interface page), and the area a tap takes. The frame's trim is put back:
 * the art sits 1 right and 1.5 down of the frame's middle.
 * [GJ_GameSheet03-hd.plist shopRope_001: spriteOffset {2,-3}]
 */
function shopRope(x: number, y: number, drop = 0): Widget[] {
  const pic = picture(SHOP_ROPE.frame);
  const w = pic?.w ?? 72;
  const h = pic?.h ?? 113;
  const px = x + 1;
  const py = y - 1.5;
  const out: Widget[] = [];
  if (pic) out.push({ kind: "image", rect: rect(px - w / 2, py - drop - h / 2, w, h), image: pic.image });
  out.push(hit("shop", rect(px - w / 2, py - h / 2, w, h)));
  return out;
}

// --- the info window -------------------------------------------------------

/** The window's panel and the darker box inside it. [2209 ItemInfoPopup::init: GJ_square01 300 × 230; the box 260 × 90 at (0, -22), black at 60] */
const INFO_PANEL = { w: 300, h: 230 };
const INFO_BOX = { w: 260, h: 90, y: -22, alpha: 60 / 255 };

/**
 * What one icon, colour, trail or effect is and what earns it: its name and
 * number in gold, the icon in the kit's grey, and a box saying where it comes
 * from, over an OK. [2209 ItemInfoPopup::init]
 */
export class ItemInfoPopup implements Screen {
  readonly name = "itemInfo";

  constructor(
    private readonly game: Game,
    private readonly kit: IconKitScreen,
    private readonly kind: RewardKind,
    private readonly id: number,
  ) {}

  enter(): void {
    const kind = this.kind;
    if (itemFrame(kind, this.id) === null) {
      const page = this.kit.pageOfIcon(kind as IconKind, this.id);
      if (page !== undefined) this.kit.overlayPages = [page, ...this.kit.overlayPages.filter((p) => p !== page)].slice(0, 2);
    }
  }

  exit(): void {
    this.kit.overlayPages = [];
    // Back to whatever the window it opened over asked for.
    const top = this.game.stack.top;
    if (top instanceof ColourPage) top.enter();
  }

  build(view: UiViewport): Widget[] {
    const art = this.kit.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [shade(view, SHADE_ALPHA)];
    out.push({ kind: "panel", rect: rect(cx - INFO_PANEL.w / 2, cy - INFO_PANEL.h / 2, INFO_PANEL.w, INFO_PANEL.h), frame: FRAMES.panel });
    const boxY = cy + INFO_BOX.y;
    out.push({ kind: "panel", rect: rect(cx - INFO_BOX.w / 2, boxY - INFO_BOX.h / 2, INFO_BOX.w, INFO_BOX.h), frame: FRAMES.panel, tint: { r: 0, g: 0, b: 0 }, alpha: INFO_BOX.alpha });
    out.push(label(art, `${KIND_NAMES[this.kind]} ${this.id}`, cx, cy + INFO_PANEL.h / 2 - 16, { font: "goldFont", scale: 0.8 }));
    // The icon itself, in the kit's grey, at 1.25.
    const colour = this.kind === "colour1" || this.kind === "colour2" ? this.game.strings.playerColour(this.id) : undefined;
    out.push(...itemWidgets(this.kind, this.id, cx, cy + 56, 1.25, { colour }));
    const info = unlockInfo(this.kind, this.id, this.game.strings.achievements(), (n) => this.game.levelName(n));
    if (info.title) {
      out.push(label(art, info.title, cx, boxY + 30, { font: "goldFont", scale: art.fit?.("goldFont", info.title, 180, 0.55) ?? 0.55 }));
    }
    // The sentence, centred a little under the box's middle. [meas: 9.5 under on the device]
    out.push(...colouredText(art, info.body, cx, boxY - 9.5, { scale: 0.4, maxWidth: 240, lineHeight: 42 * 0.4 }));
    out.push(okButton(art, "ok", cx, cy - INFO_PANEL.h / 2 + 25));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "ok") {
      this.game.stack.pop();
      return true;
    }
    // Nothing under the window can be pressed while it is up.
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return true;
    if (code === "Escape" || code === "Enter" || code === "Space") this.game.stack.pop();
    return true;
  }
}

// --- the colour page --------------------------------------------------------

/**
 * The colour page over the kit: a strip showing the player's icons in their
 * colours, Col1, Col2 and Glow across the top, and every colour as a swatch,
 * the locked ones under a lock. Glow is locked until the rainbow trail is
 * earned, and its box switches the glow on.
 * [2209 CharacterColorPage::init, createColorMenu, updateColorMode,
 *  onPlayerColor, onMode, toggleGlow]
 *
 * The strip in the game shows one icon of each of the eight kinds. Their
 * pictures are on eight different icon pages and the port can bind two at a
 * time, so the strip here shows the cube and the kind on the kit's line.
 */
export class ColourPage implements Screen {
  readonly name = "colours";
  private mode: ColourMode = 0;
  private age = 0;

  constructor(
    private readonly game: Game,
    private readonly kit: IconKitScreen,
  ) {}

  /** The two kinds the strip shows: the cube and the kind on the line (the ship when that is the cube). */
  private stripKinds(): IconKind[] {
    const kind = this.game.save.get().player.kind;
    return ["cube", kind === "cube" ? "ship" : kind];
  }

  enter(): void {
    const look = this.game.save.get().player;
    const pages: number[] = [];
    for (const kind of this.stripKinds()) {
      const page = this.kit.pageOfIcon(kind, look.icons[kind]);
      if (page !== undefined && !pages.includes(page)) pages.push(page);
    }
    this.kit.overlayPages = pages;
  }

  exit(): void {
    this.kit.overlayPages = [];
  }

  update(dt: number): void {
    this.age += dt;
  }

  /** The colour a mode sets now. [2209 CharacterColorPage::activeColorForMode] */
  private active(mode: ColourMode): number {
    const look = this.game.save.get().player;
    return mode === 0 ? look.colour1 : mode === 1 ? look.colour2 : look.glowColour;
  }

  private kindFor(mode: ColourMode): RewardKind {
    return mode === 0 ? "colour1" : "colour2";
  }

  build(view: UiViewport): Widget[] {
    const art = this.kit.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const look = this.game.save.get().player;
    const slide = SLIDE_FROM * (1 - elasticOut(Math.min(1, this.age / SLIDE_SECONDS)));
    const out: Widget[] = [];
    const panel: Widget[] = [];
    panel.push({ kind: "panel", rect: rect(cx - COLOUR_PANEL.w / 2, cy - COLOUR_PANEL.h / 2, COLOUR_PANEL.w, COLOUR_PANEL.h), frame: FRAMES.panelDark });
    panel.push(...spriteButton(art, "close", cx - COLOUR_PANEL.w / 2 + 10, cy + COLOUR_PANEL.h / 2 - 10, FRAMES.close, { scale: 0.8, sizeMult: 1.6 }));

    // The strip of icons in the player's colours. [2209 CharacterColorPage::init: square02b, 45 of 255, black, 420 × 60, 62 under the top]
    const stripY = cy + COLOUR_PANEL.h / 2 - 62;
    panel.push({ kind: "panel", rect: rect(cx - (COLOUR_PANEL.w - 30) / 2, stripY - 30, COLOUR_PANEL.w - 30, 60), frame: FRAMES.squareTight, tint: { r: 0, g: 0, b: 0 }, alpha: 45 / 255 });
    const kinds = this.stripKinds();
    kinds.forEach((kind, i) => {
      panel.push({
        kind: "icon",
        x: cx + (i - (kinds.length - 1) / 2) * 52,
        y: stripY,
        iconKind: kind,
        iconId: look.icons[kind],
        scale: 1.15,
        colour1: look.colour1,
        colour2: look.colour2,
        glow: look.glow,
        glowColour: look.glowColour,
      });
    });

    // Col1, Col2, Glow: the one in use green, the others grey.
    // [2209 CharacterColorPage::init: ButtonSprite(text, 40, 0, 0.4, bigFont, GJ_button_01, 20) at 0.85, x = right - 137 + 50i, 17 under the top]
    MODE_NAMES.forEach((text, i) => {
      const x = cx + COLOUR_PANEL.w / 2 - 137 + 50 * i;
      const y = cy + COLOUR_PANEL.h / 2 - 17;
      const w = 48 * 0.85;
      const h = 22 * 0.85;
      panel.push({
        kind: "button",
        id: `mode:${i}`,
        rect: rect(x - w / 2, y - h / 2, w, h),
        frame: this.mode === i ? FRAMES.button : FRAMES.buttonRed,
        label: { text, font: "bigFont", scale: 0.4 * 0.85 },
      });
    });

    // The swatches, each under a lock until it is earned for this mode.
    const progress = this.kit.progress();
    const kind = this.kindFor(this.mode);
    const at = new Map<number, { x: number; y: number }>();
    COLOUR_SLOTS.forEach((index, i) => {
      if (index < 0) return;
      const off = colourSlotOffset(i);
      const x = cx + off.x;
      const y = cy + off.y;
      at.set(index, { x, y });
      panel.push({ kind: "sprite", x, y, frame: FRAMES.colourSwatch, scale: 0.65, tint: this.game.strings.playerColour(index) });
      if (this.kit.available(kind, index, progress).state !== "unlocked") panel.push({ kind: "sprite", x, y, frame: FRAMES.lockGrey, scale: 0.65 * 0.8 });
      panel.push(hit(`swatch:${index}`, rect(x - 12, y - 12, 24, 24)));
    });
    // A frame on each mode's colour: white for the mode in use, dark for the others, under it.
    const frames: Widget[] = [];
    for (const mode of [0, 1, 2] as const) {
      const spot = at.get(this.active(mode));
      if (!spot) continue;
      const sprite: Widget = { kind: "sprite", x: spot.x, y: spot.y, frame: FRAMES.select, scale: 0.7, tint: mode === this.mode ? undefined : { r: 50, g: 50, b: 50 } };
      if (mode === this.mode) frames.push(sprite);
      else frames.unshift(sprite);
    }
    panel.push(...frames);

    // The glow box, only in Glow mode. [2209 CharacterColorPage::init: 26 in, 23 up, 0.6; "Glow" at 0.45, 18 right]
    if (this.mode === 2) {
      const bx = cx - COLOUR_PANEL.w / 2 + 26;
      const by = cy - COLOUR_PANEL.h / 2 + 23;
      const box = (art.quad(FRAMES.checkOn)?.w ?? 35) * 0.6;
      panel.push({ kind: "sprite", x: bx, y: by, frame: look.glow ? FRAMES.checkOn : FRAMES.checkOff, scale: 0.6, pressedBy: "glow" });
      panel.push(hit("glow", rect(bx - box * 0.75, by - box * 0.75, box * 1.5, box * 1.5)));
      panel.push(label(art, "Glow", bx + 18, by, { scale: 0.45, anchorX: 0 }));
    }

    out.push(shade(view, SHADE_ALPHA * Math.min(1, this.age / SHADE_SECONDS)));
    out.push(...panel.map((w) => (slide === 0 ? w : shifted(w, slide, 0))));
    return out;
  }

  private close(): void {
    this.game.stack.pop();
  }

  onPress(id: string): boolean {
    if (id === "close") {
      this.close();
      return true;
    }
    if (id.startsWith("mode:")) {
      const mode = Number(id.slice(5)) as ColourMode;
      // Glow waits on the rainbow trail. [2209 CharacterColorPage::onMode: isIconUnlocked(2, 99)]
      if (mode === 2 && this.kit.available("special", 2).state !== "unlocked") {
        this.game.stack.push(new GlowLockedNotice(this.game, this.kit));
        return true;
      }
      this.mode = mode;
      return true;
    }
    if (id === "glow") {
      this.game.save.set((s) => void (s.player.glow = !s.player.glow));
      return true;
    }
    if (id.startsWith("swatch:")) {
      const index = Number(id.slice(7));
      const kind = this.kindFor(this.mode);
      if (this.kit.available(kind, index).state !== "unlocked" || index === this.active(this.mode)) {
        this.kit.showInfo(kind, index);
        return true;
      }
      this.game.save.set((s) => {
        if (this.mode === 0) s.player.colour1 = index;
        else if (this.mode === 1) s.player.colour2 = index;
        else s.player.glowColour = index;
      });
      return true;
    }
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.close();
    return true;
  }
}

/**
 * What tapping Glow before it is earned says. The game has the Shopkeeper
 * say it in a speech box; this is the same line in a plain window.
 * [2209 CharacterColorPage::onMode]
 */
class GlowLockedNotice implements Screen {
  readonly name = "glowLocked";

  constructor(
    private readonly game: Game,
    private readonly kit: IconKitScreen,
  ) {}

  build(view: UiViewport): Widget[] {
    const art = this.kit.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const w = 300;
    const h = 130;
    return [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - w / 2, cy - h / 2, w, h), frame: FRAMES.panel },
      label(art, "The Shopkeeper", cx, cy + h / 2 - 22, { font: "goldFont", scale: 0.8 }),
      ...colouredText(art, "Complete <cy>10</c> <cg>Map Packs</c> to unlock <co>Glow</c>.", cx, cy + 2, { scale: 0.45, maxWidth: 260, lineHeight: 42 * 0.45 }),
      okButton(art, "ok", cx, cy - h / 2 + 24),
    ];
  }

  onPress(id: string): boolean {
    if (id === "ok") this.game.stack.pop();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && (code === "Escape" || code === "Enter" || code === "Space")) this.game.stack.pop();
    return true;
  }
}
