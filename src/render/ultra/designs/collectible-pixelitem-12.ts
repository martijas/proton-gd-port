import type { DesignSet } from "../style";

// Pixel-art pickups redrawn as flat outlines: a flame, a crescent, two
// leaning towers, a pot, a fishing rod, a bow and a floppy disk.
export const designs: DesignSet = {
  // Flame: a tall tongue leaning left of centre, a small one either side.
  "pixelitem_133_001.png": [
    { t: "poly", p: [5, 50, 5, 28, 9, 17, 14, 28, 19, 29, 35, 4, 41, 10, 41, 26, 46, 28, 54, 13, 59, 24, 59, 50, 53, 60, 11, 60] },
  ],
  // Crescent: round outer edge, bitten out on the right.
  "pixelitem_134_001.png": [
    { t: "path", d: "M 50 4 C 22 4 4 18 4 36 L 4 52 Q 4 60 12 60 L 57 60 L 57 52 C 45 51 38 44 38 35 C 38 27 45 21 56 21 L 56 10 Z" },
  ],
  // Two leaning towers: a short narrow one on the left, a tall one on the right.
  "pixelitem_135_001.png": [
    { t: "poly", p: [5, 53, 5, 44, 14, 9, 25, 9, 26, 37, 43, 4, 56, 4, 56, 51, 50, 59, 9, 59] },
  ],
  // Pot: an eight-sided rim around a light lid, a band across the body.
  "pixelitem_136_001.png": [
    { t: "rect", x: 5, y: 3, w: 54, h: 31, r: 12 },
    { t: "rect", x: 17, y: 12, w: 30, h: 14, r: 5, fill: "light", line: false },
    { t: "poly", p: [4, 31, 60, 31, 60, 49, 52, 60, 12, 60, 4, 49] },
    { t: "line", p: [9, 46, 55, 46], line: 0.6 },
  ],
  // Fishing rod: the rod along the diagonal, a reel by the handle, the line
  // hanging from the tip down to a hook.
  "pixelitem_137_001.png": [
    { t: "line", p: [6, 59, 56, 5] },
    { t: "line", p: [56, 5, 56, 38, 52, 46, 52, 57, 59, 57] },
    { t: "circle", x: 20, y: 48, r: 5, fill: "light", line: 0.5 },
  ],
  // Bow: the limb arcs round the top-left, the string along the diagonal.
  "pixelitem_138_001.png": [
    { t: "path", d: "M 58 6 Q 6 6 7 58", fill: "none" },
    { t: "line", p: [56, 9, 10, 56], line: 0.7 },
  ],
  // Floppy disk: clipped corner, shutter at the top, label below.
  "pixelitem_139_001.png": [
    { t: "poly", p: [4, 4, 46, 4, 52, 10, 52, 52, 4, 52] },
    { t: "rect", x: 13, y: 4, w: 30, h: 15, fill: "mid", line: 0.6 },
    { t: "rect", x: 29, y: 7, w: 6, h: 9, fill: "dark", line: false },
    { t: "rect", x: 10, y: 28, w: 36, h: 24, fill: "none", line: 0.6 },
    { t: "line", p: [16, 36, 40, 36], line: 0.5 },
    { t: "line", p: [16, 44, 40, 44], line: 0.5 },
  ],
};
