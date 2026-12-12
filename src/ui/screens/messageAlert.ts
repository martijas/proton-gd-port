// The game's alert with one button: a gold title, coloured chatFont lines and
// a green OK, in the blue rounded square every FLAlertLayer is drawn in.
//
// [2209 FLAlertLayer::init: square01_001.png 9-slice, the title goldFont
//  limited to width - 30 at 0.9, the text a chatFont TextArea
//  (width - 60) * 1.1 wide with lines 20 apart, ButtonSprite width 90]

import type { Game } from "../../game/game";
import { FRAMES } from "../art";
import { label, NO_ART, shade } from "../chrome";
import type { Screen } from "../screen";
import type { UiViewport } from "../viewport";
import type { Widget } from "../widgets";
import { alertButton, alertLayout, richLineCount, richText, type RichTextOptions } from "./alert";

/** The alert text's line height. [2209 FLAlertLayer::init: TextArea line 20] */
const LINE = 20;

export interface MessageOptions {
  title: string;
  /** May carry `<cX>` colour tags. */
  text: string;
  /** The panel's width; the game's alerts are 300 unless they say otherwise. */
  width?: number;
  button?: string;
}

/**
 * The lines' worth of height the panel grows by: the TextArea measures from
 * the first line to the last, so one line fewer than it shows.
 * [2209 FLAlertLayer::init: TextArea height + 120, at least 140]
 */
export function alertTextSpan(lines: number): number {
  return Math.max(0, lines - 1);
}

/** A message and an OK. Escape, Enter and Space close it too. */
export class MessageAlertScreen implements Screen {
  readonly name = "messageAlert";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(
    private readonly game: Game,
    private readonly opts: MessageOptions,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = this.game.ui?.art ?? NO_ART;
    const width = this.opts.width ?? 300;
    const button = this.opts.button ?? "OK";
    const textOpts: RichTextOptions = { font: "chatFont", scale: 1, maxWidth: (width - 60) * 1.1, lineHeight: LINE, align: "center" };
    const lines = richLineCount(art, this.opts.text, textOpts);
    const buttonW = (art.measure?.("goldFont", button, { scale: 1 }).width ?? 90) + 15;
    // The panel grows with the TextArea's height, which is the distance from
    // the first line to the last, (lines - 1) * 20, not lines * 20: a two-line
    // alert keeps the 140 minimum, a five-line one is 200. [2209 FLAlertLayer::init:
    // TextArea height + 120, at least 140; meas levels-info-alert, levels-tower-info,
    // levels-clubstep-locked-alert]
    const at = alertLayout(view, width, alertTextSpan(lines), [Math.min(buttonW, 105)]);
    const cx = view.width / 2;
    const titleScale = art.fit?.("goldFont", this.opts.title, width - 30, 0.9) ?? 0.9;
    return [
      shade(view, 150 / 255),
      { kind: "panel", rect: at.panel, frame: FRAMES.squareLight },
      label(art, this.opts.title, cx, at.titleTop, { font: "goldFont", scale: Math.max(0.4, titleScale), anchorY: 1 }),
      ...richText(art, this.opts.text, cx, at.textMid + (lines * LINE) / 2, textOpts),
      alertButton(art, "alert:ok", at.buttonXs[0], at.buttonY, button),
    ];
  }

  onPress(id: string): boolean {
    if (id === "alert:ok") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && (code === "Escape" || code === "Enter" || code === "Space")) {
      this.game.stack.pop();
      return true;
    }
    // Everything under an alert waits for it.
    return true;
  }
}
