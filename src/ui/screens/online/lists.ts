// Level lists: the search page's list mode and Top Lists show them in the
// same green table as levels, one row a list. Opening a list shows its levels
// in the level table, titled with the list's name.
//
// [2209 LevelBrowserLayer::init in list mode; LevelListCell::loadFromList;
//  LevelListLayer::init; GJLevelList::frameForListDifficulty]

import type { Game } from "../../../game/game";
import { faceFrame, LIST_TYPE, OnlineError, searchLists, type ListQuery, type OnlineList } from "../../../online/api";
import { OFFLINE } from "../../../online/robtop";
import { FRAMES } from "../../art";
import { corners, gradient, label, listRowTint, NO_ART, type ArtLookup } from "../../chrome";
import type { Tint } from "../../draw";
import { UI_COLOURS } from "../../render";
import type { Screen } from "../../screen";
import { rect, type UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { LevelBrowserScreen } from "./browser";
import {
  browserChrome,
  browserRect,
  CELL_W,
  LIST_CELL_H,
  loadingCircle,
  NO_INTERNET,
  profileHit,
  scrolled,
  shortStat,
  tableBack,
  tableFront,
  tableLabel,
  tableMessage,
  viewButton,
} from "./common";
import { notInPort } from "../../notInPort";
import { showInfo, TextEntryPopup } from "./popups";

/** The list bar's fill: orange while levels are left, blue once all are beaten. [2209 LevelListCell::loadFromList] */
export const LIST_BAR_PARTIAL: Tint = { r: 255, g: 84, b: 50 };
export const LIST_BAR_DONE: Tint = { r: 80, g: 190, b: 255 };

/**
 * A list's face. Lists number their faces -1 none, 0 auto, 1-5, then the
 * demons easy to extreme as 6-10; the frames number the demons hard, easy,
 * medium, insane, extreme. [2209 GJLevelList::frameForListDifficulty]
 */
export function listFaceFrame(face: number): string {
  if (face < 0) return faceFrame(0);
  if (face === 0) return faceFrame(-1);
  const demon: Record<number, number> = { 6: 7, 7: 8, 8: 6, 9: 9, 10: 10 };
  return faceFrame(demon[face] ?? face);
}

/** How many of a list's levels are beaten. */
export function listDone(game: Game, list: OnlineList): number {
  return list.levels.filter((id) => game.save.onlineLevel(id).completions > 0).length;
}

/**
 * One list's row.
 * [2209 LevelListCell::loadFromList: the face at (26, h/2), the featured coin
 *  behind it, the diamonds at face + (8, -30) with their count 8 left at 0.4;
 *  the name bigFont anchor (0, 0.5) at (faceX + 50, h/2 + 30) limited to 190
 *  at 0.7, "Rev. %i" goldFont at 0.4 30 after it; "By %s" goldFont limited
 *  to 140 at 0.7, 21 under the name; the bar GJ_progressBar at 0.48 wide by 0.64 tall at
 *  h/2 - 12 with "%i/%i" at 0.4 after it; downloads and likes at y 14,
 *  icons 0.6, labels 0.4 limited to 45; View 50 wide at bigFont 0.6]
 */
export function listRow(art: ArtLookup, list: OnlineList, width: number, index: number, done: number): Widget[] {
  const h = LIST_CELL_H;
  const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, width, h), frame: FRAMES.white, tint: listRowTint(index) }];
  const fx = 26;
  const fy = h / 2 + (list.diamonds > 0 ? 5 : 0);
  if (list.featured) out.push({ kind: "sprite", x: fx, y: fy, frame: FRAMES.featuredCoin });
  out.push({ kind: "sprite", x: fx, y: fy, frame: listFaceFrame(list.face) });
  if (list.diamonds > 0) {
    out.push({ kind: "sprite", x: fx + 8, y: fy - 30, frame: "diamond_small01_001.png" });
    out.push(label(art, String(list.diamonds), fx, fy - 30, { scale: 0.4, anchorX: 1 }));
  }
  const nx = fx + 50;
  const ny = h / 2 + 30;
  const nameScale = art.fit?.("bigFont", list.name, 190, 0.7) ?? 0.7;
  out.push(label(art, list.name, nx, ny, { scale: nameScale, anchorX: 0 }));
  const nameW = art.measure?.("bigFont", list.name, { scale: nameScale }).width ?? 100;
  if (list.version > 1) out.push(label(art, `Rev. ${list.version}`, nx + nameW + 6, ny - 1, { font: "goldFont", scale: 0.4, anchorX: 0 }));
  // "By" and the creator, a button to their profile. [2209 LevelListCell::loadFromList: onViewProfile]
  const by = `By ${list.author || "-"}`;
  const byScale = art.fit?.("goldFont", by, 140, 0.7) ?? 0.7;
  out.push(label(art, by, nx + 2, ny - 21, { font: "goldFont", scale: byScale, anchorX: 0 }));
  if (list.author) out.push(profileHit(art, `profile:${list.id}`, by, nx + 2, ny - 21, byScale));

  // The bar of levels beaten.
  const total = list.levels.length;
  const barW = (art.quad(FRAMES.progressBar)?.w ?? 340) * 0.48;
  const barX = nx + barW / 2;
  const barY = h / 2 - 12;
  out.push({
    kind: "progress",
    x: barX,
    y: barY,
    frame: FRAMES.progressBar,
    value: total > 0 ? done / total : 0,
    fill: done < total ? LIST_BAR_PARTIAL : LIST_BAR_DONE,
    scale: 0.48,
    scaleY: 0.64,
  });
  out.push(label(art, `${done}/${total}`, nx + barW + 6, barY, { scale: 0.4, anchorX: 0 }));

  // Downloads and likes.
  const sy = 14;
  const dx = fx + 9 + 35;
  out.push({ kind: "sprite", x: dx, y: sy, frame: FRAMES.downloads, scale: 0.6 });
  const dl = shortStat(list.downloads);
  out.push(label(art, dl, dx + 9, sy, { scale: art.fit?.("bigFont", dl, 45, 0.4) ?? 0.4, anchorX: 0 }));
  const dlW = art.measure?.("bigFont", dl, { scale: art.fit?.("bigFont", dl, 45, 0.4) ?? 0.4 }).width ?? 30;
  const lx = dx + 9 + dlW + 25;
  out.push({ kind: "sprite", x: lx, y: sy, frame: list.likes < 0 ? FRAMES.dislikes : FRAMES.likes, scale: 0.6 });
  const lk = shortStat(list.likes);
  out.push(label(art, lk, lx + 9, sy, { scale: art.fit?.("bigFont", lk, 45, 0.4) ?? 0.4, anchorX: 0 }));

  out.push(...viewButton(art, `list:${list.id}`, width, h, "View", { absolute: false }));
  return out;
}

interface Page {
  lists: OnlineList[];
  total: number;
  perPage: number;
}

/** A page of online lists. Featured lists show the Top Lists label in place of a title. */
export class ListBrowserScreen implements Screen {
  readonly name = "listBrowser";
  readonly opaque = true;
  private page = 0;
  private result: Page | null = null;
  private error: string | null = null;
  private loading = false;
  private scroll = 0;
  private ticket = 0;

  constructor(
    private readonly game: Game,
    private readonly query: ListQuery,
  ) {}

  enter(): void {
    this.load();
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private get top(): boolean {
    return this.query.type === LIST_TYPE.featured;
  }

  private load(): void {
    const ticket = ++this.ticket;
    this.loading = true;
    this.error = null;
    this.result = null;
    this.scroll = 0;
    searchLists(this.query, this.page).then(
      (page) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        this.result = page;
      },
      (e: unknown) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        this.error = e instanceof OnlineError && e.message !== OFFLINE ? e.message : NO_INTERNET;
      },
    );
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const out: Widget[] = [gradient(view, UI_COLOURS.menuBlue), ...corners(view, ["bottomLeft", "bottomRight"])];
    out.push(tableBack(view));
    const lists = this.result?.lists ?? [];
    if (lists.length > 0 && !this.loading) {
      const rows = lists.map((l, i) => listRow(art, l, CELL_W, i, listDone(this.game, l)));
      out.push({ kind: "list", id: "rows", rect: browserRect(view), rowSize: LIST_CELL_H, rows, scroll: this.scroll });
    }
    // [2209 LevelBrowserLayer::getSearchTitle: "Online Lists"; topListsLabel over Top Lists]
    out.push(...tableFront(art, view, this.top ? " " : "Online Lists"));
    if (this.top) out.push(tableLabel(view, "topListsLabel_001.png"));
    if (this.loading) out.push(...loadingCircle(view.width / 2, view.height / 2 - 5));
    else if (this.error) out.push(...tableMessage(art, view, this.error));
    else if (lists.length === 0) out.push(...tableMessage(art, view, "Nothing found"));
    const r = this.result;
    out.push(
      ...browserChrome(art, view, {
        paged: r && !this.loading ? { offset: this.page * r.perPage, perPage: r.perPage, total: r.total, page: this.page + 1 } : null,
        busy: this.loading,
      }),
    );
    return out;
  }

  private goTo(n: number): void {
    const r = this.result;
    if (!r || this.loading) return;
    const last = Math.max(0, Math.ceil(r.total / r.perPage) - 1);
    const next = Math.max(0, Math.min(last, n));
    if (next === this.page) return;
    this.page = next;
    this.load();
  }

  onPress(id: string): boolean {
    const game = this.game;
    switch (id) {
      case "back":
        game.audio.ui("back");
        game.stack.pop();
        return true;
      case "prev":
        this.goTo(this.page - 1);
        return true;
      case "next":
        this.goTo(this.page + 1);
        return true;
      case "refresh":
        if (!this.loading) this.load();
        return true;
      case "info":
        if (this.top) showInfo(game, "Top Lists", "Lists picked out by RobTop.\nBeat every level in a list to earn its <cy>diamonds</c>.");
        else showInfo(game, "Lists", "A <cg>list</c> is a set of levels put together by a player.\nBeat every level in a list to earn its <cy>diamonds</c>.");
        return true;
      case "goToPage":
        game.stack.push(
          new TextEntryPopup(game, {
            title: "Go to Page",
            value: String(this.page + 1),
            button: "Go",
            digitsOnly: true,
            maxLength: 4,
            onOk: (v) => {
              const n = parseInt(v, 10);
              if (Number.isFinite(n) && n >= 1) this.goTo(n - 1);
            },
          }),
        );
        return true;
    }
    if (id.startsWith("profile:")) {
      notInPort(game);
      return true;
    }
    if (id.startsWith("list:")) {
      const list = this.result?.lists.find((l) => l.id === Number(id.slice(5)));
      if (list) {
        game.audio.ui("play");
        game.stack.push(new LevelBrowserScreen(game, list.name, { ...listLevelsSource(list), list }));
      }
      return true;
    }
    return false;
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "rows") return false;
    this.scroll = scrolled(this.scroll, dy, this.result?.lists.length ?? 0, LIST_CELL_H, browserRect(this.game.view).h);
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    if (code === "ArrowLeft" || code === "ArrowRight") {
      this.goTo(this.page + (code === "ArrowLeft" ? -1 : 1));
      return true;
    }
    return false;
  }
}

/** A list's levels, fetched by id and shown in the list's order. */
export function listLevelsSource(list: Pick<OnlineList, "levels">): { kind: "query"; query: { type: number; str: string }; order: readonly number[] } {
  return { kind: "query", query: { type: LIST_TYPE.ids, str: list.levels.join(",") }, order: list.levels };
}
