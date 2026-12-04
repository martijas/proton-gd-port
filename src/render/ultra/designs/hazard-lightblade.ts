import type { DesignSet } from "../style";

// Light blades: flat saw stars. The base frame is the white outline of the
// star and its hub ring (tinted by the main colour); the colour frame behind it
// is the star's body with the hub punched out (tinted by the detail colour).
// lightBlade_01 is one quarter of a big 12-point saw, repeated four times
// around the object's centre, so its outline runs off the region edges.

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Points of a star around (cx, cy): tips at tip0 + k*step, valleys halfway. */
function star(cx: number, cy: number, tipR: number, valR: number, tip0: number, step: number, from = 0, to = 360): number[] {
  const p: number[] = [];
  for (let a = from; a <= to + 1e-6; a += step / 2) {
    const k = Math.round((a - tip0) / (step / 2));
    const r = k % 2 === 0 ? tipR : valR;
    const t = (a * Math.PI) / 180;
    p.push(r1(cx + r * Math.cos(t)), r1(cy + r * Math.sin(t)));
  }
  return p;
}

/** A circle as an SVG subpath (for punching the hub out with evenodd). */
function circlePath(cx: number, cy: number, r: number): string {
  const k = 0.5523 * r;
  return (
    `M${r1(cx + r)} ${r1(cy)} C${r1(cx + r)} ${r1(cy + k)} ${r1(cx + k)} ${r1(cy + r)} ${r1(cx)} ${r1(cy + r)} ` +
    `C${r1(cx - k)} ${r1(cy + r)} ${r1(cx - r)} ${r1(cy + k)} ${r1(cx - r)} ${r1(cy)} ` +
    `C${r1(cx - r)} ${r1(cy - k)} ${r1(cx - k)} ${r1(cy - r)} ${r1(cx)} ${r1(cy - r)} ` +
    `C${r1(cx + k)} ${r1(cy - r)} ${r1(cx + r)} ${r1(cy - k)} ${r1(cx + r)} ${r1(cy)} Z`
  );
}

function polyPath(p: number[]): string {
  let d = `M${p[0]} ${p[1]}`;
  for (let i = 2; i < p.length; i += 2) d += ` L${p[i]} ${p[i + 1]}`;
  return d + " Z";
}

/** A full star body with its hub punched out. */
function bodyWithHole(cx: number, cy: number, tipR: number, valR: number, tip0: number, step: number, hubR: number): string {
  const pts = star(cx, cy, tipR, valR, tip0, step, tip0, tip0 + 360 - step / 2);
  return `${polyPath(pts)} ${circlePath(cx, cy, hubR)}`;
}

// lightBlade_01: quarter saw, centre at (158, 159) in the base region and
// (151, 151) in the colour region; 12 tips, one every 30 degrees.
const q1Line = star(158, 159, 155, 127, 0, 30, 180, 270);
const q1Body = (() => {
  const cx = 151;
  const cy = 151;
  const p = star(cx, cy, 153, 126, 0, 30, 180, 270);
  p.push(153, -1, 153, r1(cy - 39));
  for (let a = 270; a >= 180; a -= 10) {
    const t = (a * Math.PI) / 180;
    p.push(r1(cx + 39 * Math.cos(t)), r1(cy + 39 * Math.sin(t)));
  }
  p.push(r1(cx - 39), 153, -1, 153);
  return p;
})();

export const designs: DesignSet = {
  "lightBlade_01_001.png": [
    { t: "line", p: q1Line },
    { t: "arc", x: 158, y: 159, r: 39, a0: 180, a1: 270 },
  ],
  "lightBlade_01_color_001.png": [{ t: "poly", p: q1Body, fill: "mid", line: false }],

  // lightBlade_02: 10-point saw, centre (103, 109) / (97, 102).
  "lightBlade_02_001.png": [
    { t: "poly", p: star(103, 109, 104, 83, 18, 36, 18, 378 - 18), fill: "none" },
    { t: "circle", x: 103, y: 109, r: 31, fill: "none" },
  ],
  "lightBlade_02_color_001.png": [
    { t: "path", d: bodyWithHole(97, 102, 103, 82, 18, 36, 31), rule: "evenodd", fill: "mid", line: false },
  ],

  // lightBlade_03: 8-point saw (two crossed squares), centre (72, 72) / (67, 67).
  "lightBlade_03_001.png": [
    { t: "poly", p: star(72, 72, 67.5, 51.6, 0, 45, 0, 360 - 22.5), fill: "none" },
    { t: "circle", x: 72, y: 72, r: 17, fill: "none" },
  ],
  "lightBlade_03_color_001.png": [
    { t: "path", d: bodyWithHole(67, 67, 66.5, 50.9, 0, 45, 17), rule: "evenodd", fill: "mid", line: false },
  ],
};
