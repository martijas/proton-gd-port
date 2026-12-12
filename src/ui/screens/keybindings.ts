// Key bindings: the list of actions and their keys, the popup that catches a
// new key, and the small popup with Export, Import and Reset.
//
// Opened from Options' Keys button. The game's Editor, Tools and View tabs
// bind the level editor's keys; the port has no editor, so those tabs are
// drawn where the game has them and say so when pressed. The bindings themselves live in the save
// (`keybinds`) and are read through src/input/keybinds.ts.
//
// [2209 KeybindingsLayer::init, setupTabs, buildContentForTab, actionsToShow;
//  KeybindCapturePopup::init, updateChordDisplay, updateConflictLabel, onSet,
//  onRemove; KeybindingsSettingsPopup::init, onExport, onImport, onReset]

import type { Game } from "../../game/game";
import {
  ACTIONS,
  actionName,
  bindChord,
  chordLabel,
  chordsFor,
  conflictsFor,
  encodeChord,
  exportKeybinds,
  isBindableCode,
  keybindsOf,
  parseKeybindsFile,
  unbindChord,
  actionsForChord,
  type KeybindAction,
  type KeybindTab,
  type KeybindTable,
} from "../../input/keybinds";
import { FRAMES } from "../art";
import { label, NO_ART, shade, spriteButton, TRANSPARENT, type ArtLookup } from "../chrome";
import type { Screen } from "../screen";
import { TABBED, tabbedPanel, tabRow, type Tab } from "../tabbedPopup";
import { TextField } from "../textField";
import { rect, type UiViewport } from "../viewport";
import { listMetrics, type Widget } from "../widgets";
import { ConfirmScreen, richText } from "./alert";
import { notInPort } from "../notInPort";

function artOf(game: Game): ArtLookup {
  return game.ui?.art ?? NO_ART;
}

function table(game: Game): KeybindTable {
  return keybindsOf(game.save.get());
}

/** Writes a new table to the save and tells whoever listens. */
function saveTable(game: Game, next: Record<string, string[]> | undefined): void {
  game.save.set((s) => {
    if (next) s.keybinds = next;
    else delete s.keybinds;
  });
  game.save.flush();
  game.save.settingsChanged?.("keybinds");
}

/** A bigFont caption on a frame that hugs it. [2209 ButtonSprite::create(caption, width, 0, scale, true, "bigFont.fnt", frame, height)] */
function chip(art: ArtLookup, id: string, x: number, y: number, text: string, opts: { frame: string; scale: number; h: number; anchorX?: number }): { widget: Widget; w: number } {
  const tw = art.measure?.("bigFont", text, { scale: opts.scale }).width ?? text.length * 20 * opts.scale;
  const w = Math.max(opts.h, tw + 12);
  const left = x - w * (opts.anchorX ?? 0.5);
  return {
    widget: { kind: "button", id, rect: rect(left, y - opts.h / 2, w, opts.h), frame: opts.frame, label: { text, font: "bigFont", scale: opts.scale }, labelOffset: { x: 0, y: 1 } },
    w,
  };
}

/** [2209 KeybindingsLayer::setupTabs: Gameplay, Practice, Editor, Tools, View, then search] */
const TABS: readonly (Tab & { actions?: KeybindTab; editor?: true })[] = [
  { id: "gameplay", label: "Gameplay", actions: "gameplay" },
  { id: "practice", label: "Practice", actions: "practice" },
  { id: "editor", label: "Editor", editor: true },
  { id: "tools", label: "Tools", editor: true },
  { id: "view", label: "View", editor: true },
  { id: "search", icon: FRAMES.searchIcon },
];

/** The tabs for the level editor's keys, which the port doesn't have: pressed as `tab:<id>`, they say so. */
export const KEYBIND_EDITOR_TABS: readonly string[] = TABS.filter((t) => t.editor).map((t) => t.id);

/**
 * Where the list and the search bar sit. The list fills the panel under the
 * tabs; on the search tab the bar takes its top.
 * [2209 KeybindingsLayer::init: scroll area 370 wide from cy-128 to cy+96,
 *  the bar a square02_small 370 x 30 at cy+80, the clear button 24 in from
 *  its right end, the settings gear 20 in from the top-right corner]
 */
export const KEYBIND_LAYOUT = {
  listW: TABBED.w - 30,
  listBottom: -128,
  listTop: 96,
  searchY: 80,
  searchH: 30,
  rowH: 34,
  boxH: 30,
  nameX: 10,
  nameScale: 0.4,
  chipScale: 0.4,
  chipH: 22,
  plus: { fromRight: 23, scale: 0.6, h: 22 },
} as const;

/** Which tab the bindings last showed, and the search, kept for the session. [2209 s_lastActiveTab, s_lastSearchText] */
const remembered = { tab: 0, search: "" };

export class KeybindingsScreen implements Screen {
  readonly name = "keybindings";
  readonly opaque = false;
  readonly ticksBelow = false;
  /** The Options popup hides while this is up. [2209 GameSettingsLayer::toggleVisibility(false)] */
  readonly hidesOpener = true;
  private tab = TABS[remembered.tab]?.editor ? 0 : remembered.tab;
  private scroll = 0;
  private field: TextField | null = null;

  constructor(private readonly game: Game) {}

  enter(): void {
    this.game.input.clear();
  }

  exit(): void {
    if (this.field) remembered.search = this.field.value;
    this.field?.dispose();
    this.field = null;
  }

  private get search(): string {
    return this.field?.value ?? remembered.search;
  }

  /** The actions this tab lists. [2209 KeybindingsLayer::actionsToShow] */
  actions(): KeybindAction[] {
    const t = TABS[this.tab];
    if (t.actions) return ACTIONS.filter((a) => a.tab === t.actions);
    const q = this.search.trim().toLowerCase();
    if (!q) return [...ACTIONS];
    const binds = table(this.game);
    return ACTIONS.filter((a) => a.name.toLowerCase().includes(q) || chordsFor(binds, a.id).some((c) => chordLabel(c).toLowerCase().includes(q)));
  }

  private listRect(view: UiViewport) {
    const L = KEYBIND_LAYOUT;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const top = TABS[this.tab].id === "search" ? L.searchY - L.searchH / 2 - 4 : L.listTop;
    return rect(cx - L.listW / 2, cy + L.listBottom, L.listW, top - L.listBottom);
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const L = KEYBIND_LAYOUT;
    const cx = view.width / 2;
    const cy = view.height / 2;
    const out: Widget[] = tabbedPanel(art, view);
    out.push(...tabRow(art, view, TABS, TABS[this.tab].id));
    out.push(...spriteButton(art, "settings", cx + TABBED.w / 2 - 20, cy + TABBED.h / 2 - 20, FRAMES.optionsSmall, { scale: 0.7 }));

    if (TABS[this.tab].id === "search") {
      const bar = rect(cx - L.listW / 2, cy + L.searchY - L.searchH / 2, L.listW, L.searchH);
      out.push({ kind: "panel", rect: bar, frame: FRAMES.offsetField, tint: { r: 0, g: 0, b: 0 }, alpha: 100 / 255 });
      out.push({ kind: "button", id: "searchField", rect: bar, label: { text: "", scale: 0 }, tint: TRANSPARENT });
      const text = this.search;
      const focused = this.field?.focused === true;
      if (text || focused) {
        const shown = focused ? `${text}_` : text;
        out.push(label(art, shown, cx, bar.y + bar.h / 2, { scale: Math.min(0.4, art.fit?.("bigFont", shown, L.listW - 60, 0.4) ?? 0.4) }));
      } else {
        out.push(label(art, "Search...", cx, bar.y + bar.h / 2, { scale: 0.4, tint: { r: 150, g: 150, b: 150 } }));
      }
      out.push(...spriteButton(art, "clearSearch", cx + L.listW / 2 - 24, cy + L.searchY, FRAMES.longButton07, { scale: 0.6 }));
    }

    const list = this.listRect(view);
    const binds = table(this.game);
    const rows = this.actions().map((a) => this.row(art, a, binds));
    out.push({ kind: "list", id: "binds", rect: list, rowSize: L.rowH, rows, scroll: this.scroll });
    return out;
  }

  /** One action: its name, a chip per chord, and +. [2209 KeybindingsLayer::buildContentForTab] */
  private row(art: ArtLookup, a: KeybindAction, binds: KeybindTable): Widget[] {
    const L = KEYBIND_LAYOUT;
    const y = L.rowH / 2;
    const out: Widget[] = [{ kind: "panel", rect: rect(0, (L.rowH - L.boxH) / 2, L.listW, L.boxH), frame: FRAMES.offsetField, tint: { r: 0, g: 0, b: 0 }, alpha: 70 / 255 }];
    const plusX = L.listW - L.plus.fromRight;
    out.push(chip(art, `add:${a.id}`, plusX, y, "+", { frame: FRAMES.button, scale: L.plus.scale, h: L.plus.h }).widget);
    // The chords, right to left from the +.
    let right = plusX - 16;
    const chords = chordsFor(binds, a.id);
    for (let i = chords.length - 1; i >= 0; i--) {
      const c = chip(art, `edit:${a.id}:${chords[i]}`, right, y, chordLabel(chords[i]), { frame: FRAMES.buttonRed, scale: L.chipScale, h: L.chipH, anchorX: 1 });
      out.push(c.widget);
      right -= c.w + 4;
    }
    const room = Math.max(40, right - L.nameX - 6);
    out.push(label(art, a.name, L.nameX, y, { scale: Math.min(L.nameScale, art.fit?.("bigFont", a.name, room, L.nameScale) ?? L.nameScale), anchorX: 0 }));
    return out;
  }

  private showTab(i: number): void {
    this.tab = i;
    remembered.tab = i;
    this.scroll = 0;
    if (TABS[i].id !== "search") this.field?.blur();
  }

  onPress(id: string): boolean {
    if (id === "close") {
      this.game.stack.pop();
      return true;
    }
    if (id.startsWith("tab:")) {
      const i = TABS.findIndex((t) => t.id === id.slice(4));
      if (i >= 0 && TABS[i].editor) notInPort(this.game);
      else if (i >= 0) this.showTab(i);
      return true;
    }
    if (id === "settings") {
      this.game.stack.push(new KeybindSettingsScreen(this.game));
      return true;
    }
    if (id === "searchField") {
      this.field ??= new TextField({ maxLength: 30, onSubmit: () => undefined });
      if (!this.field.value) this.field.value = remembered.search;
      this.field.focus();
      return true;
    }
    if (id === "clearSearch") {
      if (this.field) this.field.value = "";
      remembered.search = "";
      this.scroll = 0;
      return true;
    }
    if (id.startsWith("add:")) {
      this.game.stack.push(new KeybindCaptureScreen(this.game, Number(id.slice(4)), null));
      return true;
    }
    if (id.startsWith("edit:")) {
      const [, action, chord] = id.split(":");
      this.game.stack.push(new KeybindCaptureScreen(this.game, Number(action), chord ?? null));
      return true;
    }
    return false;
  }

  onDrag(id: string, _dx: number, dy: number): boolean {
    if (id !== "binds") return false;
    const rows = this.actions().map(() => []);
    const metrics = listMetrics({ kind: "list", id, rect: this.listRect(this.game.view), rowSize: KEYBIND_LAYOUT.rowH, rows, scroll: this.scroll });
    this.scroll = Math.max(0, Math.min(metrics.maxScroll, this.scroll + dy));
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (this.field?.focused) return true;
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}

/**
 * Catches a new chord for one action. The first press shows it; pressing the
 * same chord again, or Set, binds it. Opened from a chip it replaces that
 * chord, and Remove takes it off.
 * [2209 KeybindCapturePopup::init: 420 x 280 grey; the title "Edit Keybind",
 *  the action's name in bigFont 0.6 36 under the top, the chord in goldFont
 *  0.8 at 64, the status in bigFont 0.5 at 86; Set (GJ_button_01, 0.56) at
 *  -48 and Remove (GJ_button_06) at +48, 16 over the bottom]
 */
export class KeybindCaptureScreen implements Screen {
  readonly name = "keybindCapture";
  readonly opaque = false;
  readonly ticksBelow = false;
  private chord: string | null = null;
  private armed = false;
  private readonly mods = new Set<string>();

  constructor(
    private readonly game: Game,
    readonly action: number,
    /** The chord being edited, or null to add one. */
    readonly editing: string | null,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  /** What the status line says. [2209 KeybindCapturePopup::updateChordDisplay] */
  get status(): string {
    return this.chord ? "Press again to set" : "Press Keys...";
  }

  /** Who else has the chord. [2209 KeybindCapturePopup::updateConflictLabel] */
  get conflict(): string {
    if (!this.chord) return "";
    const binds = table(this.game);
    if (chordsFor(binds, this.action).includes(this.chord) && this.chord !== this.editing) return `Already used by ${actionName(this.action)}`;
    const clash = conflictsFor(binds, this.action, this.chord);
    if (clash.length > 0) return `Overrides ${clash.map(actionName).join(", ")}`;
    const others = actionsForChord(binds, this.chord).filter((a) => a !== this.action);
    if (others.length > 0) return `Used by ${others.map(actionName).join(", ")}`;
    return "";
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const W = 420;
    const H = 280;
    const box = rect(cx - W / 2, cy - H / 2, W, H);
    const top = cy + H / 2;
    const out: Widget[] = [
      shade(view, 100 / 255),
      { kind: "panel", rect: box, frame: FRAMES.panelWhite },
      { kind: "panel", rect: box, frame: FRAMES.panelGrey, tint: TABBED.tint },
      label(art, "Edit Keybind", cx, top - 16, { font: "goldFont", scale: 0.7 }),
      label(art, actionName(this.action), cx, top - 36, { scale: 0.6 }),
    ];
    const shown = this.chord ?? this.editing;
    if (shown) out.push(label(art, chordLabel(shown), cx, top - 64, { font: "goldFont", scale: 0.8 }));
    out.push(label(art, this.status, cx, top - 86, { scale: 0.5 }));
    const conflict = this.conflict;
    if (conflict) out.push(...richText(art, conflict.startsWith("Overrides") ? `<cr>${conflict}</c>` : conflict, cx, cy + 10, { font: "chatFont", scale: 0.8, maxWidth: W - 60, lineHeight: 18, align: "center" }));
    out.push(label(art, "Hold Ctrl, Alt or Shift with a key to use them together.", cx, cy - 40, { font: "chatFont", scale: 0.6, alpha: 0.6 }));

    const by = cy - H / 2 + 16;
    const canSet = this.chord !== null;
    const set = chip(art, "set", cx - 48, by, "Set", { frame: FRAMES.button, scale: 0.56, h: 22 }).widget;
    if (set.kind === "button") set.enabled = canSet;
    out.push(set);
    if (!canSet && set.kind === "button") out.push({ kind: "fill", rect: set.rect, tint: { r: 0, g: 0, b: 0 }, alpha: 0.4 });
    if (this.editing) out.push(chip(art, "remove", cx + 48, by, "Remove", { frame: FRAMES.buttonPink, scale: 0.56, h: 22 }).widget);
    out.push(...spriteButton(art, "close", cx - W / 2, top, FRAMES.close, { scale: 0.7, sizeMult: 1.2 }));
    return out;
  }

  /** Binds the caught chord. [2209 KeybindCapturePopup::onSet] */
  private commit(): void {
    if (!this.chord) return;
    let binds: KeybindTable = table(this.game);
    if (this.editing && this.editing !== this.chord) binds = unbindChord(binds, this.action, this.editing);
    saveTable(this.game, bindChord(binds, this.action, this.chord));
    this.game.stack.pop();
  }

  onPress(id: string): boolean {
    switch (id) {
      case "close":
        this.game.stack.pop();
        return true;
      case "set":
        this.commit();
        return true;
      case "remove":
        if (this.editing) saveTable(this.game, unbindChord(table(this.game), this.action, this.editing));
        this.game.stack.pop();
        return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (/^(Control|Alt|Shift|Meta|OS)(Left|Right)$/.test(code)) {
      if (down) this.mods.add(code.replace(/(Left|Right)$/, ""));
      else this.mods.delete(code.replace(/(Left|Right)$/, ""));
      return true;
    }
    if (!down) return true;
    if (code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    if (!isBindableCode(code)) return true;
    const chord = encodeChord(code, this.mods.has("Control") || this.mods.has("Meta") || this.mods.has("OS"), this.mods.has("Alt"), this.mods.has("Shift"));
    if (this.armed && chord === this.chord) {
      this.commit();
      return true;
    }
    this.chord = chord;
    this.armed = true;
    return true;
  }
}

/** Export, Import and Reset. [2209 KeybindingsLayer::settingsEntries; KeybindingsSettingsPopup::init: GJ_square01 260 wide, buttons 38 apart] */
export class KeybindSettingsScreen implements Screen {
  readonly name = "keybindSettings";
  readonly opaque = false;
  readonly ticksBelow = false;

  constructor(private readonly game: Game) {}

  enter(): void {
    this.game.input.clear();
  }

  build(view: UiViewport): Widget[] {
    const art = artOf(this.game);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const entries = ["Export", "Import", "Reset"];
    const h = 62 + entries.length * 38 + 10;
    const top = cy + h / 2;
    const out: Widget[] = [
      shade(view, 100 / 255),
      { kind: "panel", rect: rect(cx - 130, cy - h / 2, 260, h), frame: FRAMES.panel },
      label(art, "Keybind Settings", cx, top - 20, { font: "goldFont", scale: 0.7 }),
    ];
    entries.forEach((e, i) => {
      const b = chip(art, e.toLowerCase(), cx, top - 62 - i * 38, e, { frame: FRAMES.button, scale: 0.7, h: 28 }).widget;
      if (b.kind === "button") b.rect = rect(cx - 70, b.rect.y, 140, b.rect.h);
      out.push(b);
    });
    out.push(...spriteButton(art, "close", cx - 120, top - 10, FRAMES.close, { scale: 0.7, sizeMult: 1.2 }));
    return out;
  }

  private alert(title: string, text: string): void {
    this.game.stack.push(new ConfirmScreen(this.game, { title, text, cancel: "OK", ok: "OK", onOk: () => undefined }));
  }

  /** [2209 KeybindingsSettingsPopup::onExport] */
  private exportFile(): void {
    try {
      const blob = new Blob([exportKeybinds(table(this.game))], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "keybinds.json";
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.game.say("Bindings exported.");
    } catch {
      this.alert("Export Failed", "Could not write the file.");
    }
  }

  /** [2209 KeybindingsSettingsPopup::onImport] */
  private importFile(): void {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) return;
      void file.text().then((text) => {
        const parsed = parseKeybindsFile(text);
        if (!parsed) {
          this.alert("Import Failed", "File is invalid, empty, or from a newer version.");
          return;
        }
        const unknown = parsed.unknown > 0 ? ` <cr>(${parsed.unknown} unknown skipped)</c>` : "";
        this.game.stack.push(
          new ConfirmScreen(this.game, {
            title: "Import Keybinds",
            text: `Replace current keybinds with <cy>${parsed.actions}</c> actions from file?${unknown}`,
            cancel: "Cancel",
            ok: "Replace",
            width: 380,
            onOk: () => saveTable(this.game, parsed.binds),
          }),
        );
      });
    });
    input.click();
  }

  onPress(id: string): boolean {
    switch (id) {
      case "close":
        this.game.stack.pop();
        return true;
      case "export":
        this.exportFile();
        return true;
      case "import":
        this.importFile();
        return true;
      case "reset":
        // [2209 KeybindingsSettingsPopup::onReset]
        this.game.stack.push(
          new ConfirmScreen(this.game, { title: "Reset Keybinds", text: "Reset all keybinds to <cy>default</c>?", cancel: "Cancel", ok: "Reset", width: 380, onOk: () => saveTable(this.game, undefined) }),
        );
        return true;
    }
    return false;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") {
      this.game.stack.pop();
      return true;
    }
    return false;
  }
}
