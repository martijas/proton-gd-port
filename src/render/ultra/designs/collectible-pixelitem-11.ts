import type { DesignSet } from "../style";

// Small pixel-art pickup items (gem, hood, horn, tunic, fruit, egg, arrows,
// cheese, apple, carrot, ham), each redrawn as one outlined body plus at most
// a couple of detail strokes. All are tinted by colour channel B, so only
// dark / light / mid fills are used.
export const designs: DesignSet = {
  // Gem: flat table, girdle, point at the bottom.
  "pixelitem_121_001.png": [
    { t: "poly", p: [8, 4, 32, 4, 37, 12, 20, 29, 3, 12] },
    { t: "line", p: [3, 12, 37, 12], line: 0.5 },
  ],
  // Hood / cloak with a dark opening.
  "pixelitem_122_001.png": [
    { t: "path", d: "M5,48 L10,22 Q12,4 28,4 Q44,4 46,22 L51,48 Z" },
    { t: "poly", p: [20, 48, 23, 22, 33, 22, 36, 48], fill: "mid", line: 0.5 },
  ],
  // Horn with a curled tip.
  "pixelitem_123_001.png": [
    { t: "poly", p: [5, 16, 17, 5, 50, 36, 38, 48] },
    { t: "circle", x: 45, y: 44, r: 9 },
    { t: "arc", x: 45, y: 44, r: 3.5, a0: 0, a1: 270, line: 0.5 },
    { t: "line", p: [33, 20, 43, 12, 54, 12], line: 0.5 },
  ],
  // Tunic with a belt and a round emblem.
  "pixelitem_124_001.png": [
    { t: "poly", p: [4, 4, 60, 4, 52, 14, 50, 52, 37, 52, 32, 44, 27, 52, 14, 52, 12, 14] },
    { t: "circle", x: 32, y: 21, r: 5, fill: "none", line: 0.5 },
    { t: "line", p: [12, 34, 52, 34], line: 0.5 },
  ],
  // Round fruit with a stem and a leaf.
  "pixelitem_125_001.png": [
    { t: "path", d: "M27,19 C38,12 50,18 49,33 C48,47 38,53 27,53 C15,53 5,47 5,33 C5,18 16,12 27,19 Z" },
    { t: "line", p: [27, 19, 30, 9] },
    { t: "ellipse", x: 40, y: 10, rx: 9, ry: 4, rot: -15, fill: "mid", line: 0.5 },
    { t: "path", d: "M27,21 Q17,34 24,50", fill: "none", line: 0.5 },
  ],
  // Egg / pebble.
  "pixelitem_126_001.png": [
    { t: "ellipse", x: 14, y: 16, rx: 10.5, ry: 12.5 },
  ],
  // Arrow, small.
  "pixelitem_127_001.png": [
    { t: "line", p: [10, 42, 38, 14] },
    { t: "poly", p: [48, 4, 44, 20, 32, 8] },
    { t: "poly", p: [10, 42, 4, 36, 10, 32, 16, 38] , fill: "mid", line: 0.5 },
    { t: "poly", p: [10, 42, 16, 48, 20, 42, 14, 38], fill: "mid", line: 0.5 },
  ],
  // Arrow, large.
  "pixelitem_128_001.png": [
    { t: "line", p: [12, 48, 44, 16] },
    { t: "poly", p: [56, 4, 51, 23, 37, 9] },
    { t: "poly", p: [12, 48, 5, 41, 12, 36, 18, 42], fill: "mid", line: 0.5 },
    { t: "poly", p: [12, 48, 19, 55, 24, 48, 18, 42], fill: "mid", line: 0.5 },
  ],
  // Cheese wedge with two holes.
  "pixelitem_129_001.png": [
    { t: "poly", p: [4, 26, 22, 6, 44, 6, 52, 14, 52, 42, 46, 50, 4, 50] },
    { t: "circle", x: 16, y: 40, r: 3.5, fill: "mid", line: false },
    { t: "circle", x: 38, y: 30, r: 3.5, fill: "mid", line: false },
  ],
  // Apple with stem and leaf.
  "pixelitem_130_001.png": [
    { t: "path", d: "M28,20 C40,12 54,18 52,34 C50,50 40,57 28,55 C16,57 6,50 4,34 C2,18 16,12 28,20 Z" },
    { t: "line", p: [28, 20, 32, 6] },
    { t: "ellipse", x: 17, y: 11, rx: 8, ry: 3.5, rot: 15, fill: "mid", line: 0.5 },
  ],
  // Carrot with leaves.
  "pixelitem_131_001.png": [
    { t: "poly", p: [36, 14, 38, 4, 45, 10, 54, 5, 50, 14, 56, 22, 44, 22], fill: "mid", line: 0.5 },
    { t: "path", d: "M5,54 L14,24 Q20,12 32,11 Q42,12 46,22 Q46,30 38,38 Z" },
    { t: "line", p: [16, 36, 22, 40], line: 0.5 },
  ],
  // Ham with its cut face.
  "pixelitem_132_001.png": [
    { t: "path", d: "M4,30 L4,14 Q5,4 16,4 L36,4 Q50,6 55,18 L56,46 Q55,55 44,55 L34,55 Q20,48 9,39 Q4,35 4,30 Z" },
    { t: "line", p: [28, 8, 28, 15, 20, 15], line: 0.5 },
    { t: "path", d: "M9,22 Q30,30 40,40 Q44,46 46,55", fill: "none", line: 0.5 },
  ],
};
