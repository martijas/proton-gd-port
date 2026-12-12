// The secret rooms: what the save keeps for them, The Vault's keeper, and the
// dialogs the locked doors answer with.

import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultSave } from "../src/save/schema";
import { migrate, SaveStore, type KeyValueStore } from "../src/save/store";
import { achieved, availability, progressOf } from "../src/save/unlocks";
import { VaultKeeper, VAULT_TINTS, vaultThreads, type VaultPlayer } from "../src/ui/screens/secrets/vaultKeeper";
import { VAULT_BASIC, VAULT_THREADS } from "../src/ui/screens/secrets/vaultText";
import { VAULT_LAYOUT, VAULT_USER_COINS } from "../src/ui/screens/secrets/vault";
import { GUARD_LINES, KEYMASTER_LINES, LockLines, treasureDoorLine } from "../src/ui/screens/secrets/doors";
import { CHAR_DELAY, DIALOG_BOX, DIALOG_COLOURS, elasticOut, parseDialogText, randomEntrance, typedBy, wrapDialog } from "../src/ui/dialog";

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

/** A player the keeper can talk to, kept in plain fields. */
function player(name = "Player"): VaultPlayer & { earnedIds: string[]; flags: string[]; coins: number } {
  const p = {
    name,
    earnedIds: [] as string[],
    flags: [] as string[],
    coins: 0,
    earned: (id: string) => p.earnedIds.includes(id),
    earn: (id: string) => void p.earnedIds.push(id),
    flag: (k: string) => p.flags.includes(k),
    setFlag: (k: string) => void p.flags.push(k),
    addCoin: () => void p.coins++,
  };
  return p;
}

/** A random source that always answers `r`. */
const always = (r: number) => () => r;

test("a save from before the secret rooms loads with nothing set", () => {
  const raw = JSON.parse(JSON.stringify(defaultSave())) as Record<string, unknown>;
  delete raw.secrets;
  const save = migrate(raw);
  assert.deepEqual(save.secrets, { flags: [], vaultCoins: 0 });
});

test("the secret rooms' flags, coins and code achievements survive a reload", () => {
  const memory = new Memory();
  const store = new SaveStore(memory);
  assert.equal(store.earnSecret("geometry.ach.secret05"), true);
  assert.equal(store.earnSecret("geometry.ach.secret05"), false, "only once");
  assert.equal(store.earnSecret("geometry.ach.v2.secret01"), true);
  store.setSecretFlag("3");
  store.setSecretFlag("3");
  store.addVaultCoin();
  store.flush();
  const again = new SaveStore(memory);
  assert.deepEqual(again.get().totals.earned, ["geometry.ach.secret05", "geometry.ach.v2.secret01"], "a dotted id is kept too");
  assert.deepEqual(again.get().secrets, { flags: ["3"], vaultCoins: 1 });
  assert.equal(again.secretFlag("3"), true);
  assert.equal(again.secretFlag("4"), false);
});

test("a bad secrets entry is cleaned up rather than trusted", () => {
  const raw = JSON.parse(JSON.stringify(defaultSave())) as Record<string, unknown>;
  raw.secrets = { flags: ["1", 2, "../x", "1"], vaultCoins: -5 };
  assert.deepEqual(migrate(raw).secrets, { flags: ["1"], vaultCoins: 0 });
});

test("lenny unlocks icon 62, and a vault coin counts as a secret coin", () => {
  const store = new SaveStore(new Memory());
  const TABLE = [
    { id: "geometry.ach.secret05", stat: null, threshold: null, reward: "icon_62" },
    { id: "geometry.ach.coins01", stat: 8, threshold: 1, reward: "icon_19" },
  ];
  const before = progressOf(store.get(), () => 0, () => false);
  assert.deepEqual(availability("cube", 62, TABLE, before), { state: "locked", achievement: "geometry.ach.secret05" });
  store.earnSecret("geometry.ach.secret05");
  store.addVaultCoin();
  const after = progressOf(store.get(), () => 0, () => false);
  assert.deepEqual(availability("cube", 62, TABLE, after), { state: "unlocked" });
  assert.equal(after.secretCoins, 1);
  assert.equal(achieved("geometry.ach.coins01", TABLE[1], after), true);
});

test("the vault opens at ten user coins and is laid out as the game lays it", () => {
  assert.equal(VAULT_USER_COINS, 10);
  assert.deepEqual(VAULT_LAYOUT.tint, { r: 0, g: 75, b: 100 });
  assert.equal(VAULT_LAYOUT.centreY, 50);
  assert.equal(VAULT_LAYOUT.messageY, 43);
  assert.deepEqual([VAULT_LAYOUT.field.w, VAULT_LAYOUT.field.h, VAULT_LAYOUT.field.maxLength], [200, 40, 20]);
  assert.equal(VAULT_LAYOUT.lockY, -20);
});

test("the keeper's basic lines start in the first ten and step on, wrapping at thirty", () => {
  const k = new VaultKeeper(player(), always(0.5));
  assert.equal(VAULT_BASIC.length, 30);
  // rand 0.5 is never above 1 - 0 * 0.08, so no thread on the way in.
  assert.equal(k.opening(), VAULT_BASIC[5]);
  const k2 = new VaultKeeper(player(), always(0));
  assert.equal(k2.opening(), VAULT_BASIC[0]);
  // rand 0 is above 1 - n * 0.08 only once 13 lines have gone by without a thread.
  for (let i = 1; i <= 12; i++) assert.equal(k2.submit("nothing").text, VAULT_BASIC[i]);
  assert.equal(k2.submit("nothing").text, VAULT_THREADS[6][0], "then a thread starts");
  const k3 = new VaultKeeper(player(), () => 0.5);
  const seen = [k3.opening()];
  for (let i = 0; i < 25; i++) seen.push(k3.submit("nothing").text);
  assert.equal(seen[0], VAULT_BASIC[5]);
  assert.ok(seen.includes(VAULT_BASIC[29]) || seen.some((t) => !VAULT_BASIC.includes(t)), "steps on through the list");
});

test("each code earns its achievement once, then gets an ordinary answer", () => {
  const p = player();
  const k = new VaultKeeper(p, always(0));
  k.opening();
  const r = k.submit("  LeN nY ");
  assert.deepEqual(r, { text: "Noooooo!!!!", earned: "geometry.ach.secret05" });
  assert.deepEqual(p.earnedIds, ["geometry.ach.secret05"]);
  const again = k.submit("lenny");
  assert.notEqual(again.text, "Noooooo!!!!");
  assert.deepEqual(again.tint, VAULT_TINTS.plain);
  assert.equal(k.submit("a head").earned, "geometry.ach.secret10", "spaces are dropped, so 'a head' is 'ahead'");
  assert.equal(k.submit("player").earned, "geometry.ach.secret17", "the player's own name");
  assert.equal(k.submit("finalboss").earned, "geometry.ach.secret19");
});

test("sparky gives the keeper's coin away", () => {
  const p = player();
  const k = new VaultKeeper(p, always(0));
  const r = k.submit("sparky");
  assert.equal(r.coin, true);
  assert.equal(r.text, "My coin.. NOOOOOO!!!");
  assert.equal(p.coins, 1);
  assert.equal(k.submit("sparky").coin, undefined, "only once");
  assert.equal(p.coins, 1);
});

test("8, 16, 30, 32, 46, 84 in a row earn secret16, and anything else starts over", () => {
  const p = player();
  const k = new VaultKeeper(p, always(0));
  k.opening();
  for (const n of ["8", "16", "30"]) k.submit(n);
  k.submit("31");
  assert.equal(k.submit("32").earned, undefined, "broken off");
  const replies = ["8", "16", "30", "32", "46", "84"].map((n) => k.submit(n));
  assert.equal(replies[1].text, "...");
  assert.equal(replies[5].text, "GAH!! You have doomed us all!");
  assert.equal(replies[5].earned, "geometry.ach.secret16");
  assert.deepEqual(
    replies.map((r) => r.tint),
    [VAULT_TINTS.plain, VAULT_TINTS.plain, VAULT_TINTS.warning, VAULT_TINTS.warning, VAULT_TINTS.warning, VAULT_TINTS.warning],
    "white for 8 and 16, orange after",
  );
  assert.ok(p.earnedIds.includes("geometry.ach.secret16"));
});

test("a thread runs to its end in green, and the Gatekeeper's sets flag 3", () => {
  const p = player();
  p.flags.push("2");
  const threads = vaultThreads(p);
  assert.deepEqual(threads, [6, 101, 7, 102, 8, 103, 9, 104, 10, 105, 13, 120, 14, 121, 15, 16, 17, 19, 11]);
  p.earnedIds.push("geometry.ach.secret06");
  assert.equal(vaultThreads(p)[0], 101, "a hint goes once its code is found");

  // rand 1 (RAND_MAX) starts a thread as soon as one basic line has gone
  // by, and picks (n - 1) * 1 → the last one: the Gatekeeper's.
  const q = player();
  q.flags.push("2");
  const k = new VaultKeeper(q, always(1));
  k.opening();
  const lines = VAULT_THREADS[11];
  for (let i = 0; i < lines.length; i++) {
    const r = k.submit("x");
    assert.equal(r.text, lines[i]);
    assert.deepEqual(r.tint, VAULT_TINTS.thread);
  }
  assert.ok(q.flags.includes("3"));
  assert.equal(k.thread, 0);
});

test("chatter threads are shown in the teal of the keeper's small talk", () => {
  const q = player();
  for (const n of ["06", "07", "08", "09", "10", "13", "14", "15", "16", "17", "19"]) q.earnedIds.push(`geometry.ach.secret${n}`);
  const k = new VaultKeeper(q, always(0.99));
  k.opening();
  const r = k.submit("x");
  // Seven threads left; (7 - 1) * 0.99 picks the sixth, 120.
  assert.equal(r.text, VAULT_THREADS[120][0]);
  assert.deepEqual(r.tint, VAULT_TINTS.chatter);
});

test("a locked door's lines start in the first ten and step on, wrapping after the last", () => {
  assert.equal(GUARD_LINES.length, 11);
  assert.equal(KEYMASTER_LINES.length, 11);
  const lock = new LockLines(GUARD_LINES, always(0.95));
  assert.equal(lock.next(), GUARD_LINES[9]);
  assert.equal(lock.next(), GUARD_LINES[10]);
  assert.equal(lock.next(), GUARD_LINES[0]);
  assert.equal(treasureDoorLine(0), "Bring me <cy>5</c> <cg>keys</c>,<d020>\nand I will let you pass.");
  assert.equal(treasureDoorLine(4), "Collect <cy>1</c> more <cg>key</c>,<d020>\nand I will let you pass.");
  assert.equal(treasureDoorLine(2), "Collect <cy>3</c> more <cg>keys</c>,<d020>\nand I will let you pass.");
});

test("a dialog line is typed in with its colours and pauses", () => {
  const chars = parseDialogText("Bring me <cy>5</c> <cg>keys</c>,<d020>\nand");
  assert.equal(chars.map((c) => c.ch).join(""), "Bring me 5 keys,\nand");
  const five = chars[9];
  assert.equal(five.ch, "5");
  assert.deepEqual(five.tint, DIALOG_COLOURS.y);
  assert.deepEqual(chars[10].tint, { r: 255, g: 255, b: 255 }, "</c> goes back to white");
  assert.deepEqual(chars[11].tint, DIALOG_COLOURS.g);
  assert.equal(five.start, 9 * CHAR_DELAY);
  const newline = chars[16];
  assert.equal(newline.ch, "\n");
  assert.ok(Math.abs(newline.start - (0.2 + 16 * CHAR_DELAY)) < 1e-9, "<d020> holds the rest back 0.2 s");
  // The pause sits at the end of a row, so the comma before it waits too,
  // and the newline is not a typed character.
  assert.ok(Math.abs(chars[15].start - (0.2 + 15 * CHAR_DELAY)) < 1e-9, "the comma waits with the pause");
  assert.ok(Math.abs(chars[17].start - (0.2 + 16 * CHAR_DELAY)) < 1e-9, "the next row goes on from the comma");
  assert.ok(Math.abs(typedBy(chars) - (0.2 + 18 * CHAR_DELAY + 0.2)) < 1e-9);
  const mid = parseDialogText("ab<d030>c");
  assert.ok(Math.abs(mid[2].start - (0.3 + 2 * CHAR_DELAY)) < 1e-9, "mid-row, the pause holds back the next character");
  assert.equal(mid[1].start, CHAR_DELAY);
  const rows = wrapDialog(chars, (s) => s.length * 6, 242);
  assert.deepEqual(rows.map((r) => r.map((c) => c.ch).join("")), ["Bring me 5 keys,", "and"]);
  const long = wrapDialog(parseDialogText("aaaa bbbb cccc"), (s) => s.length * 10, 95);
  assert.deepEqual(long.map((r) => r.map((c) => c.ch).join("")), ["aaaa bbbb", "cccc"]);
});

test("the dialog box is the game's size and comes in from a random side", () => {
  assert.deepEqual([DIALOG_BOX.w, DIALOG_BOX.h], [380, 100]);
  assert.deepEqual(DIALOG_BOX.portrait, { x: -143, y: 0 });
  assert.deepEqual([DIALOG_BOX.inner.w, DIALOG_BOX.inner.h, DIALOG_BOX.inner.x], [280, 80, 40]);
  assert.equal(DIALOG_BOX.arrow.y, -50);
  assert.equal(randomEntrance(0.1), "grow");
  assert.equal(randomEntrance(0.5), "right");
  assert.equal(randomEntrance(0.9), "left");
  assert.equal(elasticOut(0), 0);
  assert.equal(elasticOut(1), 1);
  assert.ok(elasticOut(0.3) > 1, "it overshoots");
});

test("the loneliness thread repeats its first line, as the game's fall-through does", () => {
  assert.deepEqual(VAULT_THREADS[14].slice(0, 2), ["It does get lonely sometimes", "It does get lonely sometimes"]);
  assert.equal(VAULT_THREADS[14].length, 10);
});
