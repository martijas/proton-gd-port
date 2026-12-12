// The main menu's 2.209 pieces: the News feed and popup, the two-button
// alert, the hint arrows and the news badge in the save, and the layout
// numbers taken from the game.

import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import {
  base64Text,
  decodeNewsFile,
  NewsManager,
  newsUrl,
  parseNewsFeed,
  safeImageName,
  NEWS_MAX_BLOCKS,
} from "../src/online/news";
import { setHostConfig, DEFAULT_HOST_CONFIG } from "../src/online/hostConfig";
import { layoutNewsPage, linkHost, linkPrompt, withoutEmotes, NEWS_CORNERS, NEWS_LIST } from "../src/ui/screens/news";
import { alertLayout, parseColourTags, stripColourTags, wrapRich, TAG_COLOURS } from "../src/ui/screens/alert";
import { LOADING_LAYOUT, MENU_HINT, MENU_LINKS, NEWS_BUTTON, newsBadgeOffset } from "../src/ui/screens/menu";
import { migrate, SaveStore } from "../src/save/store";
import { defaultSave } from "../src/save/schema";
import { achieved, describeAchievement, NEWS_ACHIEVEMENT, progressOf } from "../src/save/unlocks";
import type { ArtLookup } from "../src/ui/chrome";
import type { UiViewport } from "../src/ui/viewport";

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64url");

/** A feed in the game's own format: `version,latest|item|item`. */
function feedText(): string {
  const item = (id: number, extra = ""): string =>
    `1:${id};2:${b64(`Day ${id}`)};3:${b64(`Headline ${id}`)};4:0,${b64("Hello :party:\nsecond")}~1,news_${id}.jpg,800,454,1,${b64("https://www.youtube.com/watch?v=x")}~2,${b64("Click")},${b64("https://example.com/a/b")}${extra}`;
  return ["8,13", item(13), item(12, ";5:52"), "1:0;2:eA==", item(11)].join("|");
}

test("the feed parses the way the game reads it, newest first", () => {
  const feed = parseNewsFeed(feedText());
  assert.ok(feed);
  assert.equal(feed.version, 8);
  assert.equal(feed.latestId, 13);
  // Item 12 is for a newer game (key 5 >= 52) and item 0 has no id.
  assert.deepEqual(
    feed.items.map((i) => i.id),
    [13, 11],
  );
  const first = feed.items[0];
  assert.equal(first.date, "Day 13");
  assert.equal(first.headline, "Headline 13");
  assert.deepEqual(first.blocks[0], { kind: "text", text: "Hello :party:\nsecond" });
  assert.deepEqual(first.blocks[1], { kind: "image", file: "news_13.jpg", w: 800, h: 454, youtube: true, link: "https://www.youtube.com/watch?v=x" });
  assert.deepEqual(first.blocks[2], { kind: "link", label: "Click", url: "https://example.com/a/b" });
});

test("an item keeps at most ten blocks, and unsafe image names are dropped", () => {
  const many = Array.from({ length: 14 }, () => `0,${b64("x")}`).join("~");
  const feed = parseNewsFeed(`1,1|1:1;4:${many}~1,../evil.jpg,10,10,0`);
  assert.equal(feed?.items[0].blocks.length, NEWS_MAX_BLOCKS);
  assert.equal(safeImageName("news_1_a.jpg"), true);
  assert.equal(safeImageName("../x.jpg"), false);
  assert.equal(safeImageName("a/b.jpg"), false);
  assert.equal(safeImageName("a..b"), false);
  assert.equal(parseNewsFeed("garbage"), null);
});

test("base64 is the URL-safe kind and a bad one is empty, not a throw", () => {
  assert.equal(base64Text(b64("watch?v=_B8-o")), "watch?v=_B8-o");
  assert.equal(base64Text("aHR0cHM6Ly93d3cueW91dHViZS5jb20vd2F0Y2g_dj1fQjgtbzZoVTU3WQ=="), "https://www.youtube.com/watch?v=_B8-o6hU57Y");
  assert.equal(base64Text("%%%"), "");
});

test("news.dat is base64 of gzip", async () => {
  const raw = gzipSync(Buffer.from(feedText())).toString("base64url");
  assert.equal(await decodeNewsFile(raw), feedText());
});

test("the feed goes through the tunnel, and a direct copy cannot read it", () => {
  setHostConfig(DEFAULT_HOST_CONFIG);
  assert.equal(newsUrl("news.dat", "direct"), null);
  const url = newsUrl("news_version.txt", "autodetect");
  assert.ok(url?.includes("/audio?url="));
  assert.ok(decodeURIComponent(url!).endsWith("https://geometrydashfiles.b-cdn.net/news/news_version.txt"));
});

function fakeFetch(files: Record<string, string | null>): (url: string) => Promise<Response> {
  return async (url: string) => {
    const body = files[url];
    if (body === undefined) throw new Error("offline");
    return body === null ? new Response("", { status: 404 }) : new Response(body);
  };
}

test("the manager downloads a newer feed once and marks unread news", async () => {
  const dat = gzipSync(Buffer.from(feedText())).toString("base64url");
  let calls = 0;
  const fetch = fakeFetch({ "v/news_version.txt": "8", "v/news.dat": dat });
  const m = new NewsManager(
    (url) => {
      calls++;
      return fetch(url);
    },
    (p) => `v/${p}`,
  );
  let heard = 0;
  m.listen(() => heard++);
  await m.update();
  assert.equal(m.items.length, 2);
  assert.equal(m.failure, null);
  assert.equal(heard, 1);
  assert.equal(m.hasUnread(0), true);
  assert.equal(m.hasUnread(13), false);
  // Once a session: a second update asks nothing.
  await m.update();
  assert.equal(calls, 2);
});

test("offline, or nothing newer, the manager fails quietly with the game's reason", async () => {
  const offline = new NewsManager(fakeFetch({}), (p) => `v/${p}`);
  await offline.update();
  assert.equal(offline.failure, "failed");
  assert.equal(offline.hasUnread(0), false);
  // The popup opening with nothing to show tries again.
  await offline.update(true);
  assert.equal(offline.failure, "failed");

  const direct = new NewsManager(fakeFetch({}), () => null);
  await direct.update();
  assert.equal(direct.failure, "failed");

  const stale = new NewsManager(fakeFetch({ "v/news_version.txt": "0" }), (p) => `v/${p}`);
  await stale.update();
  assert.equal(stale.failure, "none");

  const broken = new NewsManager(fakeFetch({ "v/news_version.txt": "3", "v/news.dat": null }), (p) => `v/${p}`);
  await broken.update();
  assert.equal(broken.failure, "failed");
});

test("a link's alert names its host, or YouTube", () => {
  assert.equal(linkHost("https://www.robtopgames.com/blog/post"), "robtopgames.com");
  assert.equal(linkHost("http://example.org"), "example.org");
  assert.equal(linkHost(""), "");
  assert.deepEqual(linkPrompt({ youtube: true }, "https://youtu.be/x"), { title: "Open YouTube", text: "Watch this video on <cy>YouTube</c>?" });
  assert.deepEqual(linkPrompt({}, "https://www.geometrydash.com/x"), { title: "Open Link", text: "Open <cy>geometrydash.com</c> in your browser?" });
  assert.deepEqual(linkPrompt({}, "/"), { title: "Open Link", text: "Open this link in your browser?" });
});

test("emote tokens are left out of the text", () => {
  assert.equal(withoutEmotes("The Grave Gauntlet is out! :skull:"), "The Grave Gauntlet is out!");
  assert.equal(withoutEmotes("12:30 is fine"), "12:30 is fine");
});

/** Every character 10 wide and 20 tall at scale 1, so the numbers are easy to check. */
const BOX_ART: ArtLookup = {
  quad: () => null,
  measure: (_f, text, opts) => {
    const scale = opts?.scale ?? 1;
    const lines = text.split("\n");
    return { width: Math.max(...lines.map((l) => l.length)) * 10 * scale, height: 20 * scale * lines.length };
  },
  fit: (_f, text, maxWidth, max = 1) => Math.min(max, maxWidth / Math.max(1, text.length * 10)),
};

test("a news page is laid out as the game lays it", () => {
  const item = {
    id: 5,
    date: "May 1",
    headline: "Hi",
    blocks: [{ kind: "image" as const, file: "a.jpg", w: 800, h: 400, youtube: false, link: "" }],
  };
  const page = layoutNewsPage(BOX_ART, item, 4, { image: () => undefined });
  // The headline at (20, -32) at 0.62, then 12 under it: -32 - (20 * 0.62 + 12).
  const top = -32 - (20 * 0.62 + 12);
  // The picture is 290 wide and keeps its shape; it is pressable until it has loaded.
  assert.deepEqual(page.hits, [{ block: 0, x: 25, y: top, w: 290, h: 145 }]);
  assert.equal(page.height, Math.max(6 - (top - 145 - 10), NEWS_LIST.h));
  assert.deepEqual(page.images, ["a.jpg"]);
  // Newer than what had been read: the "new" tag at (W - 20, -20).
  assert.ok(page.widgets.some((w) => w.kind === "sprite" && w.frame === "newMusicIcon_001.png" && w.x === 320 && w.y === -20));
  const seen = layoutNewsPage(BOX_ART, item, 5, { image: () => undefined });
  assert.ok(!seen.widgets.some((w) => w.kind === "sprite" && w.frame === "newMusicIcon_001.png"));
});

test("a paragraph takes its lines at 15 apart, plus 15 and 4, and an empty line 10", () => {
  const item = { id: 1, date: "", headline: "", blocks: [{ kind: "text" as const, text: "a\n\nb" }] };
  const page = layoutNewsPage(BOX_ART, item, 1, { image: () => undefined });
  const top = -32 - 12;
  // One line each: (20 + 20) * 0.75 + 4 = 34; the empty line 10; the block 4.
  assert.equal(page.height, Math.max(6 - (top - 34 - 10 - 34 - 4), NEWS_LIST.h));
});

test("colour tags take the game's colours and come out of the text", () => {
  const chars = parseColourTags("Open <cy>site</c>?");
  assert.equal(stripColourTags("Open <cy>site</c>?"), "Open site?");
  assert.deepEqual(chars[5].tint, TAG_COLOURS.y);
  assert.equal(chars[9].tint, null);
  assert.deepEqual(TAG_COLOURS.j, { r: 50, g: 200, b: 255 });
});

test("wrapping counts each advance rounded down, against the width before scaling", () => {
  const art: ArtLookup = { quad: () => null, measure: (_f, t, o) => ({ width: t.length * 9.75 * (o?.scale ?? 1), height: 20 }) };
  // 27 characters: 263.25 drawn, but 9 each rounded down is 243, inside 264.
  const one = wrapRich(art, "abcdefghijklm nopqrstuvwxyz", { maxWidth: 264, lineHeight: 20 });
  assert.equal(one.length, 1);
  const two = wrapRich(art, "abcdefghijklm nopqrstuvwxyz", { maxWidth: 200, lineHeight: 20 });
  assert.equal(two.length, 2);
  // At 0.75 the same 200 on screen is 266 before scaling.
  assert.equal(wrapRich(art, "abcdefghijklm nopqrstuvwxyz", { maxWidth: 200, scale: 0.75, lineHeight: 15 }).length, 1);
});

test("an alert is at least 140 tall, buttons 30 off its bottom and at most 15 apart", () => {
  const view = { width: 675.6, height: 320 } as UiViewport;
  const at = alertLayout(view, 300, 1, [105, 81]);
  assert.equal(at.panel.h, 140);
  assert.equal(at.panel.y, 90);
  assert.equal(at.buttonY, 120);
  assert.equal(at.titleTop, 215);
  assert.equal(at.textMid, 165);
  assert.ok(Math.abs(at.buttonXs[1] - 81 / 2 - (at.buttonXs[0] + 105 / 2) - 15) < 1e-9);
  assert.equal(alertLayout(view, 300, 3, [90]).panel.h, 180);
});

test("the menu's 2.209 numbers", () => {
  assert.equal(NEWS_BUTTON.scale, 0.85);
  const badge = newsBadgeOffset();
  assert.ok(Math.abs(badge.x - ((81.5 - 8) * 0.8 - 40.75) * 0.85) < 1e-9);
  assert.ok(Math.abs(badge.y - (70 - 7 - 35) * 0.85) < 1e-9);
  assert.ok(Math.abs(badge.scale - 0.68) < 1e-9);
  assert.deepEqual(MENU_HINT, { dx: 50, dy: -50 });
  assert.equal(LOADING_LAYOUT.barDy, -60);
  assert.equal(LOADING_LAYOUT.tipDy, -100);
  assert.equal(MENU_LINKS.robtop, "https://www.geometrydash.com");
  assert.equal(MENU_LINKS.discord, "https://discord.com/invite/geometrydash");
  assert.equal(MENU_LINKS.twitch, "https://www.twitch.tv/directory/category/geometry-dash");
  assert.ok(!("moreGames" in MENU_LINKS));
});

function memory(): { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

test("a new save shows the hints and has read no news; an old one has used the kit", () => {
  const fresh = defaultSave();
  assert.deepEqual(fresh.menuOpened, { garage: false, creator: false });
  assert.equal(fresh.newsReadId, 0);
  const old = migrate({ version: 2, levels: {} });
  assert.deepEqual(old.menuOpened, { garage: true, creator: true });
  assert.equal(old.newsReadId, 0);
  const kept = migrate({ ...fresh, menuOpened: { garage: true, creator: false }, newsReadId: 9 });
  assert.deepEqual(kept.menuOpened, { garage: true, creator: false });
  assert.equal(kept.newsReadId, 9);
  assert.equal(migrate({ ...fresh, newsReadId: -4 }).newsReadId, 0);
});

test("opening the kit, the creator and the news is remembered", () => {
  const store = new SaveStore(memory());
  store.markMenuOpened("garage");
  assert.deepEqual(store.get().menuOpened, { garage: true, creator: false });
  store.markNewsRead(13);
  store.markNewsRead(7);
  assert.equal(store.get().newsReadId, 13);
  store.recordEarned(NEWS_ACHIEVEMENT);
  store.recordEarned(NEWS_ACHIEVEMENT);
  assert.deepEqual(store.get().totals.earned, [NEWS_ACHIEVEMENT]);
  store.flush();
  const p = progressOf(store.get(), () => 0, () => false);
  assert.equal(achieved(NEWS_ACHIEVEMENT, { stat: null, threshold: null, reward: null } as never, p), true);
  assert.equal(describeAchievement(NEWS_ACHIEVEMENT, { stat: null, threshold: null } as never, () => ""), "Open the News on the main menu");
});

test("the popup's corners: the art is the bottom-left one, the rest flipped to their corner", () => {
  // [2209 NewsPopup::init: i 0 (-185,-116); 1 (-185,115) flipY; 2 (185,115) both; 3 (185,-116) flipX]
  for (const c of NEWS_CORNERS) {
    assert.equal(c.flipX, c.x > 0);
    assert.equal(c.flipY, c.y > 0);
    assert.equal(Math.abs(c.x), 185);
    assert.equal(c.y, c.y > 0 ? 115 : -116);
  }
  assert.equal(NEWS_CORNERS.length, 4);
});
