// A page of online levels: search results, Featured, Hyped, a map pack, a
// gauntlet, or the saved and favourite levels. One screen for all of them, as
// the game's LevelBrowserLayer is one layer for every list it shows: the green
// table with the list in it, the page arrows either side, the count and the
// page button top right, info bottom left and refresh bottom right.
//
// [2209 LevelBrowserLayer::init, setupLevelBrowser, getSearchTitle, onInfo,
//  loadPage, setupPageInfo, onGoToPage, onGoToLastPage, onDeleteAll,
//  onRemoveAllFavorites, onSearch, onClearSearch, onFavorites, onSaved]

import type { Game } from "../../../game/game";
import { LIST_TYPE, OnlineError, searchLevels, type LevelQuery, type OnlineLevel } from "../../../online/api";
import { OFFLINE } from "../../../online/robtop";
import { FRAMES } from "../../art";
import { corners, gradient, NO_ART, sizeOf, spriteButton, type ArtLookup } from "../../chrome";
import { UI_COLOURS } from "../../render";
import type { Screen } from "../../screen";
import type { UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { ConfirmScreen } from "../alert";
import {
  browserChrome,
  browserRect,
  CELL_W,
  LEVEL_CELL_H,
  levelRow,
  loadingCircle,
  NO_INTERNET,
  scrolled,
  songLine,
  tableBack,
  tableFront,
  tableLabel,
  tableMessage,
  type PageState,
} from "./common";
import { OnlineLevelScreen } from "./info";
import { showInfo, TextEntryPopup } from "./popups";

interface Page {
  levels: OnlineLevel[];
  total: number;
  perPage: number;
}

/** Where a browser's levels come from. */
export type LevelSource =
  | { kind: "query"; query: LevelQuery; /** For a list of ids, the order to show them in. */ order?: readonly number[] }
  | { kind: "saved" }
  | { kind: "favourites" };

/** The saved list's page size. [2209 LevelBrowserLayer::loadPage: 10 a page] */
export const SAVED_PER_PAGE = 10;

/**
 * The label sprite a list shows over its table in place of a title, by search
 * type. [2209 LevelBrowserLayer::init: featuredLabel for 6 and 17,
 *  weeklyLevelsLabel for 28, bonusLevelsLabel for 29]
 */
export function labelFor(type: number): string | null {
  if (type === LIST_TYPE.featured || type === 17) return "featuredLabel_001.png";
  if (type === 28) return "weeklyLevelsLabel_001.png";
  if (type === 29) return FRAMES.bonusLevelsLabel;
  return null;
}

/**
 * The table's title for a source. Every level search is "Online Levels"; a
 * list under a label sprite has none. [2209 LevelBrowserLayer::getSearchTitle]
 */
export function titleFor(source: LevelSource, given: string): string {
  if (source.kind === "saved") return "Saved Levels";
  if (source.kind === "favourites") return "Favorite Levels";
  const t = source.query.type;
  if (labelFor(t) || t === LIST_TYPE.hallOfFame || (t >= 21 && t <= 23) || t === 25 || t === 26) return " ";
  if (t === LIST_TYPE.hyped) return "Hyped";
  // By user, a map pack's levels and a gauntlet's are named by whoever opens them.
  if (t === LIST_TYPE.byUser || t === LIST_TYPE.ids) return given;
  return "Online Levels";
}

/** The info alert's title and text for a list. The port's own words. [2209 LevelBrowserLayer::onInfo] */
export function infoFor(source: LevelSource): { title: string; text: string } {
  const t = source.kind === "query" ? source.query.type : -1;
  const credit =
    "\nUsernames are <cy>gold</c> for registered users and <cg>green</c> for the rest. A song is <cl>blue</c> if it is official and <cp>pink</c> if it is custom.";
  switch (t) {
    case LIST_TYPE.trending:
      return { title: "Trending", text: "Popular <co>new</c> levels from the last few days." + credit };
    case LIST_TYPE.featured:
      return {
        title: "Featured",
        text: "Levels RobTop has <cy>rated</c> and <cy>featured</c>. The ring round a face shows how much he likes it, from <cy>Featured</c> to <co>Epic</c>, <cp>Legendary</c> and <cj>Mythic</c>.",
      };
    case LIST_TYPE.hyped:
      return { title: "Hyped", text: "Levels <cy>Rating Advisors</c> have sent stay here for about a week. The order <co>changes every hour</c>." };
    case 28:
      return { title: "Weekly Levels", text: "New <cg>levels</c> every <cy>week</c>." };
    case 29:
      return { title: "Bonus Levels", text: "New <cg>levels</c> from time to time." };
    default:
      return {
        title: "Levels",
        text: "A <co>level</c> gives <cy>Stars</c> once RobTop rates it. Until then, its face is what players voted for." + credit,
      };
  }
}

export class LevelBrowserScreen implements Screen {
  readonly name = "levelBrowser";
  readonly opaque = true;
  private page = 0;
  private result: Page | null = null;
  private error: string | null = null;
  private loading = false;
  private scroll = 0;
  /** Bumped on every load, so a slow reply for a page already left is dropped. */
  private ticket = 0;
  /** The saved list's search, or "" for none. */
  private find = "";
  private source: LevelSource;

  constructor(
    private readonly game: Game,
    private readonly title: string,
    source: LevelSource,
  ) {
    this.source = source;
  }

  enter(): void {
    this.load();
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private get local(): boolean {
    return this.source.kind !== "query";
  }

  private load(): void {
    this.scroll = 0;
    this.error = null;
    if (this.source.kind !== "query") return;
    const source = this.source;
    const ticket = ++this.ticket;
    this.loading = true;
    this.result = null;
    searchLevels(source.query, this.page).then(
      (page) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        const order = source.order;
        const levels = order ? [...page.levels].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)) : page.levels;
        this.result = { levels, total: page.total, perPage: page.perPage };
      },
      (e: unknown) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        this.error = e instanceof OnlineError && e.message !== OFFLINE ? e.message : NO_INTERNET;
      },
    );
  }

  /** The saved levels this list shows: all, or the favourites, narrowed by the search. */
  private localLevels(): OnlineLevel[] {
    const save = this.game.save.get();
    let all = save.savedLevels;
    if (this.source.kind === "favourites") {
      const fav = new Set(save.onlineExtras?.favourites ?? []);
      all = all.filter((l) => fav.has(l.id));
    }
    const q = this.find.toLowerCase();
    if (q) all = all.filter((l) => l.name.toLowerCase().includes(q) || String(l.id) === q);
    return all;
  }

  /** The saved list is read fresh every frame, so a level taken off it in its page is gone on the way back. */
  private current(): Page | null {
    if (this.source.kind === "query") return this.result;
    const all = this.localLevels();
    const pages = Math.max(1, Math.ceil(all.length / SAVED_PER_PAGE));
    if (this.page >= pages) this.page = pages - 1;
    return { levels: all.slice(this.page * SAVED_PER_PAGE, (this.page + 1) * SAVED_PER_PAGE), total: all.length, perPage: SAVED_PER_PAGE };
  }

  private emptyText(): string {
    if (this.source.kind === "saved") return "You have not <cg>downloaded</c> any <cl>levels</c> yet!";
    if (this.source.kind === "favourites") return "Levels marked as <cg>Favorite</c> will show up here!";
    return "Nothing found";
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const page = this.current();
    const levels = page?.levels ?? [];
    const out: Widget[] = [gradient(view, UI_COLOURS.menuBlue), ...corners(view, ["bottomLeft", "bottomRight"])];
    const box = browserRect(view);
    out.push(tableBack(view));
    if (levels.length > 0 && !this.loading) {
      const rows = levels.map((level, i) =>
        levelRow(art, level, CELL_W, i, this.game.save.onlineLevel(level.id), songLine(level, (n) => this.game.strings.song(n)?.title)),
      );
      out.push({ kind: "list", id: "rows", rect: box, rowSize: LEVEL_CELL_H, rows, scroll: this.scroll });
    }
    const type = this.source.kind === "query" ? this.source.query.type : -1;
    // A search in a local list shows in the title. [2209 LevelBrowserLayer::getSearchTitle: "%s (%s)"]
    const title = titleFor(this.source, this.title);
    out.push(...tableFront(art, view, this.local && this.find ? `${title} (${this.find})` : title));
    const sprite = labelFor(type);
    if (sprite) out.push(tableLabel(view, sprite));

    if (this.loading) out.push(...loadingCircle(view.width / 2, view.height / 2 - 5));
    else if (this.error) out.push(...tableMessage(art, view, this.error));
    else if (levels.length === 0) out.push(...tableMessage(art, view, this.local && this.find ? "Nothing found" : this.emptyText()));

    const perPage = page?.perPage ?? 10;
    const paged: PageState | null = page && !this.loading ? { offset: this.page * perPage, perPage, total: page.total, page: this.page + 1 } : null;
    out.push(
      ...browserChrome(art, view, {
        paged,
        busy: this.loading,
        noRefresh: this.local || type === LIST_TYPE.ids || type === 14,
      }),
    );
    if (this.local) out.push(...this.savedButtons(view, page));
    return out;
  }

  /**
   * The saved list's own buttons: delete all and the heart bottom right and
   * left, find and clear on the left, the last-page arrows under the page
   * button. [2209 LevelBrowserLayer::init, types 99 and 100]
   */
  private savedButtons(view: UiViewport, page: Page | null): Widget[] {
    const art = this.art;
    const w = view.width;
    const h = view.height;
    const out: Widget[] = [];
    const dw = sizeOf(art, "GJ_deleteBtn_001.png").w || 40;
    const d = dw / 2 + 4;
    out.push(...spriteButton(art, "deleteAll", w - d, d, "GJ_deleteBtn_001.png"));
    const fav = this.source.kind === "favourites";
    out.push(...spriteButton(art, "heart", d, d + 50, fav ? "gj_heartOff_001.png" : "gj_heartOn_001.png", { sizeMult: 1.1 }));
    out.push(...spriteButton(art, "find", 24, h / 2 + 122 - 30, FRAMES.find, { sizeMult: 1.2 }));
    if (this.find) out.push(...spriteButton(art, "clearFind", 24, h / 2 + 122 - 65, "gj_findBtnOff_001.png", { sizeMult: 1.2 }));
    if (page && (this.page + 1) * page.perPage < page.total) {
      const x = w - 23 - 2;
      const y = h / 2 + 122 - 65;
      out.push(...spriteButton(art, "lastPage", x, y, FRAMES.arrowGreenRight, { scale: 0.4, sizeMult: 1.2, flipX: true }));
      out.push({ kind: "sprite", x: x + 15 * 0.4, y, frame: FRAMES.arrowGreenRight, scale: 0.4, flipX: true, pressedBy: "lastPage" });
    }
    return out;
  }

  private turn(delta: number): void {
    const page = this.current();
    if (this.loading || !page) return;
    this.goTo(this.page + delta);
  }

  private goTo(n: number): void {
    const page = this.current();
    if (!page) return;
    const last = Math.max(0, Math.ceil(page.total / page.perPage) - 1);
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
      case "next":
        this.turn(id === "prev" ? -1 : 1);
        return true;
      case "refresh":
        if (!this.loading) this.load();
        return true;
      case "info": {
        const info = infoFor(this.source);
        showInfo(game, info.title, info.text);
        return true;
      }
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
      case "lastPage":
        this.goTo(Number.MAX_SAFE_INTEGER);
        return true;
      case "find":
        game.stack.push(
          new TextEntryPopup(game, {
            title: "Find Level",
            value: this.find,
            button: "Search",
            onOk: (v) => {
              this.find = v;
              this.page = 0;
              this.scroll = 0;
            },
          }),
        );
        return true;
      case "clearFind":
        this.find = "";
        this.page = 0;
        this.scroll = 0;
        return true;
      case "heart":
        this.source = this.source.kind === "favourites" ? { kind: "saved" } : { kind: "favourites" };
        this.page = 0;
        this.scroll = 0;
        return true;
      case "deleteAll":
        this.confirmDeleteAll();
        return true;
    }
    if (id.startsWith("view:")) {
      const level = this.current()?.levels.find((l) => l.id === Number(id.slice(5)));
      if (level) {
        game.audio.ui("play");
        game.stack.push(new OnlineLevelScreen(game, { level }));
      }
      return true;
    }
    return false;
  }

  /**
   * Delete all takes every saved level the list shows off it but the
   * favourites; on the favourites list it unmarks them instead. Either way
   * progress stays. [2209 LevelBrowserLayer::onDeleteAll, onRemoveAllFavorites]
   */
  private confirmDeleteAll(): void {
    const game = this.game;
    const shown = this.localLevels();
    if (this.source.kind === "favourites") {
      game.stack.push(
        new ConfirmScreen(game, {
          title: "Remove Favorites",
          text: "Remove these levels from your favorites?\n<cy>They stay in your saved levels.</c>",
          cancel: "Cancel",
          ok: "Remove",
          onOk: () => shown.forEach((l) => game.save.setFavourite(l.id, false)),
        }),
      );
      return;
    }
    game.stack.push(
      new ConfirmScreen(game, {
        title: "Delete All",
        text: "Delete these saved levels?\n<cl>Favorites are kept.</c>\n<cy>Your progress is kept.</c>",
        cancel: "Cancel",
        ok: "Delete",
        onOk: () => {
          for (const l of shown) if (!game.save.isFavourite(l.id)) game.save.forgetOnlineLevel(l.id);
        },
      }),
    );
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "rows") return false;
    const rows = this.current()?.levels.length ?? 0;
    this.scroll = scrolled(this.scroll, dy, rows, LEVEL_CELL_H, browserRect(this.game.view).h);
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return false;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    if (code === "ArrowLeft" || code === "ArrowRight") {
      this.turn(code === "ArrowLeft" ? -1 : 1);
      return true;
    }
    return false;
  }
}
