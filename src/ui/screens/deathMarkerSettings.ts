// The Death Markers popup: how often markers show and how slowly, nine
// switches, and clearing the level's markers.
// [2209 DeathMarkerSettingsPopup::init, onClearMarkers]

import { clearMarkerData } from "../../deathTracker/data";
import {
  FREQUENCY_NAMES,
  frequencyToSlider,
  sliderToFrequency,
  sliderToTimescale,
  timescaleToSlider,
  type DeathOptions,
} from "../../deathTracker/options";
import { deathOptionsOf, editTracker, trackerOf, type TrackedLevel } from "../../deathTracker/run";
import type { Game } from "../../game/game";
import { FRAMES } from "../art";
import { label, NO_ART, shade, spriteButton, type ArtLookup } from "../chrome";
import type { Screen } from "../screen";
import { rect, type UiViewport } from "../viewport";
import { sliderValueAt, type Widget } from "../widgets";
import { ConfirmScreen } from "./alert";
import { MessageAlertScreen } from "./messageAlert";

type Flag = "local" | "global" | "switchColour" | "noAnim" | "noSound" | "disabled" | "hideLabels" | "limitedLabels" | "live";

/**
 * The switches, two to a row, with what each info button says.
 * [2209 DeathMarkerSettingsPopup::init: rows at top - 102, -134, -166, -198,
 *  -230; left at cx - 130, right at cx + 26]
 */
export const MARKER_TOGGLES: ReadonlyArray<{ flag: Flag; text: string; info: string; row: number; right: boolean }> = [
  { flag: "local", text: "Local Markers", info: "Shows your own deaths as markers in the level.", row: 0, right: false },
  { flag: "global", text: "Global Markers", info: "Shows where all players die. Downloaded automatically for online levels.", row: 0, right: true },
  { flag: "switchColour", text: "Switch Color", info: "Tints your local markers with your primary color instead of your secondary color.", row: 1, right: false },
  { flag: "noAnim", text: "Disable Anim", info: "Markers appear instantly when you die, without the pop-in animation.", row: 1, right: true },
  { flag: "noSound", text: "Disable Sound", info: "Mutes the marker pop-in sound.", row: 2, right: false },
  { flag: "disabled", text: "Disable Markers", info: "Hides all death markers.", row: 2, right: true },
  { flag: "hideLabels", text: "Hide Labels", info: "Hides the count and rate labels.", row: 3, right: false },
  { flag: "limitedLabels", text: "Limited Labels", info: "Only shows the global label where you died. Ignored in the editor.", row: 3, right: true },
  {
    flag: "live",
    text: "Live Markers",
    info: "Markers stay visible while you play. Deaths appear instantly with no respawn delay. <cy>Frequency</c> is ignored.",
    row: 4,
    right: false,
  },
];

const INFO_TEXT =
  "<cg>Local Markers:</c> Your deaths.\n<cl>Label counts your deaths near that spot.</c>\n \n<cr>Global Markers:</c> Online players.\n" +
  "<cl>No Progress triggers in this level, less info:</c>\n<cr>Skull%</c> of all players died here.\n<cr>Wall%</c> of the players that died here never beat the level.";

const FREQUENCY_INFO =
  "How often markers show when you die.\nLower settings only show them for <cy>new bests</c>, <cy>repeated deaths</c> at one spot, or spots <cy>deadly to everyone</c>.\n<cl>Always</c> shows them on every death.";
const TIMESCALE_INFO = "Scales the <cy>respawn hold</c> and the delay between markers, <cl>0.5x</c> to <cl>2.0x</c>. Animations are not affected.";

/** The popup's size. [2209 DeathMarkerSettingsPopup::init: 360 x 300] */
const POPUP = { w: 360, h: 300 };
/** The sliders: the settings screen's groove at 0.65. */
const SLIDER = { w: 210 * 0.65, h: 16 * 0.65, inset: 4 * 0.65, bar: 8 * 0.65 };

export class DeathMarkerSettingsScreen implements Screen {
  readonly name = "deathMarkerSettings";
  readonly opaque = false;
  readonly ticksBelow = false;
  readonly freezesLevel = true;
  private toast: number | null = null;

  constructor(
    private readonly game: Game,
    /** The level being played, whose markers Clear Markers clears. */
    private readonly level: TrackedLevel | null,
  ) {}

  enter(): void {
    this.game.input.clear();
  }

  private options(): DeathOptions {
    return deathOptionsOf(this.game.save.get());
  }

  private change(edit: (o: DeathOptions) => void): void {
    this.game.save.set((s) => {
      const o = { ...deathOptionsOf(s) };
      edit(o);
      s.deathOptions = o;
    });
  }

  build(view: UiViewport): Widget[] {
    const art: ArtLookup = this.game.ui?.art ?? NO_ART;
    const o = this.options();
    const cx = view.width / 2;
    const cy = view.height / 2;
    const top = cy + POPUP.h / 2;
    const out: Widget[] = [
      shade(view, 150 / 255),
      { kind: "panel", rect: rect(cx - POPUP.w / 2, cy - POPUP.h / 2, POPUP.w, POPUP.h), frame: FRAMES.panel },
      // [2209 SetupTriggerPopup::addTitle: bigFont at 0.5, 14 under the top; the close at 0.8]
      label(art, "Death Markers", cx, top - 14, { scale: 0.5 }),
      ...spriteButton(art, "dm:close", cx - POPUP.w / 2 + 8, top - 12, FRAMES.close, { scale: 0.8, sizeMult: 1.5 }),
      ...spriteButton(art, "dm:info", cx + POPUP.w / 2 - 16, top - 16, FRAMES.infoIcon, { scale: 0.9 }),
    ];

    // Frequency and Timescale, their values and sliders.
    const rowY = top - 44;
    const fx = cx - 84;
    out.push(label(art, "Frequency:", fx + 8, rowY, { font: "goldFont", scale: 0.45, anchorX: 1 }));
    out.push(label(art, FREQUENCY_NAMES[o.frequency], fx + 12, rowY, { scale: 0.4, anchorX: 0 }));
    out.push(...spriteButton(art, "dm:info:frequency", fx - 62, rowY, FRAMES.infoIcon, { scale: 0.5 }));
    out.push(...slider("dm:frequency", fx, top - 70, frequencyToSlider(o.frequency)));
    const tx = cx + 92;
    out.push(label(art, "Timescale:", tx + 13, rowY, { font: "goldFont", scale: 0.45, anchorX: 1 }));
    out.push(label(art, `${(o.timescale / 100).toFixed(1)}x`, tx + 17, rowY, { scale: 0.4, anchorX: 0 }));
    out.push(...spriteButton(art, "dm:info:timescale", tx - 57, rowY, FRAMES.infoIcon, { scale: 0.5 }));
    out.push(...slider("dm:timescale", tx, top - 70, timescaleToSlider(o.timescale)));

    for (const t of MARKER_TOGGLES) {
      const x = t.right ? cx + 26 : cx - 130;
      const y = top - 102 - t.row * 32;
      out.push(...spriteButton(art, `dm:toggle:${t.flag}`, x, y, o[t.flag] ? FRAMES.checkOn : FRAMES.checkOff, { scale: 0.62 }));
      out.push(label(art, t.text, x + 20, y, { scale: 0.33, anchorX: 0 }));
      out.push(...spriteButton(art, `dm:info:${t.flag}`, x - 16, y + 13, FRAMES.infoIcon, { scale: 0.5 }));
    }

    // [2209 DeathMarkerSettingsPopup::init: ButtonSprite("Clear Markers", 110, 0.6, bigFont, GJ_button_06, 30) at 0.85]
    const text = "Clear Markers";
    const natural = art.measure?.("bigFont", text, { scale: 0.6 }).width ?? 100;
    const fit = Math.min(1, 110 / natural);
    const bw = (natural * fit + 14) * 0.85;
    out.push({
      kind: "button",
      id: "dm:clear",
      rect: rect(cx - bw / 2, top - 266 - (30 * 0.85) / 2, bw, 30 * 0.85),
      frame: FRAMES.buttonPink,
      label: { text, font: "bigFont", scale: 0.6 * fit * 0.85 },
    });

    if (this.toast !== null) {
      const t = (performance.now() - this.toast) / 1000;
      if (t > 1.6) this.toast = null;
      else out.push(label(art, "Death markers cleared", cx, cy, { scale: 0.6, alpha: t < 1.2 ? 1 : 1 - (t - 1.2) / 0.4 }));
    }
    return out;
  }

  onPress(id: string): boolean {
    if (id === "dm:close") {
      this.game.stack.pop();
      return true;
    }
    if (id === "dm:info") return this.info("Death Markers", INFO_TEXT);
    if (id === "dm:info:frequency") return this.info("Frequency", FREQUENCY_INFO);
    if (id === "dm:info:timescale") return this.info("Timescale", TIMESCALE_INFO);
    if (id.startsWith("dm:info:")) {
      const t = MARKER_TOGGLES.find((x) => x.flag === id.slice(8));
      if (t) return this.info(t.text, t.info);
    }
    if (id.startsWith("dm:toggle:")) {
      const flag = id.slice(10) as Flag;
      this.change((o) => {
        o[flag] = !o[flag];
      });
      return true;
    }
    if (id === "dm:clear") {
      this.game.stack.push(
        new ConfirmScreen(this.game, {
          title: "Clear Markers",
          text: "Clear your saved <cb>death markers</c> for this level? Death stats are not affected. This cannot be undone.",
          cancel: "Cancel",
          ok: "Clear",
          width: 320,
          onOk: () => this.clear(),
        }),
      );
      return true;
    }
    return true;
  }

  /** [2209 GJGameLevel::clearDeathMarkerData, and the level's live cells] */
  private clear(): void {
    const level = this.level;
    if (level && trackerOf(this.game.save.get(), level)) editTracker(this.game.save, level, clearMarkerData);
    this.game.save.flush();
    const run = this.game.run;
    if (run?.tracker && level && run.id === level.id) run.tracker.clearCells();
    this.toast = performance.now();
  }

  private info(title: string, text: string): boolean {
    this.game.stack.push(new MessageAlertScreen(this.game, { title, text, width: 300 }));
    return true;
  }

  onDrag(id: string, _dx: number, _dy: number, x: number): boolean {
    if (id !== "dm:frequency" && id !== "dm:timescale") return false;
    const widget = this.build(this.game.view).find((w) => w.kind === "slider" && w.id === id);
    if (!widget || widget.kind !== "slider") return true;
    const v = sliderValueAt(widget, x);
    this.change((o) => {
      if (id === "dm:frequency") o.frequency = sliderToFrequency(v);
      else o.timescale = sliderToTimescale(v);
    });
    return true;
  }

  onKey(code: string, down: boolean): boolean {
    if (down && code === "Escape") this.game.stack.pop();
    return true;
  }
}

/** A slider with its blue fill, centred on (cx, y), at the popup's 0.65. */
function slider(id: string, cx: number, y: number, value: number): Widget[] {
  const v = Math.max(0, Math.min(1, value));
  const groove = rect(cx - SLIDER.w / 2, y - SLIDER.h / 2, SLIDER.w, SLIDER.h);
  const inner = SLIDER.w - SLIDER.inset * 2;
  return [
    { kind: "fill", rect: rect(groove.x + SLIDER.inset, y - SLIDER.bar / 2, inner * v, SLIDER.bar), frame: FRAMES.sliderBar },
    { kind: "slider", id, rect: groove, value: v, scale: 0.65 },
  ];
}
