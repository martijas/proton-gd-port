import type { DesignSet } from "../style";

// Thick block-outline strips: a band 24 px (6 units) deep along a block edge,
// mitred at 45 degrees where two strips meet at a corner. Redrawn as a dark band
// with a white line on its outer edge (y=3) and inner edge (y=21), so the band
// spans exactly 0..24 like the original in every frame. Mitred ends get no line
// of their own: every mitre always meets a rotated twin, so the outer and inner
// lines of the two strips close the corner into one continuous outlined frame
// with no seam. The outer line runs to the region edge so the corner stays
// square. Plain ends stay open and run to the region edge so strips join
// seamlessly in a row.
export const designs: DesignSet = {
  // Straight strip, 120x24: open ends.
  "blockOutlineThickb_01_001.png": [
    { t: "rect", x: 0, y: 3, w: 120, h: 18, line: false },
    { t: "line", p: [0, 3, 120, 3] },
    { t: "line", p: [0, 21, 120, 21] },
  ],
  // Top strip mitred on the left (its rotated twin forms the left side).
  "blockOutlineThickb_02_001.png": [
    { t: "poly", p: [3, 3, 120, 3, 120, 21, 21, 21], line: false },
    { t: "line", p: [0, 3, 120, 3] },
    { t: "line", p: [21, 21, 120, 21] },
  ],
  // Top strip mitred on both ends.
  "blockOutlineThickb_03_001.png": [
    { t: "poly", p: [3, 3, 117, 3, 99, 21, 21, 21], line: false },
    { t: "line", p: [0, 3, 120, 3] },
    { t: "line", p: [21, 21, 99, 21] },
  ],
  // Straight strip along a full block's edge (band 0..24 of a 120x26 region).
  "blockOutlineThickb_08_001.png": [
    { t: "rect", x: 0, y: 3, w: 120, h: 18, line: false },
    { t: "line", p: [0, 3, 120, 3] },
    { t: "line", p: [0, 21, 120, 21] },
  ],
};
