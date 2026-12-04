import type { DesignSet } from "../style";
// Outline blocks: hollow solids, so only the white edge is drawn (no fill).
// Each edge is a flat white band exactly one stroke (6 px) wide, drawn as a
// filled shape rather than a stroked line so outer corners stay square and
// flush with the block bounds (round stroke joins would nick every corner and
// leave a gap where tiles meet). Edges that join a neighbouring tile run to
// the region's edge on purpose.
export const designs: DesignSet = {
  // Full square outline.
  "blockOutline_01_001.png": [
    { t: "path", d: "M0 0H120V120H0Z M6 6V114H114V6Z", rule: "evenodd", fill: "light", line: false },
  ],
  // Top edge strip.
  "blockOutline_02_001.png": [{ t: "rect", x: 0, y: 0, w: 120, h: 6, fill: "light", line: false }],
  // Top and left edges.
  "blockOutline_03_001.png": [
    { t: "poly", p: [0, 0, 120, 0, 120, 6, 6, 6, 6, 120, 0, 120], fill: "light", line: false },
  ],
  // Top, left and right edges (open bottom).
  "blockOutline_04_001.png": [
    { t: "poly", p: [0, 0, 120, 0, 120, 120, 114, 120, 114, 6, 6, 6, 6, 120, 0, 120], fill: "light", line: false },
  ],
  // Left edge strip.
  "blockOutline_05_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 120, fill: "light", line: false }],
  // Corner dot that fills an inside corner.
  "blockOutline_06_001.png": [{ t: "rect", x: 0, y: 0, w: 6, h: 6, fill: "light", line: false }],
  // Top edge strip with its left end cut at the slope's angle.
  "blockOutline_09_001.png": [{ t: "poly", p: [1, 6, 13, 0, 120, 0, 120, 6], fill: "light", line: false }],
  // Small square outline.
  "blockOutline_10_001.png": [
    { t: "path", d: "M0 0H60V60H0Z M6 6V54H54V6Z", rule: "evenodd", fill: "light", line: false },
  ],
  // Half-height slab outline (top and bottom bands are 7 px, as in the original).
  "blockOutline_11_001.png": [
    { t: "path", d: "M0 0H120V60H0Z M6 7V53H114V7Z", rule: "evenodd", fill: "light", line: false },
  ],
  // Half-height slab: top and bottom edges.
  "blockOutline_12_001.png": [
    { t: "rect", x: 0, y: 0, w: 120, h: 6, fill: "light", line: false },
    { t: "rect", x: 0, y: 54, w: 120, h: 6, fill: "light", line: false },
  ],
  // Half-height slab: top, right and bottom edges (open left).
  "blockOutline_13_001.png": [
    { t: "poly", p: [0, 0, 120, 0, 120, 60, 0, 60, 0, 54, 114, 54, 114, 6, 0, 6], fill: "light", line: false },
  ],
};
