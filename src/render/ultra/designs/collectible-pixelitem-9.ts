import type { DesignSet } from "../style";

// Pixel glyphs (a cane, punctuation, maths signs and digits): each is redrawn
// as one flat dark glyph with the white stroke, matching the original's
// silhouette and footprint.
export const designs: DesignSet = {
  // Cane: a straight shaft rising to a hooked top.
  "pixelitem_097_001.png": [
    { t: "path", d: "M6,50 L37,19 L39,13 Q42,6 48,6 Q54,6 54,13 V20", fill: "none", line: 1.6 },
  ],
  // "!"
  "pixelitem_098_001.png": [
    { t: "poly", p: [5, 4, 27, 4, 21, 37, 11, 37] },
    { t: "circle", x: 16, y: 50, r: 6.5 },
  ],
  // "?"
  "pixelitem_099_001.png": [
    {
      t: "path",
      d: "M5,19 Q5,4 26,4 Q47,4 47,20 Q47,32 32,37 V43 H20 V31 Q35,28 35,20 Q35,14 26,14 Q17,14 17,19 Z",
    },
    { t: "circle", x: 26, y: 54, r: 6.5 },
  ],
  // "+"
  "pixelitem_100_001.png": [
    { t: "poly", p: [18, 4, 30, 4, 30, 18, 44, 18, 44, 30, 30, 30, 30, 44, 18, 44, 18, 30, 4, 30, 4, 18, 18, 18] },
  ],
  // "-"
  "pixelitem_101_001.png": [{ t: "rect", x: 4, y: 3, w: 40, h: 10 }],
  // "="
  "pixelitem_102_001.png": [
    { t: "rect", x: 4, y: 4, w: 40, h: 10 },
    { t: "rect", x: 4, y: 26, w: 40, h: 10 },
  ],
  // "x"
  "pixelitem_103_001.png": [
    { t: "poly", p: [4, 11, 11, 4, 24, 17, 37, 4, 44, 11, 31, 24, 44, 37, 37, 44, 24, 31, 11, 44, 4, 37, 17, 24] },
  ],
  // "\"
  "pixelitem_104_001.png": [{ t: "poly", p: [4, 11, 11, 4, 44, 37, 37, 44] }],
  // "0": a ring, its hole left open.
  "pixelitem_105_001.png": [
    {
      t: "path",
      rule: "evenodd",
      d:
        "M15,4 H33 Q44,4 44,15 V41 Q44,52 33,52 H15 Q4,52 4,41 V15 Q4,4 15,4 Z " +
        "M19,16 H29 Q32,16 32,19 V37 Q32,40 29,40 H19 Q16,40 16,37 V19 Q16,16 19,16 Z",
    },
  ],
  // "1"
  "pixelitem_106_001.png": [
    { t: "poly", p: [5, 13, 15, 4, 29, 4, 29, 40, 40, 40, 40, 52, 4, 52, 4, 40, 16, 40, 16, 21, 5, 21] },
  ],
  // "2"
  "pixelitem_107_001.png": [
    {
      t: "path",
      d: "M4,18 Q4,4 22,4 Q40,4 40,18 Q40,28 30,34 L21,40 H40 V52 H4 V42 L24,28 Q28,25 28,20 Q28,15 22,15 Q16,15 16,20 H4 Z",
    },
  ],
  // "3"
  "pixelitem_108_001.png": [
    {
      t: "path",
      d: "M4,4 H40 V14 L30,24 Q40,28 40,38 Q40,52 22,52 Q4,52 4,40 H16 Q16,42 22,42 Q28,42 28,37 Q28,32 20,32 H16 V24 L25,14 H4 Z",
    },
  ],
};
