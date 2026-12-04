import type { DesignSet, Design } from "../style";

// The gdh spikes are outline spikes: a thin white rim (tinted by the main
// colour) around an open middle that the detail colour fills from behind.
// The rim is the standard stroke with no fill, its outer edge on the
// original's outer edge, so the colour layer shows through; the colour layer
// is a plain light triangle reaching just under the rim so no seam shows.

/**
 * An outline spike filling an S x S region. The apex vertex sits a little
 * above where the sides meet so the round join still reaches the original's
 * tip (y ~1) instead of blunting the hazard; the sides stay on the original's
 * edges within a fraction of a pixel.
 */
function rim(s: number): Design {
  return [{ t: "poly", p: [s / 2, 4.8, s - 4.9, s - 3, 4.9, s - 3], fill: "none" }];
}

/** The detail-colour fill of a C x C region, a touch oversized to meet the rim. */
function core(c: number): Design {
  return [{ t: "poly", p: [c / 2, -2, c + 1.5, c + 1, -1.5, c + 1], fill: "light", line: false }];
}

export const designs: DesignSet = {
  "gdh_spike_01_001.png": rim(120),
  "gdh_spike_01_color_001.png": core(102),
  "gdh_spike_02_001.png": rim(80),
  "gdh_spike_02_color_001.png": core(62),
  "gdh_spike_03_001.png": rim(60),
  "gdh_spike_03_color_001.png": core(42),
  "gdh_spike_04_001.png": rim(40),
  "gdh_spike_04_color_001.png": core(22),
};
