// Ultra LDM: the first set of decorated slope blocks (block001-003 slopes).
//
// Each base is the dark slope body with no stroke of its own (the block
// outline frame draws the white edge on top). Where the original shows its
// detail colour through slots in the body, the base cuts the same slots
// (evenodd) and the colour layer, which sits behind, fills them in "light".
// block002 is the other way round: dark gems with white strokes sit on top of
// the colour, which fills the whole slope.
import type { DesignSet } from "../style";

export const designs: DesignSet = {
  // block001 (circuit): a chip with traces; on the 1x1 a wedge chip along the
  // slope, on the 2x1 a square chip with traces left, right and down, plus a
  // lone trace near the low end.
  "block001_slope_01_001.png": [
    {
      t: "path",
      rule: "evenodd",
      line: false,
      d:
        "M0 120 L120 0 L120 120 Z " +
        "M48 84 L84 84 L84 48 Z " +
        "M92 60 L120 60 L120 72 L92 72 Z " +
        "M60 92 L72 92 L72 120 L60 120 Z",
    },
  ],
  "block001_slope_01_color_001.png": [
    { t: "poly", fill: "light", line: false, p: [4, 48, 48, 48, 48, 4] },
    { t: "rect", fill: "light", line: false, x: 48, y: 17, w: 32, h: 18 },
    { t: "rect", fill: "light", line: false, x: 17, y: 48, w: 18, h: 32 },
  ],
  "block001_slope_02_001.png": [
    {
      t: "path",
      rule: "evenodd",
      line: false,
      d:
        "M0 120 L240 0 L240 120 Z " +
        "M166 46 L198 46 L198 58 L240 58 L240 70 L198 70 L198 78 L166 78 L166 70 L100 70 L124 58 L166 58 Z " +
        "M176 88 L188 88 L188 120 L176 120 Z " +
        "M54 93 L66 87 L66 120 L54 120 Z",
    },
  ],
  "block001_slope_02_color_001.png": [
    {
      t: "poly",
      fill: "light",
      line: false,
      p: [110, 2, 150, 2, 150, 14, 188, 14, 188, 34, 150, 34, 150, 42, 140, 42, 140, 80, 120, 80, 120, 42, 110, 42],
    },
    // The trace running left from the chip to the slope, and the far-left one.
    { t: "poly", fill: "light", line: false, p: [76, 16, 112, 16, 112, 32, 44, 32] },
    { t: "poly", fill: "light", line: false, p: [0, 54, 16, 46, 16, 80, 0, 80] },
  ],

  // block002 (gems): the colour fills the whole slope behind, as the
  // original's colour shows everywhere the dark gems do not. The base is the
  // dark gems with white strokes, pointing at a small diamond setting.
  "block002_slope_01_001.png": [
    { t: "poly", p: [70, 7, 89, 10, 89, 50, 72, 58, 52, 30] },
    { t: "poly", p: [7, 70, 10, 89, 50, 89, 58, 72, 30, 52] },
    { t: "poly", fill: "none", p: [43, 36, 50, 43, 43, 50, 36, 43] },
  ],
  "block002_slope_01_color_001.png": [
    { t: "poly", fill: "light", line: false, p: [0, 120, 120, 0, 120, 120] },
  ],
  "block002_slope_02_001.png": [
    // Upper gem, pointing left at the diamond.
    { t: "poly", p: [172, 20, 205, 15, 205, 66, 182, 70, 168, 46] },
    // Lower gem, pointing up at the diamond.
    { t: "poly", p: [118, 103, 120, 82, 148, 64, 176, 82, 178, 103] },
    // Left gem near the low end of the slope.
    { t: "poly", p: [14, 103, 18, 90, 40, 80, 62, 88, 60, 103] },
    { t: "poly", fill: "none", p: [150, 36, 160, 46, 150, 56, 140, 46] },
  ],
  "block002_slope_02_color_001.png": [
    { t: "poly", fill: "light", line: false, p: [0, 120, 240, 0, 240, 120] },
  ],

  // block003 (frames): an L slot through the body showing the colour, and a
  // light bracket in the corner below it.
  "block003_slope_01_001.png": [
    {
      t: "path",
      rule: "evenodd",
      line: false,
      d:
        "M0 120 L120 0 L120 120 Z " +
        "M64 56 L120 56 L120 68 L68 68 L68 120 L56 120 L56 68 L52 68 Z",
    },
    { t: "line", p: [120, 86, 86, 86, 86, 120] },
    { t: "rect", fill: "light", line: false, x: 102, y: 102, w: 18, h: 18 },
  ],
  "block003_slope_01_color_001.png": [
    { t: "poly", fill: "light", line: false, p: [16, 4, 70, 4, 70, 20, 20, 20, 20, 70, 4, 70, 4, 16] },
  ],
  "block003_slope_02_001.png": [
    {
      t: "path",
      rule: "evenodd",
      line: false,
      d:
        "M0 120 L240 0 L240 120 Z " +
        "M188 26 L200 20 L200 56 L240 56 L240 68 L200 68 L200 120 L188 120 L188 68 L104 68 L128 56 L188 56 Z " +
        "M56 92 L68 86 L68 120 L56 120 Z",
    },
    { t: "line", p: [86, 120, 86, 86, 168, 86, 168, 120] },
    { t: "line", p: [240, 86, 216, 86, 216, 120] },
    { t: "rect", fill: "light", line: false, x: 106, y: 104, w: 44, h: 16 },
  ],
  "block003_slope_02_color_001.png": [
    {
      t: "poly",
      fill: "light",
      line: false,
      p: [134, 4, 154, 0, 154, 28, 190, 28, 190, 48, 154, 48, 154, 96, 134, 96, 134, 48, 50, 48, 88, 29, 134, 29],
    },
    { t: "poly", fill: "light", line: false, p: [2, 72, 22, 62, 22, 96, 2, 96] },
  ],
};
