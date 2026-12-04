import type { DesignSet } from "../style";

// Pixel items 109-120: the digits 4-9 as heavy white strokes, then a few
// small pickups (notched block, blob, stick, key, lock, brick) as dark
// bodies with the white outline. All tinted by colour channel B.
const G = 1.6; // glyph stroke weight for the digits

export const designs: DesignSet = {
  // 4
  "pixelitem_109_001.png": [{ t: "path", d: "M30 50 V7 L7 34 H38", fill: "none", line: G }],
  // 5
  "pixelitem_110_001.png": [
    { t: "path", d: "M36 7 H9 V26 H30 Q37 26 37 33 V43 Q37 50 30 50 H8", fill: "none", line: G },
  ],
  // 6
  "pixelitem_111_001.png": [
    { t: "path", d: "M38 7 H16 Q9 7 9 14 V43 Q9 50 16 50 H32 Q39 50 39 43 V35 Q39 28 32 28 H9", fill: "none", line: G },
  ],
  // 7
  "pixelitem_112_001.png": [{ t: "path", d: "M6 7 H31 V50", fill: "none", line: G }],
  // 8
  "pixelitem_113_001.png": [
    { t: "rect", x: 9, y: 7, w: 26, h: 19, r: 6, fill: "none", line: G },
    { t: "rect", x: 7, y: 26, w: 30, h: 24, r: 7, fill: "none", line: G },
  ],
  // 9
  "pixelitem_114_001.png": [
    { t: "path", d: "M10 50 H32 Q39 50 39 43 V14 Q39 7 32 7 H16 Q9 7 9 14 V22 Q9 29 16 29 H39", fill: "none", line: G },
  ],
  // horned skull-like blob with one socket
  "pixelitem_115_001.png": [
    { t: "poly", p: [8, 8, 30, 4, 50, 4, 60, 10, 60, 30, 54, 34, 52, 44, 30, 44, 24, 38, 18, 40, 4, 40, 4, 14] },
    { t: "circle", x: 28, y: 24, r: 4.5 },
  ],
  // small notched block (abstract: the original's silhouette, no face)
  "pixelitem_116_001.png": [
    { t: "path", d: "M4 8 Q4 4 8 4 H16 V9 H24 V4 H32 Q36 4 36 8 V32 Q36 36 32 36 H8 Q4 36 4 32 Z" },
    { t: "line", p: [12, 27, 28, 27] },
  ],
  // stick
  "pixelitem_117_001.png": [{ t: "poly", p: [5, 14, 39, 4, 39, 18, 5, 28] }],
  // key
  "pixelitem_118_001.png": [
    { t: "poly", p: [24, 13, 60, 13, 60, 36, 53, 36, 53, 22, 47, 22, 47, 30, 40, 30, 40, 22, 24, 22] },
    { t: "circle", x: 16, y: 20, r: 12.5 },
    { t: "circle", x: 16, y: 20, r: 4, line: 0.7 },
  ],
  // lock with keyhole
  "pixelitem_119_001.png": [
    { t: "poly", p: [9, 4, 47, 4, 47, 14, 52, 14, 52, 28, 47, 28, 47, 44, 9, 44, 9, 28, 4, 28, 4, 14, 9, 14] },
    { t: "circle", x: 28, y: 23, r: 4.5, fill: "light", line: false },
    { t: "poly", p: [26, 25, 30, 25, 32, 36, 24, 36], fill: "light", line: false },
  ],
  // brick in perspective: top, front, side
  "pixelitem_120_001.png": [
    { t: "poly", p: [34, 20, 58, 5, 58, 30, 34, 40] },
    { t: "poly", p: [5, 20, 34, 20, 34, 40, 5, 40] },
    { t: "poly", p: [5, 20, 28, 5, 58, 5, 34, 20], fill: "mid" },
  ],
};
