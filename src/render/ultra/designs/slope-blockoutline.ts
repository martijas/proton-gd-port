import type { DesignSet } from "../style";

// Slope edge outlines: the white line along a slope's diagonal face, drawn
// over the slope's fill. Each is one standard-width white stroke sitting just
// inside the solid side of the diagonal, where the original's bar sits, and
// running off the region at both ends so neighbouring tiles join up.
export const designs: DesignSet = {
  // 1x1 slope (bottom-right solid): the band centres on x + y = 124.
  "blockOutline_14_001.png": [{ t: "line", p: [-4, 128, 128, -4] }],
  // The bar addNewSlope01 hangs at the slope's centre, turned -45 degrees; it
  // spans the diagonal corner to corner, so its square ends run off the region.
  "blockOutline_14new_001.png": [{ t: "line", p: [-6, 4.6, 176, 4.6] }],
  // 2x1 slope: the band centres on x + 2y = 247.
  "blockOutline_15_001.png": [{ t: "line", p: [-5, 126, 251, -2] }],
  // The bar addNewSlope02 hangs at the slope's centre, turned -26.5 degrees.
  "blockOutline_15new_001.png": [{ t: "line", p: [6, 4.8, 271, 4.8] }],
  // Small 1x1 slope: the band centres on x + y = 84.4.
  "blockOutline_16_001.png": [{ t: "line", p: [-4, 88.4, 88.4, -4] }],
  // Small 2x1 slope: the band centres on x + 2y = 208.8.
  "blockOutline_17_001.png": [{ t: "line", p: [-10, 109.4, 211, -1.1] }],
};
