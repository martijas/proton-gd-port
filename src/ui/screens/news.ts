// The News popup the globe on the main menu opens.
//
// One item a page, newest first: its date in gold, a "new" tag on anything
// newer than what the player had seen when it opened, the headline, then the
// item's blocks — paragraphs, pictures (a YouTube one wears a play button)
// and links — in a dark box that scrolls. Arrows either side page through the
// items; a picture or a link asks before leaving for the browser.
// [2209 NewsPopup::init, rebuildPage, refreshFromManager, onBlockClicked,
//  onPrevPage, onNextPage, keyDown, musicActionFailed]

import type { Game } from "../../game/game";
import { news, type NewsBlock, type NewsItem, type NewsManager } from "../../online/news";
import { FRAMES } from "../art";
import { label, NO_ART, openLink, shade, spriteButton, type ArtLookup } from "../chrome";
import type { Tint } from "../draw";
import type { Screen } from "../screen";
import { rect, type Rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";
import { ConfirmScreen, richText, wrapRich, type RichTextOptions } from "./alert";

/** The panel, and the scrolling box inside it. [2209 NewsPopup::init] */
export const NEWS_PANEL = { w: 420, h: 280 };
export const NEWS_LIST = { w: 340, h: 232 };

/** The four corner pieces, from the panel's centre. [2209 NewsPopup::init] */
export const NEWS_CORNERS = [
  { x: -185, y: -116, flipX: false, flipY: false },
  { x: -185, y: 115, flipX: false, flipY: true },
  { x: 185, y: 115, flipX: true, flipY: true },
  { x: 185, y: -116, flipX: true, flipY: false },
] as const;

/** The link colour. [2209 NewsPopup::rebuildPage: 0xffc832] */
const LINK_TINT: Tint = { r: 255, g: 200, b: 50 };

/** What the box says while there is nothing to page through. [2209 NewsPopup::rebuildPage, musicActionFailed] */
export const NEWS_LOADING = "Loading news...";
export const NEWS_FAILED = "Could not load news.";
export const NEWS_NONE = "No news yet!";

/** A thing on a page that can be pressed, in the page's own coordinates (y down from its top). */
interface PageHit {
  block: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A page laid out: widgets with y measured down from the content's top (negative), and how tall it all is. */
export interface NewsPage {
  widgets: Widget[];
  hits: PageHit[];
  height: number;
  /** The pictures it shows, for downloading. */
  images: string[];
}

/** `:name:` emote tokens; the port has no emote art, so they are left out rather than shown as words. [2209 EmoteSprite::parseTokens] */
export function withoutEmotes(text: string): string {
  return text.replace(/ ?:[a-z0-9_]+:/gi, "").replace(/[ \t]+$/gm, "");
}

/**
 * A link's host as the alert names it: no scheme, no `www.`, up to the first
 * slash. Empty when there is none. [2209 NewsPopup::onBlockClicked]
 */
export function linkHost(url: string): string {
  let rest = url;
  const scheme = rest.indexOf("://");
  if (scheme >= 0) rest = rest.slice(scheme + 3);
  if (rest.startsWith("www.")) rest = rest.slice(4);
  const slash = rest.indexOf("/");
  if (slash >= 0) rest = rest.slice(0, slash);
  return rest;
}

/** What the alert for a pressed block asks. [2209 NewsPopup::onBlockClicked] */
export function linkPrompt(block: { youtube?: boolean }, url: string): { title: string; text: string } {
  if (block.youtube) return { title: "Open YouTube", text: "Watch this video on <cy>YouTube</c>?" };
  const host = linkHost(url);
  return { title: "Open Link", text: host ? `Open <cy>${host}</c> in your browser?` : "Open this link in your browser?" };
}

/**
 * One item's page, laid out as the game lays it: everything 20 in from the
 * left, the blocks stacked down from under the headline.
 * [2209 NewsPopup::rebuildPage]
 */
export function layoutNewsPage(art: ArtLookup, item: NewsItem, readId: number, images: Pick<NewsManager, "image">, viewH = NEWS_LIST.h): NewsPage {
  const W = NEWS_LIST.w;
  const out: Widget[] = [];
  const hits: PageHit[] = [];
  const pics: string[] = [];
  out.push(label(art, item.date, 20, -10, { font: "goldFont", scale: 0.45, anchorX: 0, anchorY: 1 }));
  if (item.id > readId) out.push({ kind: "sprite", x: W - 20, y: -20, frame: FRAMES.newMusicIcon });
  const headline = withoutEmotes(item.headline);
  const fit = art.fit?.("bigFont", headline, W - 70, 0.62) ?? 0.62;
  const headScale = Math.max(0.3, Math.min(0.62, fit));
  out.push(label(art, headline, 20, -32, { scale: headScale, anchorX: 0, anchorY: 1 }));
  const headH = art.measure?.("bigFont", headline, { scale: 1 }).height ?? 32;
  let y = -32 - (headH * headScale + 12);

  item.blocks.forEach((block, index) => {
    switch (block.kind) {
      case "text": {
        const opts: RichTextOptions = { font: "chatFont", scale: 0.75, maxWidth: W - 60, lineHeight: 20 * 0.75 };
        for (const line of withoutEmotes(block.text).split("\n")) {
          if (line.length === 0) {
            y -= 10;
            continue;
          }
          const lines = wrapRich(art, line, opts).length;
          out.push(...richText(art, line, 20, y, opts));
          y -= (lines * 20 + 20) * 0.75 + 4;
        }
        y -= 4;
        return;
      }
      case "link": {
        const text = block.label;
        const scale = Math.max(0.3, Math.min(0.75, art.fit?.("chatFont", text, W - 60, 0.75) ?? 0.75));
        const size = art.measure?.("chatFont", text, { scale }) ?? { width: 0, height: 20 * scale };
        out.push(label(art, text, 20, y, { font: "chatFont", scale, tint: LINK_TINT, anchorX: 0, anchorY: 1 }));
        // The press area is the label's box grown by a fifth about its middle.
        const gw = size.width * 1.2;
        const gh = size.height * 1.2;
        hits.push({ block: index, x: 20 + size.width / 2 - gw / 2, y: y - size.height / 2 + gh / 2, w: gw, h: gh });
        y -= size.height + 8;
        return;
      }
      case "image": {
        if (!(block.w > 0 && block.h > 0)) return;
        const iw = W - 50;
        const ih = (block.h / block.w) * iw;
        const cx = W / 2;
        const cy = y - ih / 2;
        const state = images.image(block.file);
        pics.push(block.file);
        if (state?.state === "ready") {
          out.push({ kind: "image", rect: rect(cx - iw / 2, cy - ih / 2, iw, ih), image: state.image });
          if (block.youtube) out.push({ kind: "sprite", x: cx, y: cy, frame: FRAMES.newsVideo, scale: 1.25 });
        } else {
          out.push({ kind: "panel", rect: rect(cx - iw / 2, cy - ih / 2, iw, ih), frame: FRAMES.offsetField, alpha: 90 / 255 });
          const caption = state?.state === "failed" ? "Tap to retry" : "Loading...";
          out.push(label(art, caption, cx, cy, { scale: 0.5, alpha: 150 / 255 }));
        }
        if (block.link || state?.state !== "ready") hits.push({ block: index, x: cx - iw / 2, y: y, w: iw, h: ih });
        y -= ih + 10;
        return;
      }
    }
  });
  return { widgets: out, hits, height: Math.max(6 - y, viewH), images: pics };
}

/** The game's News popup. */
export class NewsScreen implements Screen {
  readonly name = "news";
  readonly opaque = false;
  readonly ticksBelow = false;
  private page = 0;
  private scroll = 0;
  /** What the save had seen when this opened, which decides the "new" tags. [2209 NewsPopup::init: +0x2c4] */
  private readonly readIdAtOpen: number;
  private stop: (() => void) | null = null;

  constructor(
    private readonly game: Game,
    private readonly feed: NewsManager = news,
  ) {
    this.readIdAtOpen = game.save.get().newsReadId;
  }

  enter(): void {
    this.game.input.clear();
    this.stop = this.feed.listen(() => this.refresh());
    this.refresh();
    // Opening with nothing to show tries again, even after a failure. [2209 NewsPopup::init, rebuildPage]
    if (this.feed.items.length === 0) void this.feed.update(true);
  }

  exit(): void {
    this.stop?.();
    this.stop = null;
  }

  /** The feed is in: the newest id counts as read, and the page stays in range. [2209 NewsPopup::refreshFromManager] */
  private refresh(): void {
    if (this.feed.latestId > 0) this.game.save.markNewsRead(this.feed.latestId);
    if (this.page >= this.feed.items.length) this.setPage(0);
  }

  private setPage(page: number): void {
    const count = this.feed.items.length;
    this.page = Math.max(0, Math.min(Math.max(0, count - 1), page));
    this.scroll = 0;
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private listRect(view: UiViewport): Rect {
    return rect(view.width / 2 - NEWS_LIST.w / 2, view.height / 2 - NEWS_PANEL.h / 2 + 12, NEWS_LIST.w, NEWS_LIST.h);
  }

  private currentPage(): NewsPage | null {
    const item = this.feed.items[this.page];
    if (!item) return null;
    return layoutNewsPage(this.art, item, this.readIdAtOpen, this.feed);
  }

  /** Downloads the pictures on this page and the ones either side. [2209 NewsPopup::rebuildPage, prefetchPageImages] */
  private fetchImages(page: NewsPage): void {
    const want = [...page.images];
    for (const n of [this.page - 1, this.page + 1]) {
      for (const block of this.feed.items[n]?.blocks ?? []) if (block.kind === "image" && block.w > 0 && block.h > 0) want.push(block.file);
    }
    for (const file of want) if (!this.feed.image(file)) this.feed.loadImage(file);
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const list = this.listRect(view);
    const count = this.feed.items.length;
    const out: Widget[] = [
      shade(view, 150 / 255),
      { kind: "panel", rect: rect(cx - NEWS_PANEL.w / 2, cy - NEWS_PANEL.h / 2, NEWS_PANEL.w, NEWS_PANEL.h), frame: FRAMES.panel },
      label(art, "News", cx, cy + 140 - 17, { font: "goldFont", scale: 0.9 }),
      // The comment list's dark box. [2209 GJCommentListLayer::create(340, 232, …, opacity 0x32)]
      { kind: "panel", rect: list, frame: FRAMES.squareBlack, alpha: 50 / 255 },
    ];

    const page = this.currentPage();
    if (!page) {
      const text = this.feed.loading || this.feed.failure === null ? NEWS_LOADING : this.feed.failure === "none" ? NEWS_NONE : NEWS_FAILED;
      out.push(label(art, text, cx, list.y + list.h / 2, { scale: 0.55 }));
    } else {
      this.fetchImages(page);
      const maxScroll = Math.max(0, page.height - list.h);
      this.scroll = Math.max(0, Math.min(maxScroll, this.scroll));
      // One row as tall as the page; content y (down from the top) becomes the row's own y.
      const row = page.widgets.map((w) => lift(w, page.height));
      out.push({ kind: "list", id: "news:list", rect: list, rowSize: page.height, rows: [row], scroll: this.scroll });
      // The pressable blocks, cut to what shows through the box.
      const top = list.y + list.h + this.scroll;
      for (const hit of page.hits) {
        const y0 = Math.max(list.y, top + hit.y - hit.h);
        const y1 = Math.min(list.y + list.h, top + hit.y);
        if (y1 <= y0) continue;
        out.push({ kind: "button", id: `news:block:${hit.block}`, rect: rect(list.x + hit.x, y0, hit.w, y1 - y0), label: { text: "", scale: 0 }, tint: { r: 255, g: 255, b: 255, a: 0 } });
      }
      out.push(label(art, `${this.page + 1} of ${count}`, list.x + list.w, list.y + list.h + 5, { font: "goldFont", scale: 0.5, anchorX: 1, anchorY: 0 }));
    }

    // The corners, over the box. The art is the bottom-left one; the others
    // are it flipped. [2209 NewsPopup::init: z 8, i = 0..3]
    out.push(...NEWS_CORNERS.map((c): Widget => ({ kind: "sprite", x: cx + c.x, y: cy + c.y, frame: FRAMES.newsCorner, flipX: c.flipX, flipY: c.flipY })));

    out.push(...spriteButton(art, "news:close", cx - 210 + 6, cy + 140 - 6, FRAMES.close, { scale: 0.8, sizeMult: 1.2 }));
    if (this.page > 0) out.push(...spriteButton(art, "news:prev", Math.max(20, cx - 238), cy, FRAMES.arrowGreen, { sizeMult: 1.5 }));
    if (this.page < count - 1) out.push(...spriteButton(art, "news:next", Math.min(view.width - 20, cx + 238), cy, FRAMES.arrowGreen, { sizeMult: 1.5, flipX: true }));
    return out;
  }

  onPress(id: string): boolean {
    if (!id.startsWith("news:")) return false;
    if (id === "news:close") {
      this.game.stack.pop();
      return true;
    }
    if (id === "news:prev" || id === "news:next") {
      this.turn(id === "news:prev" ? -1 : 1);
      return true;
    }
    const block = /^news:block:(\d+)$/.exec(id);
    if (block) this.pressBlock(Number(block[1]));
    return true;
  }

  private turn(by: number): void {
    const next = this.page + by;
    if (next < 0 || next >= this.feed.items.length) return;
    this.setPage(next);
  }

  /** A picture not yet here is tried again; anything with a link asks first. [2209 NewsPopup::onBlockClicked] */
  private pressBlock(index: number): void {
    const block: NewsBlock | undefined = this.feed.items[this.page]?.blocks[index];
    if (!block) return;
    if (block.kind === "image" && this.feed.image(block.file)?.state !== "ready") {
      this.feed.loadImage(block.file);
      return;
    }
    const url = block.kind === "link" ? block.url : block.kind === "image" ? block.link : "";
    if (!url) return;
    const prompt = linkPrompt(block.kind === "image" ? block : {}, url);
    this.game.stack.push(new ConfirmScreen(this.game, { ...prompt, cancel: "Cancel", ok: "Open", onOk: () => openLink(url) }));
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "news:list") return false;
    this.scroll += dy;
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return true;
    if (code === "Escape") {
      this.game.stack.pop();
    } else if (code === "ArrowLeft") {
      this.turn(-1);
    } else if (code === "ArrowRight") {
      this.turn(1);
    }
    // Nothing under a popup sees a key.
    return true;
  }
}

/** A widget placed with y down from the content's top, moved into a row `height` tall. */
function lift(w: Widget, height: number): Widget {
  switch (w.kind) {
    case "panel":
    case "fill":
    case "image":
      return { ...w, rect: { ...w.rect, y: w.rect.y + height } };
    case "button":
    case "toggle":
    case "slider":
    case "list":
      return { ...w, rect: { ...w.rect, y: w.rect.y + height } };
    case "backdrop":
      return w;
    default:
      return { ...w, y: w.y + height };
  }
}
