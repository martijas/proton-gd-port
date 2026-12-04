import type { DesignSet } from "../style";

// Saw blades: a flat dark star with the white outline, and the hub ring where
// the original has one. Each star is drawn whole about the object's centre;
// quarter frames (blade_01, blade_b_01) are clipped to their quadrant by the
// region, so the four mirrored copies join into one blade.

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** A regular n-pointed star about (cx, cy), first tip pointing up. */
function star(cx: number, cy: number, n: number, outer: number, inner: number): number[] {
  const p: number[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const rad = i % 2 ? inner : outer;
    p.push(r1(cx + rad * Math.cos(a)), r1(cy + rad * Math.sin(a)));
  }
  return p;
}

/**
 * One quarter outline (offsets from the centre, from the left tip round to the
 * top tip, y down), mirrored into a whole outline about (cx, cy).
 */
function mirror4(cx: number, cy: number, q: readonly (readonly [number, number])[]): number[] {
  const pts: [number, number][] = [];
  const quads: [number, number, boolean][] = [
    [1, 1, false], // top-left: left tip -> top tip
    [-1, 1, true], // top-right: top tip -> right tip
    [-1, -1, false], // bottom-right: right tip -> bottom tip
    [1, -1, true], // bottom-left: bottom tip -> left tip
  ];
  for (const [sx, sy, rev] of quads) {
    const seq = rev ? [...q].reverse() : q;
    // Skip each quarter's first point: it is the previous quarter's last tip.
    seq.forEach(([dx, dy], i) => {
      if (i === 0) return;
      pts.push([dx * sx, dy * sy]);
    });
  }
  return pts.flatMap(([dx, dy]) => [r1(cx + dx), r1(cy + dy)]);
}

// blade_b_01: a four-pointed blade with a square pocket cut into each valley.
const B01_QUARTER: readonly (readonly [number, number])[] = [
  [-166, 0], // left tip
  [-77, -16],
  [-57, -30],
  [-36, -18],
  [-18, -36],
  [-30, -57],
  [-16, -77],
  [0, -166], // top tip
];

export const designs: DesignSet = {
  // Twelve-pointed blade, top-left quarter; centre at the region's corner.
  "blade_01_001.png": [
    { t: "poly", p: star(168, 169, 12, 164, 112) },
    { t: "circle", x: 168, y: 169, r: 52, fill: "none" },
  ],
  // Eight-pointed blade with a hub ring.
  "blade_02_001.png": [
    { t: "poly", p: star(121.5, 121, 8, 117, 70) },
    { t: "circle", x: 121.5, y: 121, r: 37, fill: "none" },
  ],
  // Four-pointed blade with a hub ring.
  "blade_03_001.png": [
    { t: "poly", p: star(84, 84, 4, 80, 37) },
    { t: "circle", x: 84, y: 84, r: 21.5, fill: "none" },
  ],
  // Four-pointed blade with notched valleys, top-left quarter.
  "blade_b_01_001.png": [{ t: "poly", p: mirror4(169, 170, B01_QUARTER) }],
  // Three-pointed blade with notched sides (centre at 120,138).
  "blade_b_02_001.png": [
    {
      t: "poly",
      p: [
        119.5, 5, 126, 48, 130, 64, 133, 76, 145, 92, 131, 111, 142, 122, 145, 130,
        146, 138, 172, 138, 178, 158, 235, 205, 168, 180, 148, 184, 137, 161, 120, 166,
        103, 161, 92, 184, 72, 180, 5, 205, 62, 158, 68, 138, 93, 138, 94, 130, 97, 122,
        108, 111, 94, 92, 106, 76, 109, 64, 113, 48,
      ],
    },
  ],
  // Slim two-pointed blade with a round middle.
  "blade_b_03_001.png": [
    {
      t: "path",
      d: "M19,4 L24,42 L33,52 L25,64 Q44,80 25,96 L33,108 L24,118 L19,156 L14,118 L5,108 L13,96 Q-6,80 13,64 L5,52 L14,42 Z",
    },
  ],
};
