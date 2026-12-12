// What a locked secret says when it is tapped: a character's dialog instead
// of opening. Each lock keeps its own place in its lines for as long as its
// screen is up, starting somewhere at random and stepping on one per tap.
//
// [2209 OptionsLayer::onSecretVault (The Guard, box 1, portrait 1; +0x298),
//  CreatorLayer::onSecretVault (The Keymaster, box 2, portrait 2; +0x1e0),
//  CreatorLayer::onTreasureRoom (The Keymaster, the keys still to bring)]

import type { DialogLine } from "../../dialog";

/** The Guard's lines, by index. [2209 OptionsLayer::onSecretVault] */
export const GUARD_LINES: readonly string[] = [
  "Go away!",
  "No!",
  "It's a secret...",
  "Stop it!",
  "Not allowed!",
  "Why u click?",
  "Nothing to see here...",
  "Don't touch!",
  "Just, stop.",
  "No one seems to be home.",
  "zzzZZZ...",
];

/** The Keymaster's at the Vault of Secrets' lock. [2209 CreatorLayer::onSecretVault] */
export const KEYMASTER_LINES: readonly string[] = [
  "You are not ready...",
  "I can't let you in.",
  "Player used knock.<d040>\nIt's not very effective.",
  "Don't you have something better to do?",
  "That is a bad idea...",
  ".<d030>.<d030>.",
  "I guess you don't like rules...",
  "RubRub told me not to let anyone in.",
  "This is not the door you are looking for.",
  "I don't understand why you keep clicking...",
  "Trust me,<d030> you don't want to come in here.",
];

export const GUARD = { name: "The Guard", icon: 1, box: 1 } as const;
export const KEYMASTER = { name: "The Keymaster", icon: 2, box: 2 } as const;
export const GATEKEEPER = { name: "The Gatekeeper", icon: 3, box: 2 } as const;

/**
 * A lock's place in its lines: the first tap lands on one of the first ten
 * at random, each tap after on the next, and past the last back to the first.
 */
export class LockLines {
  private index = -1;

  constructor(
    private readonly lines: readonly string[],
    private readonly random: () => number = Math.random,
  ) {}

  next(): string {
    let i = this.index < 0 ? Math.trunc(this.random() * 10) : this.index + 1;
    if (i >= this.lines.length) i = 0;
    this.index = i;
    return this.lines[i];
  }
}

/** The Keymaster at the treasure room's door, by keys held. [2209 CreatorLayer::onTreasureRoom] */
export function treasureDoorLine(keys: number): string {
  if (keys <= 0) return "Bring me <cy>5</c> <cg>keys</c>,<d020>\nand I will let you pass.";
  const more = 5 - keys;
  return `Collect <cy>${more}</c> more <cg>key${more === 1 ? "" : "s"}</c>,<d020>\nand I will let you pass.`;
}

export function line(who: { name: string; icon: number }, text: string): DialogLine {
  return { name: who.name, text, icon: who.icon };
}
