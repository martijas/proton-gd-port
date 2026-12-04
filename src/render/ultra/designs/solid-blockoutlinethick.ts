import type { DesignSet } from "../style";

// Thick outline pieces: a 3-unit (12 px) solid edge strip along the top of a
// block, mitred at the corners where it meets the next edge. The original is
// already a flat white band, so the redraw is that band as a "light" fill
// (white, so the colour channel tints it), with no extra stroke so the mitres
// and the block edge stay exactly where they were.
export const designs: DesignSet = {
  // Straight strip, no corners.
  "blockOutlineThick_01_001.png": [{ t: "rect", x: 0, y: 0, w: 120, h: 12, fill: "light", line: false }],
  // Strip with a mitred left corner.
  "blockOutlineThick_02_001.png": [{ t: "poly", p: [0, 0, 120, 0, 120, 12, 12, 12], fill: "light", line: false }],
  // Strip mitred at both corners.
  "blockOutlineThick_03_001.png": [{ t: "poly", p: [0, 0, 120, 0, 108, 12, 12, 12], fill: "light", line: false }],
  // Half-size block: strip mitred at both corners.
  "blockOutlineThick_07_001.png": [{ t: "poly", p: [0, 0, 60, 0, 48, 12, 12, 12], fill: "light", line: false }],
  // Straight strip along a full block's edge.
  "blockOutlineThick_08_001.png": [{ t: "rect", x: 0, y: 0, w: 120, h: 12, fill: "light", line: false }],
};
