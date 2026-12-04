import type { DesignSet } from "../style";

// Pixel-art collectibles 4425-4436, redrawn as flat icons: a dark body with
// the white (tinted) outline and one or two strokes of inner detail.
export const designs: DesignSet = {
  // Heart, large.
  "pixelitem_025_001.png": [
    { t: "path", d: "M32 13 C26 3 4 3 4 21 C4 36 22 45 32 56 C42 45 60 36 60 21 C60 3 38 3 32 13 Z" },
  ],
  // Heart, small.
  "pixelitem_026_001.png": [
    { t: "path", d: "M24 10 C19 3 4 3 4 16 C4 27 17 33 24 41 C31 33 44 27 44 16 C44 3 29 3 24 10 Z" },
  ],
  // Crumpled note with a cross mark and a scribble.
  "pixelitem_027_001.png": [
    { t: "poly", p: [4, 18, 22, 16, 32, 4, 46, 12, 44, 30, 52, 48, 32, 58, 18, 60, 16, 34] },
    { t: "line", p: [26, 18, 34, 26], line: 0.6 },
    { t: "line", p: [34, 18, 26, 26], line: 0.6 },
    { t: "path", d: "M22 46 C26 40 34 42 30 36", fill: "none", line: 0.6 },
  ],
  // Open book: two pages and the spine.
  "pixelitem_028_001.png": [
    { t: "poly", p: [4, 6, 30, 10, 56, 6, 56, 48, 30, 52, 4, 48] },
    { t: "line", p: [30, 10, 30, 52] },
    { t: "line", p: [11, 20, 23, 21], line: 0.6 },
    { t: "line", p: [11, 31, 23, 32], line: 0.6 },
    { t: "line", p: [37, 21, 49, 20], line: 0.6 },
    { t: "line", p: [37, 32, 49, 31], line: 0.6 },
  ],
  // Framed card with a window.
  "pixelitem_029_001.png": [
    { t: "rect", x: 4, y: 4, w: 40, h: 56, r: 3 },
    { t: "rect", x: 11, y: 11, w: 26, h: 24, r: 2, fill: "mid", line: 0.6 },
    { t: "line", p: [12, 48, 36, 48], line: 0.6 },
  ],
  // Computer: screen over a drive slot.
  "pixelitem_030_001.png": [
    { t: "rect", x: 4, y: 4, w: 48, h: 52, r: 3 },
    { t: "rect", x: 11, y: 10, w: 34, h: 26, r: 2, fill: "mid", line: 0.6 },
    { t: "line", p: [26, 47, 44, 47], line: 0.6 },
  ],
  // Skull, large.
  "pixelitem_031_001.png": [
    { t: "path", d: "M4 24 C4 9 15 4 28 4 C41 4 52 9 52 24 C52 34 47 38 42 40 L42 55 L14 55 L14 40 C9 38 4 34 4 24 Z" },
    { t: "poly", p: [11, 30, 23, 32, 22, 40, 13, 38], fill: "mid", line: 0.6 },
    { t: "poly", p: [45, 30, 33, 32, 34, 40, 43, 38], fill: "mid", line: 0.6 },
    { t: "line", p: [23, 47, 23, 55], line: 0.6 },
    { t: "line", p: [33, 47, 33, 55], line: 0.6 },
  ],
  // Skull, small.
  "pixelitem_032_001.png": [
    { t: "path", d: "M5 18 C5 8 12 4 20 4 C28 4 35 8 35 18 C35 25 31 29 28 31 L28 44 L12 44 L12 31 C9 29 5 25 5 18 Z" },
    { t: "poly", p: [9, 22, 17, 24, 16, 30, 10, 28], fill: "mid", line: 0.5 },
    { t: "poly", p: [31, 22, 23, 24, 24, 30, 30, 28], fill: "mid", line: 0.5 },
    { t: "line", p: [20, 36, 20, 44], line: 0.5 },
  ],
  // Speech bubble with three dots.
  "pixelitem_033_001.png": [
    { t: "path", d: "M14 4 L44 4 C50 4 53 8 53 14 L53 30 C53 36 50 40 44 40 L46 49 L36 40 L14 40 C8 40 4 36 4 30 L4 14 C4 8 8 4 14 4 Z" },
    { t: "rect", x: 12, y: 19, w: 7, h: 7, fill: "light", line: false },
    { t: "rect", x: 25, y: 19, w: 7, h: 7, fill: "light", line: false },
    { t: "rect", x: 38, y: 19, w: 7, h: 7, fill: "light", line: false },
  ],
  // Winding ribbon.
  "pixelitem_034_001.png": [
    { t: "poly", p: [55, 3, 57, 10, 47, 18, 47, 38, 36, 51, 24, 58, 9, 61, 3, 60, 3, 46, 10, 41, 26, 39, 32, 34, 32, 29, 23, 24, 21, 14, 33, 8, 46, 4] },
  ],
  // Feather with its quill tip.
  "pixelitem_035_001.png": [
    { t: "poly", p: [60, 4, 59, 16, 50, 44, 44, 49, 14, 49, 13, 23, 22, 14, 44, 5] },
    { t: "line", p: [10, 54, 54, 10], line: 0.6 },
    { t: "rect", x: 4, y: 53, w: 7, h: 7, fill: "light", line: false },
  ],
  // Round emblem: outer disc, inner ring and a centre cross.
  "pixelitem_036_001.png": [
    { t: "circle", x: 32, y: 32, r: 28 },
    { t: "circle", x: 32, y: 32, r: 16, fill: "none", line: 0.7 },
    { t: "poly", p: [29, 24, 35, 24, 35, 29, 40, 29, 40, 35, 35, 35, 35, 40, 29, 40, 29, 35, 24, 35, 24, 29, 29, 29], fill: "light", line: false },
  ],
};
