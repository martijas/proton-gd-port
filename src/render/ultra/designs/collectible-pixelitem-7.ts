import type { DesignSet } from "../style";

// Pixel-art armour and shields, redrawn as flat vector pieces: a dark body
// with the white outline, plus one or two strokes of detail (a neck opening,
// a belt, a boss on a shield).
export const designs: DesignSet = {
  // Horned chestplate with a split skirt.
  "pixelitem_073_001.png": [
    {
      t: "poly",
      p: [3, 3, 18, 8, 24, 5, 40, 5, 46, 8, 61, 3, 58, 21, 46, 20, 41, 38, 50, 46, 56, 56, 36, 56, 32, 48, 28, 56, 8, 56, 14, 46, 23, 38, 18, 20, 6, 21],
    },
    { t: "rect", x: 28.5, y: 9, w: 7, h: 7, fill: "mid", line: 0.5 },
    { t: "line", p: [23, 38, 41, 38] },
  ],
  // Horned chestplate with a pointed front.
  "pixelitem_074_001.png": [
    {
      t: "poly",
      p: [3, 4, 18, 10, 24, 6, 40, 6, 46, 10, 61, 4, 58, 24, 46, 22, 42, 40, 52, 50, 59, 59, 40, 56, 32, 61, 24, 56, 5, 59, 12, 50, 22, 40, 18, 22, 6, 24],
    },
    { t: "rect", x: 28.5, y: 10, w: 7, h: 7, fill: "mid", line: 0.5 },
    { t: "line", p: [22, 40, 42, 40] },
  ],
  // Long tunic with two buttons.
  "pixelitem_075_001.png": [
    {
      t: "poly",
      p: [16, 3, 32, 3, 44, 8, 45, 20, 40, 22, 40, 42, 44, 48, 44, 57, 4, 57, 4, 48, 8, 42, 8, 22, 3, 20, 4, 8],
    },
    { t: "rect", x: 20.5, y: 8, w: 7, h: 7, fill: "mid", line: 0.5 },
    { t: "line", p: [20, 28, 28, 28] },
    { t: "line", p: [20, 37, 28, 37] },
  ],
  // Armour with shoulder pads and legs.
  "pixelitem_076_001.png": [
    {
      t: "poly",
      p: [18, 3, 38, 3, 44, 10, 53, 14, 53, 25, 42, 26, 40, 36, 48, 44, 50, 57, 32, 57, 28, 50, 24, 57, 6, 57, 8, 44, 16, 36, 14, 26, 3, 25, 3, 14, 12, 10],
    },
    { t: "rect", x: 24.5, y: 8, w: 7, h: 7, fill: "mid", line: 0.5 },
    { t: "line", p: [16, 36, 40, 36] },
  ],
  // Armour with spiked shoulders and legs.
  "pixelitem_077_001.png": [
    {
      t: "poly",
      p: [22, 3, 42, 3, 47, 12, 61, 18, 50, 28, 46, 28, 44, 38, 52, 46, 54, 60, 38, 60, 32, 46, 26, 60, 10, 60, 12, 46, 20, 38, 18, 28, 14, 28, 3, 18, 17, 12],
    },
    { t: "rect", x: 28.5, y: 8, w: 7, h: 7, fill: "mid", line: 0.5 },
    { t: "line", p: [20, 38, 44, 38] },
  ],
  // Small oval shield with an inner panel.
  "pixelitem_078_001.png": [
    { t: "ellipse", x: 20, y: 24, rx: 16.5, ry: 20.5 },
    { t: "ellipse", x: 20, y: 22, rx: 7, ry: 11, fill: "mid", line: 0.6 },
  ],
  // Round shield with two bands.
  "pixelitem_079_001.png": [
    { t: "circle", x: 28, y: 28, r: 24.5 },
    { t: "line", p: [18, 8, 18, 48], line: 0.7 },
    { t: "line", p: [38, 8, 38, 48], line: 0.7 },
  ],
  // Round shield with a boss.
  "pixelitem_080_001.png": [
    { t: "circle", x: 28, y: 28, r: 24.5 },
    { t: "circle", x: 28, y: 28, r: 8, fill: "mid", line: 0.7 },
  ],
  // Large round shield with bands and a boss.
  "pixelitem_081_001.png": [
    { t: "circle", x: 32, y: 32, r: 28.5 },
    { t: "line", p: [20, 9, 20, 55], line: 0.7 },
    { t: "line", p: [44, 9, 44, 55], line: 0.7 },
    { t: "circle", x: 32, y: 32, r: 6, fill: "mid", line: 0.7 },
  ],
  // Octagonal shield with a boss.
  "pixelitem_082_001.png": [
    { t: "poly", p: [20, 3, 44, 3, 61, 20, 61, 44, 44, 61, 20, 61, 3, 44, 3, 20] },
    { t: "circle", x: 32, y: 32, r: 9, fill: "mid", line: 0.7 },
  ],
  // Square-cornered shield with a boss.
  "pixelitem_083_001.png": [
    { t: "rect", x: 3, y: 3, w: 58, h: 58, r: 6 },
    { t: "circle", x: 32, y: 32, r: 22, fill: "none", line: 0.6 },
    { t: "circle", x: 32, y: 32, r: 9, fill: "mid", line: 0.7 },
  ],
  // Ragged cloth with jagged top and bottom edges.
  "pixelitem_084_001.png": [
    {
      t: "poly",
      p: [3, 3, 10, 11, 17, 3, 24, 11, 31, 3, 38, 11, 45, 3, 45, 53, 38, 45, 31, 53, 24, 45, 17, 53, 10, 45, 3, 53],
    },
  ],
};
