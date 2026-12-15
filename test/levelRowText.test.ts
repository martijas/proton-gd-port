// A level row's difficulty face and song line, as GD works them out.
// [gdp GJGameLevel::getAverageDifficulty :269886-269895] [gdp GJGameLevel::getSongName :270058-270090]
import { test } from "node:test";
import assert from "node:assert/strict";
import type { OnlineLevel, OnlineSong } from "../src/online/api";
import { levelFrom, pairs } from "../src/online/robtop";
import { songLine } from "../src/ui/screens/online/common";
import { migrate } from "../src/save/store";

const face = (extra: string) => levelFrom(pairs(`1:7:2:Odd${extra}`), new Map(), new Map()).face;

test("the face is the ratings sum over the ratings count", () => {
  assert.equal(face(":8:10:9:30"), 3);
  assert.equal(face(":8:6:9:30"), 5);
  assert.equal(face(":8:8:9:22"), 3, "2.75 rounds to 3");
  assert.equal(face(":8:10:9:0"), 0);
});

test("four ratings or fewer show N/A", () => {
  assert.equal(face(":8:0:9:30"), 0);
  assert.equal(face(":8:4:9:20"), 0);
  assert.equal(face(":9:30"), 0, "no count at all");
  assert.equal(face(":8:5:9:20"), 4);
});

test("auto and demon still come first", () => {
  assert.equal(face(":8:10:9:30:25:1"), -1);
  assert.equal(face(":8:10:9:30:17:1:43:3"), 7);
});

function level(song: OnlineSong): OnlineLevel {
  return {
    id: 1, name: "L", description: "", author: "a", face: 0, stars: 0, demon: false, featured: false, epic: 0,
    downloads: 0, likes: 0, length: 0, coins: 0, verifiedCoins: false, twoPlayer: false, objects: 0, version: 1, song,
  };
}
const titles = (n: number) => (n >= 0 && n <= 39 ? `Track ${n}` : undefined);

test("an official track with no title reads Unknown", () => {
  assert.equal(songLine(level({ kind: "official", index: 0 }), titles), "Track 0");
  assert.equal(songLine(level({ kind: "official", index: 40 }), titles), "Unknown");
  assert.equal(songLine(level({ kind: "official", index: -1 }), titles), "Practice: Stay Inside Me");
});

test("a custom song with no info reads Unknown, a known one by its name", () => {
  const placeholder = levelFrom(pairs("1:7:2:Odd:35:123"), new Map(), new Map());
  assert.equal(songLine(placeholder, titles), "Unknown");
  assert.equal(songLine(level({ kind: "custom", id: 5, name: "Known", artist: "B", available: true }), titles), "Known");
});

test("a saved level keeps its song's Unknown after a reload", () => {
  const out = migrate({
    version: 1,
    savedLevels: [
      level({ kind: "custom", id: 9, name: "Song 9", artist: "", available: true, unknown: true }),
      { ...level({ kind: "custom", id: 8, name: "Real", artist: "", available: true }), id: 2 },
    ],
  });
  assert.equal(songLine(out.savedLevels[0], titles), "Unknown");
  assert.equal(songLine(out.savedLevels[1], titles), "Real");
  assert.equal("unknown" in out.savedLevels[1].song, false);
});
