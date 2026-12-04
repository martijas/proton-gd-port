import type { Design, DesignSet } from "../style";

// Dark blades: a ring with arrow spokes, drawn as one dark outline with the
// hub punched out so the colour disc behind shows through.

interface Spoke {
  /** Screen angle in degrees (0 = right, clockwise). */
  a: number;
  tip: number;
  base: number;
  head: number;
  shaft: number;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

function star(cx: number, cy: number, ring: number, hole: number, spokes: readonly Spoke[]): Design {
  const pts: number[] = [];
  const at = (a: number, d: number, p: number) => {
    const r = (a * Math.PI) / 180;
    const ux = Math.cos(r), uy = Math.sin(r);
    pts.push(r1(cx + d * ux - p * uy), r1(cy + d * uy + p * ux));
  };
  const sorted = [...spokes].sort((x, y) => x.a - y.a);
  sorted.forEach((s, i) => {
    const next = sorted[(i + 1) % sorted.length];
    const foot = Math.sqrt(ring * ring - s.shaft * s.shaft);
    at(s.a, foot, -s.shaft);
    at(s.a, s.base, -s.shaft);
    at(s.a, s.base, -s.head);
    at(s.a, s.tip, 0);
    at(s.a, s.base, s.head);
    at(s.a, s.base, s.shaft);
    at(s.a, foot, s.shaft);
    // Ring arc to the next spoke.
    const from = s.a + (Math.asin(s.shaft / ring) * 180) / Math.PI;
    let to = next.a - (Math.asin(next.shaft / ring) * 180) / Math.PI;
    if (to <= from) to += 360;
    const steps = Math.max(1, Math.ceil((to - from) / 6));
    for (let k = 1; k < steps; k++) at(from + ((to - from) * k) / steps, ring, 0);
  });
  let d = "M" + pts.slice(0, 2).join(" ");
  for (let i = 2; i < pts.length; i += 2) d += "L" + pts[i] + " " + pts[i + 1];
  d += "Z";
  // The hub, as a second subpath so evenodd leaves it open.
  for (let k = 0; k < 48; k++) {
    const r = (k / 48) * Math.PI * 2;
    d += (k ? "L" : "M") + r1(cx + hole * Math.cos(r)) + " " + r1(cy + hole * Math.sin(r));
  }
  d += "Z";
  return [{ t: "path", d, rule: "evenodd" }];
}

const ring = (n: number, start: number, s: Omit<Spoke, "a">) =>
  Array.from({ length: n }, (_, i) => ({ ...s, a: start + (360 / n) * i }));

// 01 is one quarter of an eight-spoke blade whose centre sits on the
// region's bottom-right corner; the whole star is drawn and the region clips
// it, so the four quarters join without seams.
const blade01 = star(169, 170, 70, 43, [
  ...ring(4, 0, { tip: 166, base: 86, head: 32, shaft: 16 }),
  ...ring(4, 45, { tip: 165, base: 92, head: 29, shaft: 15 }),
]);

const blade02 = star(109, 126, 53, 34, ring(6, 30, { tip: 122, base: 68, head: 24, shaft: 10 }));

const blade03 = star(86, 86, 33, 20, ring(4, 0, { tip: 82, base: 43, head: 21, shaft: 10 }));

export const designs: DesignSet = {
  "darkblade_01_001.png": blade01,
  "darkblade_01_color_001.png": [{ t: "circle", x: 43, y: 43, r: 42, fill: "light", line: false }],
  "darkblade_02_001.png": blade02,
  "darkblade_02_color_001.png": [{ t: "circle", x: 34, y: 34, r: 33, fill: "light", line: false }],
  "darkblade_03_001.png": blade03,
  "darkblade_03_color_001.png": [{ t: "circle", x: 20, y: 20, r: 19.5, fill: "light", line: false }],
};
