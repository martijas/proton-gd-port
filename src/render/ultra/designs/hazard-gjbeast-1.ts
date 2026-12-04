import type { DesignSet } from "../style";

// Creature hazards, redrawn as abstract shapes: no faces, no characters.
// Each body is a dark toothed slab or a dark disc ringed with triangular
// teeth, sized to the original part's extent. Eye frames draw nothing.
export const designs: DesignSet = {
  // Upper part: a low peaked wedge with a row of even teeth along its
  // lower edge, kept to the original part's outline.
  "GJBeast01_01_001.png": [
    {
      t: "path",
      d:
        "M6,66 Q40,14 124,6 L150,6 L212,60 L262,82 L262,104 " +
        "L236,110 L214.4,142 L192.8,110 L171.2,142 L149.6,110 L128,142 " +
        "L106.4,110 L84.8,142 L63.2,110 L41.6,142 L20,110 L6,92 Z",
    },
  ],
  // Lower part: a wedge narrowing to a low point, a row of even teeth
  // along its upper edge and one broad blunt tooth at the right.
  "GJBeast01_02_001.png": [
    {
      t: "path",
      d:
        "M6,60 L25,20 L44,60 L63,20 L82,60 L101,20 L120,60 L139,20 " +
        "L158,60 L177,20 L196,60 L212,6 L262,6 L280,50 L280,60 " +
        "L96,160 Q25,137 6,78 Z",
    },
  ],
  "GJBeast01_03_001.png": [],
  "GJBeast02_01_001.png": [
    {
      t: "poly",
      p: [60, 4, 73.6, 14.9, 91.7, 13, 95.6, 28.7, 111.4, 36.5, 104, 51, 111.4, 65.5, 95.6, 73.3, 91.7, 89, 73.6, 87.1, 60, 98, 46.4, 87.1, 28.3, 89, 24.4, 73.3, 8.6, 65.5, 16, 51, 8.6, 36.5, 24.4, 28.7, 28.3, 13, 46.4, 14.9],
    },
  ],
  "GJBeast02_02_001.png": [],
  "GJBeast03_01_001.png": [
    {
      t: "poly",
      p: [61, 4, 74.8, 16.3, 92.4, 14.8, 98, 34, 113.8, 43.8, 109.5, 63.7, 118.4, 81.7, 105.6, 96.1, 104.8, 116.5, 87.5, 120.8, 77.3, 137.2, 61, 130, 44.7, 137.2, 34.5, 120.8, 17.2, 116.5, 16.4, 96.1, 3.6, 81.7, 12.5, 63.7, 8.2, 43.8, 24, 34, 29.6, 14.8, 47.2, 16.3],
    },
  ],
  "GJBeast03_02_001.png": [],
  "GJBeast04_01_001.png": [
    {
      t: "poly",
      p: [64, 4, 77.8, 14.5, 96.4, 11.3, 101, 25.8, 118.6, 30.9, 112.5, 44.7, 123.4, 56.5, 108.6, 65.4, 109.3, 80.1, 90.5, 81.1, 80.9, 94.1, 64, 87, 47.1, 94.1, 37.5, 81.1, 18.7, 80.1, 19.4, 65.4, 4.6, 56.5, 15.5, 44.7, 9.4, 30.9, 27, 25.8, 31.6, 11.3, 50.2, 14.5],
    },
  ],
  // Lower part: a short toothed slab tapering to its base.
  "GJBeast04_02_001.png": [
    {
      t: "path",
      d: "M6,20 L16.8,4 L27.5,20 L38.3,4 L49,20 L59.8,4 L70.5,20 L81.3,4 L92,20 L92,24 L70,42 L28,42 L6,24 Z",
    },
  ],
  "GJBeast04_03_001.png": [],
  // A plain swept fin.
  "GJBeast04_04_001.png": [
    { t: "path", d: "M6,134 L10,64 Q30,24 88,6 L84,96 L74,134 Z" },
  ],
  "GJBeast05_02_001.png": [
    {
      t: "poly",
      p: [71, 6, 88.6, 19.6, 110.4, 18.2, 117.1, 38.8, 134.7, 50.2, 128, 70, 134.7, 89.8, 117.1, 101.2, 110.4, 121.8, 88.6, 120.4, 71, 134, 53.4, 120.4, 31.6, 121.8, 24.9, 101.2, 7.3, 89.8, 14, 70, 7.3, 50.2, 24.9, 38.8, 31.6, 18.2, 53.4, 19.6],
    },
  ],
};
