import type { DesignSet, Fill, Shape } from "../style";

// Jump pads: a flat dome sitting on the ground line, filled with the pad's key
// colour (yellow, red, pink, cyan gravity, purple spider) under a white rim.
// The dome spans the full width and rests on the region's bottom edge, the
// way the original does; its base sits one INSET below the edge so only the
// rim shows, as in the original. The shoulders follow the original's curve.

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** A dome from x0..x1 standing on y = base, peaking at y = top. */
function dome(x0: number, x1: number, base: number, top: number, fill: Fill, k = 0.5): Shape {
  // k is the control-point reach: 0.5 to 0.55 follows each original's shoulder.
  const cx = (x0 + x1) / 2;
  const rx = (x1 - x0) / 2;
  const ry = base - top;
  const d =
    `M${r1(x0)} ${r1(base)} ` +
    `C${r1(x0)} ${r1(base - k * ry)} ${r1(cx - k * rx)} ${r1(top)} ${r1(cx)} ${r1(top)} ` +
    `C${r1(cx + k * rx)} ${r1(top)} ${r1(x1)} ${r1(base - k * ry)} ${r1(x1)} ${r1(base)} Z`;
  return { t: "path", d, fill };
}

export const designs: DesignSet = {
  // Yellow jump pad (35).
  "bump_01_001.png": [dome(3, 97, 19, 3, "#ffff00")],
  // Red pad (1332): the strongest launch.
  "bump_02_001.png": [dome(3, 112, 29, 3, "#ff3c1e", 0.53)],
  // Pink pad (140).
  "bump_03_001.png": [dome(3, 97, 23, 4, "#ff50f0", 0.55)],
  // Gravity pad (67).
  "gravbump_01_001.png": [dome(3, 97, 27, 3, "#10ffff")],
  // Spider pad (3005): purple dome with the white spike on top.
  "spiderBump_001.png": [
    { t: "poly", p: [38, 28, 57, 3, 76, 28], fill: "light" },
    dome(3, 111, 47, 19, "#b432ff"),
  ],
};
