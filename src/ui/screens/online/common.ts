// What the online screens share: a level's face, a level's row in a list, and
// the frame round a paged list — the green table with its title, the page
// arrows, the count, the page button, the info and refresh buttons, and the
// spinner or message in the middle.
//
// [2209 LevelBrowserLayer::init, setupLevelBrowser, setupPageInfo,
//  updateLevelsLabel, updatePageLabel; LevelCell::loadCustomLevelCell;
//  GJListLayer::init; CustomListView::getCellHeight]

import { faceFrame, lengthName, type OnlineLevel } from "../../../online/api";
import { awardedOrbs, baseOrbs } from "../../../game/orbs";
import type { LevelProgress } from "../../../save/schema";
import { FRAMES } from "../../art";
import { label, listRowTint, sizeOf, spriteButton, tableRect, TABLE, TRANSPARENT, type ArtLookup } from "../../chrome";
import type { Tint } from "../../draw";
import { rect, type Rect, type UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { richText } from "../alert";

/** The table's inside. [2209 LevelBrowserLayer::setupLevelBrowser: GJListLayer colour 0xff3e72bf] */
export const TABLE_FILL: Tint = { r: 191, g: 114, b: 62 };
/** The level list's width. [2209 LevelBrowserLayer::setupLevelBrowser: 356] */
export const CELL_W = TABLE.w;
/** Row heights by the list's kind. [2209 CustomListView::getCellHeight: 4 levels 90, 13 map packs 100, 25 lists 90] */
export const LEVEL_CELL_H = 90;
export const MAP_PACK_CELL_H = 100;
export const LIST_CELL_H = 90;

/** A song's colour in a row: official songs blue, custom pink. [2209 LevelCell::loadCustomLevelCell] */
export const SONG_OFFICIAL: Tint = { r: 40, g: 210, b: 255 };
export const SONG_CUSTOM: Tint = { r: 255, g: 130, b: 255 };
/** An author with no account. [2209 LevelCell::loadCustomLevelCell: 0xffff5a] */
export const AUTHOR_UNREGISTERED: Tint = { r: 90, g: 255, b: 255 };
/** A star count once its stars are earned. [2209 LevelCell::loadCustomLevelCell: 0x32ffff] */
export const STARS_EARNED: Tint = { r: 255, g: 255, b: 50 };
/** An orb count once every orb is taken. [2209 LevelCell::loadCustomLevelCell: 0xffff64] */
export const ORBS_DONE: Tint = { r: 100, g: 255, b: 255 };
export const MUTED: Tint = { r: 200, g: 200, b: 200 };

/** The coin behind a rated level's face, or none. */
export function rateCoin(level: Pick<OnlineLevel, "featured" | "epic">): string | null {
  if (level.epic === 3) return FRAMES.mythicCoin;
  if (level.epic === 2) return FRAMES.legendaryCoin;
  if (level.epic === 1) return FRAMES.epicCoin;
  return level.featured ? FRAMES.featuredCoin : null;
}

/** A level's difficulty face over its rating coin. [2209 GJDifficultySprite::updateFeatureStateFromLevel] */
export function faceWidgets(level: Pick<OnlineLevel, "face" | "featured" | "epic">, x: number, y: number, scale = 1): Widget[] {
  const out: Widget[] = [];
  const coin = rateCoin(level);
  if (coin) out.push({ kind: "sprite", x, y, frame: coin, scale });
  out.push({ kind: "sprite", x, y, frame: faceFrame(level.face), scale });
  return out;
}

/**
 * The song's name as a row prints it: an official track by title, a custom one by its own,
 * and "Unknown" when there is no title or no song info.
 * [gdp GJGameLevel::getSongName :270058-270090; LevelTools::getAudioTitle :120541-120677]
 */
export function songLine(level: OnlineLevel, officialTitle: (index: number) => string | undefined): string {
  const s = level.song;
  if (s.kind === "official") {
    if (s.index === -1) return "Practice: Stay Inside Me";
    return officialTitle(s.index) ?? "Unknown";
  }
  return s.unknown ? "Unknown" : s.name;
}

/** "%i/%i" orbs collected of the level's total, or the total alone. [2209 GameStatsManager::orbInfoForLevel] */
export function orbText(level: Pick<OnlineLevel, "id" | "stars">, best: number): string {
  const base = baseOrbs(level.id, level.stars, false);
  const total = awardedOrbs(base, 100);
  const got = awardedOrbs(base, best);
  return got < total ? `${got}/${total}` : String(total);
}

/** Stars a level pays at most: the game's rows show them only from two up. */
export function hasOrbs(level: Pick<OnlineLevel, "stars">): boolean {
  return level.stars >= 2;
}

/** The count a row or the level page prints: 1234567 as "1.2M". [2209 GameToolbox::intToShortString] */
export function shortStat(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (a >= 1_000_000) return `${sign}${trim(a / 1_000_000)}M`;
  if (a >= 1000) return `${sign}${trim(a / 1000)}K`;
  return String(n);
}

function trim(v: number): string {
  return v >= 100 ? String(Math.floor(v)) : (Math.floor(v * 10) / 10).toFixed(1).replace(/\.0$/, "");
}

/** Where the three user coins sit under a face, by how many there are. [2209 LevelCell::loadCustomLevelCell] */
export function coinOffsets(count: number): number[] {
  if (count <= 1) return [0];
  if (count === 2) return [-5, 5];
  return [-10, 0, 10];
}

/**
 * The user coins' colours: silver once verified (grey until taken), bronze
 * while unverified (dark bronze until taken).
 * [2209 LevelCell::loadCustomLevelCell: unverified 0x4bafff / 0x3071a5,
 *  verified untinted / 0xa5a5a5]
 */
export function coinTint(verified: boolean, taken: boolean): Tint | undefined {
  if (!verified) return taken ? { r: 255, g: 175, b: 75 } : { r: 165, g: 113, b: 48 };
  return taken ? undefined : { r: 165, g: 165, b: 165 };
}

/**
 * The face column of a level row: the face (raised when stars and coins sit
 * under it), the star and its count, the coins.
 * [2209 LevelCell::loadCustomLevelCell: face node at (26, h/2), the star at
 *  +(8,-30), its count 8 left at 0.4; the coins at -31.5 or -45.5]
 */
function faceColumn(art: ArtLookup, level: OnlineLevel, progress: LevelProgress, x: number, y: number): Widget[] {
  const out: Widget[] = [];
  let lift = 0;
  if (level.coins < 1) lift = level.stars > 0 ? 5 : 0;
  else lift = level.stars < 1 ? 5 : 14;
  const fy = y + lift;
  out.push(...faceWidgets(level, x, fy));
  if (level.stars > 0) {
    const sx = x + 8;
    const sy = fy - 30;
    out.push({ kind: "sprite", x: sx, y: sy, frame: level.length === 5 ? "moon_small01_001.png" : "star_small01_001.png" });
    out.push(label(art, String(level.stars), sx - 8, sy, { scale: 0.4, anchorX: 1, tint: progress.completions > 0 ? STARS_EARNED : undefined }));
  }
  if (level.coins > 0) {
    const cy = fy + (level.stars < 1 ? -31.5 : -45.5);
    coinOffsets(level.coins).forEach((dx, i) => {
      out.push({ kind: "sprite", x: x + dx, y: cy, frame: "usercoin_small01_001.png", tint: coinTint(level.verifiedCoins, progress.coins[i]) });
    });
  }
  return out;
}

/**
 * The invisible button over a creator's gold name, left-aligned at (x, y):
 * the game makes the label itself the button. [2209 LevelCell::loadCustomLevelCell,
 *  LevelListCell::loadFromList: CCMenuItemSpriteExtra over "By %s"]
 */
export function profileHit(art: ArtLookup, id: string, text: string, x: number, y: number, scale: number): Widget {
  const w = art.measure?.("goldFont", text, { scale }).width ?? 100;
  const h = 26 * scale;
  return { kind: "button", id, rect: rect(x, y - h / 2, w, h), label: { text: "", scale: 0 }, tint: TRANSPARENT };
}

/**
 * One level in a list, laid out at the origin of a row `width` wide. Only View
 * and the author's name take a tap, so a drag that starts on a row scrolls.
 * [2209 LevelCell::loadCustomLevelCell, normal mode]
 */
export function levelRow(art: ArtLookup, level: OnlineLevel, width: number, index: number, progress: LevelProgress, song: string): Widget[] {
  const h = LEVEL_CELL_H;
  const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, width, h), frame: FRAMES.white, tint: listRowTint(index) }];
  out.push(...faceColumn(art, level, progress, 26, h / 2));

  // The name, and the check or the best after it.
  const nameX = 50;
  const nameY = h / 2 + 30;
  const nameScale = art.fit?.("bigFont", level.name, 190, 0.8) ?? 0.8;
  out.push(label(art, level.name, nameX, nameY, { scale: nameScale, anchorX: 0 }));
  const nameW = art.measure?.("bigFont", level.name, { scale: nameScale }).width ?? 0;
  const afterX = nameX + nameW + 10;
  if (progress.completions > 0) {
    out.push({ kind: "sprite", x: afterX, y: nameY - 1, frame: FRAMES.completed, scale: 0.8, originX: 0 });
  } else if (Math.floor(progress.best) > 0) {
    out.push(label(art, `${Math.floor(progress.best)}%`, afterX, nameY - 1, { font: "goldFont", scale: 0.6, anchorX: 0 }));
  }

  // "By" and the author, a button to their profile when they have an account.
  // [2209 LevelCell::loadCustomLevelCell: onViewProfile, disabled for no account]
  const by = `By ${level.author || "-"}`;
  const byScale = art.fit?.("goldFont", by, 140, 0.7) ?? 0.7;
  out.push(label(art, by, nameX + 2, nameY - 22, { font: "goldFont", scale: byScale, anchorX: 0, tint: level.author ? undefined : AUTHOR_UNREGISTERED }));
  if (level.author) out.push(profileHit(art, `profile:${level.id}`, by, nameX + 2, nameY - 22, byScale));

  // The song, with the NCS badge before it.
  let songX = nameX + 2;
  let songW = 195;
  const ncs = level.song.kind === "custom" && level.song.id >= 10_000_000;
  if (ncs) {
    out.push({ kind: "sprite", x: songX + 14, y: h / 2 - 12 - 1, frame: "ncs_small_001.png" });
    songX += 34;
    songW -= 15;
  }
  out.push(
    label(art, song, songX, h / 2 - 12, {
      scale: art.fit?.("bigFont", song, songW, 0.45) ?? 0.45,
      anchorX: 0,
      tint: level.song.kind === "official" ? SONG_OFFICIAL : SONG_CUSTOM,
    }),
  );

  // The stats along the bottom: length, downloads, likes and the orbs, each
  // icon after the last label. [2209 LevelCell::loadCustomLevelCell: y 14,
  //  icons 0.6, labels 0.4 limited to 50 then 45, the gap 25, or 18 with
  //  stars; the orb count cyan once all are taken]
  const gap = level.stars < 1 ? 25 : 18;
  let x = nameX + 9;
  const y = 14;
  const stats: Array<{ frame: string; text: string; max: number; off: number; dy?: number; tint?: Tint }> = [
    { frame: FRAMES.length, text: lengthName(level.length), max: 50, off: 10 },
    { frame: FRAMES.downloads, text: shortStat(level.downloads), max: 45, off: 9 },
    { frame: level.likes < 0 ? FRAMES.dislikes : FRAMES.likes, text: shortStat(level.likes), max: 45, off: 10, dy: 1 },
  ];
  if (hasOrbs(level)) {
    const text = orbText(level, progress.best);
    stats.push({ frame: FRAMES.orb, text, max: 45, off: 10, tint: text.includes("/") ? undefined : ORBS_DONE });
  }
  for (const s of stats) {
    out.push({ kind: "sprite", x, y: y + (s.dy ?? 0), frame: s.frame, scale: 0.6 });
    const scale = art.fit?.("bigFont", s.text, s.max, 0.4) ?? 0.4;
    out.push(label(art, s.text, x + s.off, y, { scale, anchorX: 0, tint: s.tint }));
    x += s.off + (art.measure?.("bigFont", s.text, { scale }).width ?? 20) + gap;
  }

  out.push(...viewButton(art, `view:${level.id}`, width, h));
  return out;
}

/**
 * The green View button at a row's right edge: a ButtonSprite 50 wide whose
 * text is limited to 50 at 0.6, and whose frame is the text's width plus 8
 * (or 50 plus 8 when the width is absolute).
 * [2209 LevelCell::loadCustomLevelCell: ButtonSprite "View" 50, absolute,
 *  bigFont 0.6, GJ_button_01, height 30, at (w - btnW/2 - 9, h/2);
 *  MapPackCell::loadFromMapPack: not absolute, height 50;
 *  LevelListCell::loadFromList: not absolute, height 30;
 *  ButtonSprite::updateSpriteBGSize]
 */
export function viewButton(
  art: ArtLookup,
  id: string,
  width: number,
  h: number,
  text = "View",
  o: { absolute?: boolean; height?: number } = {},
): Widget[] {
  const textW = art.measure?.("bigFont", text, { scale: 0.6 }).width ?? 50;
  const scale = textW > 50 ? (0.6 * 50) / textW : 0.6;
  const bw = (o.absolute ?? true ? 50 : Math.min(textW, 50)) + 8;
  const bh = o.height ?? 30;
  const cx = width - bw / 2 - 9;
  return [{ kind: "button", id, rect: rect(cx - bw / 2, h / 2 - bh / 2, bw, bh), frame: FRAMES.button, label: { text, scale } }];
}

/** "1 to 10 of 52". [2209 LevelBrowserLayer::updateLevelsLabel] */
export function countText(offset: number, perPage: number, total: number): string {
  if (total <= 0) return "";
  return `${offset + 1} to ${Math.min(total, offset + perPage)} of ${total}`;
}

/** Scrolls a list by a drag, clamped to its rows. */
export function scrolled(current: number, dy: number, rows: number, rowSize: number, visible: number): number {
  return Math.max(0, Math.min(Math.max(0, rows * rowSize - visible), current + dy));
}

/** The level browser's table: where its rows go. [2209 LevelBrowserLayer::setupLevelBrowser] */
export function browserRect(view: UiViewport): Rect {
  return tableRect(view);
}

/**
 * The table's inside, drawn under the rows.
 * [2209 GJListLayer::init: a CCLayerColor of the list's colour, 356 x 220]
 */
export function tableBack(view: UiViewport): Widget {
  return { kind: "fill", rect: browserRect(view), frame: FRAMES.white, tint: TABLE_FILL };
}

/**
 * The table's frame and title, drawn over the rows so they slide under it.
 * A browser with a label sprite over the table (Featured, Top Lists) gives a
 * title of " ". [2209 GJListLayer::init: sides at -20 and w+20 stretched to
 *  the height, the bottom bar at -10, the top bar at h - 5 + 20, the title
 *  bigFont limited to 280 at 0.8, 3 above the bar]
 */
export function tableFront(art: ArtLookup, view: UiViewport, title: string): Widget[] {
  const list = browserRect(view);
  const cx = list.x + list.w / 2;
  const sideH = sizeOf(art, FRAMES.tableSide).h || 64;
  const barY = list.y + list.h - 5 + 20;
  const out: Widget[] = [
    { kind: "sprite", x: list.x - 20, y: list.y, frame: FRAMES.tableSide, originX: 0, originY: 0, scaleY: list.h / sideH },
    { kind: "sprite", x: list.x + list.w + 20, y: list.y, frame: FRAMES.tableSide, originX: 1, originY: 0, flipX: true, scaleY: list.h / sideH },
    { kind: "sprite", x: cx, y: list.y - 10, frame: FRAMES.tableBottom },
    { kind: "sprite", x: cx, y: barY, frame: FRAMES.tableTop },
  ];
  if (title.trim()) out.push(label(art, title, cx, barY + 3, { scale: art.fit?.("bigFont", title, 280, 0.8) ?? 0.8 }));
  return out;
}

/** A label sprite above the table in place of a title. [2209 LevelBrowserLayer::init: (W/2, H/2 + 110 + 24)] */
export function tableLabel(view: UiViewport, frame: string): Widget {
  return { kind: "sprite", x: view.width / 2, y: view.height / 2 + 134, frame };
}

export interface PageState {
  /** The first row's place in the whole list. */
  offset: number;
  perPage: number;
  total: number;
  /** The page number the page button shows, from 1. */
  page: number;
}

export interface BrowserChromeOptions {
  /** Whether a page is showing at all: the count, arrows and page button wait for one. */
  paged: PageState | null;
  /** Leave the refresh button out. [2209 LevelBrowserLayer::init: not for 9, 10, 14, 98-104] */
  noRefresh?: boolean;
  /** Whether the controls answer: not while a page loads. */
  busy?: boolean;
}

/**
 * The browser's buttons round the table: back, the page arrows, the count,
 * the page button, info and refresh.
 * [2209 LevelBrowserLayer::init: back GJ_arrow_01 at (left+24, top-23) x1.6;
 *  page arrows GJ_arrow_03 at (left+24, H/2) and flipped at (right-24, H/2)
 *  x2; the count goldFont anchor (1,1) at (right-7, top-3) limited to 100 at
 *  0.6; the page button GJ_button_02 at 0.7 with its number bigFont limited
 *  to 32 at 0.8, at (right-23, H/2+122) x1.2; info at (left+30, bottom+30)
 *  x2; refresh GJ_updateBtn at (right - w/2 - 4, bottom + w/2 + 4).
 *  setupPageInfo: prev while the offset is past 0, next while more follow,
 *  the page button while either arrow shows]
 */
export function browserChrome(art: ArtLookup, view: UiViewport, o: BrowserChromeOptions): Widget[] {
  const w = view.width;
  const h = view.height;
  const out: Widget[] = [];
  out.push(...spriteButton(art, "back", 24, h - 23, FRAMES.arrowGreen, { sizeMult: 1.6 }));
  const p = o.paged;
  if (p && p.total > 0) {
    const count = countText(p.offset, p.perPage, p.total);
    out.push(label(art, count, w - 7, h - 3, { font: "goldFont", scale: art.fit?.("goldFont", count, 100, 0.6) ?? 0.6, anchorX: 1, anchorY: 1 }));
  }
  const canPrev = !!p && p.offset > 0;
  const canNext = !!p && p.offset + p.perPage < p.total;
  const enabled = !o.busy;
  if (canPrev) out.push(...spriteButton(art, "prev", 24, h / 2, FRAMES.arrowPink, { sizeMult: 2, enabled }));
  if (canNext) out.push(...spriteButton(art, "next", w - 24, h / 2, FRAMES.arrowPink, { sizeMult: 2, flipX: true, enabled }));
  if (p && (canPrev || canNext)) out.push(...pageButton(art, w - 23, h / 2 + 122, p.page, enabled));
  out.push(...spriteButton(art, "info", 30, 30, FRAMES.infoIcon, { sizeMult: 2 }));
  if (!o.noRefresh) {
    const uw = sizeOf(art, "GJ_updateBtn_001.png").w || 40;
    out.push(...spriteButton(art, "refresh", w - uw / 2 - 4, uw / 2 + 4, "GJ_updateBtn_001.png", { enabled }));
  }
  return out;
}

/** The green square with the page number in it. */
export function pageButton(art: ArtLookup, x: number, y: number, page: number, enabled = true): Widget[] {
  const text = String(page);
  const scale = 0.7;
  return [
    ...spriteButton(art, "goToPage", x, y, FRAMES.buttonGreen, { scale, sizeMult: 1.2, enabled }),
    label(art, text, x, y + 1 * scale, { scale: scale * (art.fit?.("bigFont", text, 32, 0.8) ?? 0.8) }),
  ];
}

/**
 * A message in the table's middle, in bigFont, colour tags and all.
 * [2209 LevelBrowserLayer::init: TextArea 600 wide, lines 20 apart, anchor
 *  (0.5, 1), scale 0.6, at (W/2, H/2 + 10)]
 */
export function tableMessage(art: ArtLookup, view: UiViewport, text: string): Widget[] {
  const scale = 0.6;
  return richText(art, text, view.width / 2, view.height / 2 + 10, {
    font: "bigFont",
    scale,
    maxWidth: 600 * scale,
    lineHeight: 20 * scale * 2.2,
    align: "center",
  });
}

/**
 * The spinner the game shows while a page loads, drawn as a ring of dots
 * fading round, since the game's own loading circle is not in this build's art.
 * [2209 LoadingCircle::show]
 */
export function loadingCircle(x: number, y: number, now = performance.now()): Widget[] {
  const out: Widget[] = [];
  const n = 12;
  const head = Math.floor(now / 70) % n;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const age = (head - i + n) % n;
    out.push({ kind: "sprite", x: x + Math.sin(a) * 18, y: y + Math.cos(a) * 18, frame: FRAMES.circle, scale: 0.55, alpha: Math.max(0.15, 1 - age / n) });
  }
  return out;
}

/** The game's line when the servers can't be reached. [2209 LevelBrowserLayer::init] */
export const NO_INTERNET = "No <cg>Internet</c> connection!";
