import type { DesignSet } from "../style";

// Misc hazards: the beast's jaw, black sludge, ice spikes and saw blades.
// Each is one dark shape with the white outline, traced to the original's
// silhouette so the danger reads at its true size.

const r1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * A saw blade's sawtooth outline about (cx, cy): `n` teeth, the first tip at
 * `start` degrees (clockwise, y down). Each tooth drops sharply from its tip
 * (radius `tip`) to the root (radius `root`) `drop` degrees later, stays at the
 * root for `flat` degrees, then ramps straight up to the next tip.
 */
function saw(
  cx: number,
  cy: number,
  n: number,
  start: number,
  tip: number,
  root: number,
  drop: number,
  flat: number,
): number[] {
  const p: number[] = [];
  const at = (deg: number, r: number) => {
    const a = (deg * Math.PI) / 180;
    p.push(r1(cx + r * Math.cos(a)), r1(cy + r * Math.sin(a)));
  };
  const step = 360 / n;
  for (let i = 0; i < n; i++) {
    const t = start + i * step;
    at(t, tip);
    at(t + drop, root);
    if (flat > 0) at(t + drop + flat, root);
  }
  return p;
}

export const designs: DesignSet = {
  // The beast's eyes: left out (no faces).
  "GJBeast05_04_001.png": [],
  // A double-edged row of teeth across the body.
  "GJBeast05_05_001.png": [
    {
      t: "poly",
      p: [
        4, 4, 12, 11, 21, 3, 31, 11, 40, 4, 50, 11, 60, 4, 70, 11, 76, 4,
        66, 32, 60, 27, 49, 33, 40, 27, 30, 33, 21, 27, 14, 32,
      ],
    },
  ],
  // Sludge: a dark pool with a jagged top; sides and bottom run off the edge
  // so neighbouring tiles join.
  "dA_blackSludge_01_001.png": [
    {
      t: "poly",
      p: [-4, 44, -4, 4, 0, 4, 15, 10, 30, 4, 45, 10, 60, 4, 75, 10, 90, 4, 105, 10, 120, 4, 124, 4, 124, 44],
      line: false,
    },
    { t: "line", p: [-4, 4, 0, 4, 15, 10, 30, 4, 45, 10, 60, 4, 75, 10, 90, 4, 105, 10, 120, 4, 124, 4] },
  ],
  // A peak rising out of the sludge; its base runs off the bottom edge.
  "dA_blackSludge_02_001.png": [{ t: "poly", p: [30.5, 3, 59, 44, 2, 44] }],
  // Ice spikes: the jagged peak traced on the original's outline.
  "iceSpike_01_001.png": [{ t: "poly", p: [61, 4, 84, 85, 92, 68, 116, 116, 5, 116, 28, 68, 38, 86] }],
  "iceSpike_02_001.png": [{ t: "poly", p: [56, 4, 79, 42, 91, 32, 116, 58, 4, 58, 25, 32, 36, 42] }],
  "iceSpike_03_001.png": [{ t: "poly", p: [41.5, 4, 75.5, 76.5, 3.5, 76.5, 16, 43.5, 25.5, 51] }],
  // Saw blades: a dark sawtooth disc and a small hub. sawblade_01 is the left
  // half of a big blade (centred on the region's right edge), mirrored by the
  // game for the right half. Its tips stop at radius 161 so the round-joined
  // stroke ends on the region edges (164 px up/down) instead of being clipped.
  "sawblade_01_001.png": [
    { t: "poly", p: saw(167, 164, 18, 0, 161, 123, 1, 0) },
    { t: "circle", x: 167, y: 164, r: 36 },
  ],
  "sawblade_02_001.png": [
    { t: "poly", p: saw(120, 120, 12, 10, 116.5, 79, 6, 3) },
    { t: "circle", x: 120, y: 120, r: 24 },
  ],
  "sawblade_03_001.png": [
    { t: "poly", p: saw(77.5, 79, 9, 1, 74.5, 53, 6, 10) },
    { t: "circle", x: 77.5, y: 79, r: 16 },
  ],
};
