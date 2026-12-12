// The online screens' logic: the search filters and how they reach the
// server, the saved filters and favourites, the list and comment replies, and
// the layout numbers that come from 2.209.

import { test } from "node:test";
import assert from "node:assert/strict";
import { parseComments, parseLists, searchParams } from "../src/online/robtop";
import { defaultSave, defaultSearchFilters, SAVE_KEY } from "../src/save/schema";
import { mergeOnlineExtras, migrate, SaveStore, type KeyValueStore } from "../src/save/store";
import { anyFilter, listQueryFor, moreTogglePos, MORE_TOGGLES, queryFor, QUICK, toggleFace } from "../src/ui/screens/online/search";
import { coinTint, countText, coinOffsets, viewButton, LEVEL_CELL_H, LIST_CELL_H, MAP_PACK_CELL_H, CELL_W } from "../src/ui/screens/online/common";
import { labelFor, titleFor } from "../src/ui/screens/online/browser";
import { gauntletName } from "../src/ui/screens/online/collections";
import { specialTag, statRows } from "../src/ui/screens/online/info";
import { listFaceFrame, listLevelsSource } from "../src/ui/screens/online/lists";

class Memory implements KeyValueStore {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test("a level search sends the advanced filters the way the game does", () => {
  const p = searchParams(
    { type: 0, str: "", page: 2, noStar: true, star: true, uncompleted: true, completedLevels: [5, 7, -1], epic: true, song: 12, customSong: true, twoPlayer: true },
    "abc",
  );
  assert.equal(p.noStar, 1);
  assert.equal(p.star, undefined, "no star wins over star");
  assert.equal(p.uncompleted, 1);
  assert.equal(p.completedLevels, "(5,7)");
  assert.equal(p.epic, 1);
  assert.equal(p.twoPlayer, 1);
  assert.equal(p.song, 12);
  assert.equal(p.customSong, 1);
  assert.equal(p.page, 2);
  // Uncompleted with nothing completed sends nothing, rather than an empty list.
  assert.equal(searchParams({ type: 0, str: "", page: 0, uncompleted: true, completedLevels: [] }, "").uncompleted, undefined);
});

test("the saved filters become a query", () => {
  const f = { ...defaultSearchFilters(), faces: [6, 3], demon: 4, lengths: [4, 0], star: true, completed: true, songFilter: true, officialSong: 2 };
  const q = queryFor(f, [11, 12]);
  assert.equal(q.diff, "3,-2");
  assert.equal(q.demonFilter, 4);
  assert.equal(q.len, "0,4");
  assert.equal(q.onlyCompleted, true);
  assert.deepEqual(q.completedLevels, [11, 12]);
  assert.equal(q.song, 3, "official songs are sent from 1");
  assert.equal(q.customSong, undefined);
  const custom = queryFor({ ...f, customSong: true, customSongId: 1234 }, []);
  assert.equal(custom.song, 1234);
  assert.equal(custom.customSong, true);
  assert.equal(listQueryFor(f).diff, "3,-2");
});

test("unrated, demon and auto stand alone; the plain faces go together", () => {
  assert.deepEqual(toggleFace([1, 2], 3), [1, 2, 3]);
  assert.deepEqual(toggleFace([1, 2], 6), [6]);
  assert.deepEqual(toggleFace([6], 1), [1]);
  assert.deepEqual(toggleFace([1, 2], 2), [1]);
});

test("Hyped is the third quick search, and Advanced Options lays out its boxes as the game does", () => {
  assert.equal(QUICK[2].text, "Hyped");
  assert.equal(QUICK[2].type, 31);
  assert.equal(MORE_TOGGLES.length, 11);
  assert.deepEqual(moreTogglePos(0), { dx: -170, dy: 90 });
  assert.deepEqual(moreTogglePos(5), { dx: 90, dy: 50 });
  assert.deepEqual(moreTogglePos(10), { dx: -40, dy: -30 });
  assert.equal(anyFilter(defaultSearchFilters()), false);
  assert.equal(anyFilter({ ...defaultSearchFilters(), mythic: true }), true);
});

test("search filters and favourites survive a reload, and old saves load", () => {
  const store = new Memory();
  const save = new SaveStore(store);
  save.setSearchFilters((f) => {
    f.faces = [2];
    f.legendary = true;
  });
  save.setFavourite(42, true);
  save.flush?.();
  const again = new SaveStore(store);
  assert.deepEqual(again.get().onlineExtras?.searchFilters.faces, [2]);
  assert.equal(again.get().onlineExtras?.searchFilters.legendary, true);
  assert.equal(again.isFavourite(42), true);
  again.setFavourite(42, false);
  assert.equal(again.isFavourite(42), false);

  // A save from before these fields.
  const old = defaultSave() as unknown as Record<string, unknown>;
  delete old.onlineExtras;
  const loaded = migrate(JSON.parse(JSON.stringify(old)));
  assert.deepEqual(loaded.onlineExtras, mergeOnlineExtras(undefined));
  // Junk is dropped field by field.
  const junk = mergeOnlineExtras({ favourites: [1, "x", -3, 1], searchFilters: { faces: [9, 1], demon: 99, epic: "yes" } });
  assert.deepEqual(junk.favourites, [1]);
  assert.deepEqual(junk.searchFilters.faces, [1]);
  assert.equal(junk.searchFilters.demon, 5);
  assert.equal(junk.searchFilters.epic, false);
  assert.ok(store.getItem(SAVE_KEY) !== null);
});

test("lists and comments parse from the server's replies", () => {
  const lists = parseLists("1:22:2:Top Picks:3:QSBsaXN0:5:3:49:7:50:Maker:7:8:10:1500:14:-20:19:1:51:10,20,30:55:50:56:3#7:Maker:9#40:0:10");
  assert.equal(lists.total, 40);
  const l = lists.lists[0];
  assert.equal(l.id, 22);
  assert.equal(l.name, "Top Picks");
  assert.equal(l.description, "A list");
  assert.equal(l.author, "Maker");
  assert.deepEqual(l.levels, [10, 20, 30]);
  assert.equal(l.diamonds, 50);
  assert.equal(l.featured, true);
  assert.equal(l.likes, -20);
  assert.deepEqual(parseLists("-1").lists, []);

  const c = parseComments("2~TmljZSE=~4~12~9~3 days~6~99~10~87:1~Player~9~2#25:0:10");
  assert.equal(c.total, 25);
  assert.equal(c.comments[0].text, "Nice!");
  assert.equal(c.comments[0].author, "Player");
  assert.equal(c.comments[0].likes, 12);
  assert.equal(c.comments[0].percent, 87);
});

test("the browser's numbers come from 2.209", () => {
  assert.equal(CELL_W, 356);
  assert.equal(LEVEL_CELL_H, 90);
  assert.equal(MAP_PACK_CELL_H, 100);
  assert.equal(LIST_CELL_H, 90);
  assert.equal(countText(10, 10, 52), "11 to 20 of 52");
  assert.equal(countText(50, 10, 52), "51 to 52 of 52");
  assert.deepEqual(coinOffsets(3), [-10, 0, 10]);
  assert.equal(labelFor(6), "featuredLabel_001.png");
  assert.equal(labelFor(0), null);
  assert.equal(titleFor({ kind: "saved" }, "x"), "Saved Levels");
  assert.equal(titleFor({ kind: "favourites" }, "x"), "Favorite Levels");
  assert.equal(titleFor({ kind: "query", query: { type: 6 } }, "Featured"), " ");
  assert.equal(titleFor({ kind: "query", query: { type: 2 } }, "Likes"), "Online Levels");
  assert.equal(titleFor({ kind: "query", query: { type: 31 } }, "Hyped"), "Hyped");
});

test("gauntlet names run through 2.209's newest", () => {
  assert.equal(gauntletName(52), "NCS II Gauntlet");
  assert.equal(gauntletName(53), "Space Gauntlet");
  assert.equal(gauntletName(63), "Unknown Gauntlet");
});

test("the level page's stats column and special tag", () => {
  const plain = statRows(285, 135, false);
  assert.deepEqual(plain.ys, [216, 187, 156]);
  const starred = statRows(285, 135, true);
  assert.equal(starred.base, 196);
  assert.deepEqual(starred.ys, [224, 197, 168, 140]);
  assert.equal(starred.iconX, 365);
  assert.equal(starred.labelX, 398);
  assert.equal(specialTag(-1), "(Daily)");
  assert.equal(specialTag(-2), "(Weekly)");
  assert.equal(specialTag(-3), "(Event)");
  assert.equal(specialTag(null), null);
});

test("list faces and a list's levels", () => {
  assert.equal(listFaceFrame(-1), "difficulty_00_btn_001.png");
  assert.equal(listFaceFrame(0), "difficulty_auto_btn_001.png");
  assert.equal(listFaceFrame(3), "difficulty_03_btn_001.png");
  assert.equal(listFaceFrame(6), "difficulty_07_btn_001.png", "easy demon");
  assert.equal(listFaceFrame(8), "difficulty_06_btn_001.png", "hard demon");
  const src = listLevelsSource({ levels: [3, 1, 2] });
  assert.equal(src.query.str, "3,1,2");
  assert.deepEqual(src.order, [3, 1, 2]);
});

test("user coins are bronze until verified, and View is a 50-wide ButtonSprite", () => {
  // [2209 LevelCell::loadCustomLevelCell] unverified coins tint bronze; verified ones stay white.
  assert.deepEqual(coinTint(false, true), { r: 255, g: 175, b: 75 });
  assert.deepEqual(coinTint(false, false), { r: 165, g: 113, b: 48 });
  assert.equal(coinTint(true, true), undefined);
  assert.deepEqual(coinTint(true, false), { r: 165, g: 165, b: 165 });
  const art = { measure: () => ({ width: 40, height: 10 }) } as never;
  const [b] = viewButton(art, "v", 356, 90);
  assert.ok(b.kind === "button");
  assert.equal(b.rect.w, 58, "absolute: 50 plus 8");
  assert.equal(b.rect.x + b.rect.w / 2, 356 - 29 - 9);
  const [p] = viewButton(art, "v", 356, 100, "View", { absolute: false, height: 50 });
  assert.ok(p.kind === "button");
  assert.equal(p.rect.w, 48, "the text's width plus 8");
  assert.equal(p.rect.h, 50);
});
