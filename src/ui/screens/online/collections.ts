// Map packs and gauntlets: named sets of online levels, each opening as a
// level list of its own.
//
// [2209 LevelBrowserLayer in its map pack mode (type 9, CustomListView type
//  13, MapPackCell::loadFromMapPack); GauntletSelectLayer, whose islands are
//  not in this build's art, so its gauntlets are rows in the same table]

import type { Game } from "../../../game/game";
import { faceFrame, gauntlets, LIST_TYPE, mapPacks, OnlineError, type MapPack } from "../../../online/api";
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
  LEVEL_CELL_H,
  loadingCircle,
  MAP_PACK_CELL_H,
  NO_INTERNET,
  scrolled,
  tableBack,
  tableFront,
  tableMessage,
  viewButton,
} from "./common";
import { showInfo } from "./popups";

interface Entry {
  key: string;
  title: string;
  levels: number[];
  pack?: MapPack;
}

interface Page {
  entries: Entry[];
  total: number;
  perPage: number;
}

export type CollectionKind = "mapPacks" | "gauntlets";

/**
 * The gauntlets' names by id, as the game's GauntletNode prints them. Ids
 * past the end are shown by number. [2209 GauntletNode::nameForType]
 */
export const GAUNTLET_NAMES = [
  "", "Fire", "Ice", "Poison", "Shadow", "Lava", "Bonus", "Chaos", "Demon", "Time", "Crystal",
  "Magic", "Spike", "Monster", "Doom", "Death", "Forest", "Rune", "Force", "Spooky", "Dragon",
  "Water", "Haunted", "Acid", "Witch", "Power", "Potion", "Snake", "Toxic", "Halloween", "Treasure",
  "Ghost", "Spider", "Gem", "Inferno", "Portal", "Strange", "Fantasy", "Christmas", "Surprise", "Mystery",
  "Cursed", "Cyborg", "Castle", "Grave", "Temple", "World", "Galaxy", "Universe", "Discord", "Split",
  "NCS I", "NCS II", "Space", "Cosmos", "Random", "Chance", "Future", "Utopia", "Cinema", "Love",
  "Duality", "Paradox", "Unknown",
];

export function gauntletName(id: number): string {
  const name = GAUNTLET_NAMES[id];
  return name ? `${name} Gauntlet` : `Gauntlet ${id}`;
}

async function loadPage(kind: CollectionKind, page: number): Promise<Page> {
  if (kind === "mapPacks") {
    const got = await mapPacks(page);
    return {
      total: got.total,
      perPage: got.perPage,
      entries: got.packs.map((p) => ({ key: `pack:${p.id}`, title: p.name, levels: p.levels, pack: p })),
    };
  }
  const all = await gauntlets();
  return {
    total: all.length,
    perPage: all.length,
    entries: all.map((g) => ({ key: `gauntlet:${g.id}`, title: gauntletName(g.id), levels: g.levels })),
  };
}

const rgb = (c: [number, number, number]): Tint => ({ r: c[0], g: c[1], b: c[2] });

/** How many of a set's levels have been beaten. */
export function completedOf(levels: readonly number[], beaten: (id: number) => boolean): number {
  return levels.filter(beaten).length;
}

export class CollectionScreen implements Screen {
  readonly name = "collection";
  readonly opaque = true;
  private page = 0;
  private result: Page | null = null;
  private error: string | null = null;
  private loading = false;
  private scroll = 0;
  private ticket = 0;

  constructor(
    private readonly game: Game,
    private readonly kind: CollectionKind,
  ) {}

  enter(): void {
    this.load();
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private get rowH(): number {
    return this.kind === "mapPacks" ? MAP_PACK_CELL_H : LEVEL_CELL_H / 1.5;
  }

  private load(): void {
    const ticket = ++this.ticket;
    this.loading = true;
    this.error = null;
    this.result = null;
    this.scroll = 0;
    loadPage(this.kind, this.page).then(
      (page) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        this.result = page;
      },
      (e: unknown) => {
        if (ticket !== this.ticket) return;
        this.loading = false;
        if (this.kind === "gauntlets") this.error = "Something went wrong\nplease try again later";
        else this.error = e instanceof OnlineError && e.message !== OFFLINE ? e.message : NO_INTERNET;
      },
    );
  }

  private beaten = (id: number): boolean => this.game.save.onlineLevel(id).completions > 0;

  /**
   * One map pack: its face, its name in its colour, a bar of the levels beaten,
   * the stars and coins it pays, and View.
   * [2209 MapPackCell::loadFromMapPack: the face at (31, h/2) x1.1; the name
   *  at (w/2 - 16, h/2 + 30) fitted to 205, at most 0.9; the bar 0.6 x 0.8 at
   *  (w/2 - 14, h/2 - 2), its fill 0.985 x 0.83, "%i/%i" at 0.5; stars and
   *  coins at h/2 - 30, 40 either side of w/2 - 4, counts at 0.7, 17 and 19
   *  left; the check at bar + (86, 1); View 50 wide x1.5]
   */
  private packRow(entry: Entry, pack: MapPack, width: number, index: number): Widget[] {
    const art = this.art;
    const h = MAP_PACK_CELL_H;
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, width, h), frame: FRAMES.white, tint: listRowTint(index) }];
    out.push({ kind: "sprite", x: 31, y: h / 2, frame: faceFrame(pack.face), scale: 1.1 });
    const nameW = art.measure?.("bigFont", pack.name, { scale: 1 }).width ?? 0;
    const nameScale = Math.min(0.9, nameW > 205 ? 205 / nameW : 1);
    out.push(label(art, pack.name, width / 2 - 16, h / 2 + 30, { scale: nameScale, tint: rgb(pack.colour) }));

    const done = completedOf(pack.levels, this.beaten);
    const total = pack.levels.length;
    const barX = width / 2 - 14;
    const barY = h / 2 - 2;
    out.push({
      kind: "progress",
      x: barX,
      y: barY,
      frame: FRAMES.progressBar,
      value: total > 0 ? done / total : 0,
      fill: rgb(pack.barColour ?? pack.colour),
      scale: 0.6,
      scaleY: 0.8,
    });
    out.push(label(art, `${done}/${total}`, barX, barY, { scale: 0.5 }));
    if (total > 0 && done >= total) out.push({ kind: "sprite", x: barX + 86, y: barY + 1, frame: FRAMES.completed });

    const y = h / 2 - 30;
    const both = pack.stars > 0 && pack.coins > 0;
    const mid = width / 2 - 4;
    if (pack.stars > 0) {
      const x = both ? mid - 40 : mid;
      out.push({ kind: "sprite", x, y, frame: FRAMES.star });
      out.push(label(art, String(pack.stars), x - 17, y, { scale: 0.7, anchorX: 1 }));
    }
    if (pack.coins > 0) {
      const x = both ? mid + 40 : mid;
      out.push({ kind: "sprite", x, y, frame: FRAMES.coin });
      out.push(label(art, String(pack.coins), x - 19, y, { scale: 0.7, anchorX: 1 }));
    }
    out.push(...viewButton(art, `open:${entry.key}`, width, h, "View", { absolute: false, height: 50 }));
    return out;
  }

  /** A gauntlet: its name and how far into its five levels, and View. */
  private gauntletRow(entry: Entry, width: number, index: number): Widget[] {
    const art = this.art;
    const h = this.rowH;
    const out: Widget[] = [{ kind: "fill", rect: rect(0, 0, width, h), frame: FRAMES.white, tint: listRowTint(index) }];
    out.push(label(art, entry.title, 16, h / 2 + 8, { scale: art.fit?.("bigFont", entry.title, 220, 0.7) ?? 0.7, anchorX: 0 }));
    const done = completedOf(entry.levels, this.beaten);
    out.push(label(art, `${done}/${entry.levels.length}`, 16, h / 2 - 14, { scale: 0.4, anchorX: 0 }));
    if (entry.levels.length > 0 && done >= entry.levels.length) out.push({ kind: "sprite", x: 60, y: h / 2 - 14, frame: FRAMES.completed, scale: 0.6 });
    out.push(...viewButton(art, `open:${entry.key}`, width, h));
    return out;
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const out: Widget[] = [gradient(view, UI_COLOURS.menuBlue), ...corners(view, ["bottomLeft", "bottomRight"])];
    const box = browserRect(view);
    const entries = this.result?.entries ?? [];
    out.push(tableBack(view));
    if (entries.length > 0 && !this.loading) {
      const rows = entries.map((e, i) => (e.pack ? this.packRow(e, e.pack, CELL_W, i) : this.gauntletRow(e, CELL_W, i)));
      out.push({ kind: "list", id: "rows", rect: box, rowSize: this.rowH, rows, scroll: this.scroll });
    }
    out.push(...tableFront(art, view, this.kind === "mapPacks" ? "Map Packs" : "Gauntlets"));
    if (this.loading) out.push(...loadingCircle(view.width / 2, view.height / 2 - 5));
    else if (this.error) out.push(...tableMessage(art, view, this.error));
    else if (entries.length === 0) out.push(...tableMessage(art, view, "Nothing found"));
    const r = this.result;
    out.push(
      ...browserChrome(art, view, {
        paged: r && this.kind === "mapPacks" ? { offset: this.page * r.perPage, perPage: r.perPage, total: r.total, page: this.page + 1 } : null,
        busy: this.loading,
        // Map packs have no refresh button. [2209 LevelBrowserLayer::init: not for type 9]
        noRefresh: this.kind === "mapPacks",
      }),
    );
    return out;
  }

  private turn(delta: number): void {
    const result = this.result;
    if (this.loading || !result) return;
    const next = this.page + delta;
    if (next < 0 || next * result.perPage >= result.total) return;
    this.page = next;
    this.load();
  }

  onPress(id: string): boolean {
    switch (id) {
      case "back":
        this.game.audio.ui("back");
        this.game.stack.pop();
        return true;
      case "prev":
      case "next":
        this.turn(id === "prev" ? -1 : 1);
        return true;
      case "refresh":
        if (!this.loading) this.load();
        return true;
      case "goToPage":
        return true;
      case "info":
        if (this.kind === "mapPacks") {
          showInfo(this.game, "Map Packs", "<cg>Map Packs</c> are sets of rated levels of about the same difficulty. Beat them all for <cy>Stars</c> and <cl>Coins</c>.");
        } else {
          showInfo(this.game, "Gauntlets", "Each <cg>Gauntlet</c> is five levels with a theme. Beat all five for a reward.");
        }
        return true;
    }
    if (id.startsWith("open:")) {
      const entry = this.result?.entries.find((e) => `open:${e.key}` === id);
      if (entry && entry.levels.length > 0) {
        this.game.audio.ui("play");
        this.game.stack.push(
          new LevelBrowserScreen(this.game, entry.title, { kind: "query", query: { type: LIST_TYPE.ids, str: entry.levels.join(",") }, order: entry.levels }),
        );
      }
      return true;
    }
    return false;
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "rows") return false;
    this.scroll = scrolled(this.scroll, dy, this.result?.entries.length ?? 0, this.rowH, browserRect(this.game.view).h);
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
