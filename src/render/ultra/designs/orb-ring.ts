import type { DesignSet } from "../style";

// Orb rings: a thin outer ring, a white-ringed disc in the orb's key colour.
// The toggle orb is two hollow squares, as in the original.
export const designs: DesignSet = {
  // Yellow jump orb (36).
  "ring_01_001.png": [
    { t: "circle", x: 60, y: 60, r: 57, fill: "none" },
    { t: "circle", x: 60, y: 60, r: 39, fill: "#ffe600", line: 1.1 },
  ],
  // Red orb (1333): disc, with its up chevron drawn by ring_02_extra.
  "ring_02_001.png": [
    { t: "circle", x: 62.5, y: 63, r: 59.2, fill: "none" },
    { t: "circle", x: 63, y: 63, r: 46, fill: "#ff3a1e" },
  ],
  "ring_02_extra_001.png": [
    { t: "poly", p: [34, 1, 67.5, 35, 59.5, 52.5, 34, 29.5, 8.5, 52.5, 0.5, 35], fill: "light", line: false },
  ],
  // Pink orb (141).
  "ring_03_001.png": [
    { t: "circle", x: 61, y: 60, r: 57, fill: "none" },
    { t: "circle", x: 61, y: 60, r: 36, fill: "#ff3cff" },
  ],
  // Toggle orb (1594): two hollow squares.
  "ring_custom_01_001.png": [
    { t: "rect", x: 3.5, y: 3.5, w: 107, h: 107, r: 3, fill: "none", line: 1.1 },
    { t: "rect", x: 27, y: 27, w: 60, h: 60, r: 3, fill: "none" },
  ],
};
