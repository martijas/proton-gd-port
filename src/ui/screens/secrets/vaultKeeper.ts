// What the keeper of The Vault says back, as a pure state machine: one per
// visit, the save passed in, so the conversation is testable without a page.
//
// [2209 SecretLayer::init (the threads on offer), getMessage, getBasicMessage,
//  selectAThread, getThreadMessage, onSubmit]

import type { Tint } from "../../draw";
import { VAULT_BASIC, VAULT_THREADS } from "./vaultText";

/** What the vault needs to know about the player and may change for them. */
export interface VaultPlayer {
  /** The icon kit's name. [GameManager+0x278] */
  name: string;
  earned(id: string): boolean;
  /** Earns `id` for good. */
  earn(id: string): void;
  flag(key: string): boolean;
  setFlag(key: string): void;
  /** A secret coin, counted into stat 8. */
  addCoin(): void;
}

export interface VaultReply {
  text: string;
  /** The message label's new colour; unchanged when absent. */
  tint?: Tint;
  /** The secret coin flew: play the coin effect and the high-score chime. */
  coin?: boolean;
  /** The achievement this answer earned. */
  earned?: string;
}

const WHITE: Tint = { r: 255, g: 255, b: 255 };
/** [2209 SecretLayer::onSubmit: DAT_012686d0 white, DAT_012686c8 (0,255,0), then (0,255,200)] */
export const VAULT_TINTS = {
  plain: WHITE,
  thread: { r: 0, g: 255, b: 0 },
  chatter: { r: 0, g: 255, b: 200 },
  /** The numbers from the third on. [2209 SecretLayer::onSubmit cases 2-5: (255, 100, 0) @ 00b57580] */
  warning: { r: 255, g: 100, b: 0 },
} as const;

const ACH = (n: string): string => `geometry.ach.${n}`;

/** The codes and what each says the first time. [2209 SecretLayer::onSubmit] */
export const VAULT_CODES: ReadonlyArray<{ codes: readonly string[]; id: string; reply: string }> = [
  { codes: ["lenny"], id: ACH("secret05"), reply: "Noooooo!!!!" },
  { codes: ["sparky"], id: ACH("secret06"), reply: "My coin.. NOOOOOO!!!" },
  { codes: ["spooky"], id: ACH("secret07"), reply: "WHAT!? How did you know my name!?!" },
  { codes: ["blockbite"], id: ACH("secret08"), reply: "How do you know my secrets!?" },
  { codes: ["robotop"], id: ACH("secret09"), reply: "So he told you?..." },
  { codes: ["ahead", "a head"], id: ACH("secret10"), reply: "You learn quickly!" },
  { codes: ["mule"], id: ACH("secret13"), reply: "Ah, right you are." },
  { codes: ["neverending"], id: ACH("secret14"), reply: "You're pretty good at this" },
  { codes: ["gandalfpotter"], id: ACH("secret15"), reply: "That was weird..." },
];
/** Checked after the player's own name. */
const FINAL_BOSS = { codes: ["finalboss"], id: ACH("secret19"), reply: "Maybe Rub should add some of these" };
const OWN_NAME = { id: ACH("secret17"), reply: "He could be watching right now..." };

/** The numbers, one per try, and what each says. The first answers as usual. [2209 SecretLayer::onSubmit cases 0-5] */
export const VAULT_SEQUENCE: ReadonlyArray<{ code: string; reply: string | null }> = [
  { code: "8", reply: null },
  { code: "16", reply: "..." },
  { code: "30", reply: "What do you think you're doing?" },
  { code: "32", reply: "Those numbers, aren't they..." },
  { code: "46", reply: "NO NO NO NO!!!" },
  { code: "84", reply: "GAH!! You have doomed us all!" },
];
const SEQUENCE_ID = ACH("secret16");

/**
 * The threads on offer this visit, in the order the game adds them: a hint
 * only while its achievement is still to earn, the chatter always, and the
 * Gatekeeper's while the Vault of Secrets' glubfub is still to earn and its
 * door has been seen. [2209 SecretLayer::init]
 */
export function vaultThreads(p: Pick<VaultPlayer, "earned" | "flag">): number[] {
  const out: number[] = [];
  const hint = (tag: number, ach: string): void => {
    if (!p.earned(ACH(ach))) out.push(tag);
  };
  hint(6, "secret06");
  out.push(101);
  hint(7, "secret07");
  out.push(102);
  hint(8, "secret08");
  out.push(103);
  hint(9, "secret09");
  out.push(104);
  hint(10, "secret10");
  out.push(105);
  hint(13, "secret13");
  out.push(120);
  hint(14, "secret14");
  out.push(121);
  hint(15, "secret15");
  hint(16, "secret16");
  hint(17, "secret17");
  hint(19, "secret19");
  if (!p.earned(ACH("v2.secret03")) && p.flag("2")) out.push(11);
  return out;
}

/** What getThreadMessage's string holds before a case writes it. */
const THREAD_UNSET = "zzzzzzzZZZZZZZZ";

export class VaultKeeper {
  /** +0x1a8: the last basic line, -1 before the first. */
  private basic = -1;
  /** +0x1b4: basic lines since the last thread line. */
  private sinceThread = 0;
  /** +0x1ac: the thread running, 0 for none. */
  thread = 0;
  /** +0x1b0: the next line of it. */
  private threadLine = 0;
  /** +0x1b8: how far into the numbers. */
  private sequence = 0;
  /** +0x1e0: the last thread picked, -1 before the first. */
  private pick = -1;
  private readonly threads: number[];

  constructor(
    private readonly player: VaultPlayer,
    private readonly random: () => number = Math.random,
  ) {
    this.threads = vaultThreads(player);
  }

  /** The line the vault opens with. [2209 SecretLayer::init → getMessage] */
  opening(): string {
    return this.message();
  }

  /** [2209 SecretLayer::getBasicMessage] */
  private basicMessage(): string {
    this.sinceThread++;
    let i = this.basic < 0 ? Math.trunc(this.random() * 10) : this.basic + 1;
    if (i >= VAULT_BASIC.length) i = 0;
    this.basic = i;
    return VAULT_BASIC[i];
  }

  /** [2209 SecretLayer::selectAThread] */
  private selectThread(): void {
    const n = this.threads.length;
    let i = this.pick < 0 ? Math.trunc((n - 1) * this.random()) : this.pick + 1;
    if (i >= n) i = 0;
    this.pick = i;
    if (n > 0) this.thread = this.threads[i];
    this.threadLine = 0;
  }

  /** [2209 SecretLayer::getThreadMessage] */
  private threadMessage(): string {
    this.sinceThread = 0;
    const lines = VAULT_THREADS[this.thread];
    let text = THREAD_UNSET;
    if (!lines) text = "zzzZZZZ";
    else if (this.threadLine < lines.length) {
      text = lines[this.threadLine];
      if (this.threadLine === lines.length - 1) {
        // The Gatekeeper's thread lets slip what the Vault of Secrets wants.
        if (this.thread === 11) this.player.setFlag("3");
        this.thread = 0;
      }
    }
    this.threadLine++;
    return text;
  }

  /** [2209 SecretLayer::getMessage] */
  private message(): string {
    if (this.thread !== 0) return this.threadMessage();
    if (this.sequence < 1) {
      if (this.random() > 1 - this.sinceThread * 0.08) this.selectThread();
      if (this.thread !== 0) return this.threadMessage();
    }
    return this.basicMessage();
  }

  /** The lock pressed with `input` in the box. [2209 SecretLayer::onSubmit] */
  submit(input: string): VaultReply {
    const code = input.toLowerCase().replace(/ /g, "");
    const step = this.sequence;
    this.sequence = 0;
    const once = (id: string, reply: string): VaultReply | null => {
      if (this.player.earned(id)) return null;
      this.player.earn(id);
      this.thread = 0;
      return { text: reply, earned: id };
    };

    const hit = VAULT_CODES.find((c) => c.codes.includes(code));
    if (hit) {
      const r = once(hit.id, hit.reply);
      if (r) {
        if (hit.id === ACH("secret06")) {
          this.player.addCoin();
          r.coin = true;
        }
        return r;
      }
      return this.fallback();
    }
    if (code === this.player.name.toLowerCase()) return once(OWN_NAME.id, OWN_NAME.reply) ?? this.fallback();
    if (FINAL_BOSS.codes.includes(code)) return once(FINAL_BOSS.id, FINAL_BOSS.reply) ?? this.fallback();

    const next = VAULT_SEQUENCE[step];
    if (!this.player.earned(SEQUENCE_ID) && next && code === next.code) {
      const text = next.reply ?? this.basicMessage();
      // "8" and "16" leave the label white; the rest turn it orange.
      const tint = step < 2 ? VAULT_TINTS.plain : VAULT_TINTS.warning;
      this.sequence = step + 1;
      this.thread = 0;
      if (this.sequence > 5) {
        this.sequence = 0;
        this.player.earn(SEQUENCE_ID);
        return { text, tint, earned: SEQUENCE_ID };
      }
      return { text, tint };
    }
    return this.fallback();
  }

  /** Nothing matched: the next line, coloured by whether a thread is running. */
  private fallback(): VaultReply {
    const before = this.thread;
    const text = this.message();
    const after = this.thread;
    let tint: Tint = VAULT_TINTS.chatter;
    if (before < 1 && after < 1) tint = VAULT_TINTS.plain;
    else if (after < 101 && before < 101) tint = VAULT_TINTS.thread;
    return { text, tint };
  }
}
