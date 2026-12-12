// Small popups the online screens share: typing a page number or a name to
// find, and the info alerts.
//
// [2209 SetIDPopup::init ("Go to Page", "Go"); SetTextPopup::init ("Find
//  Level", "Search"); LevelBrowserLayer::onGoToPage, onSearch]

import type { Game } from "../../../game/game";
import { FRAMES } from "../../art";
import { label, NO_ART, popup, shade, TRANSPARENT, type ArtLookup } from "../../chrome";
import type { Tint } from "../../draw";
import type { Screen } from "../../screen";
import { TextField } from "../../textField";
import { rect, type UiViewport } from "../../viewport";
import type { Widget } from "../../widgets";
import { MessageAlertScreen } from "../messageAlert";

const PLACEHOLDER: Tint = { r: 150, g: 150, b: 150 };

export interface TextEntryOptions {
  title: string;
  /** What the field says while empty. */
  placeholder?: string;
  value?: string;
  button: string;
  digitsOnly?: boolean;
  maxLength?: number;
  onOk: (value: string) => void;
}

/** A small window with one field and one button. */
export class TextEntryPopup implements Screen {
  readonly name = "textEntry";
  readonly opaque = false;
  readonly ticksBelow = false;
  private readonly field: TextField;

  constructor(
    private readonly game: Game,
    private readonly opts: TextEntryOptions,
  ) {
    this.field = new TextField({
      maxLength: opts.maxLength ?? (opts.digitsOnly ? 6 : 20),
      onSubmit: () => this.ok(),
      allowed: opts.digitsOnly ? /[0-9]/ : /[A-Za-z0-9 ]/,
    });
    this.field.value = opts.value ?? "";
  }

  exit(): void {
    this.field.dispose();
  }

  private ok(): void {
    const value = this.field.value.trim();
    this.game.stack.pop();
    this.opts.onOk(value);
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const box = rect(cx - 110, cy - 75, 220, 150);
    const out: Widget[] = [shade(view, 150 / 255), ...popup(art, box)];
    out.push(label(art, this.opts.title, cx, cy + 50, { font: "goldFont", scale: art.fit?.("goldFont", this.opts.title, 180, 0.8) ?? 0.8 }));
    out.push({ kind: "panel", rect: rect(cx - 80, cy - 10, 160, 30), frame: FRAMES.offsetField, tint: { r: 0, g: 0, b: 0 }, alpha: 0.4 });
    out.push({ kind: "button", id: "field", rect: rect(cx - 80, cy - 10, 160, 30), label: { text: "", scale: 0 }, tint: TRANSPARENT });
    const value = this.field.value;
    const focused = this.field.focused;
    const caret = focused && Math.floor(performance.now() / 500) % 2 === 0 ? "|" : "";
    const shown = value || focused ? value + caret : (this.opts.placeholder ?? "");
    out.push(label(art, shown, cx, cy + 5, { scale: art.fit?.("bigFont", shown || " ", 150, 0.6) ?? 0.6, tint: value || focused ? undefined : PLACEHOLDER }));
    out.push({ kind: "button", id: "ok", rect: rect(cx - 40, cy - 60, 80, 30), frame: FRAMES.button, label: { text: this.opts.button, font: "goldFont", scale: 0.8 } });
    return out;
  }

  onPress(id: string): boolean {
    if (id === "field") {
      this.field.focus();
      return true;
    }
    this.field.blur();
    if (id === "close") this.game.stack.pop();
    else if (id === "ok") this.ok();
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.game.stack.pop();
    return true;
  }
}

/** A titled message with OK, as the info buttons open. */
export function showInfo(game: Game, title: string, text: string, width = 380): void {
  game.stack.push(new MessageAlertScreen(game, { title, text, width }));
}
