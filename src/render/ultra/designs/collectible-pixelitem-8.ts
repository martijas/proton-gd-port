import type { DesignSet } from "../style";

// Pixel-art inventory items (shields, sword, bow, axes, hammers, picks):
// bulky heads are dark shapes with the white outline, thin shafts and bow
// limbs are white lines, the way the originals are white bars edged in black.
export const designs: DesignSet = {
  // Shield with a chevron.
  "pixelitem_085_001.png": [
    { t: "poly", p: [3, 10, 16, 10, 28, 3, 40, 10, 53, 10, 53, 40, 48, 50, 37, 61, 19, 61, 8, 50, 3, 40] },
    { t: "line", p: [14, 30, 28, 46, 42, 30], line: 0.7 },
  ],
  // Shield with a crenellated top and a round emblem.
  "pixelitem_086_001.png": [
    { t: "poly", p: [3, 3, 12, 3, 16, 7, 22, 7, 26, 3, 30, 3, 34, 7, 40, 7, 44, 3, 53, 3, 53, 42, 49, 51, 40, 61, 16, 61, 7, 51, 3, 42] },
    { t: "circle", x: 28, y: 32, r: 9, fill: "none", line: 0.7 },
    { t: "circle", x: 28, y: 32, r: 3.5, fill: "light", line: false },
  ],
  // Sword: blade to the top right, cross-guard, short grip and pommel.
  "pixelitem_087_001.png": [
    { t: "line", p: [22, 38, 9, 51], line: 1 },
    { t: "rect", x: 3, y: 47, w: 10, h: 10 },
    { t: "poly", p: [44, 3, 57, 3, 57, 16, 30, 43, 17, 30] },
    { t: "line", p: [51, 9, 30, 30], line: 0.5 },
    { t: "poly", p: [15.5, 23.5, 36.5, 44.5, 29.5, 51.5, 8.5, 30.5] },
  ],
  // Bow: curved limb and a straight string.
  "pixelitem_088_001.png": [
    { t: "line", p: [56, 15, 14, 57], line: 0.7 },
    { t: "path", d: "M 58 13 Q 54 4 44 4 L 34 5 Q 18 14 8 28 Q 4 40 6 50 L 12 58", fill: "none", line: 1.5 },
  ],
  // Axe: square blade on a long shaft.
  "pixelitem_089_001.png": [
    { t: "line", p: [5, 47, 46, 6], line: 1 },
    { t: "poly", p: [40, 11, 61, 11, 61, 28, 52, 37, 35, 37, 35, 16] },
  ],
  // Spear: kite-shaped head on a long shaft.
  "pixelitem_090_001.png": [
    { t: "line", p: [5, 59, 40, 24], line: 1 },
    { t: "poly", p: [61, 3, 58, 17, 42, 28, 36, 22, 47, 6] },
  ],
  // Mace: square head on a shaft.
  "pixelitem_091_001.png": [
    { t: "line", p: [5, 51, 33, 23], line: 1 },
    { t: "rect", x: 30, y: 3, w: 23, h: 22, r: 2 },
  ],
  // Rounded axe head pierced by the shaft, ring pommel.
  "pixelitem_092_001.png": [
    { t: "poly", p: [33, 3, 51, 3, 57, 9, 57, 26, 50, 35, 44, 35, 30, 23, 26, 14] },
    { t: "line", p: [14, 46, 38, 22], line: 1 },
    { t: "circle", x: 10, y: 49, r: 6.5 },
  ],
  // Pickaxe: hooked head on a shaft.
  "pixelitem_093_001.png": [
    { t: "line", p: [5, 47, 40, 12], line: 1 },
    { t: "path", d: "M 15 6 L 41 6 L 46 11 L 46 37", fill: "none", line: 1.6 },
  ],
  // War hammer: chunky angled head on a shaft.
  "pixelitem_094_001.png": [
    { t: "line", p: [5, 55, 31, 29], line: 1 },
    { t: "poly", p: [32, 3, 38, 3, 52, 11, 57, 20, 57, 27, 47, 37, 26, 29, 22, 14] },
  ],
  // Scythe: crescent blade on a shaft.
  "pixelitem_095_001.png": [
    { t: "line", p: [5, 49, 38, 15], line: 1 },
    { t: "path", d: "M 37 3 Q 60 8 61 34 L 55 34 Q 51 18 33 16 Z" },
  ],
  // Hammer: a chunky leaning block on the end of the shaft.
  "pixelitem_096_001.png": [
    { t: "line", p: [5, 51, 36, 20], line: 1 },
    { t: "poly", p: [39, 3, 53, 3, 53, 12, 45, 24, 31, 24, 31, 13] },
  ],
};
