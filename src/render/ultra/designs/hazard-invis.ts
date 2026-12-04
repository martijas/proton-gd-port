import type { DesignSet } from "../style";

// Invisible spikes: the original is only an outline (the level fades it in
// and out), so the redraw is the bare triangle outline with no body fill.
export const designs: DesignSet = {
  "invis_spike_01_001.png": [{ t: "poly", p: [60, 3, 115.5, 117, 4.5, 117], fill: "none" }],
  "invis_spike_02_001.png": [{ t: "poly", p: [60, 3, 113, 51, 7, 51], fill: "none" }],
  "invis_spike_03_001.png": [{ t: "poly", p: [40, 3, 75.5, 73, 4.5, 73], fill: "none" }],
  "invis_spike_04_001.png": [{ t: "poly", p: [25, 3, 45.5, 45, 4.5, 45], fill: "none" }],
};
