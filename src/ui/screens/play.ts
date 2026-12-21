// Playing: the heads-up display, the pause menu, the end of a run and the
// screen a death shows when the level does not restart by itself.
//
// The play screen is the only one that lets a press through to the game — a tap
// anywhere that is not a button is a jump — which is what `hitTest` returning
// nothing already does.
//
// Every position is the game's own, from the 2.209 decompile:
//   - the HUD from `UILayer::init` and `PlayLayer::init`: the faint pause
//     button 15 in from the top-right corner (top-left with Flip Pause
//     Button), the bar centred 8 under the top with its fill 2 in and 4 up,
//     the percentage 110 right of the centre beside it or centred without it;
//     practice's two buttons centred 40 over the bottom, 10 apart, or where
//     the player put them;
//   - the pause menu from `PauseLayer::customSetup` and `setupProgressBars`:
//     the name 30 under the top, one bar 55 over the centre for the mode
//     being played, the buttons 30 under it 15 apart, the side buttons in
//     two columns 36 in from the corners, the sliders 90 under the centre,
//     the coins or the start positions along the bottom;
//   - the end and death screens from `EndLevelLayer::customSetup` and
//     `RetryLevelLayer::customSetup`: the green table a drop-down hangs in,
//     230 tall, 5 over the centre.

import type { Game, LevelRun } from "../../game/game";
import { attemptLabelHidden, gvOn, setGv, type Settings } from "../../save/schema";
import { FRAMES } from "../art";
import { clock, label, NO_ART, sizeOf, spriteButton, TRANSPARENT, type ArtLookup } from "../chrome";
import type { Tint } from "../draw";
import { NewBestPopup, OrbReward } from "../newBest";
import { infoLabelText, type InfoLabelValues } from "../infoLabel";
import { notInPort } from "../notInPort";
import { picture, type Picture } from "../pictures";
import { trackCompletion, trackDeath, trackPause } from "../../deathTracker/play";
import { deathMarkerWidgets } from "../../render/deathMarkers";
import { visualizerScreenRects } from "../../render/levelVisualizer";
import { UI_COLOURS } from "../render";
import type { Screen } from "../screen";
import { rect, type UiViewport } from "../viewport";
import { shifted, sliderValueAt, type Widget } from "../widgets";

/** How long a death waits before the level starts over by itself. [gdp PlayLayer::destroyPlayer :93329] */
const AUTO_RETRY_SECONDS = 1;
/** The same with Faster Reset on, and the least the death screen waits. [gdp PlayLayer::destroyPlayer :93308-93313, :93330-93333] */
const FAST_RETRY_SECONDS = 0.5;

/**
 * Whether a death starts the level over by itself: with Auto-Retry on, and
 * always in practice. [gdp PlayLayer::destroyPlayer :93302-93303, :93327-93328]
 */
export function retriesAlone(autoRetry: boolean, practice: boolean): boolean {
  return autoRetry || practice;
}

/**
 * How long a death waits before the level starts over by itself: 1 s, 0.5 s
 * with Faster Reset, and never less than the level's own respawn time
 * (`levelTime`, 0 when the level sets none).
 * [gdp PlayLayer::destroyPlayer :93327-93335]
 */
export function autoRetryDelay(fasterReset: boolean, levelTime: number): number {
  return Math.max(fasterReset ? FAST_RETRY_SECONDS : AUTO_RETRY_SECONDS, levelTime);
}

/**
 * How long a death waits before the death screen comes up: half a second,
 * or the level's own respawn time when that is longer.
 * [gdp PlayLayer::destroyPlayer :93308-93320]
 */
export function retryScreenDelay(levelTime: number): number {
  return Math.max(FAST_RETRY_SECONDS, levelTime);
}
/**
 * Whether a finish is thrown away as too quick: a rated level that is not an
 * official one, finished outside practice, from the start, with no cheat on,
 * in under 10 seconds. The time is the attempt's own play time, or a
 * platformer's level time. The game then leaves the level as the pause
 * menu's quit does, with no completion. `kept` is "not from a start
 * position", `saves` stands for the ignore-damage flag (+11738): a run a
 * cheat was on in keeps nothing either way.
 * [gdp PlayLayer::levelComplete :92665-92674 (+760 type != 1, +10908
 *  practice, +10956 start position, +11738, stars; +10734 ? double 1412 :
 *  double 1499), :92694, :92765-92768 (onQuit); updateAttemptTime
 *  :90501-90512 (+11992 += the step's time)]
 */
export function finishTooQuick(f: { official: boolean; practice: boolean; kept: boolean; saves: boolean; stars: number; seconds: number }): boolean {
  return !f.official && !f.practice && f.kept && f.saves && f.stars > 0 && f.seconds < 10;
}

/** A death that shows the new-best pop-up waits at least this long. [gdp PlayLayer::destroyPlayer :93351-93352] */
const NEW_BEST_RETRY_SECONDS = 1.4;

/** The pause button is drawn faint, and pressed anywhere in four times its size. [2209 UILayer::init: opacity 75, sizeMult 4] */
const PAUSE_ALPHA = 75 / 255;
const PAUSE_SIZE_MULT = 4;

/** The attempt label in a run from a start position. [gdp PlayLayer::setupHasCompleted :106462-106463, opacity 50 of 255] */
const TEST_LABEL_ALPHA = 50 / 255;

/** The StartPos Switcher's row, centred at the foot of the screen. */
const STARTPOS_Y = 22;
const STARTPOS_ARROW_GAP = 50;
const STARTPOS_ARROW_SCALE = 0.5;


/**
 * The whole percentage the game reads off player 1's progress, in its float
 * arithmetic: `(float)(x / length) * 100`, rounded down.
 * [gdp PlayLayer::getCurrentPercent :91461-91487; getCurrentPercentInt
 *  :91686-91692]
 */
export function wholePercent(progress: number): number {
  return Math.floor(Math.fround(Math.fround(progress) * 100));
}

/**
 * What the HUD's percentage says: the whole percent, or with Percentage
 * Decimals two places, both held to 0 to 100. The Accurate Percentage mod
 * sets its own number of places.
 * [2209 PlayLayer::updateProgressbar: "%.2f%%" with +0x3830]
 */
export function hudPercent(progress: number, decimals: boolean, modDigits: number | null = null): string {
  const pct = Math.max(0, Math.min(100, progress * 100));
  if (modDigits !== null) return `${pct.toFixed(modDigits)}%`;
  if (decimals) return `${pct.toFixed(2)}%`;
  return `${Math.max(0, Math.min(100, wholePercent(progress)))}%`;
}

/** The platformer's HUD clock: seconds and hundredths. [2209 PlayLayer::updateTimeLabel: "%i.%02d"] */
export function hudTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms));
  return `${Math.floor(t / 1000)}.${String(Math.floor((t % 1000) / 10)).padStart(2, "0")}`;
}

/**
 * A platformer run's time as the pause menu and the end screen write it:
 * seconds and thousandths under a minute, then minutes, then hours.
 * [2209 PauseLayer::setupProgressBars; EndLevelLayer::customSetup]
 */
export function runTime(ms: number): string {
  const t = Math.max(0, Math.floor(ms));
  const s = Math.floor(t / 1000);
  const milli = String(t % 1000).padStart(3, "0");
  const two = (n: number): string => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  if (h > 0) return `${two(h)}:${two(m)}:${two(s % 60)}.${milli}`;
  if (m > 0) return `${two(m)}:${two(s % 60)}.${milli}`;
  return `${s % 60}.${milli}`;
}

/**
 * How long the run has been going, for a platformer's clock: the level's play
 * time in whole milliseconds, cut not rounded. That clock keeps counting
 * through a respawn at a checkpoint and stops when the level is finished.
 * [gdp GJBaseGameLayer::getPlayTimerMilli :430263-430266; the clock
 *  :469828-469831, zeroed only without a checkpoint :105893-105896]
 */
export function playMillis(game: { sim?: { triggers?: { levelTime: number } } | null }): number {
  return Math.trunc((game.sim?.triggers?.levelTime ?? 0) * 1000);
}

/**
 * What a platformer finish outside practice keeps: first its points, when a
 * collectible or an Item Edit touched them, less the run's time in ms unless
 * the level's kA43 is on; then always its time in ms, even 0.
 * [gdp PlayLayer::levelComplete :92786-92804 (inside the start-position and
 *  test-run guard :92772); GJGameLevel::saveNewScore :287569-287600]
 */
export function recordPlatformerScore(
  game: { recordScore(run: LevelRun, value: number, points: boolean): void },
  run: LevelRun,
  ms: number,
  score: { points: number; touched: boolean } | null,
): void {
  if (run.practice || !run.level.header.platformer) return;
  if (score?.touched) {
    const pts = run.level.header.pointsKeepTime ? score.points : (score.points - ms) | 0;
    game.recordScore(run, pts, true);
  }
  game.recordScore(run, ms, false);
}

/**
 * Where a row of items of these widths goes, centred on `cx` with `gap`
 * between them: each one's middle. [2209 GameToolbox::alignItemsHorisontally]
 */
export function alignRow(widths: readonly number[], gap: number, cx: number): number[] {
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, widths.length - 1);
  const out: number[] = [];
  let x = cx - total / 2;
  for (const w of widths) {
    out.push(x + w / 2);
    x += w + gap;
  }
  return out;
}

/**
 * The end screen's phrase, by `rand() % 18`: two of the eighteen are
 * "Awesome!". [2209 EndLevelLayer::getEndText]
 */
export const END_PHRASES: readonly string[] = [
  "Awesome!",
  "Awesome!",
  "Good Job!",
  "Well Done!",
  "Impressive!",
  "Amazing!",
  "Incredible!",
  "Skillful!",
  "Brilliant!",
  "You are... The One!",
  "How is this possible!?",
  "You beat me...",
  "Challenge Breaker!",
  "I am speechless...",
  "Reflex Master!",
  "Not bad!",
  "Warp Speed!",
  "Y u do dis?",
];

/**
 * With Do Not... on, the phrase comes from the game's list of jokes instead.
 * This is the part of that list the port has carried; the game's own pick is
 * `rand() % 100` over a longer one. [2209 EndLevelLayer::getEndText, gv 0095]
 */
export const DO_NOT_PHRASES: readonly string[] = [
  "Never before have I seen such skill",
  "LET'S ROCK IT!",
  "Pump. It. Up.",
  "Big brain moment",
  "Did we win?",
  "Are ya winning son?",
  "I like ya cut G",
  "NOICE",
  "Nice song",
  "Cool, now beat it with your eyes closed",
  "Does anyone read this?",
  "BEHOLD, an endscreen comment!",
  "Have you just... DASHED it???",
  "Not 1 attempt but ok",
  "Robala Topala approves",
  "I am not not impressed",
  "Fluked",
  "HOW!?",
  "I can't believe you've done this",
  "OMG Poggers",
  "Don't forget to thank the bus driver",
  "Dr. Click",
  "I have the highground",
  "DROP THE BEAT",
];

/** A phrase for a roll in [0, 1). */
export function endPhrase(roll: number, doNot: boolean): string {
  const list = doNot ? DO_NOT_PHRASES : END_PHRASES;
  return list[Math.min(list.length - 1, Math.max(0, Math.floor(roll * list.length)))] ?? "Awesome!";
}

/**
 * Practice's two buttons: their row's centre, by default 40 over the bottom
 * of the screen, and how opaque they are.
 * [2209 UILayer::updateCheckState: GameManager +0x6a8, +0x6b0]
 */
export function practiceButtonsAt(saved: Settings["practiceButtons"] | undefined, width: number): { x: number; y: number; opacity: number } {
  const at = saved ?? { x: 0, y: 0, opacity: 1 };
  const unset = at.x === 0 && at.y === 0;
  return { x: unset ? width / 2 : at.x, y: unset ? 40 : at.y, opacity: Math.max(0, Math.min(1, at.opacity)) };
}

/** The two buttons' middles in a row 10 apart. [2209 UILayer::init: alignItemsHorisontally gap 10] */
function practiceRow(art: ArtLookup, centre: { x: number; y: number }): { check: number; remove: number } {
  const widths = [sizeOf(art, FRAMES.checkpoint).w || 60, sizeOf(art, FRAMES.removeCheckpoint).w || 60];
  const [check, remove] = alignRow(widths, 10, centre.x);
  return { check, remove };
}

/** One of the pause menu's round side buttons. */
export interface SideButton {
  id: string;
  frame: string;
  side: "left" | "right";
}

/**
 * The pause menu's side buttons, in the game's order, for the level being
 * played. Each column starts 36 under the top and steps 34 down. The
 * editor's own (damage, time) never show outside it.
 * [2209 PauseLayer::customSetup loop 0..9, onSideButtonPressed]
 */
export function pauseSideButtons(o: { platformer: boolean; practice: boolean; official: boolean }): SideButton[] {
  const out: SideButton[] = [{ id: "side:options", frame: FRAMES.sideOptions, side: "right" }];
  out.push({ id: "side:hide", frame: FRAMES.sideHide, side: "right" });
  if (!o.platformer) out.push({ id: "side:death", frame: FRAMES.sideDeath, side: "left" });
  out.push({ id: "side:marker", frame: FRAMES.sideMarker, side: "left" });
  if (!o.official) out.push({ id: "side:chat", frame: FRAMES.sideChat, side: "left" });
  out.push({ id: "side:quests", frame: FRAMES.sideQuests, side: "left" });
  if (o.platformer) out.push({ id: "side:platUI", frame: FRAMES.sidePlatUI, side: "left" });
  if (o.practice) out.push({ id: "side:practiceUI", frame: FRAMES.sidePracticeUI, side: "right" });
  return out;
}

/** Where the side buttons go on a screen this size. */
export function sideButtonPlaces(buttons: readonly SideButton[], width: number, height: number): Array<SideButton & { x: number; y: number }> {
  let left = height - 36;
  let right = height - 36;
  return buttons.map((b) => {
    const y = b.side === "left" ? left : right;
    if (b.side === "left") left -= 34;
    else right -= 34;
    return { ...b, x: b.side === "left" ? 36 : width - 36, y };
  });
}

/**
 * Hooks the death tracker fills in: what the pause menu's skull and marker
 * buttons open. Unset, they say the feature is not in yet.
 */
export const PAUSE_SIDE_HOOKS: {
  deathTracker?: (game: Game) => void;
  deathMarkers?: (game: Game) => void;
} = {};

/** A coin in the pause menu's row: which badge, and how dimmed. [2209 PauseLayer::customSetup] */
export function pauseCoinBadge(o: { official: boolean; verified: boolean; taken: boolean; owned: boolean }): { frame: string; tint: Tint; alpha: number } {
  const unverified = !o.official && !o.verified;
  const base: Tint = unverified ? { r: 255, g: 175, b: 75 } : { r: 255, g: 255, b: 255 };
  const frame = o.official
    ? o.owned
      ? FRAMES.coinUi1Collected
      : o.taken
        ? FRAMES.coinUi1On
        : FRAMES.coinUi1Off
    : o.owned
      ? FRAMES.coinUi2Collected
      : o.taken
        ? FRAMES.coinUi2On
        : FRAMES.coinUi2Off;
  if (o.taken) return { frame, tint: base, alpha: 1 };
  const [k, alpha] = o.owned ? (unverified ? [0.25, 150] : [0.5, 125]) : unverified ? [0.375, 191] : [0.75, 191];
  const dim = (c: number): number => Math.floor(c * k);
  return { frame, tint: { r: dim(base.r), g: dim(base.g), b: dim(base.b) }, alpha: alpha / 255 };
}

/**
 * The end screen's reward column: how far the first one sits over 18 above
 * the centre, and the step down to the next. [2209 EndLevelLayer::customSetup]
 */
export function rewardColumn(count: number): { offset: number; step: number } {
  if (count >= 3) return { offset: 16, step: -34 };
  return { offset: count === 2 ? 5 : 0, step: -38 };
}

/**
 * The end screen's corner buttons: the death tracker's skull top left for a
 * classic level, and the level leaderboard's cup top right for a level from
 * the servers (not the game's own, nor the editor's).
 * [2209 EndLevelLayer::customSetup: GJ_levelLeaderboardBtn_001 at (178, 115)
 *  from the layer's centre, classic when the level type is neither 1 nor 2,
 *  platformer when it is not 1; sideBtn_death_001 classic only]
 */
export function endCornerButtons(o: { platformer: boolean; online: boolean }): { deathTracker: boolean; leaderboard: boolean } {
  return { deathTracker: !o.platformer, leaderboard: o.online };
}

/** The leaderboard's cup: too big for the interface page, so a loose picture. [tools/assets/pictures.ts] */
export const LEADERBOARD_PICTURE = "GJ_levelLeaderboardBtn_001";

/**
 * The cup's frame is trimmed: its untrimmed size is 46 x 47.5 and the picture
 * sits half a unit under that box's middle. [GJ_GameSheet03-hd.plist:
 * spriteSize {92,93}, spriteSourceSize {92,95}, spriteOffset {0,-1}]
 */
const LEADERBOARD_FRAME = { w: 46, h: 47.5, offsetY: -0.5 };

/**
 * A loose picture as a button, pressed over its untrimmed size and growing
 * while held like every button in the game; drawn once it has loaded.
 */
function pictureButton(id: string, pic: Picture | null, x: number, y: number, frame: { w: number; h: number; offsetY: number }): Widget[] {
  const out: Widget[] = [];
  if (pic) {
    const py = y + frame.offsetY;
    out.push({ kind: "image", rect: rect(x - pic.w / 2, py - pic.h / 2, pic.w, pic.h), image: pic.image, pressedBy: id });
  }
  out.push({ kind: "button", id, rect: rect(x - frame.w / 2, y - frame.h / 2, frame.w, frame.h), label: { text: "", scale: 0 }, tint: TRANSPARENT });
  return out;
}

/** The coins' gap on the end screen. [2209 EndLevelLayer::customSetup] */
export function endCoinGap(coins: number): number {
  return coins >= 5 ? 13 : coins === 4 ? 15 : 20;
}

/** How many secret or user coins the level holds. */
function levelCoins(game: Game): number {
  const run = game.run;
  if (!run) return 0;
  if (run.online && run.online.coins > 0) return Math.min(3, run.online.coins);
  const objects = run.level.objects ?? [];
  if (objects.length === 0) return 0;
  const table = game.objectTable;
  if (!table) return 0;
  let n = 0;
  for (const o of objects) {
    const kind = table.get(o.id)?.collectible;
    if (kind === "secretCoin" || kind === "userCoin") n++;
  }
  return Math.min(3, n);
}

/** Whether the level is one of the game's own, whose coins are secret coins. */
function officialLevel(game: Game): boolean {
  const run = game.run;
  return !!run && !run.online && !run.demo;
}

// ---------------------------------------------------------------------------
// Easing, as cocos2d's actions do it

function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

/** CCEaseBounceOut. */
export function bounceOut(t: number): number {
  if (t < 1 / 2.75) return 7.5625 * t * t;
  if (t < 2 / 2.75) {
    const u = t - 1.5 / 2.75;
    return 7.5625 * u * u + 0.75;
  }
  if (t < 2.5 / 2.75) {
    const u = t - 2.25 / 2.75;
    return 7.5625 * u * u + 0.9375;
  }
  const u = t - 2.625 / 2.75;
  return 7.5625 * u * u + 0.984375;
}

/** CCEaseElasticOut with its period. */
export function elasticOut(t: number, period: number): number {
  if (t <= 0 || t >= 1) return clamp01(t);
  const s = period / 4;
  return Math.pow(2, -10 * t) * Math.sin(((t - s) * Math.PI * 2) / period) + 1;
}

/** CCEaseInOut with its rate. */
export function easeInOut(t: number, rate: number): number {
  const u = t * 2;
  return u < 1 ? 0.5 * Math.pow(u, rate) : 1 - 0.5 * Math.pow(2 - u, rate);
}

/** A value moving from one number to another over time, the way a CCAction moves a node. */
class Tween {
  private from: number;
  private to: number;
  private start = 0;
  private duration = 0;
  private ease: (t: number) => number = (t) => t;

  constructor(value: number) {
    this.from = value;
    this.to = value;
  }

  set(to: number, duration: number, ease: (t: number) => number, now: number): void {
    this.from = this.value(now);
    this.to = to;
    this.start = now;
    this.duration = duration;
    this.ease = ease;
  }

  value(now: number): number {
    if (this.duration <= 0) return this.to;
    const t = clamp01((now - this.start) / this.duration);
    return this.from + (this.to - this.from) * this.ease(t);
  }

  done(now: number): boolean {
    return this.duration <= 0 || now - this.start >= this.duration;
  }
}

function nowSeconds(): number {
  return performance.now() / 1000;
}

/** Widgets grown or shrunk about a point, for a layer that scales in. */
function scaledAbout(widgets: readonly Widget[], s: number, cx: number, cy: number): Widget[] {
  if (s === 1) return [...widgets];
  const px = (x: number): number => cx + (x - cx) * s;
  const py = (y: number): number => cy + (y - cy) * s;
  const r = (b: { x: number; y: number; w: number; h: number }) => ({ x: px(b.x), y: py(b.y), w: b.w * s, h: b.h * s });
  return widgets.map((w): Widget => {
    switch (w.kind) {
      case "panel":
      case "fill":
      case "image":
      case "button":
      case "toggle":
      case "slider":
      case "list":
        return { ...w, rect: r(w.rect) } as Widget;
      case "sprite":
      case "progress":
      case "icon":
        return { ...w, x: px(w.x), y: py(w.y), scale: (w.scale ?? 1) * s } as Widget;
      case "text":
        return { ...w, x: px(w.x), y: py(w.y), scale: (w.scale ?? 1) * s, maxWidth: w.maxWidth === undefined ? undefined : w.maxWidth * s };
      default:
        return w;
    }
  });
}

/**
 * Whether practice has been used since the game started, which takes the
 * hand-written "Practice Mode" hint off the pause menu. Not saved: it lasts
 * one session, as the game's does. [2209 PauseLayer::onPracticeMode,
 *  GameManager +0x3a2]
 */
let practiceUsed = false;

/** Marks practice used, for the hint. */
export function markPracticeUsed(): void {
  practiceUsed = true;
}

/** Whether the pause menu shows its practice hint. [2209 PauseLayer::customSetup] */
export function showsPracticeHint(practice: boolean, platformer: boolean): boolean {
  return !practice && !platformer && !practiceUsed;
}

/**
 * The two-player guide: "Player 1" over the left quarter and "Player 2"
 * over the right (the other way round with Flip 2-Player Controls, gv 0010),
 * and the floor line stood on end down the middle, 1.2 screens long and
 * additive, all at opacity `alpha` (0 to 1). On the play layer at z 3, under
 * the interface.
 * [gdp PlayLayer::showTwoPlayerGuide :87117-87156]
 */
export function twoPlayerGuideWidgets(art: ArtLookup, w: number, h: number, alpha: number, flipped: boolean): Widget[] {
  if (!(alpha > 0)) return [];
  const left = w * 0.5 - w * 0.25;
  const right = w * 0.25 + w * 0.5;
  const out: Widget[] = [
    label(art, "Player 1", flipped ? right : left, h * 0.5, { scale: 0.8, alpha }),
    label(art, "Player 2", flipped ? left : right, h * 0.5, { scale: 0.8, alpha }),
  ];
  // Scaled whole, so that its length is 1.2 screens high. [:87141]
  const line = sizeOf(art, FRAMES.floorLine).w;
  if (line > 0) {
    out.push({ kind: "sprite", x: w * 0.5, y: h * 0.5, frame: FRAMES.floorLine, scale: (h * 1.2) / line, rotation: 90, tint: { r: 255, g: 255, b: 255, additive: true }, alpha });
  }
  return out;
}

/** A one-time hint's words, size and hold. */
export interface LevelHint {
  text: string;
  scale: number;
  hold: number;
}

/**
 * The hint a death brings up in the first levels, once a visit, from the
 * second attempt on: in level 1 until player 1 has jumped, in level 3 until
 * it has jumped off an orb. Null for none.
 * [gdp PlayLayer::destroyPlayer :93177-93189 (+11841, level id 1/1001 and
 *  +2120, or 3/1003 and +2121; attempts +10708 > 1); showHint :91724-91753]
 */
export function levelHint(h: { id: number; official: boolean; attempt: number; shown: boolean; jumped: boolean; ringJumped: boolean }): LevelHint | null {
  if (h.shown || !h.official || h.attempt <= 1) return null;
  if ((h.id === 1 || h.id === 1001) && !h.jumped) return { text: "Tap to jump over the spikes", scale: 0.7, hold: 3 };
  if ((h.id === 3 || h.id === 1003) && !h.ringJumped) return { text: "Tap while touching a ring to jump mid air", scale: 0.6, hold: 4 };
  return null;
}

/** The hint's opacity (0 to 1) `t` seconds in: in over 0.5 s, held, out over 0.5 s; null once gone. [gdp PlayLayer::showHint :91764-91770] */
export function levelHintAlpha(t: number, hold: number): number | null {
  if (t < 0.5) return Math.max(0, t / 0.5);
  if (t < 0.5 + hold) return 1;
  if (t < 1 + hold) return 1 - (t - 0.5 - hold) / 0.5;
  return null;
}

export class PlayScreen implements Screen {
  readonly name = "play";
  /**
   * Opaque, even though the level shows through it. The level is drawn by the
   * renderer rather than by a screen, so "opaque" here only stops the *menus*
   * underneath from drawing — without it the level select keeps showing over
   * the level it just started.
   */
  readonly opaque = true;
  private deadFor = 0;
  private finished = false;
  private retryShown = false;
  private retryDelay = AUTO_RETRY_SECONDS;
  private retryScreenDelay = FAST_RETRY_SECONDS;
  /** The death is waiting for its orbs to land before it starts over. */
  private orbsPending = false;
  private popup: NewBestPopup | null = null;
  private reward: OrbReward | null = null;
  /** The first levels' hint on screen, and how long it has been up. [gdp PlayLayer::showHint :91708-91771] */
  private hint: (LevelHint & { t: number }) | null = null;
  /** The hint has come up this visit. [gdp PlayLayer +11841] */
  private hintShown = false;
  /** Where the attempt label falls in the frame, refilled each build. */
  private readonly labelAt: [number, number] = [0, 0];

  constructor(private readonly game: Game) {}

  exit(): void {
    this.game.endLevel();
  }

  /**
   * Steps the pop-up and the orb counter. They are the level's own layers, so
   * they carry on through the death screen and into the next attempt, and
   * stand still while the level is paused.
   */
  private tickOverlays(dt: number): void {
    if (this.game.stack.freezesLevel) return;
    if (this.popup) {
      this.popup.update(dt);
      if (this.popup.done) this.popup = null;
    }
    if (this.reward) {
      this.reward.update(dt);
      if (this.reward.done) this.reward = null;
    }
    if (this.hint) {
      this.hint.t += dt;
      if (levelHintAlpha(this.hint.t, this.hint.hold) === null) this.hint = null;
    }
  }

  /**
   * A death that beat the best, or paid orbs: the pop-up, and the orbs flying
   * from it to the counter. When the level starts over by itself and orbs
   * were paid, it starts over as the last one lands rather than on a timer.
   * [gdp PlayLayer::showNewBest :88991-89618; currencyWillExit :107335]
   */
  private showNewBest(newBest: boolean, percent: number, orbs: number, waitForOrbs: boolean): void {
    const view = this.game.view;
    const popup = new NewBestPopup({ newBest, percent, orbs });
    this.popup = popup;
    this.orbsPending = waitForOrbs && orbs > 0;
    if (orbs <= 0) return;
    this.game.audio.ui("orbs");
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const total = this.game.orbTotal();
    this.reward = new OrbReward(total - orbs, orbs, popup.centre(view.width, view.height), view.width, view.height, art, () => {
      if (!this.orbsPending) return;
      this.orbsPending = false;
      if (this.game.sim?.state.dead && this.game.stack.top === this) this.retry();
    });
  }

  update(dt: number): void {
    this.tickOverlays(dt);
    const sim = this.game.sim;
    const run = this.game.run;
    if (!sim || !run) return;

    // A run from a start position counts as an attempt and keeps nothing
    // else: no best, no completion, no coins. Its jumps count all the same.
    // [gdp PlayLayer::destroyPlayer :93168, :93199-93203; levelComplete
    //  :92666-92696, :92772-92858]
    const kept = sim.startPosition < 0 && !sim.spoofedStart;
    // An attempt a cheat or safe mode was on in keeps nothing at all, not
    // even the attempt itself (mods/state.ts).
    const saves = this.game.runSaves();
    // A replay from the end screen is a fresh attempt on the same screen.
    if (!sim.state.finished) this.finished = false;
    if (sim.state.finished && !this.finished) {
      this.finished = true;
      // The attempt's time is its real play time (a time warp above 1 adds
      // steps that each count a warp's share); a platformer's is the level
      // time, which the End trigger stops.
      // [gdp PlayLayer::levelComplete :92672; updateAttemptTime :90501-90512;
      //  GJBaseGameLayer::update :469724, :469831]
      const seconds = run.level.header.platformer ? (sim.triggers?.levelTime ?? 0) : (sim.attemptTime ?? sim.tick / 240);
      const official = !run.online && !run.demo;
      if (!official && finishTooQuick({ official, practice: run.practice, kept, saves, stars: this.game.runStars(run), seconds })) {
        quitToMenu(this.game);
        return;
      }
      this.game.commitJumps();
      const progress = this.game.runProgress(run);
      const before = progress.best;
      // Stars come with the first completion only. [2209 EndLevelLayer::customSetup, PlayLayer +0x395c]
      const firstClear = progress.completions === 0;
      const improved = saves && this.game.recordRun(run, kept ? 100 : 0, kept ? sim.coinsTaken() : []);
      if (kept && saves && run.level.header.platformer) recordPlatformerScore(this.game, run, playMillis(this.game), sim.triggers?.pointsScore?.() ?? null);
      trackCompletion(this.game);
      const orbs = kept && saves ? this.game.awardOrbs(run, before, 100) : 0;
      const stars = kept && saves && firstClear && !run.practice ? this.game.runStars(run) : 0;
      this.game.audio.finishLevel(sim, this.game.practiceMusic());
      this.game.stack.push(new CompleteScreen(this.game, improved, saves, { stars, orbs: orbs || 0, coinsTaken: kept ? sim.coinsTaken() : [] }));
      return;
    }
    if (!sim.state.dead) {
      this.deadFor = 0;
      this.retryShown = false;
      return;
    }
    if (this.deadFor === 0) {
      this.game.commitJumps();
      // [gdp PlayLayer::destroyPlayer :93177-93189]
      const hint = levelHint({ id: run.id, official: !run.online && !run.demo, attempt: run.attempt, shown: this.hintShown, jumped: run.p1Jumped === true, ringJumped: run.p1RingJumped === true });
      if (hint) {
        this.hintShown = true;
        this.hint = { ...hint, t: 0 };
      }
      // The game keeps the percentage the attempt died at, whole and short of
      // 100 — not the furthest it got — and a platformer's deaths keep none.
      // [gdp PlayLayer::destroyPlayer :93198-93216, :93277-93281;
      //  getCurrentPercentInt :91686-91692]
      const percent = wholePercent(sim.progress());
      if (!run.practice) run.lastPercent = percent;
      const keeps = kept && saves && !run.level.header.platformer;
      const kept99 = keeps ? Math.min(99, percent) : 0;
      // A new best beats the normal-mode best as it stood; the orbs are paid
      // for the stretch past it. [gdp PlayLayer::destroyPlayer :93199-93268]
      const before = this.game.runProgress(run).best;
      const newBest = keeps && !run.practice && kept99 > before;
      if (saves) this.game.recordRun(run, kept99);
      const orbs = keeps ? this.game.awardOrbs(run, before, kept99) : 0;
      this.game.audio.playerDied(sim, this.game.practiceMusic());
      // Starting over by itself, the level shows the pop-up for a new best or
      // for orbs; with the death screen, only for orbs.
      // [gdp PlayLayer::destroyPlayer :93302-93352]
      const settings = this.game.save.get().settings;
      // Practice starts over by itself whatever Auto-Retry says.
      // [gdp PlayLayer::destroyPlayer :93302-93303, :93327-93328]
      const auto = retriesAlone(settings.autoRetry, run.practice);
      const mods = this.game.mods;
      // Mods override; else 1 s, or 0.5 s with Faster Reset, and no less than
      // an Options trigger's edit (key 573/574).
      // [gdp PlayLayer::destroyPlayer :93327-93335; processOptionsTrigger
      //  :429863-429882; PlayLayer +1040]
      const opt = sim.triggers?.visual.options;
      const levelTime = opt?.editRespawnTime ? opt.respawnTime : 0;
      this.retryDelay = mods.on("respawnTime") ? mods.value("respawnTime") : autoRetryDelay(gvOn(settings, "0052"), levelTime);
      // [gdp PlayLayer::destroyPlayer :93308-93320]
      this.retryScreenDelay = retryScreenDelay(levelTime);
      // The death tracker records the death and may bring up the death
      // markers, whose hold replaces the respawn delay.
      // [2209 PlayLayer::destroyPlayer, tryShowDeathMarkers]
      const markerHold = trackDeath(this.game, percent, newBest, before);
      if (markerHold > 0 && !mods.on("respawnTime")) this.retryDelay = Math.max(markerHold, opt?.editRespawnTime ? opt.respawnTime : 0);
      this.orbsPending = false;
      if (orbs > 0 || (auto && newBest)) {
        this.showNewBest(newBest, kept99, orbs, auto);
        if (auto) this.retryDelay = Math.max(this.retryDelay, NEW_BEST_RETRY_SECONDS);
      }
    }
    this.deadFor += dt;
    // The wait only starts the level over while it is still waiting to.
    // [gdp PlayLayer::delayedResetLevel :107313-107318]
    if (retriesAlone(this.game.save.get().settings.autoRetry, run.practice)) {
      if (!this.orbsPending && this.deadFor >= this.retryDelay) {
        this.deadFor = 0;
        this.retry();
      }
    } else if (!this.retryShown && this.deadFor >= this.retryScreenDelay) {
      this.retryShown = true;
      this.game.stack.push(new RetryScreen(this.game));
    }
  }

  /**
   * Practice comes back to its last checkpoint, and so does a normal run of a
   * platformer that has passed a checkpoint object; anything else starts over.
   * [gdp PlayLayer::resetLevel :105893, loadLastCheckpoint :105665-105677]
   */
  retry(): void {
    this.deadFor = 0;
    this.retryShown = false;
    this.orbsPending = false;
    if (this.game.run?.practice || this.game.checkpoints.length > 0) this.game.respawn();
    else this.game.restart();
  }

  build(view: UiViewport): Widget[] {
    const sim = this.game.sim;
    const run = this.game.run;
    if (!sim || !run) return [];
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const settings = this.game.save.get().settings;
    const progress = sim.progress();
    const w = view.width;
    const h = view.height;
    const out: Widget[] = [];

    // The attempt count stands in the level and scrolls away with it; a run
    // from a start position draws it faint. It is a child of the object
    // layer, so it grows and shrinks with the zoom and moves with the view's
    // turn and shake (the text itself stays upright here): it is placed
    // through the frame the level was just drawn in. [gdp PlayLayer::
    // updateAttempts :92457-92471; setupHasCompleted :106298-106300,
    // :106462-106463]
    const scene = this.game.scene;
    const mods = this.game.mods;
    const hud = !mods.on("hideHud");
    const at = this.labelAt;
    // A mirror portal's flip, once it is done, carries the label to the
    // other side with the level; its text still reads the right way round.
    // [gdp PlayLayer::flipArt :86786-86796]
    scene.viewPoint(run.attemptLabel.x, run.attemptLabel.y, at, true);
    const sx = at[0] * w;
    const sy = at[1] * h;
    // Hidden by the level's Options trigger or either Hide Attempts option.
    // [gdp PlayLayer::updateAttempts :92488-92492; toggleHideAttempts :87711-87716]
    const hidden = attemptLabelHidden(settings, sim.triggers?.visual.options.hideAttempts === true, run.practice);
    if (sx > -200 && sx < w + 200 && !mods.on("hideAttempts") && !hidden) {
      const scale = scene.camera.zoomAt(scene.drawnAlpha);
      // In the level's own face. [gdp setupHasCompleted :106295-106298 (getFontFile)]
      out.push(label(art, `Attempt ${run.attempt}`, sx, sy, { scale, face: this.game.levelFace ?? undefined, alpha: sim.startPosition >= 0 || sim.spoofedStart ? TEST_LABEL_ALPHA : undefined }));
    }
    // The death markers stand in the level. [2209 DeathMarkerLayer]
    out.push(...deathMarkerWidgets(this.game, view));
    // The Audio Visualizer's two meters at the left edge, music then sound
    // effects, fed from the engine every frame.
    // [gdp GJBaseGameLayer::updateAudioVisualizer :434226-434243]
    const tap = this.game.levelTap;
    if (this.game.visualizer?.shown && tap) {
      const now = tap.time;
      const reading = (m: typeof tap.music) => ({ level: m.smoothed, peak: m.peak, age: m.peakAge(now) });
      for (const r of visualizerScreenRects(h, reading(tap.music), reading(tap.sfx))) {
        out.push({ kind: "fill", rect: { x: r.x, y: r.y, w: r.w, h: r.h }, tint: { r: r.r, g: r.g, b: r.b }, alpha: r.a });
      }
    }
    // A two-player level's guide, while it shows. [gdp PlayLayer::showTwoPlayerGuide :87084-87174]
    // The hint, 60 above the middle of the screen, over the level.
    // [gdp PlayLayer::showHint :91754-91763 (bigFont, z 3)]
    const hintAlpha = this.hint ? levelHintAlpha(this.hint.t, this.hint.hold) : null;
    if (this.hint && hintAlpha !== null && hintAlpha > 0) out.push(label(art, this.hint.text, w * 0.5, h * 0.5 + 60, { scale: this.hint.scale, alpha: hintAlpha }));
    const guide = this.game.twoPlayerGuide;
    if (guide > 0) out.push(...twoPlayerGuideWidgets(art, w, h, guide, gvOn(settings, "0010")));

    // A platformer shows no bar, and its label only as the time, with Show
    // Time: left-aligned 5 per letter left of the centre. Elsewhere the
    // percentage sits 110 right of the centre beside the bar, or centred
    // without it.
    // [gdp PlayLayer::toggleProgressbar :91596-91670; updateProgressbar
    //  :91522, :91569-91572; 2209 PlayLayer::toggleProgressbar,
    //  updateTimeLabel]
    const platformer = run.level.header.platformer;
    const bar = settings.showProgressBar && !platformer && hud;
    if (bar) {
      out.push({
        kind: "progress",
        x: w / 2,
        y: h - 8,
        frame: FRAMES.hudGroove,
        fillFrame: FRAMES.hudFill,
        fillInset: { x: 2, y: 4 },
        value: progress,
        fill: UI_COLOURS.barNormal,
      });
    }
    if (settings.showPercentage && !platformer && hud) {
      const text = hudPercent(progress, settings.percentDecimals === true, mods.on("accuratePercent") ? mods.value("accuratePercent") : null);
      out.push(label(art, text, bar ? w / 2 + 110 : w / 2, h - 8, { scale: 0.5, anchorX: bar ? 0 : 0.5 }));
    }
    if (platformer && settings.showPlayTime === true && hud) {
      const text = hudTime(playMillis(this.game));
      out.push(label(art, text, w / 2 - text.length * 5, h - 8, { scale: 0.5, anchorX: 0 }));
    }

    // The pause button, gone while the pause menu or the death screen is up.
    // [2209 UILayer::init, toggleMenuVisibility; PlayLayer::pauseGame,
    //  showRetryLayer]
    const stack = this.game.stack;
    const covered = stack?.has?.("pause") === true || stack?.has?.("retry") === true;
    if (hud && !mods.on("hidePause") && !covered) {
      const px = settings.flipPauseButton === true ? 15 : w - 15;
      out.push(...spriteButton(art, "pause", px, h - 15, FRAMES.pause, { alpha: PAUSE_ALPHA, sizeMult: PAUSE_SIZE_MULT }));
    }

    // The StartPos Switcher: which start position this attempt began from
    // (0 is the level's own start) out of how many, between two arrows.
    const starts = hud && mods.on("startposSwitcher") ? this.game.startPositions() : [];
    if (starts.length > 0) {
      const at = starts.indexOf(this.game.currentStart) + 1;
      out.push(...spriteButton(art, "startposPrev", w / 2 - STARTPOS_ARROW_GAP, STARTPOS_Y, FRAMES.arrowGreen, { scale: STARTPOS_ARROW_SCALE, sizeMult: 1.8 }));
      out.push(label(art, `${at}/${starts.length}`, w / 2, STARTPOS_Y, { scale: 0.6 }));
      out.push(...spriteButton(art, "startposNext", w / 2 + STARTPOS_ARROW_GAP, STARTPOS_Y, FRAMES.arrowGreen, { scale: STARTPOS_ARROW_SCALE, sizeMult: 1.8, flipX: true }));
    }

    if (run.practice && hud) {
      // Practice's two buttons, lay a checkpoint and take the last one back,
      // in a row 10 apart where the Practice UI options put them, at their
      // opacity. [2209 UILayer::init, updateCheckState]
      const centre = practiceButtonsAt(settings.practiceButtons, w);
      const row = practiceRow(art, centre);
      const alpha = centre.opacity < 1 ? centre.opacity : undefined;
      out.push(...spriteButton(art, "checkpoint", row.check, centre.y, FRAMES.checkpoint, { sizeMult: 1.5, alpha }));
      out.push(...spriteButton(art, "uncheckpoint", row.remove, centre.y, FRAMES.removeCheckpoint, { sizeMult: 1.5, alpha }));
    }
    // The info label, top left, rebuilt every frame while Show Info Label
    // is on. [gdp PlayLayer::toggleInfoLabel :103021-103023 ("0109");
    //  updateInfoLabel :102898-102991; setupHasCompleted :106303-106318
    //  (chatFont, anchor (0, 1), (5, top - 10), opacity 150, scale 0.5)]
    if (gvOn(settings, "0109")) {
      const text = infoLabelText(infoLabelValues(this.game));
      out.push(label(art, text, 5, h - 10, { font: "chatFont", scale: 0.5, anchorX: 0, anchorY: 1, alpha: INFO_LABEL_ALPHA }));
    }
    // The fade into the level, over everything. [Game.enterFade]
    const fade = this.game.enterFade;
    if (fade > 0) out.push({ kind: "fill", rect: { x: 0, y: 0, w, h }, tint: { r: 0, g: 0, b: 0 }, alpha: fade });
    return out.concat(this.overlayWidgets(view));
  }

  /** The pop-up, then the orb counter over it. */
  overlayWidgets(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const out: Widget[] = [];
    if (this.popup) out.push(...this.popup.widgets(art, view.width, view.height));
    if (this.reward) out.push(...this.reward.widgets(art));
    return out;
  }

  /**
   * The pause menu stays shut once the level is complete, and while the end
   * screen or the retry screen is up. [gdp PlayLayer::canPauseGame
   * :93417-93423 (+11304 set by levelComplete :92676; +11929 by showEndLayer
   * :87296, showRetryLayer :87325; both cleared by resetLevel :105804-105805)]
   */
  canPause(): boolean {
    const st = this.game.stack;
    return !this.game.sim?.state.finished && st.has?.("complete") !== true && st.has?.("retry") !== true;
  }

  onPress(id: string): boolean {
    if (id === "pause") {
      if (this.canPause()) this.game.stack.push(new PauseScreen(this.game));
      return true;
    }
    if (id === "checkpoint") {
      this.game.queueCheckpoint();
      return true;
    }
    if (id === "uncheckpoint") {
      this.game.removeCheckpoint();
      return true;
    }
    if (id === "startposPrev" || id === "startposNext") {
      this.game.switchStartPos(id === "startposPrev" ? -1 : 1);
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape" && this.game.mods.on("ignoreEscape")) return true;
    // P shows or hides the hitboxes instead, in practice mode with game
    // variable 0163 on. [gdp :85120-85136 (key 80: 0163, +10908, then
    //  toggleGameVariable("0166") and PlayLayer::toggleDebugDraw)]
    if (code === "KeyP" && this.game.run?.practice && gvOn(this.game.save.get().settings, "0163")) {
      this.game.save.set((s) => setGv(s.settings, "0166", !gvOn(s.settings, "0166")));
      return true;
    }
    // P is not a pause key in the game: only Escape pauses, and P is the
    // hitbox key above. [gdp UILayer::handleKeypress :85117-85136 (key 80)]
    if (code === "KeyP") return true;
    if (code === "Escape") {
      // [gdp UILayer::handleKeypress :85173 → PlayLayer::canPauseGame :93417-93423]
      if (this.canPause()) this.game.stack.push(new PauseScreen(this.game));
      return true;
    }
    if (code === "KeyR") {
      restartAttempt(this.game);
      return true;
    }
    // The game's own practice keys.
    if (code === "KeyZ" && this.game.run?.practice) {
      this.game.queueCheckpoint();
      return true;
    }
    if (code === "KeyX" && this.game.run?.practice) {
      this.game.removeCheckpoint();
      return true;
    }
    return false;
  }
}

/** The info label's opacity. [gdp PlayLayer::setupHasCompleted :106303-106318 (150)] */
const INFO_LABEL_ALPHA = 150 / 255;

/**
 * What the info label shows now. The port does not count the game's active
 * objects or gradients, nor its playing songs and sound effects: those read 0.
 * [gdp PlayLayer::updateInfoLabel :102903-102950]
 */
export function infoLabelValues(game: Game): InfoLabelValues {
  const sim = game.sim;
  const run = game.run;
  const p1 = sim?.state;
  const p2 = sim?.state2 ?? null;
  return {
    levelId: run?.id ?? 0,
    time: sim ? (sim.attemptTime ?? sim.tick / 240) : 0,
    attempt: run?.attempt ?? 0,
    taps: run?.taps ?? 0,
    timeWarp: sim?.triggers?.timeWarp ?? 1,
    gravity: p1?.gravityMod ?? 1,
    gravity2: p2 ? (p2.gravityMod ?? 1) : null,
    x: p1?.x ?? 0,
    // Port y + 90 is the game's y.
    y: (p1?.y ?? 0) + 90,
    active: 0,
    gradients: 0,
    particles: game.scene?.claimedParticles ?? 0,
    songs: 0,
    sfx: 0,
  };
}

/**
 * The pause menu's restart, and R: back to the last checkpoint when there is
 * one, as a death does — practice's own, or the last checkpoint object a
 * platformer passed — and from the start when there is none. A platformer's
 * pause menu has a second restart that always starts over.
 * [gdp PauseLayer::onRestart :235367-235375 → resumeAndRestart(…, 0)
 *  :107581-107624 → PlayLayer::resetLevel, which loads the last checkpoint
 *  whatever the mode :105893, loadLastCheckpoint :105665-105677; R
 *  :85188-85192; onRestartFull :235392-235400 → resetLevelFromStart
 *  :107412-107435, its button added for a platformer only :236152-236158
 *  (+281, kA22 :202523-202529)]
 */
function restartAttempt(game: Game): void {
  if (game.checkpoints.length > 0) game.respawn();
  else game.restart();
}

/** The pause menu's dark sheet, inset 10 from every edge, over a lighter shade of the whole screen. [2209 PauseLayer::customSetup: layer opacity 75, square04_001 at 175] */
const PAUSE_INSET = 10;
const PAUSE_SHEET = { r: 0, g: 0, b: 0 };
const PAUSE_SHEET_ALPHA = 175 / 255;
const PAUSE_SHADE_ALPHA = 75 / 255;

/** The volume sliders: the settings' groove, at 0.7. [2209 PauseLayer::customSetup: Slider::create(…, 0.7)] */
const PAUSE_SLIDER = { scale: 0.7, w: 210, h: 16, inset: 4, bar: 8 };

/** A volume this low is silence. [2209 PauseLayer::musicSliderChanged, sfxSliderChanged] */
export function snapVolume(v: number): number {
  return v < 0.03 ? 0 : Math.max(0, Math.min(1, v));
}

/** One of the pause menu's two sliders, with its blue bar up to the thumb. */
function pauseSlider(id: string, cx: number, y: number, value: number): Widget[] {
  const s = PAUSE_SLIDER.scale;
  const v = Math.max(0, Math.min(1, value));
  const w = PAUSE_SLIDER.w * s;
  const groove = rect(cx - w / 2, y - (PAUSE_SLIDER.h * s) / 2, w, PAUSE_SLIDER.h * s);
  const inner = w - PAUSE_SLIDER.inset * s * 2;
  return [
    { kind: "fill", rect: rect(groove.x + PAUSE_SLIDER.inset * s, y - (PAUSE_SLIDER.bar * s) / 2, inner * v, PAUSE_SLIDER.bar * s), frame: FRAMES.sliderBar },
    { kind: "slider", id, rect: groove, value: v, scale: s },
  ];
}

/**
 * The start positions the pause menu can pick from: in practice only, the
 * ones the level's maker let online players use, left to right.
 * [2209 GJBaseGameLayer::getStartPosObjectsForCurrentMode: settings +0x1d1,
 *  kA50, the Start Pos popup's "Online" box]
 */
export function pickableStarts(game: Game): Array<{ index: number; name: string }> {
  const run = game.run;
  if (!run || !run.practice) return [];
  const objects = run.level.objects ?? [];
  const on = (v: string | undefined): boolean => v !== undefined && v !== "" && v !== "0" && v !== "false";
  return objects
    .filter((o) => o.id === START_POS_OBJECT && on(o.settings?.kA50))
    .sort((a, b) => a.x - b.x || a.index - b.index)
    .map((o) => ({ index: o.index, name: o.settings?.kA53 || "Unnamed" }));
}

/** The start position object. [physics/objectData.ts START_POS_ID] */
const START_POS_OBJECT = 31;

/** The hide button, faint, in the top-right corner. [2209 PauseLayer::customSetup, EndLevelLayer::customSetup: hideBtn_001 at (right - 17, top - 15), opacity 125] */
const HIDE_ALPHA = 125 / 255;

export class PauseScreen implements Screen {
  readonly name = "pause";
  /** The level freezes underneath, which is the whole point of the flag. */
  readonly ticksBelow = false;
  /** And so does everything that moves in it on its own: colours, effects, particles. */
  readonly freezesLevel = true;
  /** The menu slid away so the level can be seen. [2209 PauseLayer::onToggleUI, +0x24a] */
  private hidden = false;
  private readonly slide = new Tween(0);
  private hiddenAt = 0;
  /** The picked start position: 0 is the level's start, then 1 on. [2209 PauseLayer +600, +0x268] */
  private startIndex = 0;
  private startQueued = false;
  private readonly starts: Array<{ index: number; name: string }>;

  constructor(private readonly game: Game) {
    this.starts = pickableStarts(game);
    const current = this.starts.findIndex((s) => s.index === game.currentStart);
    this.startIndex = current + 1;
  }

  enter(): void {
    // The play time so far counts. [2209 PlayLayer::pauseGame]
    trackPause(this.game);
    // A jump held when the menu opened must not survive into it and fire again.
    this.game.input.clear();
    // The level's sound stops where it is and carries on from there, so the
    // music does not run ahead of a level that is standing still.
    this.game.audio.pauseLevel();
  }

  exit(): void {
    // The sound comes back two frames on, with the level's first step.
    // [gdp PlayLayer::resume :93522-93534; GJBaseGameLayer::tryResumeAudio :430193-430207]
    this.game.resumeFromPause();
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const w = view.width;
    const h = view.height;
    const now = nowSeconds();
    // Hidden, the menu rides up off the top and the shade fades away.
    const away = this.slide.value(now);
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, w, h), tint: PAUSE_SHEET, alpha: PAUSE_SHADE_ALPHA * (1 - away) }];
    const content = this.content(view, art);
    out.push(...(away === 0 ? content : content.map((c) => shifted(c, 0, away * h))));
    if (this.hidden) {
      const alpha = HIDE_ALPHA * clamp01((now - this.hiddenAt) / 0.5);
      out.push(...spriteButton(art, "unhide", w - 17, h - 15, FRAMES.hideButton, { alpha }));
    }
    return out;
  }

  private content(view: UiViewport, art: ArtLookup): Widget[] {
    const run = this.game.run;
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const cy = h / 2;
    const settings = this.game.save.get().settings;
    const platformer = run?.level.header.platformer ?? false;
    const practice = run?.practice ?? false;
    const out: Widget[] = [];

    out.push({ kind: "panel", rect: rect(PAUSE_INSET, PAUSE_INSET, w - PAUSE_INSET * 2, h - PAUSE_INSET * 2), frame: FRAMES.squareWhite, tint: PAUSE_SHEET, alpha: PAUSE_SHEET_ALPHA });
    // The name hangs 30 under the top: half the inset sheet's height above the
    // centre, less 20. [2209 PauseLayer::customSetup]
    const name = run?.name ?? "Paused";
    out.push(label(art, name, cx, h - 30, { scale: art.fit?.("bigFont", name, w - 120, 1) ?? 0.8 }));

    out.push(...this.progressWidgets(art, cx, cy, platformer, practice));

    // The row of buttons: a platformer's restart from the start, practice or
    // normal, the big resume, the menu, restart; 15 apart, 30 under the
    // centre. [2209 PauseLayer::customSetup]
    const row: Array<{ id: string; frame: string }> = [
      ...(platformer ? [{ id: "retryFull", frame: FRAMES.replayFull }] : []),
      { id: "mode", frame: practice ? FRAMES.normal : FRAMES.practice },
      { id: "resume", frame: FRAMES.resume },
      { id: "quit", frame: FRAMES.menu },
      { id: "retry", frame: FRAMES.replay },
    ];
    const xs = alignRow(
      row.map((b) => art.quad(b.frame)?.w ?? 60),
      15,
      cx,
    );
    row.forEach((b, i) => out.push(...spriteButton(art, b.id, xs[i], cy - 30, b.frame)));
    // The hand-written hint points at practice until it has been used once.
    if (showsPracticeHint(practice, platformer)) out.push({ kind: "sprite", x: cx - 190, y: cy - 12, frame: FRAMES.practiceText });

    // The side buttons, in two columns.
    const official = officialLevel(this.game);
    for (const b of sideButtonPlaces(pauseSideButtons({ platformer, practice, official }), w, h)) {
      out.push(...spriteButton(art, b.id, b.x, b.y, b.frame));
    }
    // The mod menu, for a screen with no Tab key: in the bottom-left corner,
    // clear of the side buttons. Not the game's.
    out.push({ kind: "button", id: "mods", rect: rect(PAUSE_INSET + 12, PAUSE_INSET + 10, 70, 30), frame: FRAMES.button, label: { text: "Mods", scale: 0.5 } });

    // The two sliders, 90 under the centre and 100 to either side, a note
    // and a speaker 90 left of each. [2209 PauseLayer::customSetup]
    const sliderY = cy - 90;
    out.push(...pauseSlider("music", cx - 100, sliderY, settings.musicVolume));
    out.push(...pauseSlider("sfx", cx + 100, sliderY, settings.sfxVolume));
    out.push({ kind: "sprite", x: cx - 190, y: sliderY, frame: FRAMES.songIcon, scale: 1.2 });
    out.push({ kind: "sprite", x: cx + 10, y: sliderY, frame: FRAMES.sfxIcon, scale: 1.2 });

    // The level's coins along the bottom, outside practice.
    const coins = run && !practice ? levelCoins(this.game) : 0;
    if (run && coins > 0) {
      const owned = this.game.runProgress(run).coins ?? [false, false, false];
      const taken = new Set(this.game.sim?.coinsTaken() ?? []);
      const verified = run.online?.verifiedCoins ?? false;
      const badges = Array.from({ length: coins }, (_, i) => pauseCoinBadge({ official, verified, taken: taken.has(i + 1), owned: owned[i] === true }));
      const coinXs = alignRow(
        badges.map((b) => (art.quad(b.frame)?.w ?? 30) * 1.1),
        20,
        cx,
      );
      badges.forEach((b, i) => out.push({ kind: "sprite", x: coinXs[i], y: 33, frame: b.frame, scale: 1.1, tint: b.tint, alpha: b.alpha }));
    }

    // The start position picker. [2209 PauseLayer::customSetup, onChangeStartpos]
    if (this.starts.length > 0) {
      const y = 27;
      out.push(label(art, "StartPos:", cx - 130, y + 1, { font: "goldFont", scale: 0.5 }));
      const pick = this.startIndex === 0 ? "None" : `${this.startIndex}: ${this.starts[this.startIndex - 1]?.name ?? "Unnamed"}`;
      out.push(label(art, pick, cx, y, { scale: art.fit?.("bigFont", pick, 150, 0.5) ?? 0.5 }));
      out.push(...spriteButton(art, "startPrev", cx - 75, y, FRAMES.arrowGreen, { scale: 0.55, sizeMult: 1.6 }));
      out.push(...spriteButton(art, "startNext", cx + 75, y, FRAMES.arrowGreen, { scale: 0.55, sizeMult: 1.6, flipX: true }));
      out.push(...spriteButton(art, "startList", cx + 110, y, FRAMES.menu, { scale: 0.385 }));
    }
    return out;
  }

  /**
   * One bar for the mode being played, filled to this attempt over the best,
   * its title over it and the best over that; a platformer has its time.
   * [2209 PauseLayer::setupProgressBars, GameToolbox::createProgressBar,
   *  addProgressBarFill]
   */
  private progressWidgets(art: ArtLookup, cx: number, cy: number, platformer: boolean, practice: boolean): Widget[] {
    const run = this.game.run;
    const out: Widget[] = [];
    if (platformer) {
      const text = `Time: ${runTime(playMillis(this.game))}`;
      out.push(label(art, text, cx, cy + 50, { font: "goldFont", scale: art.fit?.("goldFont", text, 150, 0.8) ?? 0.8 }));
      return out;
    }
    const progress = run ? this.game.runProgress(run) : null;
    const best = Math.floor((practice ? progress?.practiceBest : progress?.best) ?? 0);
    const sim = this.game.sim;
    const cur = sim ? Math.max(0, Math.min(100, wholePercent(sim.progress()))) : 0;
    const barY = cy + 55;
    out.push({ kind: "progress", x: cx, y: barY, frame: FRAMES.progressBar, value: best / 100, fill: PAUSE_BEST_FILL });
    out.push({ kind: "progress", x: cx, y: barY, frame: FRAMES.progressBar, value: cur / 100, fill: practice ? UI_COLOURS.barPractice : UI_COLOURS.barNormal, noBack: true });
    out.push(label(art, `${cur}%`, cx, barY + 1, { scale: 0.5 }));
    out.push(label(art, practice ? "Practice Mode" : "Normal Mode", cx, barY + 21, { scale: 0.5 }));
    if (best > 0) out.push(label(art, `Best: ${best}%`, cx, barY + 39, { font: "goldFont", scale: 0.48 }));
    return out;
  }

  private setVolume(id: string, value: number): void {
    const v = snapVolume(value);
    this.game.save.set((s) => {
      if (id === "music") s.settings.musicVolume = v;
      else s.settings.sfxVolume = v;
    });
    const settings = this.game.save.get().settings;
    this.game.audio.setVolumes({ music: settings.musicVolume, sfx: settings.sfxVolume });
  }

  /** Slides the menu away or back. [2209 PauseLayer::onToggleUI: 0.5 s, CCEaseInOut 2] */
  private toggleUI(): void {
    this.hidden = !this.hidden;
    const now = nowSeconds();
    this.hiddenAt = now;
    this.slide.set(this.hidden ? 1 : 0, 0.5, (t) => easeInOut(t, 2), now);
  }

  /** The start position the picker has queued, if it differs from the one played. */
  private queuedStart(): number | null {
    if (!this.startQueued) return null;
    const index = this.startIndex === 0 ? -1 : (this.starts[this.startIndex - 1]?.index ?? -1);
    return index === this.game.currentStart ? null : index;
  }

  /** Back to the level, from the picked start position if one was queued. [2209 PauseLayer::onResume] */
  private resume(): void {
    const start = this.queuedStart();
    this.game.stack.pop();
    if (start !== null) this.game.pickStartPos(start);
  }

  /** Leaves the level, asking first with Confirm Exit on. [2209 PauseLayer::tryQuit, FLAlert_Clicked] */
  private tryQuit(): void {
    if (this.hidden) {
      this.toggleUI();
      return;
    }
    if (this.game.save.get().settings.confirmExit === true) {
      void import("./alert").then(({ ConfirmScreen }) =>
        this.game.stack.push(
          new ConfirmScreen(this.game, { title: "Exit Level", text: "Are you sure you want to <cr>exit</c>?", cancel: "Cancel", ok: "Exit", width: 300, onOk: () => this.quit() }),
        ),
      );
      return;
    }
    this.quit();
  }

  private quit(): void {
    this.game.audio.ui("back", 0.7);
    this.game.save.flush();
    quitToMenu(this.game);
  }

  /** Steps the start position picker, wrapping round. [2209 PauseLayer::onChangeStartpos] */
  private stepStart(step: 1 | -1): void {
    const count = this.starts.length;
    this.startIndex = (this.startIndex + step + count + 1) % (count + 1);
    this.startQueued = true;
  }

  /** The browser's pick. [2209 PauseLayer::startPosSelected] */
  selectStart(index: number): void {
    this.startIndex = Math.max(0, Math.min(this.starts.length, index));
    this.startQueued = true;
  }

  onPress(id: string): boolean {
    if (id === "resume") {
      this.resume();
      return true;
    }
    if (id === "retry" || id === "retryFull") {
      // A start position picked and not yet played is started from instead.
      // [2209 PauseLayer::onRestart, onRestartFull]
      if (this.queuedStart() !== null) {
        this.resume();
        return true;
      }
      this.game.stack.pop();
      if (id === "retry") restartAttempt(this.game);
      else this.game.restart();
      return true;
    }
    if (id === "mode") {
      // As the game does it: practice goes on from where the level is, and
      // leaving practice starts the level over.
      // [gdp PlayLayer::togglePracticeMode :107466-107485; 2209 PauseLayer::onPracticeMode]
      const run = this.game.run;
      this.game.stack.pop();
      if (run?.practice) {
        run.practice = false;
        this.game.restart();
      } else {
        markPracticeUsed();
        this.game.enterPractice();
      }
      return true;
    }
    if (id === "mods") {
      this.game.mods.toggleMenu();
      return true;
    }
    if (id === "side:hide" || id === "unhide") {
      this.toggleUI();
      return true;
    }
    if (id === "side:options") {
      // The level's own options, not the main Options pages. [2209 PauseLayer::onSideButtonPressed case 0]
      void import("./settings").then(({ GameOptionsScreen }) => this.game.stack.push(new GameOptionsScreen(this.game)));
      return true;
    }
    if (id === "side:death") {
      (PAUSE_SIDE_HOOKS.deathTracker ?? notInPort)(this.game);
      return true;
    }
    if (id === "side:marker") {
      (PAUSE_SIDE_HOOKS.deathMarkers ?? notInPort)(this.game);
      return true;
    }
    if (id === "side:chat" || id === "side:quests" || id === "side:platUI") {
      notInPort(this.game);
      return true;
    }
    if (id === "side:practiceUI") {
      this.game.stack.push(new PracticeUiScreen(this.game));
      return true;
    }
    if (id === "startPrev" || id === "startNext") {
      this.stepStart(id === "startPrev" ? -1 : 1);
      return true;
    }
    if (id === "startList") {
      this.game.stack.push(new StartPosBrowser(this.game, this.starts, this.startIndex, (i) => this.selectStart(i)));
      return true;
    }
    if (id === "quit") {
      this.tryQuit();
      return true;
    }
    return false;
  }

  onDrag(id: string, _dx: number, _dy: number, x: number): boolean {
    if (id !== "music" && id !== "sfx") return false;
    const widget = this.build(this.game.view).find((w) => w.kind === "slider" && w.id === id);
    if (widget && widget.kind === "slider") this.setVolume(id, sliderValueAt(widget, x));
    return true;
  }

  onRelease(id: string): void {
    if (id === "music" || id === "sfx") this.game.save.flush();
  }

  /**
   * Escape asks to leave, Space resumes; with the menu hidden either brings
   * it back. P resumes too, as it paused. [2209 PauseLayer::keyDown, keyBackClicked]
   */
  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (this.hidden && (code === "Escape" || code === "Space")) {
      this.toggleUI();
      return true;
    }
    if (code === "Escape") {
      this.tryQuit();
      return true;
    }
    if (code === "Space" || code === "KeyP") {
      this.resume();
      return true;
    }
    return false;
  }
}

/** The best's fill, under this attempt's. [2209 PauseLayer::setupProgressBars: 0x282828] */
const PAUSE_BEST_FILL: Tint = { r: 40, g: 40, b: 40 };

/** The browser's rows. [guess: OptionsObject's cell] */
const START_ROW_H = 40;

/**
 * The list of start positions the pause menu's list button opens: the
 * level's start, then each one by number and name; picking one closes it.
 * [2209 StartPosBrowser::init, setupList, updatePageLabel]
 */
export class StartPosBrowser implements Screen {
  readonly name = "startPosBrowser";
  readonly ticksBelow = false;
  readonly freezesLevel = true;
  private scroll = 0;

  constructor(
    private readonly game: Game,
    private readonly starts: ReadonlyArray<{ index: number; name: string }>,
    private readonly current: number,
    private readonly onPick: (index: number) => void,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const top = cy + 140;
    const out: Widget[] = [
      { kind: "fill", rect: rect(0, 0, view.width, view.height), tint: PAUSE_SHEET, alpha: 150 / 255 },
      { kind: "panel", rect: rect(cx - 200, cy - 140, 400, 280), frame: FRAMES.panelBlue },
      label(art, "Select StartPos", cx, top - 20, { font: "goldFont", scale: 0.8 }),
      label(art, `Total: ${this.starts.length + 1}`, cx + 185, top - 8, { font: "goldFont", scale: 0.5, anchorX: 1, anchorY: 1 }),
    ];
    const box = rect((view.width - 340) / 2, (view.height - 220) / 2 - 10, 340, 220);
    const names = ["No StartPos", ...this.starts.map((s, i) => `${i + 1}: ${s.name}`)];
    const rows = names.map((text, i): Widget[] => [
      { kind: "fill", rect: rect(0, 0, box.w, START_ROW_H), tint: i % 2 === 0 ? { r: 50, g: 50, b: 50 } : { r: 40, g: 40, b: 40 }, alpha: 1 },
      ...spriteButton(art, `pick:${i}`, 25, START_ROW_H / 2, i === this.current ? FRAMES.checkOn : FRAMES.checkOff, { scale: 0.7 }),
      label(art, text, 50, START_ROW_H / 2, { scale: art.fit?.("bigFont", text, 260, 0.5) ?? 0.5, anchorX: 0 }),
    ]);
    out.push({ kind: "list", id: "starts", rect: box, rowSize: START_ROW_H, rows, scroll: this.scroll });
    out.push(...spriteButton(art, "close", cx - 190, top - 10, FRAMES.close, { sizeMult: 1.6 }));
    return out;
  }

  onPress(id: string): boolean {
    if (id === "close") {
      this.game.stack.pop();
      return true;
    }
    if (id.startsWith("pick:")) {
      this.game.stack.pop();
      this.onPick(Number(id.slice(5)));
      return true;
    }
    return id === "starts";
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "starts") return false;
    this.scroll = Math.max(0, this.scroll + dy);
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return true;
  }
}

/** The Practice UI options' blue. [2209 UIPOptionsLayer::init: (51, 68, 153)] */
const PRACTICE_UI_BG: Tint = { r: 51, g: 68, b: 153 };

/**
 * Where practice's buttons go and how opaque: drag the pair, set the
 * opacity, OK to keep it or Reset for the default.
 * [2209 UIPOptionsLayer::init, onClose, onReset, getTouchRect, ccTouchMoved]
 */
export class PracticeUiScreen implements Screen {
  readonly name = "practiceUi";
  readonly ticksBelow = false;
  readonly freezesLevel = true;
  private at: { x: number; y: number };
  private opacity: number;

  constructor(private readonly game: Game) {
    const saved = practiceButtonsAt(game.save.get().settings.practiceButtons, game.view.width);
    this.at = { x: saved.x, y: saved.y };
    this.opacity = saved.opacity;
  }

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, w, h), tint: PRACTICE_UI_BG, alpha: 1 }];
    // The pair, draggable by a box 140 by 50 round it.
    const row = practiceRow(art, this.at);
    out.push({ kind: "button", id: "drag", rect: rect(this.at.x - 70, this.at.y - 25, 140, 50), label: { text: "", scale: 0 }, tint: TRANSPARENT });
    out.push({ kind: "sprite", x: row.check, y: this.at.y, frame: FRAMES.checkpoint, alpha: this.opacity });
    out.push({ kind: "sprite", x: row.remove, y: this.at.y, frame: FRAMES.removeCheckpoint, alpha: this.opacity });

    // OK and Reset 30 under the top, 80 apart.
    out.push(textButtonAt(art, "ok", cx - 40, h - 30, "OK", FRAMES.button));
    out.push(textButtonAt(art, "reset", cx + 40, h - 30, "Reset", FRAMES.buttonGrey));
    // Opacity, 0 to 1, 145 under the top: its name 20 over the value and the
    // slider 26 under it, all at 0.8. [2209 SetupTriggerPopup::createValueControlAdvanced]
    const y = h - 145;
    out.push(label(art, "Opacity:", cx, y + 20, { font: "goldFont", scale: 0.64, anchorY: 0 }));
    out.push({ kind: "panel", rect: rect(cx - 30, y - 11, 60, 22), frame: FRAMES.offsetField, tint: { r: 0, g: 0, b: 0 }, alpha: 100 / 255 });
    out.push(label(art, this.opacity.toFixed(2), cx, y, { scale: 0.48 }));
    const sw = PAUSE_SLIDER.w * 0.8;
    const groove = rect(cx - sw / 2, y - 26 - (PAUSE_SLIDER.h * 0.8) / 2, sw, PAUSE_SLIDER.h * 0.8);
    out.push({ kind: "fill", rect: rect(groove.x + 3.2, y - 26 - 3.2, (sw - 6.4) * this.opacity, 6.4), frame: FRAMES.sliderBar });
    out.push({ kind: "slider", id: "opacity", rect: groove, value: this.opacity, scale: 0.8 });
    return out;
  }

  onPress(id: string): boolean {
    if (id === "ok") {
      // OK keeps where the pair is and its opacity. [2209 UIPOptionsLayer::onClose]
      const at = this.at;
      const opacity = this.opacity;
      this.game.save.set((s) => {
        s.settings.practiceButtons = { x: at.x, y: at.y, opacity };
      });
      this.game.save.flush();
      this.game.stack.pop();
      return true;
    }
    if (id === "reset") {
      // Back to the middle, 40 over the bottom, fully opaque. [2209 UIPOptionsLayer::onReset]
      this.at = { x: this.game.view.width / 2, y: 40 };
      this.opacity = 1;
      return true;
    }
    return id === "drag" || id === "opacity";
  }

  onDrag(id: string, dx: number, dy: number, x: number): boolean {
    if (id === "drag") {
      const view = this.game.view;
      this.at = { x: Math.max(0, Math.min(view.width, this.at.x + dx)), y: Math.max(0, Math.min(view.height, this.at.y + dy)) };
      return true;
    }
    if (id === "opacity") {
      const widget = this.build(this.game.view).find((w) => w.kind === "slider" && w.id === id);
      if (widget && widget.kind === "slider") this.opacity = Math.round(sliderValueAt(widget, x) * 100) / 100;
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return true;
  }
}

/** A gold-lettered button on one of the game's button frames, 30 tall. [2209 ButtonSprite::create(…, "goldFont.fnt", frame, 30)] */
function textButtonAt(art: ArtLookup, id: string, x: number, y: number, text: string, frame: string): Widget {
  const textW = (art.measure?.("goldFont", text, { scale: 0.8 }).width ?? text.length * 14) + 20;
  const width = Math.max(40, textW);
  return { kind: "button", id, rect: rect(x - width / 2, y - 15, width, 30), frame, label: { text, font: "goldFont", scale: 0.8 } };
}

/**
 * What a run's stats say, for the end and death screens: this visit's
 * attempts and jumps. [gdp EndLevelLayer::customSetup :369518-369529;
 *  RetryLevelLayer::setupLastProgress :383933-383935, customSetup
 *  :384043-384045]
 */
function attemptStats(game: Game): { attempts: number; jumps: number; seconds: number } {
  const run = game.run;
  return {
    attempts: run?.attempt ?? 0,
    jumps: run?.jumps ?? 0,
    seconds: run ? (performance.now() - run.attemptStartedAt) / 1000 : 0,
  };
}

/** The drop-down table's inside: 356 wide, 230 tall. [2209 GJDropDownLayer::init(" ", 230, true) → GJListLayer::create(356, 230)] */
const DROP = { w: 356, h: 230 };
/** The table's shade fades in to this. [2209 EndLevelLayer::showLayer, RetryLevelLayer::showLayer: CCFadeTo 100] */
const DROP_SHADE_ALPHA = 100 / 255;

/**
 * The green table the end and death screens hang in, at rest: its inside
 * see-through black, the two chains over it. No title and no back arrow.
 * Every child of the layer sits 5 over where its numbers say, the layer's
 * resting place. [2209 GJDropDownLayer::init; EndLevelLayer::customSetup,
 *  RetryLevelLayer::customSetup: +(0, 5)]
 */
export function dropTable(art: ArtLookup, view: UiViewport): Widget[] {
  const list = rect(view.width / 2 - DROP.w / 2, (view.height - DROP.h) / 2, DROP.w, DROP.h);
  const cx = list.x + list.w / 2;
  const top = list.y + list.h;
  const sideH = sizeOf(art, FRAMES.tableSide).h || 64;
  const out: Widget[] = [];
  for (const side of [-1, 1]) {
    out.push({ kind: "sprite", x: cx + side * 156, y: top + 12, frame: FRAMES.chain, originX: 0.5, originY: 0, flipX: side > 0 });
  }
  out.push(
    { kind: "fill", rect: list, tint: { r: 0, g: 0, b: 0 }, alpha: 180 / 255 },
    { kind: "sprite", x: list.x - 20, y: list.y, frame: FRAMES.tableSide, originX: 0, originY: 0, scaleY: list.h / sideH },
    { kind: "sprite", x: list.x + list.w + 20, y: list.y, frame: FRAMES.tableSide, originX: 1, originY: 0, flipX: true, scaleY: list.h / sideH },
    { kind: "sprite", x: cx, y: list.y - 10, frame: FRAMES.tableBottom },
    { kind: "sprite", x: cx, y: top + 15, frame: FRAMES.tableTop },
  );
  return out;
}

/** What the end screen is told about the run beyond the save. */
export interface CompleteRewards {
  /** Stars, or a platformer's moons, this completion paid. */
  stars: number;
  orbs: number;
  /** The coins this run picked up, by number. */
  coinsTaken: readonly number[];
}

export class CompleteScreen implements Screen {
  readonly name = "complete";
  readonly ticksBelow = false;
  private readonly phrase: string;
  private readonly stats: { attempts: number; jumps: number; seconds: number };
  private readonly playMs: number;
  /** The table's height over its resting place: it drops in from a screen up. */
  private readonly drop = new Tween(0);
  private readonly shadeAlpha = new Tween(0);
  private readonly shownAt: number;
  private hidden = false;
  /** Restart from the checkpoint pressed: the level picks up after half a second. [2209 EndLevelLayer::onRestartCheckpoint] */
  private leavingFor = -1;

  constructor(
    private readonly game: Game,
    private readonly newBest: boolean,
    /** False when a cheat or safe mode kept the run from saving. */
    private readonly saved = true,
    private readonly rewards: CompleteRewards = { stars: 0, orbs: 0, coinsTaken: [] },
  ) {
    this.stats = attemptStats(game);
    this.playMs = playMillis(game);
    this.phrase = endPhrase(Math.random(), game.save?.get().settings.doNot === true);
    const now = nowSeconds();
    this.shownAt = now;
    const h = game.view?.height ?? 320;
    // Down over a second with a bounce, the shade fading in with it.
    // [2209 EndLevelLayer::showLayer: CCMoveTo 1 s, CCEaseBounceOut; CCFadeTo 1 s, 100]
    this.drop = new Tween(h);
    this.drop.set(0, 1, bounceOut, now);
    this.shadeAlpha.set(DROP_SHADE_ALPHA, 1, (t) => t, now);
  }

  enter(): void {
    this.game.input.clear();
    // Finishing already sounds, from the level's own finish event; this is only
    // the extra flourish for beating your own record.
    if (this.newBest) this.game.audio.ui("newBest");
  }

  update(dt: number): void {
    if (this.leavingFor < 0) return;
    this.leavingFor -= dt;
    if (this.leavingFor <= 0) {
      this.leavingFor = -1;
      this.game.stack.pop();
      this.game.respawn();
    }
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const now = nowSeconds();
    const w = view.width;
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, w, view.height), tint: UI_COLOURS.shade, alpha: this.shadeAlpha.value(now) }];
    const dy = this.drop.value(now);
    const layer = this.layer(view, art, now);
    out.push(...(dy === 0 ? layer : layer.map((c) => shifted(c, 0, dy))));
    // The eye that hides the table, faint, fading in over a second.
    // [2209 EndLevelLayer::customSetup: hideBtn_001, CCFadeTo 1 s, 125]
    out.push(...spriteButton(art, "hide", w - 17, view.height - 15, FRAMES.hideButton, { alpha: HIDE_ALPHA * clamp01(now - this.shownAt) }));
    return out;
  }

  private layer(view: UiViewport, art: ArtLookup, now: number): Widget[] {
    const run = this.game.run;
    const w = view.width;
    const cx = w / 2;
    // The layer rests 5 over the centre.
    const cy = view.height / 2 + 5;
    const practice = run?.practice ?? false;
    const platformer = run?.level.header.platformer ?? false;
    const settings = this.game.save.get().settings;
    const out: Widget[] = dropTable(art, view);

    // The banner, at 0.8; Do Not... flips it. [2209 EndLevelLayer::customSetup]
    const banner = practice ? FRAMES.practiceComplete : FRAMES.levelComplete;
    out.push({ kind: "sprite", x: cx, y: cy + 75, frame: banner, scale: 0.8, flipX: settings.doNot === true });

    // The stats from 40 under the banner, 24 apart; a platformer's start 12
    // lower and are only its time, to the thousandth.
    const lines = platformer
      ? [`Time: ${runTime(this.playMs)}`]
      : [`Attempts: ${this.stats.attempts}`, `Jumps: ${this.stats.jumps}`, `Time: ${clock(this.stats.seconds)}`];
    const statsTop = cy + 35 - (platformer ? 12 : 0);
    lines.forEach((line, i) => {
      const time = line.startsWith("Time");
      const scale = time ? (art.fit?.("goldFont", line, 150, 0.8) ?? 0.8) : 0.8;
      out.push(label(art, line, cx, statsTop - i * 24, { font: "goldFont", scale }));
    });

    // The rewards down the right: stars or moons, orbs, diamonds, each
    // popping in from three times its size. [2209 EndLevelLayer::customSetup,
    //  playStarEffect, playCurrencyEffect, playDiamondEffect, showLayer]
    if (this.saved && !practice) out.push(...this.rewardWidgets(art, cx, cy, now, platformer));

    if (!this.saved) out.push(label(art, "Not saved: mods were on", cx, cy - 34, { font: "goldFont", scale: 0.6, maxWidth: 300 }));

    // Under the stats: practice's line; the coins, for a level that has any;
    // else the phrase. [2209 EndLevelLayer::customSetup]
    const coins = levelCoins(this.game);
    if (practice) {
      out.push(label(art, "Well done... Now try to complete it without any checkpoints!", cx, cy - 51, { scale: 0.55, maxWidth: 341, align: "center", anchorY: 1 }));
    } else if (coins > 0) {
      // A run from a start position shows neither the coins nor the phrase.
      // [2209 EndLevelLayer::customSetup: coins need !+0x3170, the phrase
      //  needs no coins]
      const fromStart = (this.game.sim?.startPosition ?? -1) >= 0 || this.game.sim?.spoofedStart === true;
      if (run && !fromStart) out.push(...this.coinWidgets(art, cx, cy - 64, coins, now));
    } else {
      out.push(label(art, this.phrase, cx, cy - 65, { scale: art.fit?.("bigFont", this.phrase, 260, 0.9) ?? 0.9 }));
    }

    // Replay and the menu 100 either side, and in practice the restart from
    // the last checkpoint further left; 125 under the centre.
    const buttonY = cy - 125;
    out.push(...spriteButton(art, "again", cx - 100, buttonY, FRAMES.replay));
    out.push(...spriteButton(art, "menu", cx + 100, buttonY, FRAMES.menu));
    if (practice) out.push(...spriteButton(art, "againCheckpoint", cx - 180, buttonY, FRAMES.restartCheckpoint));
    // The death tracker's skull, top left, for a classic level.
    // Its menu is a child of the layer, so it rests 5 up with the rest.
    // [2209 EndLevelLayer::customSetup: sideBtn_death_001 opposite the leaderboard (178, 115 from the layer's centre)]
    // The level leaderboard's cup, top right, for a level from the servers.
    const corners = endCornerButtons({ platformer, online: !!run?.online });
    if (corners.deathTracker) out.push(...spriteButton(art, "endDeathTracker", cx - 178, cy + 115, FRAMES.sideDeath));
    if (corners.leaderboard) out.push(...pictureButton("endLeaderboard", picture(LEADERBOARD_PICTURE), cx + 178, cy + 115, LEADERBOARD_FRAME));
    return out;
  }

  /** When the rewards start popping in: after the coins have. [2209 EndLevelLayer::showLayer: 0.7 + 0.35 a coin] */
  private rewardDelay(): number {
    return 0.7 + this.rewards.coinsTaken.length * 0.35;
  }

  private rewardWidgets(art: ArtLookup, cx: number, cy: number, now: number, platformer: boolean): Widget[] {
    const items: Array<{ frame: string; scale: number; n: number }> = [];
    if (this.rewards.stars > 0) items.push(platformer ? { frame: FRAMES.bigMoon, scale: 0.8, n: this.rewards.stars } : { frame: FRAMES.bigStar, scale: 0.8, n: this.rewards.stars });
    if (this.rewards.orbs > 0) items.push({ frame: FRAMES.orb, scale: 1.25, n: this.rewards.orbs });
    if (items.length === 0) return [];
    const { offset, step } = rewardColumn(items.length);
    const t = now - this.shownAt - this.rewardDelay();
    if (t < 0) return [];
    // From three times the size to its own over 0.3 s, bouncing; fading in alongside.
    const grow = 3 + (1 - 3) * bounceOut(clamp01(t / 0.3));
    const alpha = clamp01(t / 0.3);
    const out: Widget[] = [];
    items.forEach((it, i) => {
      const x = cx + 120;
      const y = cy + 18 + offset + step * i;
      const node: Widget[] = [
        { kind: "sprite", x: x + 15, y, frame: it.frame, scale: it.scale, alpha },
        label(art, `+${it.n}`, x - 5, y, { scale: 0.7, anchorX: 1, alpha }),
      ];
      out.push(...scaledAbout(node, grow, x, y));
    });
    return out;
  }

  /**
   * The coins, as empty slots filled with the ones owned, and this run's new
   * ones dropping in one after another.
   * [2209 EndLevelLayer::customSetup, playCoinEffect]
   */
  private coinWidgets(art: ArtLookup, cx: number, y: number, coins: number, now: number): Widget[] {
    const run = this.game.run;
    if (!run) return [];
    const official = officialLevel(this.game);
    const unverified = !official && !(run.online?.verifiedCoins ?? false);
    const orange: Tint = { r: 255, g: 175, b: 75 };
    const slot = official ? FRAMES.coinSlot : FRAMES.userCoinSlot;
    const face = official ? FRAMES.coinFace : FRAMES.userCoinFace;
    const owned = this.game.runProgress(run).coins ?? [false, false, false];
    const taken = this.rewards.coinsTaken;
    const xs = alignRow(
      Array.from({ length: coins }, () => art.quad(slot)?.w ?? 30),
      endCoinGap(coins),
      cx,
    );
    const out: Widget[] = [];
    xs.forEach((x, i) => out.push({ kind: "sprite", x, y, frame: slot, tint: unverified ? orange : undefined }));
    let order = 0;
    for (let i = 0; i < coins; i++) {
      const number = i + 1;
      if (taken.includes(number)) {
        const t = now - this.shownAt - (0.7 + order * 0.35);
        order++;
        if (t < 0) continue;
        const scale = 3 + (1 - 3) * bounceOut(clamp01(t / 0.4));
        out.push({ kind: "sprite", x: xs[i], y, frame: face, scale, alpha: clamp01(t / 0.1), tint: unverified ? orange : undefined });
      } else if (owned[i] === true) {
        out.push({ kind: "sprite", x: xs[i], y, frame: face, tint: unverified ? orange : undefined });
      }
    }
    return out;
  }

  /** Slides the table away so the level can be seen, or back. [2209 EndLevelLayer::onHideLayer: 1 s, CCEaseInOut 2] */
  private toggleHidden(): void {
    const now = nowSeconds();
    this.hidden = !this.hidden;
    const h = this.game.view.height;
    this.drop.set(this.hidden ? h : 0, 1, (t) => easeInOut(t, 2), now);
    this.shadeAlpha.set(this.hidden ? 0 : DROP_SHADE_ALPHA, 1, (t) => t, now);
  }

  onPress(id: string): boolean {
    if (this.leavingFor >= 0) return true;
    if (id === "endDeathTracker") {
      // [2209 EndLevelLayer::onDeathTracker]
      (PAUSE_SIDE_HOOKS.deathTracker ?? notInPort)(this.game);
      return true;
    }
    if (id === "endLeaderboard") {
      // The level's leaderboard needs a RobTop account. [2209 EndLevelLayer::onLevelLeaderboard]
      notInPort(this.game);
      return true;
    }
    if (id === "again") {
      // The replay starts the visit over. [gdp EndLevelLayer::onReplay
      //  :367255-367287 → PlayLayer::fullReset]
      this.game.stack.pop();
      this.game.fullReset();
      return true;
    }
    if (id === "againCheckpoint") {
      // Back to the last checkpoint, half a second on. [2209 EndLevelLayer::onRestartCheckpoint]
      this.game.audio.ui("play", 0.3);
      this.leavingFor = 0.5;
      return true;
    }
    if (id === "menu") {
      this.game.audio.ui("back", 0.7);
      quitToMenu(this.game);
      return true;
    }
    if (id === "hide") {
      this.toggleHidden();
      return true;
    }
    return false;
  }

  /** Space replays, Escape leaves. [2209 EndLevelLayer::keyDown, keyBackClicked] */
  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape") return this.onPress("menu");
    if (code === "Space" || code === "Enter") return this.onPress("again");
    return false;
  }
}

/**
 * What a death shows when the level does not start over by itself: the
 * level's name, the attempt and how far it got, its jumps and time, and the
 * way back. It grows in from a tenth of its size.
 * [2209 RetryLevelLayer::customSetup, setupLastProgress, showLayer]
 */
export class RetryScreen implements Screen {
  readonly name = "retry";
  readonly ticksBelow = false;
  private readonly stats: { attempts: number; jumps: number; seconds: number };
  private readonly grow = new Tween(0.1);
  private readonly shadeAlpha = new Tween(0);

  constructor(private readonly game: Game) {
    this.stats = attemptStats(game);
    const now = nowSeconds();
    // [2209 RetryLevelLayer::showLayer: 0.1 → 1 over 0.5 s, CCEaseElasticOut 0.6; CCFadeTo 0.5 s, 100]
    this.grow.set(1, 0.5, (t) => elasticOut(t, 0.6), now);
    this.shadeAlpha.set(DROP_SHADE_ALPHA, 0.5, (t) => t, now);
  }

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const now = nowSeconds();
    const run = this.game.run;
    const w = view.width;
    const cx = w / 2;
    // Every child sits 5 over its numbers: the layer's resting place.
    const cy = view.height / 2 + 5;
    const last = run?.lastPercent ?? 0;
    const layer: Widget[] = dropTable(art, view);

    const name = run?.name ?? "";
    layer.push(label(art, name, cx, cy + 65, { scale: art.fit?.("bigFont", name, 320, 1) ?? 0.8 }));
    const barY = cy + 10;
    layer.push({ kind: "progress", x: cx, y: barY, frame: FRAMES.progressBar, value: last / 100, fill: UI_COLOURS.barNormal });
    layer.push(label(art, `${last}%`, cx, barY, { scale: 0.5 }));
    layer.push(label(art, `Attempt ${this.stats.attempts}`, cx, barY + 23, { scale: 0.5 }));
    layer.push(label(art, `Jumps: ${this.stats.jumps}`, cx, cy - 25, { font: "goldFont", scale: 0.8 }));
    layer.push(label(art, `Time: ${clock(this.stats.seconds)}`, cx, cy - 49, { font: "goldFont", scale: 0.8 }));
    layer.push(...spriteButton(art, "again", cx - 100, cy - 125, FRAMES.replay));
    layer.push(...spriteButton(art, "menu", cx + 100, cy - 125, FRAMES.menu));

    const s = this.grow.value(now);
    return [
      { kind: "fill", rect: rect(0, 0, w, view.height), tint: UI_COLOURS.shade, alpha: this.shadeAlpha.value(now) },
      // The layer scales about the middle of the screen, 5 up.
      ...scaledAbout(layer, s, cx, view.height / 2 + 5),
    ];
  }

  private again(): void {
    this.game.stack.pop();
    const play = this.game.stack.top;
    if (play instanceof PlayScreen) play.retry();
    else this.game.restart();
  }

  onPress(id: string): boolean {
    if (id === "again") {
      this.again();
      return true;
    }
    if (id === "menu") {
      this.game.audio.ui("back", 0.7);
      quitToMenu(this.game);
      return true;
    }
    return false;
  }

  /** Space replays, Escape leaves; Enter and R replay too. [2209 RetryLevelLayer::keyDown, keyBackClicked] */
  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape") return this.onPress("menu");
    if (code === "Space" || code === "Enter" || code === "KeyR") {
      this.again();
      return true;
    }
    return false;
  }
}

/** Unwinds back to whatever was under the play screen, and ends the run. */
function quitToMenu(game: Game): void {
  while (game.stack.depth > 0 && game.stack.top?.name !== "play") game.stack.pop();
  if (game.stack.top?.name === "play") game.stack.pop();
  void game.audio.playMenuMusic("menu");
}
