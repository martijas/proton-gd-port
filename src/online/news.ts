// The game's news feed: the items the News popup on the main menu pages
// through, and the pictures in them.
//
// The game keeps the feed on its content CDN as two files: a version number,
// and the feed itself, base64 of gzip. It asks for the version first and only
// downloads the feed when the number is newer than the copy it has. This
// keeps the parsed copy for the session. The CDN sends no CORS headers, so
// both files and every picture come through the same tunnel the songs do; a
// copy set to reach RobTop directly cannot read them and says the news could
// not load, which is also what happens offline. Nothing here throws.
// [2209 MusicDownloadManager::tryUpdateNewsFeed, onTryUpdateNewsFeedCompleted,
//  downloadNewsFeed, onDownloadNewsFeedCompleted, parseNewsFeed,
//  downloadNewsImage, hasUnreadNews]

import { hostConfig } from "./hostConfig";
import { audioUrl } from "./robtop";

/** The game's custom content address. [2209 MusicDownloadManager::getCustomContentURL] */
export const NEWS_BASE = "https://geometrydashfiles.b-cdn.net";

/** The most blocks one item keeps. [2209 MusicDownloadManager::parseNewsFeed] */
export const NEWS_MAX_BLOCKS = 10;

/** An item whose key 5 is at least this is for a newer game and is skipped. [2209 parseNewsFeed: < 0x34] */
export const NEWS_MAX_VERSION = 52;

export type NewsBlock =
  | { kind: "text"; text: string }
  | { kind: "image"; file: string; w: number; h: number; youtube: boolean; link: string }
  | { kind: "link"; label: string; url: string };

export interface NewsItem {
  id: number;
  date: string;
  headline: string;
  blocks: NewsBlock[];
}

export interface NewsFeed {
  version: number;
  /** The newest item's id, which the unread badge compares with the save. */
  latestId: number;
  /** Newest first, as the file lists them. */
  items: NewsItem[];
}

/** The game's base64, which is the URL-safe alphabet; padding optional. [LevelTools::base64DecodeString] */
export function base64Text(value: string): string {
  try {
    const clean = value.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    const padded = clean + "=".repeat((4 - (clean.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function int(value: string | undefined): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

/** An image name the game accepts: letters, digits, `_`, `.` and `-`, and never `..`. */
export function safeImageName(name: string): boolean {
  return name.length > 0 && /^[A-Za-z0-9_.-]+$/.test(name) && !name.includes("..");
}

function parseBlock(raw: string): NewsBlock | null {
  const parts = raw.split(",");
  switch (parts[0]) {
    case "0":
      return { kind: "text", text: base64Text(parts[1] ?? "") };
    case "1": {
      const file = parts[1] ?? "";
      if (!safeImageName(file)) return null;
      return { kind: "image", file, w: int(parts[2]), h: int(parts[3]), youtube: parts[4] === "1", link: base64Text(parts[5] ?? "") };
    }
    case "2":
      return { kind: "link", label: base64Text(parts[1] ?? ""), url: base64Text(parts[2] ?? "") };
    default:
      return null;
  }
}

/**
 * The feed's text: `version,latestId`, then one item per `|`, each a list of
 * `key:value` pairs split on `;` — 1 the id, 2 the date, 3 the headline, 4
 * the blocks joined by `~`, 5 the oldest game it is not for.
 */
export function parseNewsFeed(text: string): NewsFeed | null {
  const parts = text.trim().split("|");
  const head = (parts[0] ?? "").split(",");
  if (head.length < 2 || !/^\d+$/.test(head[0].trim())) return null;
  const items: NewsItem[] = [];
  for (const part of parts.slice(1)) {
    const keys = new Map<string, string>();
    for (const pair of part.split(";")) {
      const at = pair.indexOf(":");
      if (at > 0) keys.set(pair.slice(0, at), pair.slice(at + 1));
    }
    const id = int(keys.get("1"));
    if (id <= 0) continue;
    if (int(keys.get("5")) >= NEWS_MAX_VERSION) continue;
    const blocks: NewsBlock[] = [];
    for (const raw of (keys.get("4") ?? "").split("~")) {
      if (blocks.length >= NEWS_MAX_BLOCKS) break;
      const block = raw ? parseBlock(raw) : null;
      if (block) blocks.push(block);
    }
    items.push({ id, date: base64Text(keys.get("2") ?? ""), headline: base64Text(keys.get("3") ?? ""), blocks });
  }
  return { version: int(head[0]), latestId: int(head[1]), items };
}

/** `news.dat`: URL-safe base64 of a gzip stream. */
export async function decodeNewsFile(raw: string): Promise<string> {
  const clean = raw.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  const bin = atob(clean + "=".repeat((4 - (clean.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(stream).text();
}

/** Where a file on the content CDN is read from: the tunnel, or nowhere when the copy reaches RobTop directly. */
export function newsUrl(path: string, mode = hostConfig().server.mode): string | null {
  // Straight from the CDN the browser refuses to read it (no CORS headers).
  if (mode === "direct") return null;
  return audioUrl(`${NEWS_BASE}/news/${path}`, false);
}

/** Why the feed is not there: it could not be read, or there was nothing newer. [2209 NewsPopup::musicActionFailed 9/11, 10] */
export type NewsFailure = "failed" | "none";

export type NewsImageState = { state: "loading" } | { state: "failed" } | { state: "ready"; image: ImageBitmap };

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/**
 * The feed for this session, and its pictures. One per game, as the game's
 * download manager is one.
 */
export class NewsManager {
  feed: NewsFeed | null = null;
  /** Set when the last try ended without a feed, and why. */
  failure: NewsFailure | null = null;
  private pending: Promise<void> | null = null;
  /** The game tries once a session unless the popup opens with nothing to show. [2209 +0x368] */
  private tried = false;
  private readonly images = new Map<string, NewsImageState>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly fetcher: Fetcher = (url, init) => fetch(url, init),
    private readonly url: (path: string) => string | null = (path) => newsUrl(path),
  ) {}

  get items(): readonly NewsItem[] {
    return this.feed?.items ?? [];
  }

  get latestId(): number {
    return this.feed?.latestId ?? 0;
  }

  /** Whether there is an item newer than the one the save last saw. [2209 MusicDownloadManager::hasUnreadNews] */
  hasUnread(readId: number): boolean {
    return this.latestId > readId;
  }

  /** Called whenever the feed or a picture changes. Returns the way to stop. */
  listen(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private changed(): void {
    for (const fn of [...this.listeners]) {
      try {
        fn();
      } catch {
        // A listener's problem is its own.
      }
    }
  }

  /**
   * Checks for a newer feed, once a session; `again` lets the popup try once
   * more when it opens with nothing to show. [2209 NewsPopup::init]
   */
  update(again = false): Promise<void> {
    if (this.pending) return this.pending;
    if (this.tried && !(again && this.items.length === 0)) return Promise.resolve();
    this.tried = true;
    this.pending = this.download().finally(() => {
      this.pending = null;
      this.changed();
    });
    return this.pending;
  }

  get loading(): boolean {
    return this.pending !== null;
  }

  private async download(): Promise<void> {
    const versionUrl = this.url("news_version.txt");
    const feedUrl = this.url("news.dat");
    if (!versionUrl || !feedUrl) {
      this.failure = "failed";
      return;
    }
    let version: number;
    try {
      const res = await this.fetcher(versionUrl, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      version = int(await res.text());
    } catch {
      this.failure = "failed";
      return;
    }
    if (version <= (this.feed?.version ?? 0)) {
      this.failure = this.items.length > 0 ? null : "none";
      return;
    }
    try {
      const res = await this.fetcher(feedUrl, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const feed = parseNewsFeed(await decodeNewsFile(await res.text()));
      if (!feed) throw new Error("unreadable");
      this.feed = feed;
      this.failure = null;
    } catch {
      this.failure = "failed";
    }
  }

  image(file: string): NewsImageState | undefined {
    return this.images.get(file);
  }

  /** Downloads a picture unless it is already here or on its way; a failed one is tried again. */
  loadImage(file: string): void {
    const now = this.images.get(file);
    if (now && now.state !== "failed") return;
    const url = safeImageName(file) ? this.url(file) : null;
    if (!url || typeof createImageBitmap !== "function") {
      this.images.set(file, { state: "failed" });
      this.changed();
      return;
    }
    this.images.set(file, { state: "loading" });
    void (async () => {
      try {
        const res = await this.fetcher(url);
        if (!res.ok) throw new Error(String(res.status));
        const image = await createImageBitmap(await res.blob());
        this.images.set(file, { state: "ready", image });
      } catch {
        this.images.set(file, { state: "failed" });
      }
      this.changed();
    })();
  }
}

/** The session's feed. */
export const news = new NewsManager();
