import type { DesignSet } from "../style";

// Spikes: one dark triangle with the standard white stroke. Each triangle's
// centreline is the original's outer outline inset by half the stroke
// (perpendicular to each side), so the outer edge of the stroke lies on the
// original's silhouette: the spike looks exactly as big as before.
export const designs: DesignSet = {
  // Full spike, 120x120: outline (60,0) (0,120) (120,120).
  "spike_01_001.png": [{ t: "poly", p: [60, 5.5, 115.1, 117, 4.9, 117] }],
  // Short spike, 120x54: outline (60,0) (0,54) (120,54).
  "spike_02_001.png": [{ t: "poly", p: [60, 4, 112.2, 51, 7.8, 51] }],
  // Medium spike, 80x76: outline (40,0) (0,76) (80,76).
  "spike_03_001.png": [{ t: "poly", p: [40, 5.5, 75, 73, 5, 73] }],
  // Small spike, 50x48: outline (25,0) (0,47.5) (50,47.5).
  "spike_04_001.png": [{ t: "poly", p: [25, 5.5, 44.8, 44.5, 5.2, 44.5] }],
};
