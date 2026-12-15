// Searching the online levels: the field across the top, the nine quick
// lists under it, and the difficulty and length filters that narrow all of
// them, with the demon filter behind the plus beside the faces. The filters
// are kept in the save, as the game keeps them between visits.
//
// The lists button turns the page to searching level lists instead, and the
// plus on the right opens the Advanced Options.
//
// [2209 LevelSearchLayer::init: the field bar 365x40 at cy+130 with the
//  search, user and clear buttons on it; the quick search panel 365x115 at
//  cy+28, three by three, 119 and 36 apart, Hyped third; the faces at 0.8 in
//  a row 18 apart at cy-77; the length row at cy-128 (in list mode only the
//  star and the no-star toggles); close, plus and lists down the right edge
//  50 apart. LevelSearchLayer::toggleDifficulty: unrated, demon and auto each
//  stand alone; the five plain faces go together. confirmClearFilters,
//  clearFilters. DemonFilterSelectLayer::init: a 380x180 popup, six faces at
//  1.1 18 apart. MoreSearchLayer::init, createToggleButton.]

import type { Game } from "../../../game/game";
import { LIST_TYPE, type LevelQuery, type ListQuery } from "../../../online/api";
import { defaultSearchFilters, type SearchFilters } from "../../../save/schema";
import { FRAMES } from "../../art";
import { backArrow, corners, gradient, label, NO_ART, shade, spriteButton, TRANSPARENT, type ArtLookup } from "../../chrome";
import type { Tint } from "../../draw";
import type { Screen } from "../../screen";
import { picture } from "../../pictures";
import { TextField } from "../../textField";
import { rect, type UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { ConfirmScreen } from "../alert";
import { notInPort } from "../../notInPort";
import { LevelBrowserScreen } from "./browser";
import { ListBrowserScreen } from "./lists";
import { showInfo } from "./popups";

const BLUE: Tint = { r: 0, g: 102, b: 255 };
const OFF: Tint = { r: 125, g: 125, b: 125 };
const PLACEHOLDER: Tint = { r: 120, g: 170, b: 240 };

/**
 * The quick lists in the game's order, left to right, top to bottom. The
 * Hyped button's fire is a particle sprite, drawn as a picture of its own
 * because it is on no interface sheet.
 */
export const QUICK: ReadonlyArray<{ id: string; text: string; icon: string; scale: number; iconScale: number; type?: number; picture?: boolean }> = [
  { id: "q:downloads", text: "Downloads", icon: "GJ_sDownloadIcon_001.png", scale: 0.43, iconScale: 1.1, type: LIST_TYPE.downloads },
  { id: "q:likes", text: "Likes", icon: "GJ_sLikeIcon_001.png", scale: 0.5, iconScale: 1.1, type: LIST_TYPE.likes },
  { id: "q:hyped", text: "Hyped", icon: "particle_228_001", scale: 0.5, iconScale: 1.1, type: LIST_TYPE.hyped, picture: true },
  { id: "q:trending", text: "Trending", icon: "GJ_sTrendingIcon_001.png", scale: 0.5, iconScale: 1.1, type: LIST_TYPE.trending },
  { id: "q:recent", text: "Recent", icon: "GJ_sRecentIcon_001.png", scale: 0.5, iconScale: 1.1, type: LIST_TYPE.recent },
  { id: "q:magic", text: "Magic", icon: "GJ_sMagicIcon_001.png", scale: 0.5, iconScale: 1.1, type: LIST_TYPE.magic },
  { id: "q:awarded", text: "Awarded", icon: "GJ_sStarsIcon_001.png", scale: 0.5, iconScale: 1.1, type: LIST_TYPE.awarded },
  // Followed and Friends need an account: dead ends with no type.
  { id: "q:followed", text: "Followed", icon: FRAMES.followIcon, scale: 0.5, iconScale: 0.7125 },
  { id: "q:friends", text: "Friends", icon: "GJ_sFriendsIcon_001.png", scale: 0.5, iconScale: 1.1 },
];

/** The faces in the game's order, and the value each sends. Index 6 is demon. */
const FACES: ReadonlyArray<{ frame: string; value: string }> = [
  { frame: "difficulty_00_btn_001.png", value: "-1" },
  { frame: "difficulty_01_btn_001.png", value: "1" },
  { frame: "difficulty_02_btn_001.png", value: "2" },
  { frame: "difficulty_03_btn_001.png", value: "3" },
  { frame: "difficulty_04_btn_001.png", value: "4" },
  { frame: "difficulty_05_btn_001.png", value: "5" },
  { frame: "difficulty_06_btn_001.png", value: "-2" },
  { frame: "difficulty_auto_btn_001.png", value: "-3" },
];
const DEMON = 6;

/** The demon filter's faces, 0 any demon and 1-5 easy to extreme. */
const DEMON_FACES = [
  "difficulty_06_btn_001.png",
  "difficulty_07_btn2_001.png",
  "difficulty_08_btn2_001.png",
  "difficulty_06_btn2_001.png",
  "difficulty_09_btn2_001.png",
  "difficulty_10_btn2_001.png",
];

const LENGTHS = ["Tiny", "Short", "Medium", "Long", "XL", "Plat."];

/** Unrated, demon and auto each stand alone; the five plain faces go together. */
export function toggleFace(faces: readonly number[], i: number): number[] {
  if (faces.includes(i)) return faces.filter((f) => f !== i);
  const plain = (n: number): boolean => n >= 1 && n <= 5;
  return [...faces.filter((f) => plain(i) && plain(f)), i];
}

/** What the filters add to a level search. `beaten` is the levels already completed. */
export function queryFor(f: SearchFilters, beaten: readonly number[]): Omit<LevelQuery, "type" | "str"> {
  const faces = [...f.faces].sort((a, b) => a - b);
  const q: Omit<LevelQuery, "type" | "str"> = {
    diff: faces.map((i) => FACES[i].value).join(",") || undefined,
    demonFilter: f.faces.includes(DEMON) && f.demon > 0 ? f.demon : undefined,
    len: [...f.lengths].sort().join(",") || undefined,
    star: f.star || undefined,
    noStar: f.noStar || undefined,
    original: f.original || undefined,
    coins: f.coins || undefined,
    twoPlayer: f.twoPlayer || undefined,
    featured: f.featured || undefined,
    epic: f.epic || undefined,
    legendary: f.legendary || undefined,
    mythic: f.mythic || undefined,
  };
  if (f.uncompleted || f.completed) {
    q.completedLevels = beaten;
    if (f.uncompleted) q.uncompleted = true;
    else q.onlyCompleted = true;
  }
  if (f.songFilter) {
    if (f.customSong) {
      if (f.customSongId > 0) {
        q.song = f.customSongId;
        q.customSong = true;
      }
    } else q.song = f.officialSong + 1;
  }
  return q;
}

/** A list search's filters: the faces, the demon filter and the star toggles. */
export function listQueryFor(f: SearchFilters): Omit<ListQuery, "type" | "str"> {
  const faces = [...f.faces].sort((a, b) => a - b);
  return {
    diff: faces.map((i) => FACES[i].value).join(",") || undefined,
    demonFilter: f.faces.includes(DEMON) && f.demon > 0 ? f.demon : undefined,
    star: f.star || undefined,
  };
}

/** The filters as the save keeps them, or the defaults for a save without them. */
function filtersOf(game: Game): SearchFilters {
  return game.save.get().onlineExtras?.searchFilters ?? defaultSearchFilters();
}

function changeFilters(game: Game, change: (f: SearchFilters) => void): void {
  game.save.setSearchFilters(change);
}

/** Whether anything is filtered, for the X's confirmation. */
export function anyFilter(f: SearchFilters): boolean {
  const d = defaultSearchFilters();
  return JSON.stringify({ ...f, officialSong: 0, customSongId: 0 }) !== JSON.stringify({ ...d });
}

export class SearchScreen implements Screen {
  readonly name = "search";
  readonly opaque = true;
  private readonly field: TextField;

  /** `lists` turns the page to searching level lists. [2209 LevelSearchLayer::init, mode 1] */
  constructor(
    private readonly game: Game,
    private readonly lists = false,
  ) {
    this.field = new TextField({ maxLength: 20, onSubmit: () => this.search(), allowed: /[A-Za-z0-9 ]/ });
  }

  exit(): void {
    this.field.dispose();
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private get filters(): SearchFilters {
    return filtersOf(this.game);
  }

  private beaten(): number[] {
    return Object.entries(this.game.save.get().online)
      // A daily, weekly or event copy's own progress ("d" and its number)
      // is no level id. [gdp GameStatsManager::getLevelKey :353581-353620]
      .filter(([id, p]) => p.completions > 0 && /^\d+$/.test(id))
      .map(([id]) => Number(id));
  }

  private open(title: string, type: number, str: string): void {
    this.field.blur();
    this.game.audio.ui("play");
    if (this.lists) {
      this.game.stack.push(new ListBrowserScreen(this.game, { type, str, ...listQueryFor(this.filters) }));
      return;
    }
    this.game.stack.push(new LevelBrowserScreen(this.game, title, { kind: "query", query: { type, str, ...queryFor(this.filters, this.beaten()) } }));
  }

  private search(): void {
    const text = this.field.value.trim();
    // An empty search lists the most liked, as the game's does.
    this.open("Online Levels", LIST_TYPE.search, text);
  }

  private searchUser(): void {
    const text = this.field.value.trim();
    if (!text) {
      this.field.focus();
      return;
    }
    // [2209 LevelBrowserLayer::getSearchTitle: type 5, "%ss Levels"]
    this.open(`${text}s Levels`, LIST_TYPE.byUser, text);
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const f = this.filters;
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const cy = h / 2;
    const out: Widget[] = [gradient(view, BLUE), ...corners(view, ["bottomLeft", "bottomRight"])];
    const box = (x: number, y: number, bw: number, bh: number, tint: Tint, frame: string = FRAMES.squareTight): Widget => ({
      kind: "panel",
      rect: rect(x - bw / 2, y - bh / 2, bw, bh),
      frame,
      tint,
    });

    // The field bar.
    const barY = cy + 130;
    out.push(box(cx, barY, 365, 40, { r: 0, g: 56, b: 141 }));
    out.push(box(cx - 73, barY, 210, 30, { r: 0, g: 39, b: 98 }, FRAMES.squareTightSmall));
    out.push({ kind: "button", id: "field", rect: rect(cx - 178, barY - 15, 210, 30), label: { text: "", scale: 0 }, tint: TRANSPARENT });
    const value = this.field.value;
    const focused = this.field.focused;
    const caret = focused && Math.floor(performance.now() / 500) % 2 === 0 ? "|" : "";
    const shown = value || focused ? value + caret : this.lists ? "Enter a list or id" : "Enter a level, user or id";
    out.push(
      label(art, shown, cx - 174, barY, {
        scale: art.fit?.("bigFont", shown, 194, 0.7) ?? 0.5,
        anchorX: 0,
        tint: value || focused ? undefined : PLACEHOLDER,
      }),
    );
    out.push(...spriteButton(art, "search", cx + 63, barY, "GJ_longBtn06_001.png"));
    out.push(...spriteButton(art, "user", cx + 110, barY, "GJ_longBtn05_001.png"));
    out.push(...spriteButton(art, "clearText", cx + 157, barY, "GJ_longBtn07_001.png"));

    // Quick search.
    const quickY = cy + 28;
    out.push(label(art, "Quick Search", cx, cy + 97.5, { scale: 0.5 }));
    out.push(box(cx, quickY, 365, 115, { r: 0, g: 46, b: 117 }));
    QUICK.forEach((q, i) => {
      const x = cx + ((i % 3) - 1) * 119;
      const y = quickY + 36 - Math.floor(i / 3) * 36;
      out.push(...this.quickButton(art, q, x, y));
    });

    // The difficulty faces, and the demon filter's plus once demon is on.
    const faceY = cy - 77;
    out.push(label(art, "Filters", cx, cy - 40, { scale: 0.5 }));
    out.push(box(cx, faceY, 365, 50, { r: 0, g: 36, b: 91 }));
    // The demon face shows the chosen demon whether or not it is on.
    const faces = FACES.map((face, i) => (i === DEMON ? DEMON_FACES[f.demon] : face.frame));
    this.row(faces.map((frame) => ({ w: (art.quad(frame)?.w ?? 30) * 0.8 })), 18, cx).forEach((x, i) => {
      out.push(...spriteButton(art, `d:${i}`, x, faceY, faces[i], { scale: 0.8, sizeMult: 1.5, tint: f.faces.includes(i) ? undefined : OFF }));
    });
    if (f.faces.includes(DEMON)) out.push(...spriteButton(art, "demonFilter", cx + 202.5, faceY, "GJ_plus2Btn_001.png"));

    // The length row: the clock, the six lengths, and the star; in list mode
    // only the star and the no-star toggles.
    const lenY = cy - 128;
    out.push(box(cx, lenY, 365, 35, { r: 0, g: 31, b: 79 }));
    if (this.lists) {
      const items = [{ w: art.quad(FRAMES.star)?.w ?? 20 }, { w: art.quad(FRAMES.noStars)?.w ?? 20 }];
      const xs = this.row(items, 12, cx);
      out.push(...spriteButton(art, "star", xs[0], lenY, FRAMES.star, { sizeMult: 1.3, tint: f.star ? undefined : OFF }));
      out.push(...spriteButton(art, "noStar", xs[1], lenY, FRAMES.noStars, { sizeMult: 1.3, tint: f.noStar ? undefined : OFF }));
    } else {
      const lenScale = 0.42;
      const items = [
        { w: art.quad(FRAMES.length)?.w ?? 20 },
        ...LENGTHS.map((t) => ({ w: art.measure?.("bigFont", t, { scale: lenScale }).width ?? 30 })),
        { w: art.quad(FRAMES.star)?.w ?? 20 },
      ];
      const xs = this.row(items, 12, cx);
      out.push({ kind: "sprite", x: xs[0], y: lenY, frame: FRAMES.length });
      LENGTHS.forEach((text, i) => {
        const x = xs[i + 1];
        const iw = items[i + 1].w * 1.3;
        out.push(label(art, text, x, lenY, { scale: lenScale, tint: f.lengths.includes(i) ? undefined : OFF }));
        out.push({ kind: "button", id: `l:${i}`, rect: rect(x - iw / 2, lenY - 14, iw, 28), label: { text: "", scale: 0 }, tint: TRANSPARENT });
      });
      out.push(...spriteButton(art, "star", xs[xs.length - 1], lenY, FRAMES.star, { sizeMult: 1.3, tint: f.star ? undefined : OFF }));
    }

    // Down the right edge. In list mode the plus is greyed and does nothing.
    out.push(...spriteButton(art, "clearFilters", w - 25, h - 25, FRAMES.close, { scale: 0.8 }));
    out.push(...spriteButton(art, "more", w - 25, h - 75, "GJ_plusBtn_001.png", { scale: 0.8, sizeMult: 1.5, tint: this.lists ? OFF : undefined, enabled: !this.lists }));
    out.push(...spriteButton(art, "lists", w - 25, h - 125, this.lists ? "GJ_viewLevelsBtn_001.png" : "GJ_viewListsBtn_001.png", { scale: 0.8 }));
    out.push(...backArrow(art, view, "green"));
    return out;
  }

  /** Centres of items laid side by side with a gap between, centred on `cx`. */
  private row(items: ReadonlyArray<{ w: number }>, gap: number, cx: number): number[] {
    const total = items.reduce((s, it) => s + it.w, 0) + gap * (items.length - 1);
    let x = cx - total / 2;
    return items.map((it) => {
      const mid = x + it.w / 2;
      x += it.w + gap;
      return mid;
    });
  }

  /**
   * One quick search button: the long frame, its name, and the small icon
   * after it, the two centred together. [2209 SearchButton::init]
   */
  private quickButton(art: ArtLookup, q: (typeof QUICK)[number], x: number, y: number): Widget[] {
    const pic = q.picture ? picture(q.icon) : null;
    const iconW = (q.picture ? 13 : (art.quad(q.icon)?.w ?? 12)) * q.iconScale;
    const textW = (art.measure?.("bigFont", q.text, { scale: q.scale }).width ?? 50) + 5;
    const half = (iconW / 2 + textW + 10) / 2;
    const ix = x + half - iconW / 2;
    const out: Widget[] = [
      ...spriteButton(art, q.id, x, y, "GJ_longBtn04_001.png"),
      label(art, q.text, x - half + textW / 2 - 1, y + 1, { scale: q.scale }),
    ];
    if (pic) {
      // [2209 LevelSearchLayer::init: the fire's offset (-1, 1)]
      const pw = pic.w * q.iconScale;
      const ph = pic.h * q.iconScale;
      out.push({ kind: "image", rect: rect(ix - 1 - pw / 2, y + 1 - ph / 2, pw, ph), image: pic.image });
    } else if (!q.picture) out.push({ kind: "sprite", x: ix, y, frame: q.icon, scale: q.iconScale, pressedBy: q.id });
    return out;
  }

  onPress(id: string): boolean {
    if (id === "field") {
      this.field.focus();
      return true;
    }
    this.field.blur();
    const game = this.game;
    switch (id) {
      case "back":
        game.audio.ui("back");
        game.stack.pop();
        return true;
      case "search":
        this.search();
        return true;
      case "user":
        if (this.lists) {
          notInPort(game);
          return true;
        }
        this.searchUser();
        return true;
      case "clearText":
        this.field.value = "";
        return true;
      case "clearFilters":
        game.stack.push(
          new ConfirmScreen(game, {
            title: "Clear Filters",
            text: "Do you want to <cr>reset</c> all search <cy>filters</c>?",
            cancel: "Cancel",
            ok: "Yes",
            onOk: () => changeFilters(game, (f) => Object.assign(f, defaultSearchFilters())),
          }),
        );
        return true;
      case "more":
        if (!this.lists) game.stack.push(new MoreSearchScreen(game));
        return true;
      case "lists":
        game.stack.replace(new SearchScreen(game, !this.lists));
        return true;
      case "star":
        changeFilters(game, (f) => {
          f.star = !f.star;
          if (f.star) f.noStar = false;
        });
        return true;
      case "noStar":
        changeFilters(game, (f) => {
          f.noStar = !f.noStar;
          if (f.noStar) f.star = false;
        });
        return true;
      case "demonFilter":
        game.stack.push(new DemonFilterScreen(game));
        return true;
    }
    const quick = QUICK.find((q) => q.id === id);
    if (quick) {
      if (quick.type === undefined) {
        notInPort(game);
        return true;
      }
      this.open(quick.text, quick.type, "");
      return true;
    }
    if (id.startsWith("d:")) {
      const n = Number(id.slice(2));
      changeFilters(game, (f) => {
        f.faces = toggleFace(f.faces, n);
      });
      return true;
    }
    if (id.startsWith("l:")) {
      const n = Number(id.slice(2));
      changeFilters(game, (f) => {
        f.lengths = f.lengths.includes(n) ? f.lengths.filter((x) => x !== n) : [...f.lengths, n];
      });
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

/** The popup behind the plus: which demons the demon face finds. */
class DemonFilterScreen implements Screen {
  readonly name = "demonFilter";
  readonly opaque = false;
  readonly ticksBelow = false;
  private pick: number;

  constructor(private readonly game: Game) {
    this.pick = filtersOf(game).demon;
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [shade(view, 0.5), { kind: "panel", rect: rect(cx - 190, cy - 90, 380, 180), frame: FRAMES.panel }];
    out.push(label(art, "Demon Filter", cx, cy + 70, { scale: 0.8 }));
    const ws = DEMON_FACES.map((f) => (art.quad(f)?.w ?? 30) * 1.1);
    const total = ws.reduce((s, x) => s + x, 0) + 18 * (ws.length - 1);
    let x = cx - total / 2;
    DEMON_FACES.forEach((frame, i) => {
      out.push(...spriteButton(art, `f:${i}`, x + ws[i] / 2, cy + 3, frame, { scale: 1.1, tint: i === this.pick ? undefined : OFF }));
      x += ws[i] + 18;
    });
    out.push({ kind: "button", id: "ok", rect: rect(cx - 30, cy - 80, 60, 30), frame: FRAMES.button, label: { text: "OK", scale: 0.6 } });
    return out;
  }

  private close(): void {
    this.game.stack.pop();
  }

  onPress(id: string): boolean {
    if (id === "ok") {
      const pick = this.pick;
      changeFilters(this.game, (f) => {
        f.demon = pick;
      });
      this.close();
      return true;
    }
    if (id.startsWith("f:")) {
      this.pick = Number(id.slice(2));
      return true;
    }
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.close();
    return true;
  }
}

/** The Advanced Options' boxes in the game's order, three to a row. [2209 MoreSearchLayer::init] */
export const MORE_TOGGLES: ReadonlyArray<{ key: keyof SearchFilters; text: string }> = [
  { key: "uncompleted", text: "Uncompleted" },
  { key: "completed", text: "Completed" },
  { key: "original", text: "Original" },
  { key: "coins", text: "Coins" },
  { key: "twoPlayer", text: "2-Player" },
  { key: "songFilter", text: "Song" },
  { key: "noStar", text: "No Star" },
  { key: "featured", text: "Featured" },
  { key: "epic", text: "Epic" },
  { key: "legendary", text: "Legendary" },
  { key: "mythic", text: "Mythic" },
];

/** Where box `i` sits from the screen's middle. [2209 MoreSearchLayer::init: x -170, -40, 90; y 90, 50, 10, -30] */
export function moreTogglePos(i: number): { dx: number; dy: number } {
  return { dx: [-170, -40, 90][i % 3], dy: 90 - Math.floor(i / 3) * 40 };
}

/**
 * Advanced Options: more filters, and a song to search by.
 * [2209 MoreSearchLayer::init: GJ_square01 440x290; close at
 *  (W/2 - 210, H/2 + 135) x1.6; "Advanced Options" goldFont 0.7 at
 *  (W/2, H/2 + 127); the boxes GJ_checkOn/Off at 0.8 with their names bigFont
 *  fitted to 80 at most 0.35, checkW * 0.4 + 8 right of them; "Select Song:"
 *  goldFont 0.5 at (W/2, H/2 - 95), Normal and Custom 30 either side 25 above
 *  it, the song's name bigFont 0.6 25 below it between arrows at W/2 -+ 120,
 *  or a square02_small field "Enter song ID"; info at (W/2 + 203, H/2 + 128)]
 */
export class MoreSearchScreen implements Screen {
  readonly name = "moreSearch";
  readonly opaque = false;
  readonly ticksBelow = false;
  private readonly field: TextField;

  constructor(private readonly game: Game) {
    this.field = new TextField({
      maxLength: 10,
      allowed: /[0-9]/,
      onSubmit: () => this.keepSongId(),
    });
    const id = filtersOf(game).customSongId;
    this.field.value = id > 0 ? String(id) : "";
  }

  exit(): void {
    this.keepSongId();
    this.field.dispose();
  }

  private keepSongId(): void {
    const n = parseInt(this.field.value, 10);
    const id = Number.isFinite(n) && n > 0 ? n : 0;
    if (id !== filtersOf(this.game).customSongId) changeFilters(this.game, (f) => (f.customSongId = id));
  }

  /** How many official songs there are to page through. */
  private songCount(): number {
    let n = 0;
    while (n < 200 && this.game.strings?.song(n)) n++;
    return Math.max(1, n);
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const f = filtersOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = [shade(view, 150 / 255), { kind: "panel", rect: rect(cx - 220, cy - 145, 440, 290), frame: FRAMES.panel }];
    out.push(...spriteButton(art, "close", cx - 210, cy + 135, FRAMES.close, { scale: 0.8, sizeMult: 1.6 }));
    out.push(label(art, "Advanced Options", cx, cy + 127, { font: "goldFont", scale: 0.7 }));
    out.push(...spriteButton(art, "moreInfo", cx + 203, cy + 128, FRAMES.infoIcon, { sizeMult: 2 }));
    const checkW = art.quad(FRAMES.checkOn)?.w ?? 30;
    MORE_TOGGLES.forEach((t, i) => {
      const p = moreTogglePos(i);
      const x = cx + p.dx;
      const y = cy + p.dy;
      const on = f[t.key] === true;
      out.push(...spriteButton(art, `t:${t.key}`, x, y, on ? FRAMES.checkOn : FRAMES.checkOff, { scale: 0.8 }));
      const natural = art.measure?.("bigFont", t.text, { scale: 1 }).width ?? 80;
      const scale = Math.min(0.35, natural > 80 ? 80 / natural : 1);
      out.push(label(art, t.text, x + checkW * 0.5 * 0.8 + 8, y, { scale, anchorX: 0 }));
    });

    if (f.songFilter) {
      const songY = cy - 95;
      out.push(label(art, "Select Song:", cx, songY, { font: "goldFont", scale: 0.5 }));
      const modeBtn = (id: string, text: string, x: number, on: boolean): Widget => ({
        kind: "button",
        id,
        rect: rect(x - 25, songY + 25 - 10, 50, 20),
        frame: on ? FRAMES.buttonGreen : FRAMES.button,
        label: { text, scale: 0.4 },
      });
      out.push(modeBtn("songNormal", "Normal", cx - 30, !f.customSong), modeBtn("songCustom", "Custom", cx + 30, f.customSong));
      const y = songY - 25;
      if (f.customSong) {
        out.push({ kind: "panel", rect: rect(cx - 90, y - 15, 180, 30), frame: FRAMES.offsetField, tint: { r: 0, g: 0, b: 0 }, alpha: 0.4 });
        out.push({ kind: "button", id: "songField", rect: rect(cx - 90, y - 15, 180, 30), label: { text: "", scale: 0 }, tint: TRANSPARENT });
        const value = this.field.value;
        const focused = this.field.focused;
        const caret = focused && Math.floor(performance.now() / 500) % 2 === 0 ? "|" : "";
        const shown = value || focused ? value + caret : "Enter song ID";
        out.push(label(art, shown, cx, y, { scale: 0.6, tint: value || focused ? undefined : { r: 150, g: 150, b: 150 } }));
      } else {
        const title = this.game.strings?.song(f.officialSong)?.title ?? "Stereo Madness";
        out.push(label(art, title, cx, y, { scale: art.fit?.("bigFont", title, 200, 0.6) ?? 0.6 }));
        out.push(...spriteButton(art, "songPrev", cx - 120, y, FRAMES.stepLeft, { scale: 1.2, sizeMult: 2 }));
        out.push(...spriteButton(art, "songNext", cx + 120, y, FRAMES.stepRight, { scale: 1.2, sizeMult: 2 }));
      }
    }
    return out;
  }

  onPress(id: string): boolean {
    const game = this.game;
    if (id === "songField") {
      this.field.focus();
      return true;
    }
    this.field.blur();
    if (id === "close") {
      game.stack.pop();
      return true;
    }
    if (id === "moreInfo") {
      showInfo(game, "Search Info", "These filters narrow every search.\n<cg>Song</c> finds levels that use one song: an official one, or a custom one by its ID.", 340);
      return true;
    }
    if (id.startsWith("t:")) {
      const key = id.slice(2) as keyof SearchFilters;
      changeFilters(game, (f) => {
        const on = !(f[key] as boolean);
        (f[key] as boolean) = on;
        // Uncompleted and completed rule each other out.
        if (on && key === "uncompleted") f.completed = false;
        if (on && key === "completed") f.uncompleted = false;
      });
      return true;
    }
    const count = this.songCount();
    switch (id) {
      case "songNormal":
        changeFilters(game, (f) => (f.customSong = false));
        return true;
      case "songCustom":
        changeFilters(game, (f) => (f.customSong = true));
        return true;
      case "songPrev":
        changeFilters(game, (f) => (f.officialSong = (f.officialSong - 1 + count) % count));
        return true;
      case "songNext":
        changeFilters(game, (f) => (f.officialSong = (f.officialSong + 1) % count));
        return true;
    }
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.game.stack.pop();
    return true;
  }
}
