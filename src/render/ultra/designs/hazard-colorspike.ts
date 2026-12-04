import type { DesignSet } from "../style";

// Colour spikes: the main frame is the spike's outline (colour B), the colour
// layer behind it is the spike's body (colour D). The outline is one standard
// white stroke with no fill, so the body shows through; the body is a flat
// light triangle filling its region, its edge tucked under the stroke.
export const designs: DesignSet = {
  // Full spike, 120x120.
  "colorSpike_01_001.png": [{ t: "poly", p: [60, 4.6, 116, 117, 4, 117], fill: "none" }],
  "colorSpike_01_color_001.png": [{ t: "poly", p: [52, 0, 104, 104, 0, 104], fill: "light", line: false }],

  // Short spike, 120x54.
  "colorSpike_02_001.png": [{ t: "poly", p: [60, 4, 112, 51, 8, 51], fill: "none" }],
  "colorSpike_02_color_001.png": [{ t: "poly", p: [46, 0, 92, 44, 0, 44], fill: "light", line: false }],

  // Medium spike, 80x76.
  "colorSpike_03_001.png": [{ t: "poly", p: [40, 4.5, 76.2, 73, 3.8, 73], fill: "none" }],
  "colorSpike_03_color_001.png": [{ t: "poly", p: [33, 0, 66, 64, 0, 64], fill: "light", line: false }],

  // Small spike, 50x48.
  "colorSpike_04_001.png": [{ t: "poly", p: [25, 4.5, 46.2, 45, 3.8, 45], fill: "none" }],
  "colorSpike_04_color_001.png": [{ t: "poly", p: [19, 0, 38, 38, 0, 38], fill: "light", line: false }],
};
