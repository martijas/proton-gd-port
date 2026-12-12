// The game's grey tabbed popup, as Options and the key bindings draw it: a
// 400 x 280 panel with a white edge, a row of tab buttons along its top, the
// close button on its top-left corner, and page arrows either side when a tab
// has more than one page.
//
// [2209 SetupTriggerPopup::init(400, 280, square type 7) and setCustomBGColor:
//  GJ_square07 under GJ_square06 tinted (80, 87, 105);
//  TabbedPopupLayer::addCloseButton: GJ_closeBtn_001 at 0.7, sizeMult 1.2, on
//  the corner; createTabButtons(top - 20, 58, gap 4, 0.266, 24, 1.5): bigFont
//  ButtonSprites on GJ_button_05 25 tall, aligned across the middle, and the
//  GJ_arrow_01 page arrows 24 out from the sides with sizeMult 1.5;
//  refreshTabButtons: the chosen tab on GJ_button_02]

import { FRAMES } from "./art";
import { shade, spriteButton, type ArtLookup } from "./chrome";
import { rect, type UiViewport } from "./viewport";
import type { Widget } from "./widgets";

export const TABBED = {
  w: 400,
  h: 280,
  tint: { r: 80, g: 87, b: 105 },
  /** The tab row, under the top edge. */
  tabDrop: 20,
  /** The game aligns them 4 apart; the frames' own soft edge makes that read as 3 here. [meas] */
  tabGap: 3,
  tabH: 25,
  /** The caption's scale on a tab. */
  tabScale: 0.3,
  /** A tab's frame past its caption. [meas: Gameplay 59, Visual 46, Practice 56, Editor 46, Audio 41.5, Other 44 wide, 314 across] */
  tabPad: 14,
  closeScale: 0.7,
  arrowOut: 24,
} as const;

export interface Tab {
  id: string;
  label?: string;
  /** A picture instead of a caption, as the key bindings' search tab has. */
  icon?: string;
}

/** The shade, the panel and its close button. */
export function tabbedPanel(art: ArtLookup, view: UiViewport, closeId = "close"): Widget[] {
  const cx = view.width / 2;
  const cy = view.height / 2;
  const box = rect(cx - TABBED.w / 2, cy - TABBED.h / 2, TABBED.w, TABBED.h);
  return [
    shade(view, 75 / 255),
    { kind: "panel", rect: box, frame: FRAMES.panelWhite },
    { kind: "panel", rect: box, frame: FRAMES.panelGrey, tint: TABBED.tint },
    ...spriteButton(art, closeId, cx - TABBED.w / 2, cy + TABBED.h / 2, FRAMES.close, { scale: TABBED.closeScale, sizeMult: 1.2 }),
  ];
}

/** How wide a tab is: its caption, or its picture, and the frame's edge. */
export function tabWidth(art: ArtLookup, tab: Tab): number {
  if (tab.icon) {
    const q = art.quad(tab.icon);
    return (q ? q.w * 0.7 : 16) + TABBED.tabPad + 4;
  }
  const w = art.measure?.("bigFont", tab.label ?? "", { scale: TABBED.tabScale }).width ?? (tab.label ?? "").length * 7;
  return w + TABBED.tabPad;
}

/** The row of tabs, centred, `selected` in cyan. Each is pressed as `tab:<id>`. */
export function tabRow(art: ArtLookup, view: UiViewport, tabs: readonly Tab[], selected: string): Widget[] {
  const cx = view.width / 2;
  const y = view.height / 2 + TABBED.h / 2 - TABBED.tabDrop;
  const widths = tabs.map((t) => tabWidth(art, t));
  const total = widths.reduce((a, b) => a + b, 0) + TABBED.tabGap * (tabs.length - 1);
  let x = cx - total / 2;
  const out: Widget[] = [];
  tabs.forEach((tab, i) => {
    const w = widths[i];
    const frame = tab.id === selected ? FRAMES.buttonGreen : FRAMES.buttonGrey;
    out.push({
      kind: "button",
      id: `tab:${tab.id}`,
      rect: rect(x, y - TABBED.tabH / 2, w, TABBED.tabH),
      frame,
      label: tab.icon ? undefined : { text: tab.label ?? "", font: "bigFont", scale: TABBED.tabScale },
      labelOffset: { x: 0, y: 1 },
    });
    if (tab.icon) out.push({ kind: "sprite", x: x + w / 2, y, frame: tab.icon, scale: 0.7, pressedBy: `tab:${tab.id}` });
    x += w + TABBED.tabGap;
  });
  return out;
}

/** The page arrows, pressed as `prev` and `next`; only drawn when there is more than one page. */
export function pageArrows(art: ArtLookup, view: UiViewport, pages: number): Widget[] {
  if (pages < 2) return [];
  const cx = view.width / 2;
  const cy = view.height / 2;
  const dx = TABBED.w / 2 + TABBED.arrowOut;
  return [
    ...spriteButton(art, "prev", cx - dx, cy, FRAMES.arrowGreen, { sizeMult: 1.5 }),
    ...spriteButton(art, "next", cx + dx, cy, FRAMES.arrowGreen, { flipX: true, sizeMult: 1.5 }),
  ];
}
