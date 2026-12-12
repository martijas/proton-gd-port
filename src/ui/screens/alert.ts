// The game's alert with two buttons, and the coloured text it and the news
// write in.
//
// FLAlertLayer is the game's one popup for a question: a title in gold, the
// text in chatFont with its colour tags, and a row of buttons along the
// bottom. The menu asks with it before leaving for Newgrounds, and the news
// before opening a link.
// [2209 FLAlertLayer::init (width, title, text, button 1, button 2);
//  MultilineBitmapFont::readColorInfo for the tags]

import type { Game } from "../../game/game";
import { FRAMES, type FontName } from "../art";
import { label, NO_ART, shade, type ArtLookup } from "../chrome";
import type { Tint } from "../draw";
import type { Screen } from "../screen";
import { rect, type UiViewport } from "../viewport";
import type { Widget } from "../widgets";

/**
 * The colour each `<cX>` tag turns the text, and red for a letter it does not
 * know. [2209 MultilineBitmapFont::readColorInfo]
 */
export const TAG_COLOURS: Readonly<Record<string, Tint>> = {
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
const UNKNOWN_TAG: Tint = { r: 255, g: 0, b: 0 };

/** One character of tagged text and the colour it is drawn in (null: the text's own). */
interface TintedChar {
  ch: string;
  tint: Tint | null;
}

/** Text with its `<cX>…</c>` tags taken out and each character's colour kept. */
export function parseColourTags(text: string): TintedChar[] {
  const out: TintedChar[] = [];
  let tint: Tint | null = null;
  for (let i = 0; i < text.length; ) {
    const open = /^<c([a-z])>/.exec(text.slice(i, i + 4));
    if (open) {
      tint = TAG_COLOURS[open[1]] ?? UNKNOWN_TAG;
      i += 4;
      continue;
    }
    if (text.startsWith("</c>", i)) {
      tint = null;
      i += 4;
      continue;
    }
    out.push({ ch: text[i], tint });
    i++;
  }
  return out;
}

/** The tags gone, for measuring. */
export function stripColourTags(text: string): string {
  return parseColourTags(text)
    .map((c) => c.ch)
    .join("");
}

export interface RichTextOptions {
  font?: FontName;
  scale?: number;
  /** Wrap at this width, in units on screen. */
  maxWidth?: number;
  /** How far apart the lines are, on screen. */
  lineHeight: number;
  align?: "left" | "center";
  tint?: Tint;
  alpha?: number;
}

/**
 * Tagged text broken into the lines it wraps to, each a list of characters.
 *
 * Measured the way the game's TextArea measures before it is scaled: each
 * character's advance at the face's own size, rounded down, with no kerning,
 * against the width divided by the scale. The rounding is why the game keeps
 * "Visit Newgrounds to find awesome music?" on one line of a 300-wide alert
 * when its drawn width is a little over the limit.
 *
 * A line ends at the character that brings it to the limit, not past it, so
 * what stays on a line is strictly narrower than the limit; only the text's
 * very last character is let through, since the game checks for the end
 * first. [2209 MultilineBitmapFont::stringWithMaxWidth: iVar6 = (int)(width +
 *  scale * advance); the end of the string, then `param_2 <= width` breaks]
 */
export function wrapRich(art: ArtLookup, text: string, opts: RichTextOptions): TintedChar[][] {
  const font = opts.font ?? "chatFont";
  const scale = opts.scale ?? 1;
  const limit = opts.maxWidth === undefined ? undefined : opts.maxWidth / scale;
  const advance = new Map<string, number>();
  const charWidth = (ch: string): number => {
    let w = advance.get(ch);
    if (w === undefined) {
      w = Math.floor(art.measure?.(font, ch, { scale: 1 }).width ?? 8);
      advance.set(ch, w);
    }
    return w;
  };
  const width = (s: TintedChar[]): number => s.reduce((sum, c) => sum + charWidth(c.ch), 0);
  const lines: TintedChar[][] = [];
  const chars = parseColourTags(text);
  let paragraph: TintedChar[] = [];
  const paragraphs: TintedChar[][] = [];
  for (const c of chars) {
    if (c.ch === "\n") {
      paragraphs.push(paragraph);
      paragraph = [];
    } else paragraph.push(c);
  }
  paragraphs.push(paragraph);
  // Whether a run fits: narrower than the limit, the text's last character aside.
  const fits = (run: TintedChar[], last: boolean): boolean => width(last ? run.slice(0, -1) : run) < (limit ?? Infinity);
  paragraphs.forEach((p, pi) => {
    const lastParagraph = pi === paragraphs.length - 1;
    if (limit === undefined || fits(p, lastParagraph)) {
      lines.push(p);
      return;
    }
    // Words, each with the space before it, so a line keeps its own spacing.
    let line: TintedChar[] = [];
    let word: TintedChar[] = [];
    const place = (end: boolean): void => {
      if (word.length === 0) return;
      const candidate = line.length === 0 ? word.filter((c, i) => i > 0 || c.ch !== " ") : [...line, ...word];
      if (line.length === 0 || fits(candidate, end && lastParagraph)) {
        line = candidate;
      } else {
        lines.push(line);
        line = word.filter((c, i) => i > 0 || c.ch !== " ");
      }
      word = [];
    };
    for (const c of p) {
      if (c.ch === " ") place(false);
      word.push(c);
    }
    place(true);
    lines.push(line);
  });
  return lines;
}

/**
 * Tagged text as widgets, its top edge at `top`: each line a run of labels,
 * one per colour, laid end to end.
 */
export function richText(art: ArtLookup, text: string, x: number, top: number, opts: RichTextOptions): Widget[] {
  const font = opts.font ?? "chatFont";
  const scale = opts.scale ?? 1;
  const glyphH = art.measure?.(font, "A", { scale }).height ?? opts.lineHeight;
  const out: Widget[] = [];
  wrapRich(art, text, opts).forEach((line, i) => {
    const measure = (s: string): number => art.measure?.(font, s, { scale }).width ?? s.length * 8 * scale;
    const all = line.map((c) => c.ch).join("");
    let pen = opts.align === "center" ? x - measure(all) / 2 : x;
    const y = top - (i + 1) * opts.lineHeight + (opts.lineHeight - glyphH) / 2;
    let start = 0;
    for (let j = 1; j <= line.length; j++) {
      if (j < line.length && line[j].tint === line[start].tint) continue;
      const run = line
        .slice(start, j)
        .map((c) => c.ch)
        .join("");
      out.push({ kind: "text", x: pen, y, text: run, font, scale, tint: line[start].tint ?? opts.tint, alpha: opts.alpha });
      pen += measure(run);
      start = j;
    }
  });
  return out;
}

/** How many lines tagged text wraps to. */
export function richLineCount(art: ArtLookup, text: string, opts: RichTextOptions): number {
  return wrapRich(art, text, opts).length;
}

/** The game's text button, as an alert builds it: gold on green, hugging its caption. [2209 ButtonSprite::create(caption, 90, …)] */
export function alertButton(art: ArtLookup, id: string, x: number, y: number, caption: string): Widget {
  const w = alertButtonWidth(art, caption);
  const scale = art.fit?.("goldFont", caption, ALERT_BUTTON.caption, 1) ?? 1;
  return {
    kind: "button",
    id,
    rect: rect(x - w / 2, y - ALERT_BUTTON.h / 2, w, ALERT_BUTTON.h),
    frame: FRAMES.button,
    label: { text: caption, font: "goldFont", scale },
    labelOffset: { x: -3, y: 1.5 },
  };
}

/**
 * The caption's room, and how much the frame adds round it.
 * [2209 FLAlertLayer::init: ButtonSprite width 90] [meas: frame on
 *  main-menu-newgrounds.png, "Cancel" 105 and "Open" 81 wide, 30 tall]
 */
const ALERT_BUTTON = { caption: 90, pad: 21, h: 30 };

function alertButtonWidth(art: ArtLookup, caption: string): number {
  const natural = art.measure?.("goldFont", caption, { scale: 1 }).width ?? ALERT_BUTTON.caption;
  return Math.min(natural, ALERT_BUTTON.caption) + ALERT_BUTTON.pad;
}

/**
 * Where an alert puts its pieces: the panel grows with the text and is never
 * under 140 tall; the title hangs 15 under its top, the text sits 5 over its
 * middle, the buttons 30 over its bottom, at most 15 apart.
 * [2209 FLAlertLayer::init]
 */
export function alertLayout(view: UiViewport, width: number, textLines: number, buttonWidths: readonly number[]) {
  const textH = textLines * ALERT_LINE;
  const h = Math.max(140, textH + 120);
  const cx = view.width / 2;
  const bottom = (view.height - h) / 2;
  const total = buttonWidths.reduce((a, b) => a + b, 0);
  const gap = buttonWidths.length > 1 ? Math.min(15, (width - total) / 2) : 0;
  const row = total + gap * (buttonWidths.length - 1);
  const xs: number[] = [];
  let x = cx - row / 2;
  for (const w of buttonWidths) {
    xs.push(x + w / 2);
    x += w + gap;
  }
  return { panel: rect(cx - width / 2, bottom, width, h), titleTop: bottom + h - 15, textMid: bottom + h / 2 + 5, buttonY: bottom + 30, buttonXs: xs };
}

/** The alert text's line height at its own scale of 1. [2209 FLAlertLayer::init: TextArea line 20] */
const ALERT_LINE = 20;

/**
 * The lines' worth of height the panel grows by: the TextArea measures from
 * the first line to the last, so one line fewer than it shows.
 * [2209 FLAlertLayer::init: TextArea height + 120, at least 140]
 */
export function alertTextSpan(lines: number): number {
  return Math.max(0, lines - 1);
}

export interface ConfirmOptions {
  title: string;
  /** May carry `<cX>` colour tags. */
  text: string;
  cancel: string;
  ok: string;
  /** The panel's width. The game's alerts are 300 unless they say otherwise. */
  width?: number;
  onOk: () => void;
}

/** A question with two answers. The second button does the thing; the first and Escape do nothing. */
export class ConfirmScreen implements Screen {
  readonly name = "confirm";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    private readonly game: Game,
    private readonly opts: ConfirmOptions,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = this.game.ui?.art ?? NO_ART;
    const width = this.opts.width ?? 300;
    const textOpts: RichTextOptions = { font: "chatFont", scale: 1, maxWidth: (width - 60) * 1.1, lineHeight: ALERT_LINE, align: "center" };
    const lines = richLineCount(art, this.opts.text, textOpts);
    // The panel grows with the TextArea's height, (lines - 1) * 20. [2209 FLAlertLayer::init]
    const at = alertLayout(view, width, alertTextSpan(lines), [alertButtonWidth(art, this.opts.cancel), alertButtonWidth(art, this.opts.ok)]);
    const cx = view.width / 2;
    const titleScale = art.fit?.("goldFont", this.opts.title, width - 30, 0.9) ?? 0.9;
    return [
      shade(view, 150 / 255),
      { kind: "panel", rect: at.panel, frame: FRAMES.squareLight },
      label(art, this.opts.title, cx, at.titleTop, { font: "goldFont", scale: Math.max(0.4, titleScale), anchorY: 1 }),
      ...richText(art, this.opts.text, cx, at.textMid + (lines * ALERT_LINE) / 2, textOpts),
      alertButton(art, "confirm:cancel", at.buttonXs[0], at.buttonY, this.opts.cancel),
      alertButton(art, "confirm:ok", at.buttonXs[1], at.buttonY, this.opts.ok),
    ];
  }

  onPress(id: string): boolean {
    if (id === "confirm:cancel") {
      this.game.stack.pop();
      return true;
    }
    if (id === "confirm:ok") {
      this.game.stack.pop();
      this.opts.onOk();
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    // Everything under an alert waits for it.
    return true;
  }
}
