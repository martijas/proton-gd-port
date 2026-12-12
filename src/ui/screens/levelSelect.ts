// Picking a level: one page per level, swiped or paged through, the way the
// game's level select goes.
//
// Every position is `LevelSelectLayer::init` and `LevelPage::init`: the block
// strip hanging from the top, the stair-step corners, the big white arrows 25
// in from each edge, the level's panel 340 by 95 standing 60 above the centre,
// the two bars 30 and 80 below it, the stars top right of the panel and the
// coins bottom right. The sky behind is the game's own colour for the page,
// blended into the next one's as the pages slide.

import { OFFICIAL_LEVELS } from "../../assets/levels";
import { DEMO_LEVELS, demoLevel } from "../../game/demoLevel";
import type { Game } from "../../game/game";
import { awardedOrbs, baseOrbs } from "../../game/orbs";
import { LEVEL_SELECT_COIN, progressOf } from "../../save/unlocks";
import { FRAMES, levelPageFace } from "../art";
import { backArrow, corners, gradient, label, NO_ART, popup, scrollDots, shade, spriteButton, TRANSPARENT, type ArtLookup } from "../chrome";
import { DialogScreen, type DialogLine } from "../dialog";
import { MessageAlertScreen } from "./messageAlert";
import { openDeathTracker } from "./deathTracker";
import { SongsScreen } from "./settings";
import type { Tint } from "../draw";
import { UI_COLOURS } from "../render";
import type { Screen } from "../screen";
import { rect, type Rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";

/** The level panel. [gdp LevelPage::init :338762-338780] */
const PANEL_W = 340;
const PANEL_H = 95;
const PANEL_ABOVE_CENTRE = 60;
/** The panel is the game's black square at a little over half strength. [meas] */
const PANEL_ALPHA = 0.55;
/** The two bars. [:338818, :338850] */
const NORMAL_BAR_BELOW_CENTRE = 30;
const PRACTICE_BAR_BELOW_CENTRE = 80;
/** The stars sit in the panel's top-right corner, the coins in its bottom-right. [:338940, :338964] */
const STAR_INSET = { x: 15, y: 13 };
const COIN_INSET = { x: 16, y: 16 };
const COIN_PITCH = 26;
/** The title fits this width at most, beside its face. [meas] */
const TITLE_MAX_WIDTH = 250;
/** How fast a page settles after a swipe. [meas] */
const SETTLE_RATE = 12;

/**
 * Secret coins a level asks for before it opens: Clubstep, 10.
 * [2209 LevelTools::getLevel: +0x454 = 10 for level 14 only]
 */
const REQUIRED_COINS: Readonly<Record<number, number>> = { 14: 10 };

export function requiredCoins(id: number): number {
  return REQUIRED_COINS[id] ?? 0;
}

/** Whether a level is still locked with this many secret coins. [2209 LevelPage::updateDynamicPage, onPlay] */
export function levelLocked(id: number, secretCoins: number): boolean {
  return secretCoins < requiredCoins(id);
}

/** The Locked alert's text. [2209 LevelPage::onPlay] */
export function lockedText(id: number, secretCoins: number): string {
  return `Collect ${requiredCoins(id) - secretCoins} more <cy>Secret Coins</c> to unlock this <cl>level</c>!`;
}

/** An uncollected coin's tint. [2209 LevelPage::updateDynamicPage: 0xe1] */
const COIN_MISSING: Tint = { r: 225, g: 225, b: 225 };

/**
 * How far into the slide from one page to the next the sky has turned: it
 * holds for the first stretch, turns, and holds again.
 * [2209 LevelSelectLayer::getColorValue: t / 0.6667 - 0.2 clamped, then modifyValue]
 */
export function skyBlend(t: number): number {
  const a = Math.max(0, Math.min(1, t / 0.6666667 - 0.2));
  if (a <= 0.2) return 0;
  if (a >= 0.8) return 1;
  return (a - 0.2) / 0.6;
}

/** A page number brought into 0 to count - 1: the pages go round. [2209 BoomScrollLayer looped] */
export function wrapPage(page: number, count: number): number {
  return ((page % count) + count) % count;
}

/**
 * Whether the Coming Soon page carries the hidden secret coin: not taken yet,
 * and scrolled more than two and a half times round to get there.
 * [2209 LevelSelectLayer::updatePageWithObject]
 */
export function secretCoinDue(absolutePage: number, pageCount: number, taken: boolean): boolean {
  return !taken && absolutePage > pageCount * 2.5;
}

/** The coin is taken by a touch this close to it. [2209 LevelPage::ccTouchBegan] */
const SECRET_COIN_REACH = 30;

/**
 * The sky colour behind each page: the game's colour table by page number,
 * with the Tower's own dark slate every 22nd page.
 * [gdp LevelSelectLayer::colorForPage, gd-ida-decomp.cpp:338333-338410]
 */
export function pageColourIndex(page: number): number | "tower" {
  if (page === 0) return 5;
  if (page % 22 === 0) return "tower";
  switch (page) {
    case 1:
      return 7;
    case 2:
      return 8;
    case 3:
      return 9;
    case 4:
      return 10;
    case 5:
      return 11;
    case 6:
      return 1;
    case 7:
      return 3;
    case 8:
      return 4;
    default:
      return pageColourIndex(page % 9);
  }
}

const TOWER_SKY: Tint = { r: 37, g: 44, b: 52 };

/** The Tower's four floors, which its page opens rather than each having a page. */
const TOWER_FLOORS = OFFICIAL_LEVELS.filter((l) => l.id > 5000);

/**
 * One page: a level, the Tower, or the closing Coming Soon. `colour` is the
 * page number the game would give its sky.
 */
type Page = { kind: "level"; id: number; name: string; colour: number } | { kind: "tower"; colour: number } | { kind: "soon"; colour: number };

/**
 * The game's order: the 22 main levels, the Tower, then Coming Soon last.
 * The Challenge and the online demo levels (demoLevel.ts) sit after the
 * Tower, where they don't move any of the game's pages.
 * [gdp LevelSelectLayer::init :339312-339344]
 */
const PAGES: readonly Page[] = (() => {
  const main = OFFICIAL_LEVELS.filter((l) => l.id <= 22);
  const extras = [...OFFICIAL_LEVELS.filter((l) => l.id > 22 && l.id < 5000), ...DEMO_LEVELS];
  return [
    ...main.map((l, i): Page => ({ kind: "level", id: l.id, name: l.name, colour: i })),
    { kind: "tower", colour: 22 },
    ...extras.map((l, i): Page => ({ kind: "level", id: l.id, name: l.name, colour: 24 + i })),
    { kind: "soon", colour: 23 },
  ];
})();

/** Where the ground's line is. [gdp LevelSelectLayer::init :339264-339267, min(h / 2 - 110, 128)] */
function groundTop(view: UiViewport): number {
  return Math.min(view.height / 2 - 110, 128);
}

/** The ground is the sky at four fifths. [2209 LevelSelectLayer::scrollLayerMoved: ground 1 at 0.8] */
const GROUND_SHADE = 0.8;

/** The Tower's door bobs 5 up and back over 2.5 s each way. [gdp LevelPage::updateDynamicPage :340228-340245] */
const DOOR_BOB = { distance: 5, seconds: 2.5 };

/** The completed star count's colour. [:340450-340460] */
const STARS_DONE: Tint = { r: 255, g: 255, b: 50 };
/** The star beside the count, always the yellow one. [2209 LevelPage::init: GJ_starsIcon_001 at 0.7] */
const STAR_SCALE = 0.7;

/** Scratch at the Tower door the first time. [2209 LevelPage::onTheTower] */
const TOWER_TALK: readonly DialogLine[] = [
  { name: "Scratch", text: "Where do you <cl>think</c> you're going?", icon: 10 },
  { name: "Scratch", text: "There's nothing over there, that place has been <cr>abandoned</c> for years.", icon: 13 },
  { name: "Scratch", text: "<d010>.<d010>.<d010>.", icon: 8 },
  { name: "Scratch", text: "We can take a <cg>quick</c> look if you want, <d030>but we can't stay long.", icon: 13 },
  { name: "Scratch", text: "<co>RubRub is always watching.<d010>.<d010>.<d010>.</c>", icon: 12 },
];

/** The game's flag for having heard it. [2209 LevelPage::onTheTower: UGV 28] */
const TOWER_TALK_FLAG = "28";

function lerp(a: Tint, b: Tint, t: number): Tint {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}

export class LevelSelectScreen implements Screen {
  readonly name = "levels";
  readonly opaque = true;
  /** How far the pages have slid, in units; page n sits at n times the width. */
  private offset = 0;
  private page = 0;
  private dragging = false;
  private lastDx = 0;
  private tower = false;
  /** Whether the hidden coin has turned up on Coming Soon, and when it was taken. */
  private secretCoin = false;
  private coinTakenAt: number | null = null;
  private wheelCooldown = 0;
  private clock = 0;

  constructor(private readonly game: Game) {
    // Open on the level played last, the way the game remembers its page.
    let best = -1;
    let recent = "";
    PAGES.forEach((page, i) => {
      if (page.kind !== "level") return;
      const progress = this.game.save.get().levels[page.id];
      const at = progress?.firstCompletedAt ?? (progress && progress.attempts > 0 ? "0" : "");
      if (at && at >= recent) {
        recent = at;
        best = i;
      }
    });
    if (best >= 0) this.page = best;
  }

  private get popupOpen(): boolean {
    return this.tower;
  }

  private get count(): number {
    return PAGES.length;
  }

  private secretCoins(): number {
    return progressOf(
      this.game.save.get(),
      (id) => this.game.strings.facts(id)?.stars ?? 0,
      (id) => this.game.strings.facts(id)?.demon ?? false,
    ).secretCoins;
  }

  enter(): void {
    this.offset = this.page * this.game.view.width;
  }

  update(dt: number): void {
    this.clock += dt;
    this.wheelCooldown = Math.max(0, this.wheelCooldown - dt);
    const width = this.game.view.width;
    const at = Math.floor(this.offset / width + 0.5);
    const taken = this.game.save.get().totals.earned.includes(LEVEL_SELECT_COIN);
    if (!this.secretCoin && PAGES[wrapPage(at, this.count)]?.kind === "soon" && secretCoinDue(at, this.count, taken)) this.secretCoin = true;
    if (this.dragging) return;
    const target = this.page * this.game.view.width;
    const gap = target - this.offset;
    if (Math.abs(gap) < 0.5) {
      this.offset = target;
      return;
    }
    this.offset += gap * Math.min(1, dt * SETTLE_RATE);
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  /** The sky: this page's colour turning into the next one's, the last page's into the first's. [2209 LevelSelectLayer::scrollLayerMoved] */
  private skyTint(): Tint {
    const width = this.game.view.width;
    const at = this.offset / width;
    const from = Math.floor(at);
    const t = at - from;
    const colour = (page: number): Tint => {
      const index = pageColourIndex(PAGES[wrapPage(page, this.count)].colour);
      if (index === "tower" || !this.game.strings) return TOWER_SKY;
      return this.game.strings.playerColour(index);
    };
    return lerp(colour(from), colour(from + 1), skyBlend(t));
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const w = view.width;
    const h = view.height;
    const out: Widget[] = [];
    const sky = this.skyTint();
    out.push(gradient(view, sky));
    const ground = groundTop(view);
    out.push({ kind: "backdrop", tint: sky, groundTint: { r: sky.r * GROUND_SHADE, g: sky.g * GROUND_SHADE, b: sky.b * GROUND_SHADE }, offset: 0, groundTop: ground, noSky: true });
    out.push({ kind: "fill", rect: { x: 0, y: ground - 0.75, w, h: 1.5 }, frame: FRAMES.floorLine, tint: { r: 255, g: 255, b: 255, additive: true } });

    // The two pages in view, side by side; the pages go round, so these are
    // whichever two the slide is between.
    const base = Math.floor(this.offset / w);
    const coins = this.secretCoins();
    const rows = [base, base + 1].map((n) => this.pageWidgets(PAGES[wrapPage(n, this.count)], view, coins));
    out.push({ kind: "list", id: "pages", rect: rect(0, 0, w, h), rowSize: w, rows, scroll: this.offset - base * w, horizontal: true });

    // The chrome over them. The arrow art points right. [gdp LevelSelectLayer::init :339374-339463]
    out.push({ kind: "sprite", x: w / 2, y: h + 1, frame: FRAMES.topBar, originY: 1 });
    out.push(...corners(view, ["bottomLeft", "bottomRight"]));
    out.push(...spriteButton(art, "prev", 25, h / 2, FRAMES.navArrow, { sizeMult: 2, flipX: true }));
    out.push(...spriteButton(art, "next", w - 25, h / 2, FRAMES.navArrow, { sizeMult: 2 }));
    out.push(...backArrow(art, view, "green"));
    out.push(...spriteButton(art, "info", w - 20, h - 20, FRAMES.infoIcon, { sizeMult: 2 }));
    // The death tracker's skull under the info, on a level's page only.
    // [2209 LevelSelectLayer::init: sideBtn_death_001 at (0, -40), sizeMult 2; updateDeathButton]
    if (PAGES[wrapPage(this.page, this.count)].kind === "level") out.push(...spriteButton(art, "deathTracker", w - 20, h - 60, FRAMES.sideDeath, { sizeMult: 2 }));
    out.push(...scrollDots(art, w / 2, 15, this.count, wrapPage(this.page, this.count)));
    // Opens the soundtrack list over this screen. [gdp LevelSelectLayer::onDownload :337454]
    const download = "Download the soundtrack";
    const downloadW = (art.measure?.("bigFont", download, { scale: 0.5 }).width ?? 200) * 1.1;
    out.push(label(art, download, w / 2, 35, { scale: 0.5 }));
    out.push({ kind: "button", id: "soundtrack", rect: rect(w / 2 - downloadW / 2, 25, downloadW, 20), label: { text: "", scale: 0 }, tint: TRANSPARENT });

    if (this.tower) out.push(...this.towerPopup(view));
    return out;
  }

  /** The Tower's floors, one button each. */
  private towerPopup(view: UiViewport): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const box = rect(cx - 150, cy - 105, 300, 210);
    const out: Widget[] = [shade(view, 0.5), ...popup(art, box)];
    out.push(label(art, "The Tower", cx, box.y + box.h - 28, { scale: 0.8 }));
    TOWER_FLOORS.forEach((floor, i) => {
      const y = box.y + box.h - 68 - i * 36;
      out.push({ kind: "button", id: `level:${floor.id}`, rect: rect(cx - 100, y - 15, 200, 30), frame: FRAMES.button, label: { text: floor.name, font: "goldFont", scale: 0.7 } });
    });
    return out;
  }

  /** One page, laid out relative to its own box. [gdp LevelPage::init, LevelPage::updateDynamicPage] */
  private pageWidgets(page: Page, view: UiViewport, secretCoins: number): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    if (page.kind === "soon") {
      const out: Widget[] = [label(art, "Coming Soon!", cx, cy + 50)];
      if (this.secretCoin) out.push(...this.secretCoinWidgets(cx, cy));
      return out;
    }
    if (page.kind === "tower") {
      // The door, the label 23 above its top, the whole thing bobbing. [:340210-340245]
      const door = art.quad(FRAMES.towerDoor);
      const doorH = door?.h ?? 100;
      const phase = (this.clock % (DOOR_BOB.seconds * 2)) / DOOR_BOB.seconds;
      const eased = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));
      const bob = DOOR_BOB.distance * (phase < 1 ? eased(phase) : 1 - eased(phase - 1));
      const y = cy - 5 + bob;
      return [
        ...spriteButton(art, "tower", cx, y, FRAMES.towerDoor),
        { kind: "sprite", x: cx, y: y + doorH / 2 + 23, frame: FRAMES.towerLabel },
      ];
    }
    const { id, name } = page;
    const demo = demoLevel(id);
    const locked = !demo && levelLocked(id, secretCoins);
    const progress = demo ? this.game.save.onlineLevel(id) : this.game.save.level(id);
    const facts = this.game.strings.facts(id);
    const stars = demo ? demo.stars : (facts?.stars ?? 0);
    const out: Widget[] = [];

    const panel: Rect = rect(cx - PANEL_W / 2, cy + PANEL_ABOVE_CENTRE - PANEL_H / 2, PANEL_W, PANEL_H);
    out.push({ kind: "panel", rect: panel, frame: FRAMES.squareBlack, alpha: PANEL_ALPHA });
    out.push({ kind: "button", id: `level:${id}`, rect: panel, label: { text: "", scale: 0 }, tint: { r: 255, g: 255, b: 255, a: 0 } });

    // The face and the name, centred together: the face's half, the name at
    // its fitted scale, and the 35 between and around them. [:340430-340445]
    const face = facts ? levelPageFace(facts) : levelPageFace({ difficulty: 0, demon: demo !== undefined });
    const faceW = art.quad(face)?.w ?? 30;
    const scale = art.fit?.("bigFont", name, TITLE_MAX_WIDTH, 1) ?? 0.8;
    const titleW = art.measure?.("bigFont", name, { scale }).width ?? 0;
    const group = faceW / 2 + titleW + 5 + 30;
    const faceX = panel.x + PANEL_W / 2 - group / 2 + faceW / 2;
    const midY = panel.y + PANEL_H / 2 + 3;
    const bars = this.barWidgets(art, cx, cy, progress.best, progress.practiceBest);
    if (locked) {
      // The face, name, stars and coins give way to the big lock, and the
      // secret coins it wants go bottom right. [2209 LevelPage::updateDynamicPage]
      const need = requiredCoins(id);
      const coinX = panel.x + PANEL_W - 15;
      const coinY = panel.y + 15;
      out.push({ kind: "sprite", x: panel.x + PANEL_W / 2, y: panel.y + PANEL_H / 2, frame: "GJLargeLock_001.png" });
      out.push({ kind: "sprite", x: coinX, y: coinY, frame: FRAMES.coin });
      out.push(label(art, `${secretCoins}/${need}`, coinX - 15, coinY + 0.5, { scale: 0.7, anchorX: 1 }));
      return [...out, ...bars];
    }
    out.push({ kind: "sprite", x: faceX, y: midY, frame: face });
    out.push(label(art, name, faceX + 30, midY, { scale, anchorX: 0 }));

    // Stars top right, when the level awards any: the star always yellow, the
    // count yellow once the level is done.
    const done = progress.completions > 0;
    if (stars > 0) {
      const starX = panel.x + PANEL_W - STAR_INSET.x;
      const starY = panel.y + PANEL_H - STAR_INSET.y;
      out.push({ kind: "sprite", x: starX, y: starY, frame: FRAMES.star, scale: STAR_SCALE });
      out.push(label(art, String(stars), starX - 12, starY + 0.5, { scale: 0.5, anchorX: 1, tint: done ? STARS_DONE : undefined }));
    }

    if (demo) {
      // Where an official level's coins and orbs go, what this one is and who made it.
      out.push(label(art, "ONLINE DEMO LEVEL", panel.x + 8, panel.y + 12, { scale: 0.4, anchorX: 0, tint: STARS_DONE }));
      out.push(label(art, `by ${demo.author}`, panel.x + PANEL_W - 10, panel.y + 12, { font: "goldFont", scale: 0.5, anchorX: 1 }));
    } else {
      // The orbs, bottom left: what this level has given of what it can.
      // [LevelPage::updateDynamicPage :340497-340530: bigFont 0.4 at (8, 12), the orb at 0.7 after it]
      const base = baseOrbs(id, stars, true);
      if (base > 0) {
        const text = `${awardedOrbs(base, progress.best)}/${base + Math.trunc(base * 0.25)}`;
        const textW = art.measure?.("bigFont", text, { scale: 0.4 }).width ?? 30;
        out.push(label(art, text, panel.x + 8, panel.y + 12, { scale: 0.4, anchorX: 0 }));
        out.push({ kind: "sprite", x: panel.x + 8 + textW + 9, y: panel.y + 11.5, frame: "currencyOrbIcon_001.png", scale: 0.7 });
      }
    }

    // The three coins, bottom right, right to left. [:340500-340530]
    for (let i = 0; i < 3 && !demo; i++) {
      out.push({
        kind: "sprite",
        x: panel.x + PANEL_W - COIN_INSET.x - i * COIN_PITCH,
        y: panel.y + COIN_INSET.y,
        frame: progress.coins[2 - i] ? FRAMES.coin : FRAMES.coinGrey,
        tint: progress.coins[2 - i] ? undefined : COIN_MISSING,
      });
    }
    return [...out, ...bars];
  }

  /** The two bars and their names. [:338818-338900] */
  private barWidgets(art: ArtLookup, cx: number, cy: number, best: number, practiceBest: number): Widget[] {
    const out: Widget[] = [];
    const bars: Array<{ y: number; title: string; value: number; fill: Tint }> = [
      { y: cy - NORMAL_BAR_BELOW_CENTRE, title: "Normal Mode", value: best, fill: UI_COLOURS.barNormal },
      { y: cy - PRACTICE_BAR_BELOW_CENTRE, title: "Practice Mode", value: practiceBest, fill: UI_COLOURS.barPractice },
    ];
    for (const bar of bars) {
      out.push({ kind: "progress", x: cx, y: bar.y, frame: FRAMES.progressBar, value: bar.value / 100, fill: bar.fill });
      out.push(label(art, bar.title, cx, bar.y + 20, { scale: 0.5 }));
      out.push(label(art, `${Math.floor(bar.value)}%`, cx, bar.y, { scale: 0.5 }));
    }
    return out;
  }

  /**
   * The hidden coin on Coming Soon, at the screen's centre, turning through
   * its four frames a twentieth of a second each; once taken it swells and
   * fades with a ring round it.
   * [2209 LevelPage::addSecretCoin; LevelPage::playCoinEffect]
   */
  private secretCoinWidgets(cx: number, cy: number): Widget[] {
    const frame = `secretCoin_01_00${1 + (Math.floor(this.clock / 0.05) % 4)}.png`;
    if (this.coinTakenAt === null) {
      return [
        { kind: "sprite", x: cx, y: cy, frame },
        { kind: "button", id: "secretCoin", rect: rect(cx - SECRET_COIN_REACH, cy - SECRET_COIN_REACH, SECRET_COIN_REACH * 2, SECRET_COIN_REACH * 2), label: { text: "", scale: 0 }, tint: TRANSPARENT },
      ];
    }
    const t = Math.min(1, (this.clock - this.coinTakenAt) / 0.4);
    if (t >= 1) return [];
    const ring = (this.art.quad(FRAMES.circle)?.w ?? 32) || 32;
    return [
      { kind: "sprite", x: cx, y: cy, frame, scale: 1 + t * 0.6, alpha: 1 - t },
      { kind: "sprite", x: cx, y: cy, frame: FRAMES.circle, scale: (20 + 80 * t) / ring, alpha: 0.6 * (1 - t), tint: { r: 255, g: 255, b: 255, additive: true } },
    ];
  }

  /** The info button: each page has its own alert. [2209 LevelSelectLayer::onInfo, LevelPage::onInfo] */
  private openInfo(): void {
    const page = PAGES[wrapPage(this.page, this.count)];
    if (page.kind === "soon") {
      this.game.stack.push(new MessageAlertScreen(this.game, { title: "It's a secret...", width: 360, text: "<cr>Roses are red</c>\n<cl>Violets are blue</c>\n<cg>Welcome to</c>\n<cy>2.2</c>" }));
      return;
    }
    if (page.kind === "tower") {
      this.game.stack.push(
        new MessageAlertScreen(this.game, {
          title: "The Tower",
          width: 360,
          text: "The path leads to an <cr>old tower</c>. It's been left alone for <cg>years</c>, with little reason to <co>explore</c>.",
        }),
      );
      return;
    }
    this.game.stack.push(new MessageAlertScreen(this.game, { title: "Level Stats", width: 300, text: levelStatsText(this.statsOf(page)) }));
  }

  private statsOf(page: { id: number; name: string }): LevelStats {
    const progress = demoLevel(page.id) ? this.game.save.onlineLevel(page.id) : this.game.save.level(page.id);
    return {
      name: page.name,
      attempts: progress.attempts,
      practiceAttempts: progress.practiceAttempts ?? 0,
      jumps: progress.jumps ?? 0,
      normal: Math.floor(progress.best),
      practice: Math.floor(progress.practiceBest),
    };
  }

  /**
   * The Tower door: Scratch's warning the first time, the Tower's floors
   * after. Once the warning is tapped away the door goes straight on in.
   * [2209 LevelPage::onTheTower; LevelPage::dialogClosed: tag 1 calls onTheTower again]
   */
  private openTower(): void {
    if (this.game.save.secretFlag(TOWER_TALK_FLAG)) {
      this.tower = true;
      return;
    }
    this.game.save.setSecretFlag(TOWER_TALK_FLAG);
    this.game.stack.push(new DialogScreen(this.game, TOWER_TALK, { colour: 2, onClose: () => this.openTower() }));
  }

  /** A level page's play: a locked level says what it wants instead. [2209 LevelPage::onPlay] */
  private play(id: number): void {
    const coins = this.secretCoins();
    if (!demoLevel(id) && levelLocked(id, coins)) {
      this.game.stack.push(new MessageAlertScreen(this.game, { title: "Locked", width: 300, text: lockedText(id, coins) }));
      return;
    }
    this.game.audio.ui("play");
    this.start(id);
  }

  /** The pages go round: no end to stop at. [2209 LevelSelectLayer::onPrev, onNext] */
  private go(delta: number): void {
    this.page += delta;
  }

  onPress(id: string): boolean {
    if (this.tower && id.startsWith("level:")) {
      this.tower = false;
    } else if (this.popupOpen) {
      if (id === "close") {
        this.tower = false;
      }
      return true;
    }
    if (id === "tower") {
      this.openTower();
      return true;
    }
    if (id === "secretCoin") {
      if (this.coinTakenAt === null) {
        this.coinTakenAt = this.clock;
        // [2209 LevelPage::ccTouchBegan: reportAchievement secret04, storeSecretCoin, stat 8]
        if (this.game.save.earnSecret(LEVEL_SELECT_COIN)) this.game.save.addVaultCoin();
      }
      return true;
    }
    if (id === "soundtrack") {
      this.game.stack.push(new SongsScreen(this.game, false));
      return true;
    }
    if (id === "back") {
      this.game.audio.ui("back");
      this.game.stack.pop();
      return true;
    }
    if (id === "prev") {
      this.go(-1);
      return true;
    }
    if (id === "next") {
      this.go(1);
      return true;
    }
    if (id === "deathTracker") {
      // [2209 LevelPage::onDeathTracker]
      const page = PAGES[wrapPage(this.page, this.count)];
      if (page.kind === "level") openDeathTracker(this.game, { level: { id: page.id, online: demoLevel(page.id) !== undefined }, name: page.name });
      return true;
    }
    if (id === "info") {
      this.openInfo();
      return true;
    }
    if (id.startsWith("level:")) {
      const level = Number(id.slice(6));
      if (TOWER_FLOORS.some((f) => f.id === level)) {
        this.game.audio.ui("play");
        this.start(level);
      } else this.play(level);
      return true;
    }
    return false;
  }

  onDrag(id: string, dx: number, dy: number): boolean {
    if (id !== "pages" || this.popupOpen) return false;
    // A wheel arrives as a vertical delta with no horizontal one: a page a notch.
    if (dx === 0 && dy !== 0) {
      if (this.wheelCooldown <= 0) {
        this.go(dy > 0 ? 1 : -1);
        this.wheelCooldown = 0.3;
      }
      return true;
    }
    this.dragging = true;
    this.lastDx = dx;
    this.offset -= dx;
    return true;
  }

  onRelease(id: string): void {
    if (id !== "pages" || !this.dragging) return;
    this.dragging = false;
    this.page = snapLooped(this.offset, this.game.view.width, -this.lastDx);
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape") {
      if (this.popupOpen) {
        this.tower = false;
      } else this.game.stack.pop();
      return true;
    }
    if (code === "ArrowLeft") {
      this.go(-1);
      return true;
    }
    if (code === "ArrowRight") {
      this.go(1);
      return true;
    }
    if (code === "Enter" || code === "Space") {
      const page = PAGES[wrapPage(this.page, this.count)];
      if (page.kind === "level") this.play(page.id);
      else if (page.kind === "tower") this.openTower();
      return true;
    }
    return false;
  }

  private start(id: number): void {
    if (demoLevel(id)) void this.game.startDemoLevel(id);
    else void this.game.startLevel(id, false);
  }
}

/** What the Level Stats alert reads from a level's progress. */
export interface LevelStats {
  name: string;
  attempts: number;
  practiceAttempts: number;
  jumps: number;
  normal: number;
  practice: number;
}

/**
 * The Level Stats alert's text: the name, the attempts (and the practice
 * ones, when there are any), the jumps and the two bests.
 * [2209 LevelPage::onInfo]
 */
export function levelStatsText(s: LevelStats): string {
  let text = `<cy>${s.name}</c>\n<cg>Total Attempts</c>: ${s.attempts}`;
  if (s.practiceAttempts > 0) text += `\n<co>Practice Attempts</c>: ${s.practiceAttempts}`;
  return `${text}\n<cl>Total Jumps</c>: ${s.jumps}\n<cp>Normal</c>: ${s.normal}%\n<co>Practice</c>: ${s.practice}%`;
}

/**
 * The page a swipe settles on, with no ends: the nearest, or the next one
 * along when the swipe was moving that way and had gone a quarter of the way.
 */
export function snapLooped(offset: number, pageWidth: number, velocity = 0): number {
  if (pageWidth <= 0) return 0;
  const at = offset / pageWidth;
  const floor = Math.floor(at);
  const partial = at - floor;
  if (velocity > 0 && partial > 0.25 && partial < 0.5) return floor + 1;
  if (velocity < 0 && partial < 0.75 && partial > 0.5) return floor;
  return Math.round(at) || 0;
}
