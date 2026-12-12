// The Vault: the room behind the lock on the Settings page, open once the
// player holds ten user coins. A field, a lock to press, and a keeper who
// answers whatever is typed: a code earns its achievement once, anything else
// gets a grumble or one of his rambling hints.
//
// The conversation itself is VaultKeeper's; this is the room.
//
// [2209 OptionsLayer::onSecretVault (stat 12 >= 10 opens it, CCTransitionFade
//  0.5); SecretLayer::init: secretLoop.mp3; GJ_gradientBG at (-5, -5) scaled
//  to the window plus 10, tinted (0, 75, 100); "The Vault" in goldFont at 1.0
//  at (w/2, h - 24); the centre C = (w/2, h/2 + 50); the message in bigFont at
//  C + (0, 43), limited to 320 wide at 0.6 (updateMessageLabel); the field's
//  square02b_small 200 x 40 at C, black at opacity 100; a CCTextInputNode
//  180 wide, placeholder "...", bigFont at most 0.7, 20 letters of
//  " a-zA-Z0-9"; the back arrow GJ_arrow_01_001 at (left + 24, top - 23),
//  sizeMult 1.5; the lock GJ_secretLock_001 at (w/2, h/2 - 20), sizeMult 0.7.
//  SecretLayer::onBack: fadeInMenuMusic, back to the menu.
//  SecretLayer::playCoinEffect: coinPickupEffect.plist, a (255, 200, 0) disc
//  25 to 5 and a (255, 255, 0) 4-pixel ring 5 to 60, both 0.3 s, and the
//  spinning secret coin flying a 0.75 s Bezier from C through (C.x, C.y + 90)
//  and (x', C.y + 180) to (x', C.y - 80), x' within 50 of C.x, fading out
//  over 0.3 s after 0.5 s.]

import type { Game } from "../../../game/game";
import type { Tint } from "../../draw";
import { FRAMES } from "../../art";
import { gradient, label, NO_ART, spriteButton, TRANSPARENT, type ArtLookup } from "../../chrome";
import type { Screen } from "../../screen";
import { TextField } from "../../textField";
import { rect, type UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { VaultKeeper, type VaultPlayer } from "./vaultKeeper";

/** User coins the Settings lock asks for. [2209 OptionsLayer::onSecretVault: stat 12 > 9] */
export const VAULT_USER_COINS = 10;

/** The room's layout, from the window's centre. [2209 SecretLayer::init] */
export const VAULT_LAYOUT = {
  tint: { r: 0, g: 75, b: 100 },
  titleY: -24,
  centreY: 50,
  messageY: 43,
  message: { maxWidth: 320, maxScale: 0.6 },
  field: { w: 200, h: 40, alpha: 100 / 255, textWidth: 180, maxScale: 0.7, maxLength: 20 },
  back: { x: 24, y: -23, sizeMult: 1.5 },
  lockY: -20,
  lockSizeMult: 0.7,
} as const;

/** The secret coin's spin. [2209 SecretLayer::playCoinEffect: secretCoin_01_001..004 at 0.05 s] */
const COIN_FRAMES = ["secretCoin_01_001.png", "secretCoin_01_002.png", "secretCoin_01_003.png", "secretCoin_01_004.png"];

/** The save as the keeper sees it. */
export function vaultPlayer(game: Game): VaultPlayer {
  const save = game.save;
  return {
    get name() {
      return save.get().player.name;
    },
    earned: (id) => save.get().totals.earned.includes(id),
    earn: (id) => {
      const before = game.earnedAchievements();
      save.earnSecret(id);
      save.flush();
      game.announceAchievements(before);
    },
    flag: (key) => save.secretFlag(key),
    setFlag: (key) => {
      save.setSecretFlag(key);
      save.flush();
    },
    addCoin: () => {
      save.addVaultCoin();
      save.flush();
    },
  };
}

/** A square of the coin pickup's burst. [particles.json coinPickupEffect] */
interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  age: number;
  size: number;
}

interface CoinFlight {
  age: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
  sparks: Spark[];
}

const WHITE: Tint = { r: 255, g: 255, b: 255 };

export class VaultScreen implements Screen {
  readonly name = "vault";
  readonly opaque = true;
  private readonly keeper: VaultKeeper;
  private readonly field: TextField;
  private message: string;
  private messageTint: Tint = WHITE;
  private coin: CoinFlight | null = null;

  constructor(private readonly game: Game) {
    this.keeper = new VaultKeeper(vaultPlayer(game));
    this.message = this.keeper.opening();
    this.field = new TextField({
      maxLength: VAULT_LAYOUT.field.maxLength,
      onSubmit: () => this.submit(),
      allowed: /[ a-zA-Z0-9]/,
    });
  }

  enter(): void {
    this.game.audio.playSong("secretLoop.mp3");
  }

  exit(): void {
    this.field.dispose();
    this.game.audio.stopSong();
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private submit(): void {
    const reply = this.keeper.submit(this.field.value);
    // The field is emptied whatever was typed. [2209 SecretLayer::onSubmit]
    this.field.value = "";
    this.message = reply.text;
    if (reply.tint) this.messageTint = reply.tint;
    if (reply.coin) {
      this.game.audio.ui("newBest");
      this.startCoin();
    }
  }

  private startCoin(): void {
    const v = this.game.view;
    const from = { x: v.width / 2, y: v.height / 2 + VAULT_LAYOUT.centreY };
    const x = from.x + (Math.random() * 2 - 1) * 50;
    const sparks: Spark[] = [];
    for (let i = 0; i < 50; i++) {
      const life = Math.max(0, (Math.random() * 2 - 1) * 0.6);
      if (life <= 0) continue;
      const a = Math.random() * Math.PI * 2;
      const speed = 100 + (Math.random() * 2 - 1) * 30;
      sparks.push({
        x: from.x + (Math.random() * 2 - 1) * 10,
        y: from.y + (Math.random() * 2 - 1) * 10,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life,
        age: 0,
        size: Math.max(0, 5 + (Math.random() * 2 - 1) * 2),
      });
    }
    this.coin = { age: 0, from, to: { x, y: from.y - 80 }, sparks };
  }

  update(dt: number): void {
    const c = this.coin;
    if (!c) return;
    c.age += dt;
    for (const s of c.sparks) {
      s.age += dt;
      s.vy -= 400 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    if (c.age > 1) this.coin = null;
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const L = VAULT_LAYOUT;
    const w = view.width;
    const h = view.height;
    const cx = w / 2;
    const cy = h / 2 + L.centreY;
    const out: Widget[] = [gradient(view, L.tint)];
    out.push(label(art, "The Vault", cx, h + L.titleY, { font: "goldFont", scale: 1 }));

    const scale = art.fit?.("bigFont", this.message, L.message.maxWidth, L.message.maxScale) ?? L.message.maxScale;
    out.push(label(art, this.message, cx, cy + L.messageY, { scale, tint: this.messageTint }));

    // The field.
    const f = L.field;
    out.push({ kind: "panel", rect: rect(cx - f.w / 2, cy - f.h / 2, f.w, f.h), frame: FRAMES.squareTightSmall, tint: { r: 0, g: 0, b: 0 }, alpha: f.alpha });
    out.push({ kind: "button", id: "field", rect: rect(cx - f.w / 2, cy - f.h / 2, f.w, f.h), label: { text: "", scale: 0 }, tint: TRANSPARENT });
    const value = this.field.value;
    const focused = this.field.focused;
    const caret = focused && Math.floor(performance.now() / 500) % 2 === 0 ? "|" : "";
    const shown = value || focused ? value + caret : "...";
    out.push(label(art, shown || " ", cx, cy, { scale: art.fit?.("bigFont", shown || " ", f.textWidth, f.maxScale) ?? f.maxScale }));

    out.push(...spriteButton(art, "back", L.back.x, h + L.back.y, "GJ_arrow_01_001.png", { sizeMult: L.back.sizeMult }));
    out.push(...spriteButton(art, "submit", cx, h / 2 + L.lockY, "GJ_secretLock_001.png", { sizeMult: L.lockSizeMult }));

    if (this.coin) out.push(...this.coinWidgets(this.coin));
    return out;
  }

  private coinWidgets(c: CoinFlight): Widget[] {
    const out: Widget[] = [];
    const add = (r: number, g: number, b: number): Tint => ({ r, g, b, additive: true });
    // The disc, 25 down to 5, and the ring, 5 up to 60, both fading over 0.3 s.
    const k = Math.min(1, c.age / 0.3);
    if (k < 1) {
      const disc = 25 + (5 - 25) * k;
      out.push({ kind: "sprite", x: c.from.x, y: c.from.y, frame: FRAMES.circle, scale: (disc * 2) / 32, tint: add(255, 200, 0), alpha: 1 - k });
      const ring = 5 + (60 - 5) * k;
      const segments = 40;
      const thick = 4 / 3.375;
      for (let i = 0; i < segments; i++) {
        const a = ((i + 0.5) / segments) * Math.PI * 2;
        const len = (2 * Math.PI * ring) / segments + 0.5;
        out.push({
          kind: "sprite",
          x: c.from.x + Math.cos(a) * ring,
          y: c.from.y + Math.sin(a) * ring,
          frame: "square",
          scale: len / 32,
          scaleY: thick / len,
          rotation: 90 - (a * 180) / Math.PI,
          tint: add(255, 255, 0),
          alpha: 1 - k,
        });
      }
    }
    for (const s of c.sparks) {
      if (s.age >= s.life) continue;
      const t = s.age / s.life;
      const size = s.size + (2 - s.size) * t;
      out.push({ kind: "sprite", x: s.x, y: s.y, frame: "square", scale: size / 32, tint: add(255, 255, 0), alpha: 1 - t });
    }
    // The coin on its curve.
    const t = Math.min(1, c.age / 0.75);
    const p0 = c.from;
    const p1 = { x: c.from.x, y: c.from.y + 90 };
    const p2 = { x: c.to.x, y: c.from.y + 180 };
    const p3 = c.to;
    const u = 1 - t;
    const x = u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x;
    const y = u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y;
    const alpha = c.age < 0.5 ? 1 : Math.max(0, 1 - (c.age - 0.5) / 0.3);
    if (alpha > 0) {
      const frame = COIN_FRAMES[Math.floor(c.age / 0.05) % COIN_FRAMES.length];
      out.push({ kind: "sprite", x, y, frame, alpha });
    }
    return out;
  }

  onPress(id: string): boolean {
    if (id === "field") {
      this.field.focus();
      return true;
    }
    this.field.blur();
    if (id === "back") {
      this.game.audio.ui("back");
      this.game.stack.pop();
      return true;
    }
    if (id === "submit") {
      this.submit();
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.audio.ui("back");
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}
