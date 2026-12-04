import type { Design, DesignSet, Shape } from "../style";

// One outline round several overlapping shapes: each is stroked double-width,
// then all are filled without a stroke, so only the outer 6 px of white shows
// and no seams cross the inside. Geometry is the outline's inner edge.
function union(shapes: Shape[]): Design {
  return [
    ...shapes.map((s) => ({ ...s, line: 2 }) as Shape),
    ...shapes.map((s) => ({ ...s, line: false }) as Shape),
  ];
}

export const designs: DesignSet = {
  // Vial: rim band, slim tube, cork, liquid.
  "pixelitem_001_001.png": [
    { t: "path", d: "M7 22 H25 V55 Q25 61 19 61 H13 Q7 61 7 55 Z" },
    { t: "rect", x: 11, y: 36, w: 10, h: 20, r: 2, fill: "light", line: false },
    { t: "rect", x: 3, y: 12, w: 26, h: 10, r: 2 },
    { t: "rect", x: 7, y: 3, w: 18, h: 9, fill: "mid" },
  ],
  // Small flask.
  "pixelitem_002_001.png": [
    { t: "path", d: "M11 22 H29 V31 L37 41 V55 Q37 61 31 61 H9 Q3 61 3 55 V41 L11 31 Z" },
    { t: "path", d: "M8 44 H32 V54 Q32 56 30 56 H10 Q8 56 8 54 Z", fill: "light", line: false },
    { t: "rect", x: 7, y: 12, w: 26, h: 10, r: 2 },
    { t: "rect", x: 11, y: 3, w: 18, h: 9, fill: "mid" },
  ],
  // Wide flask.
  "pixelitem_003_001.png": [
    { t: "path", d: "M15 22 H33 V31 L45 42 V58 Q45 61 42 61 H6 Q3 61 3 58 V42 L15 31 Z" },
    { t: "path", d: "M8 45 H40 V54 Q40 56 38 56 H10 Q8 56 8 54 Z", fill: "light", line: false },
    { t: "rect", x: 11, y: 12, w: 26, h: 10, r: 2 },
    { t: "rect", x: 15, y: 3, w: 18, h: 9, fill: "mid" },
  ],
  // Diagonal key: square bow top right, shaft, bit bottom left.
  "pixelitem_004_001.png": [
    { t: "poly", p: [32.8, 20.1, 27.2, 15.9, 7.2, 41.9, 12.8, 46.1] },
    { t: "poly", p: [12, 34, 22, 44, 12, 53, 3, 44] },
    { t: "rect", x: 27, y: 3, w: 18, h: 17, r: 2 },
    { t: "rect", x: 33, y: 9, w: 6, h: 5, fill: "mid", line: false },
  ],
  // Upright key with a round bow.
  "pixelitem_005_001.png": [
    { t: "path", d: "M10 20 H18 V61 H3 V50 H10 V45 H5 V38 H10 Z" },
    { t: "circle", x: 14, y: 13, r: 10 },
    { t: "circle", x: 14, y: 13, r: 3, fill: "mid", line: false },
  ],
  // Upright key with a shield bow.
  "pixelitem_006_001.png": [
    { t: "path", d: "M10 18 H18 V61 H3 V50 H10 V45 H5 V38 H10 Z" },
    { t: "path", d: "M3 3 H25 V11 L19 20 H9 L3 11 Z" },
    { t: "rect", x: 12.5, y: 8, w: 3, h: 6, fill: "mid", line: false },
  ],
  // Lump.
  "pixelitem_007_001.png": [
    { t: "rect", x: 3, y: 3, w: 30, h: 22, r: 10 },
  ],
  // Rounded block with one groove.
  "pixelitem_008_001.png": [
    { t: "rect", x: 3, y: 3, w: 30, h: 38, r: 8 },
    { t: "line", p: [11, 31, 25, 31], line: 0.5 },
  ],
  // Scroll behind a striped box.
  "pixelitem_009_001.png": [
    { t: "path", d: "M3 11 Q3 3 11 3 H27 Q35 3 35 11 V19 H25 V49 H7 Q3 49 3 45 Z" },
    { t: "rect", x: 27, y: 19, w: 26, h: 38, r: 6 },
    { t: "line", p: [34, 34, 46, 34], line: 0.5 },
    { t: "line", p: [34, 44, 46, 44], line: 0.5 },
  ],
  // Diagonal: knob, round body, knob on one rod.
  "pixelitem_010_001.png": union([
    { t: "poly", p: [15.1, 10.9, 10.9, 15.1, 48.9, 53.1, 53.1, 48.9] },
    { t: "circle", x: 13, y: 13, r: 6 },
    { t: "circle", x: 51, y: 51, r: 6 },
    { t: "circle", x: 32, y: 31, r: 10 },
  ]),
  // Domed cap on a short stem.
  "pixelitem_011_001.png": [
    { t: "rect", x: 19, y: 38, w: 26, h: 15, r: 3 },
    { t: "path", d: "M3 30 Q3 20 14 18 Q18 3 32 3 Q46 3 50 18 Q61 20 61 30 Q61 42 46 42 H18 Q3 42 3 30 Z" },
  ],
  // Diagonal bone.
  "pixelitem_012_001.png": union([
    { t: "poly", p: [16.1, 52.1, 11.9, 47.9, 47.9, 11.9, 52.1, 16.1] },
    { t: "circle", x: 46, y: 10.5, r: 4 },
    { t: "circle", x: 53.5, y: 18, r: 4 },
    { t: "circle", x: 10.5, y: 46, r: 4 },
    { t: "circle", x: 18, y: 53.5, r: 4 },
  ]),
};
