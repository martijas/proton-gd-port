// A character's dialog: the box that slides in over a screen with a speaker's
// portrait, their name, and a line typed in one letter at a time. The secret
// rooms' locked doors answer with one of these.
//
// [2209 DialogLayer::init: a black layer at 150 over everything; the box is
//  GJ_square%02d (the second argument of DialogLayer::create) 9-sliced to
//  380 x 100 at the centre; the name in bigFont anchored top-left at
//  (-93, 36) and limited to 200 wide at 0.5; a black square02b_001 280 x 80
//  at (40, 0) at opacity 50; the continue arrow GJ_chatBtn_01_001 at (0, -50),
//  hidden until the line is typed out.
//  DialogLayer::displayDialogObject: the portrait dialogIcon_%03d at
//  (-143, 0); the line is a chatFont TextArea 242 wide, lines 20 apart,
//  anchored at its left middle at (-92, 0), faded in by
//  TextArea::fadeInCharacters(0.2, 0.02).
//  DialogLayer::animateInRandomSide, animateIn: a third of the time the box
//  grows from 0.1, otherwise it slides in from the left (x = -191) or from
//  past the right edge, 0.5 s under CCEaseElasticOut(0.6); the black layer
//  fades up over 0.14 s.
//  DialogLayer::handleDialogTap: a tap within 0.2 s of the box arriving is
//  ignored; a tap while the line is typing shows it all; otherwise it goes on
//  to the next line or closes. DialogLayer::updateNavButtonFrame: the arrow is
//  GJ_chatBtn_02_001 on the last line. DialogLayer::fadeInTextFinished: the
//  arrow fades in over 0.5 s on the last line, 0.3 s otherwise.]

import { assetUrl } from "../assets/paths";
import type { Tint } from "./draw";
import { label, NO_ART, type ArtLookup } from "./chrome";
import type { Screen } from "./screen";
import { rect, type UiViewport } from "./viewport";
import type { Widget } from "./widgets";

export interface DialogLine {
  /** The speaker's name over the line. */
  name: string;
  /** The line, with the game's <cX> colour, </c> and <dNNN> pause tags. */
  text: string;
  /** dialogIcon_%03d: 1 The Guard, 2 The Keymaster, 3 The Gatekeeper. 0 for none. */
  icon: number;
}

/** One character of a line, as the TextArea types it. */
export interface DialogChar {
  ch: string;
  /** Its colour: white unless a colour tag says otherwise. */
  tint: Tint;
  /** Seconds after the line starts that it begins to fade in. */
  start: number;
}

/** The colour tags. [2209 MultilineBitmapFont::readColorInfo] */
export const DIALOG_COLOURS: Readonly<Record<string, Tint>> = {
  b: { r: 74, g: 82, b: 225 },
  g: { r: 64, g: 227, b: 72 },
  l: { r: 96, g: 171, b: 239 },
  j: { r: 50, g: 200, b: 255 },
  y: { r: 255, g: 255, b: 0 },
  o: { r: 255, g: 165, b: 75 },
  r: { r: 255, g: 90, b: 90 },
  p: { r: 255, g: 0, b: 255 },
  a: { r: 150, g: 50, b: 255 },
  d: { r: 255, g: 150, b: 255 },
  c: { r: 255, g: 255, b: 150 },
  f: { r: 150, g: 255, b: 255 },
  s: { r: 255, g: 220, b: 65 },
  t: { r: 150, g: 255, b: 200 },
};

const WHITE: Tint = { r: 255, g: 255, b: 255 };

/** How long one character takes to fade in, and how far apart they start. [2209 DialogLayer::displayDialogObject] */
export const CHAR_FADE = 0.2;
export const CHAR_DELAY = 0.02;

/**
 * A line split into characters, each with its colour and the moment it
 * starts to appear. `<dNNN>` holds the typing back by NNN hundredths of a
 * second before the next character. A newline is kept as a character so the
 * layout can break on it.
 */
export function parseDialogText(text: string): DialogChar[] {
  const out: DialogChar[] = [];
  let tint = WHITE;
  let pause = 0;
  // Characters typed so far: a newline starts a new label and is not one.
  // [2209 TextArea::fadeInCharacters: delay = pauses + 0.02 * index]
  let typed = 0;
  let i = 0;
  while (i < text.length) {
    if (text[i] === "<") {
      // <iNNN> and <sNNN> (and their ends) shake and size the text in the game; here they are only left out of it.
      const effect = /^<\/?[is]\d*>/.exec(text.slice(i));
      if (effect) {
        i += effect[0].length;
        continue;
      }
      const tag = /^<(c([a-z])|\/c|d(\d{3}))>/.exec(text.slice(i));
      if (tag) {
        if (tag[2]) tint = DIALOG_COLOURS[tag[2]] ?? WHITE;
        else if (tag[1] === "/c") tint = WHITE;
        else if (tag[3]) {
          const d = Number(tag[3]) / 100;
          pause += d;
          // A pause at the end of a row has no character after it on that
          // row, so it lands on the row's last one, which waits too.
          // [2209 MultilineBitmapFont::initWithFont: no char at the tag → the one before]
          const after = text[i + tag[0].length];
          const prev = out[out.length - 1];
          if ((after === undefined || after === "\n") && prev && prev.ch !== "\n") prev.start += d;
        }
        i += tag[0].length;
        continue;
      }
    }
    if (text[i] === "\n") out.push({ ch: "\n", tint, start: pause + typed * CHAR_DELAY });
    else out.push({ ch: text[i], tint, start: pause + typed++ * CHAR_DELAY });
    i++;
  }
  return out;
}

/** When the last character of a line has fully appeared. */
export function typedBy(chars: readonly DialogChar[]): number {
  const last = chars[chars.length - 1];
  return last ? last.start + CHAR_FADE : 0;
}

/** cocos2d's CCEaseElasticOut with `period`. */
export function elasticOut(t: number, period = 0.6): number {
  if (t <= 0 || t >= 1) return Math.max(0, Math.min(1, t));
  const s = period / 4;
  return Math.pow(2, -10 * t) * Math.sin(((t - s) * Math.PI * 2) / period) + 1;
}

/** The box's layout, in units from its centre. */
export const DIALOG_BOX = {
  w: 380,
  h: 100,
  name: { x: -93, y: 36, maxWidth: 200, maxScale: 0.5 },
  inner: { x: 40, y: 0, w: 280, h: 80, alpha: 50 / 255 },
  arrow: { x: 0, y: -50 },
  portrait: { x: -143, y: 0 },
  // The TextArea sits a line lower than its anchor says: on the emulator one
  // line's middle is 10 under the box's, two lines' are at 0 and -20. [meas
  //  data/ref-2209/screens/secrets-options-vault-locked.png, secrets-treasure-locked.png]
  text: { x: -92, y: -10, width: 242, lineHeight: 20 },
  shade: 150 / 255,
} as const;

/** How the box comes in. [2209 DialogLayer::animateIn types 1, 2, 3] */
export type DialogEntrance = "grow" | "left" | "right";

/** [2209 DialogLayer::animateInRandomSide] */
export function randomEntrance(r = Math.random()): DialogEntrance {
  if (r > 0.66) return "left";
  if (r <= 0.33) return "grow";
  return "right";
}

// The portraits are loose pictures, fetched once each.
const portraits = new Map<number, ImageBitmap | null>();

function portrait(n: number): ImageBitmap | null {
  if (portraits.has(n)) return portraits.get(n) ?? null;
  portraits.set(n, null);
  if (typeof fetch !== "function" || typeof createImageBitmap !== "function") return null;
  void fetch(assetUrl(`ui/dialog/dialogIcon_${String(n).padStart(3, "0")}.png`))
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
    .then((b) => createImageBitmap(b))
    .then((img) => portraits.set(n, img))
    .catch(() => undefined);
  return null;
}

/** A portrait is 140 x 150 pixels at hd: 70 x 75 units. */
const PORTRAIT = { w: 70, h: 75 };

export interface DialogOptions {
  /** GJ_square%02d: 1 brown (The Guard), 2 blue (The Keymaster). */
  colour?: number;
  entrance?: DialogEntrance;
  /** Called once the last line is tapped away. */
  onClose?: () => void;
}

export class DialogScreen implements Screen {
  readonly name = "dialog";
  readonly opaque = false;
  private readonly lines: DialogLine[];
  private index = 0;
  private chars: DialogChar[] = [];
  /** Seconds since the box started coming in, and since this line started. */
  private age = 0;
  private lineAge = 0;
  private typing = true;
  /** When the arrow started to fade in, in `lineAge` seconds, or null while typing. */
  private arrowFrom: number | null = null;
  private closed = false;
  private readonly entrance: DialogEntrance;

  constructor(
    private readonly game: { ui?: { art: ArtLookup } | null; stack: { top: Screen | null; pop(): Screen | null } },
    lines: readonly DialogLine[],
    private readonly opts: DialogOptions = {},
  ) {
    this.lines = [...lines];
    this.entrance = opts.entrance ?? randomEntrance();
    this.show(0);
    for (const l of this.lines) if (l.icon > 0) portrait(l.icon);
  }

  private get art(): ArtLookup {
    return this.game.ui?.art ?? NO_ART;
  }

  private show(i: number): void {
    this.index = i;
    this.chars = parseDialogText(this.lines[i]?.text ?? "");
    this.lineAge = 0;
    this.typing = true;
    this.arrowFrom = null;
  }

  private get last(): boolean {
    return this.index >= this.lines.length - 1;
  }

  update(dt: number): void {
    this.age += dt;
    this.lineAge += dt;
    if (this.typing && this.lineAge >= typedBy(this.chars)) {
      this.typing = false;
      this.arrowFrom = this.lineAge;
    }
  }

  /** A tap anywhere. [2209 DialogLayer::handleDialogTap] */
  tap(): void {
    if (this.closed || this.age < 0.2) return;
    if (this.typing) {
      // [2209 DialogLayer::finishCurrentAnimation: all shown, the arrow at once]
      this.typing = false;
      this.lineAge = Math.max(this.lineAge, typedBy(this.chars));
      this.arrowFrom = -Infinity;
      return;
    }
    if (!this.last) {
      this.show(this.index + 1);
      return;
    }
    this.close();
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.game.stack.top === this) this.game.stack.pop();
    this.opts.onClose?.();
  }

  build(view: UiViewport): Widget[] {
    const art = this.art;
    const out: Widget[] = [];
    // The layer fades up to 150 over 0.14 s. [2209 DialogLayer::animateIn]
    const shade = DIALOG_BOX.shade * Math.min(1, this.age / 0.14);
    out.push({ kind: "fill", rect: rect(0, 0, view.width, view.height), tint: { r: 0, g: 0, b: 0 }, alpha: shade });
    out.push({ kind: "button", id: "dialog", rect: rect(0, 0, view.width, view.height), label: { text: "", scale: 0 }, tint: { r: 0, g: 0, b: 0, a: 0 } });

    // Where the box is on its way in.
    const k = elasticOut(Math.min(1, this.age / 0.5));
    const cx0 = view.width / 2;
    const cy = view.height / 2;
    let cx = cx0;
    let s = 1;
    if (this.entrance === "grow") s = 0.1 + 0.9 * k;
    else if (this.entrance === "left") cx = -191 + (cx0 + 191) * k;
    else cx = view.width + 191 + (cx0 - view.width - 191) * k;
    const at = (x: number, y: number): { x: number; y: number } => ({ x: cx + x * s, y: cy + y * s });
    const box = (x: number, y: number, w: number, h: number) => {
      const c = at(x, y);
      return rect(c.x - (w * s) / 2, c.y - (h * s) / 2, w * s, h * s);
    };

    const colour = String(this.opts.colour ?? 1).padStart(2, "0");
    out.push({ kind: "panel", rect: box(0, 0, DIALOG_BOX.w, DIALOG_BOX.h), frame: `GJ_square${colour}` });
    const inner = DIALOG_BOX.inner;
    out.push({ kind: "panel", rect: box(inner.x, inner.y, inner.w, inner.h), frame: "square02b_001", tint: { r: 0, g: 0, b: 0 }, alpha: inner.alpha });

    const line = this.lines[this.index];
    if (!line) return out;
    const n = DIALOG_BOX.name;
    const nameScale = (art.fit?.("bigFont", line.name, n.maxWidth, n.maxScale) ?? n.maxScale) * s;
    const np = at(n.x, n.y);
    out.push(label(art, line.name, np.x, np.y, { scale: nameScale, anchorX: 0, anchorY: 1 }));

    if (line.icon > 0) {
      const img = portrait(line.icon);
      if (img) {
        const p = DIALOG_BOX.portrait;
        out.push({ kind: "image", rect: box(p.x, p.y, PORTRAIT.w, PORTRAIT.h), image: img });
      }
    }

    out.push(...this.textWidgets(art, at, s));

    // The arrow: hidden while typing, then fading in. [2209 DialogLayer::fadeInTextFinished]
    if (this.arrowFrom !== null) {
      const fade = this.last ? 0.5 : 0.3;
      const alpha = this.arrowFrom === -Infinity ? 1 : Math.min(1, (this.lineAge - this.arrowFrom) / fade);
      const a = at(DIALOG_BOX.arrow.x, DIALOG_BOX.arrow.y);
      out.push({ kind: "sprite", x: a.x, y: a.y, frame: this.last ? "GJ_chatBtn_02_001.png" : "GJ_chatBtn_01_001.png", scale: s, alpha });
    }
    return out;
  }

  /** The line, laid out in lines of at most 242 units and typed in by `lineAge`. */
  private textWidgets(art: ArtLookup, at: (x: number, y: number) => { x: number; y: number }, s: number): Widget[] {
    const t = DIALOG_BOX.text;
    const rows = wrapDialog(this.chars, (str) => art.measure?.("chatFont", str).width ?? str.length * 8, t.width);
    const out: Widget[] = [];
    const top = t.y + ((rows.length - 1) * t.lineHeight) / 2;
    const now = this.typing ? this.lineAge : Infinity;
    rows.forEach((row, r) => {
      const y = top - r * t.lineHeight;
      let x = t.x;
      // Runs of one colour and one alpha go out as one text each.
      let run = "";
      let runX = x;
      let runTint: Tint = WHITE;
      let runAlpha = 1;
      const flush = (): void => {
        if (run.trim()) {
          const p = at(runX, y);
          out.push(label(art, run, p.x, p.y, { font: "chatFont", scale: s, anchorX: 0, anchorY: 0.5, tint: runTint, alpha: runAlpha }));
        }
        run = "";
      };
      for (const c of row) {
        const alpha = Math.max(0, Math.min(1, (now - c.start) / CHAR_FADE));
        if (alpha <= 0) break;
        if (run && (c.tint !== runTint || alpha !== runAlpha)) {
          flush();
        }
        if (!run) {
          runX = x;
          runTint = c.tint;
          runAlpha = alpha;
        }
        run += c.ch;
        x = t.x + (art.measure?.("chatFont", row.slice(0, row.indexOf(c) + 1).map((q) => q.ch).join("")).width ?? 0);
      }
      flush();
    });
    return out;
  }

  onPress(id: string): boolean {
    if (id === "dialog") this.tap();
    return true;
  }

  onTouch(): boolean {
    this.tap();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (!down) return true;
    if (code === "Escape") this.close();
    else if (code === "Space" || code === "Enter") this.tap();
    return true;
  }
}

/**
 * Breaks a parsed line into rows: at each newline, and before a word that
 * would run past `width`.
 */
export function wrapDialog(chars: readonly DialogChar[], widthOf: (s: string) => number, width: number): DialogChar[][] {
  const rows: DialogChar[][] = [];
  let row: DialogChar[] = [];
  let i = 0;
  while (i < chars.length) {
    if (chars[i].ch === "\n") {
      rows.push(row);
      row = [];
      i++;
      continue;
    }
    // The next word with the spaces before it.
    let j = i;
    while (j < chars.length && chars[j].ch === " ") j++;
    while (j < chars.length && chars[j].ch !== " " && chars[j].ch !== "\n") j++;
    const word = chars.slice(i, j);
    const text = (cs: readonly DialogChar[]): string => cs.map((c) => c.ch).join("");
    if (row.length > 0 && widthOf(text(row) + text(word)) > width) {
      rows.push(row);
      row = word.filter((c, k) => k > 0 || c.ch !== " ");
      while (row.length && row[0].ch === " ") row.shift();
    } else {
      row.push(...word);
    }
    i = j;
  }
  rows.push(row);
  return rows;
}
