import type { DesignSet, Shape } from "../style";

// Speed portals: flat key-colour chevrons with the white stroke, one per speed
// step, laid on the centre line of the original's white band. The colour is
// how a player tells the speeds apart, so it is a key colour, not a tint.

/** A right-pointing chevron: arm top x0..x1 at y top/bottom, tip/notch at mid. */
function chevron(dx: number, x0: number, x1: number, notch: number, tip: number, top: number, mid: number, bottom: number, fill: `#${string}`): Shape {
  const r = (v: number) => Math.round(v * 10) / 10;
  return {
    t: "poly",
    fill,
    p: [r(x0 + dx), top, r(x1 + dx), top, r(tip + dx), mid, r(x1 + dx), bottom, r(x0 + dx), bottom, r(notch + dx), mid],
  };
}

export const designs: DesignSet = {
  // Slow (0.5x): one chevron pointing back, orange.
  "boost_01_001.png": [{ t: "poly", fill: "#ffb000", p: [55, 10, 128, 10, 84, 87, 128, 164, 55, 164, 9, 87] }],
  // Normal (1x): one chevron, blue.
  "boost_02_001.png": [chevron(0, 10, 61, 71, 122, 10, 113, 216, "#00d4ff")],
  // Fast (2x): two chevrons, green.
  "boost_03_001.png": [0, 77].map((dx) => chevron(dx, 9.5, 54.5, 70, 115, 10, 113, 216, "#22dd11")),
  // Faster (3x): three chevrons, pink.
  "boost_04_001.png": [0, 72, 141].map((dx) => chevron(dx, 10.5, 48, 70.5, 109.5, 10, 113, 216, "#ff50ff")),
  // Fastest (4x): four chevrons, red.
  "boost_05_001.png": [0, 53, 105, 158].map((dx) => chevron(dx, 9.5, 48, 70.5, 108.5, 10, 113, 216, "#ff2020")),
};
