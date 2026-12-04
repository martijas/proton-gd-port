import type { DesignSet } from "../style";

// Pixel-item collectibles (backpack, sack, rings, necklaces, shoes, hats):
// each is a dark body with the white stroke and one or two lines of detail.

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** An ellipse as a closed cubic subpath, for evenodd rings. */
function ell(cx: number, cy: number, rx: number, ry: number): string {
  const k = 0.5523;
  const ox = r1(rx * k), oy = r1(ry * k);
  return (
    `M${r1(cx - rx)} ${cy} ` +
    `C${r1(cx - rx)} ${r1(cy - oy)} ${r1(cx - ox)} ${r1(cy - ry)} ${cx} ${r1(cy - ry)} ` +
    `C${r1(cx + ox)} ${r1(cy - ry)} ${r1(cx + rx)} ${r1(cy - oy)} ${r1(cx + rx)} ${cy} ` +
    `C${r1(cx + rx)} ${r1(cy + oy)} ${r1(cx + ox)} ${r1(cy + ry)} ${cx} ${r1(cy + ry)} ` +
    `C${r1(cx - ox)} ${r1(cy + ry)} ${r1(cx - rx)} ${r1(cy + oy)} ${r1(cx - rx)} ${cy} Z`
  );
}

/** A rounded rectangle as a closed subpath. */
function rr(x: number, y: number, w: number, h: number, r: number): string {
  return (
    `M${x + r} ${y} H${x + w - r} Q${x + w} ${y} ${x + w} ${y + r} ` +
    `V${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} ` +
    `H${x + r} Q${x} ${y + h} ${x} ${y + h - r} V${y + r} Q${x} ${y} ${x + r} ${y} Z`
  );
}

export const designs: DesignSet = {
  // Backpack: body, two side pockets, a front pocket and the flap line.
  "pixelitem_049_001.png": [
    { t: "rect", x: 4, y: 26, w: 12, h: 30, r: 3 },
    { t: "rect", x: 48, y: 26, w: 12, h: 30, r: 3 },
    { t: "rect", x: 13, y: 4, w: 38, h: 56, r: 6 },
    { t: "line", p: [13, 24, 51, 24] },
    { t: "rect", x: 24, y: 34, w: 16, h: 14, r: 2, fill: "mid" },
  ],
  // Sack: tied neck and a round body.
  "pixelitem_050_001.png": [
    { t: "path", d: "M23 13 Q4 22 4 42 V48 H52 V42 Q52 22 33 13 Z" },
    { t: "poly", p: [17, 4, 39, 4, 33, 13, 23, 13] },
    { t: "line", p: [21, 13, 35, 13] },
  ],
  // Square ring.
  "pixelitem_051_001.png": [
    { t: "path", rule: "evenodd", d: rr(4, 4, 32, 40, 8) + " " + rr(12, 14, 16, 18, 4) },
  ],
  // Square ring with a gem on top.
  "pixelitem_052_001.png": [
    { t: "path", rule: "evenodd", d: rr(4, 18, 32, 30, 8) + " " + rr(12, 26, 16, 14, 4) },
    { t: "poly", p: [12, 4, 28, 4, 32, 9, 20, 16, 8, 9], fill: "mid" },
  ],
  // Round ring with a round stone on top.
  "pixelitem_053_001.png": [
    { t: "path", rule: "evenodd", d: ell(28, 32, 24, 21) + " " + ell(28, 34, 15, 11) },
    { t: "circle", x: 28, y: 12, r: 8, fill: "mid" },
  ],
  // Necklace: a chain loop with a round pendant at the lower left.
  "pixelitem_054_001.png": [
    {
      t: "path",
      fill: "none",
      d: "M20 44 L9 34 L6 12 L12 6 L26 7 L33 14 L42 7 L55 6 L59 12 L55 22 L59 32 L58 44 L50 49 L33 48 Z",
    },
    { t: "circle", x: 15, y: 50, r: 11, fill: "mid" },
  ],
  // Pendant: a chain loop narrowing to a stone at the bottom.
  "pixelitem_055_001.png": [
    {
      t: "path",
      fill: "none",
      d: "M8 8 L20 4 H36 L48 8 L50 26 L40 38 L32 42 H24 L16 38 L6 26 Z",
    },
    { t: "poly", p: [22, 42, 34, 42, 38, 49, 28, 57, 18, 49], fill: "mid" },
  ],
  // Shoe: toe to the left, the opening stepping up to the heel.
  "pixelitem_056_001.png": [
    { t: "path", d: "M4 32 V25 Q4 20 10 19 L22 16 L30 5 H43 Q48 5 48 12 V32 Z" },
  ],
  // Boot: tall shaft with a cuff line, foot to the left.
  "pixelitem_057_001.png": [
    { t: "path", d: "M17 4 H47 V48 H5 V40 Q5 32 13 31 L17 30 Z" },
    { t: "line", p: [17, 15, 47, 15] },
  ],
  // Winged boot: shaft with a flared cuff, foot to the left, a wing at the top left.
  "pixelitem_058_001.png": [
    { t: "path", d: "M28 10 L56 5 L52 15 V51 H4 V43 Q4 36 12 35 L28 33 Z" },
    { t: "poly", p: [4, 6, 25, 10, 25, 24, 14, 19], fill: "mid" },
  ],
  // Pointed hat: a cone over a wide brim.
  "pixelitem_059_001.png": [
    { t: "path", d: "M13 42 L22 16 Q26 6 32 4 L34 6 V42 Z" },
    { t: "line", p: [17, 34, 34, 34] },
    { t: "ellipse", x: 24, y: 42, rx: 20, ry: 6 },
  ],
  // Pointed hat with a bent tip over a wide upturned brim.
  "pixelitem_060_001.png": [
    { t: "path", d: "M17 42 L26 18 Q30 6 42 4 L45 7 L40 14 L45 42 Z" },
    { t: "line", p: [22, 30, 43, 30] },
    { t: "path", d: "M4 38 Q10 44 18 40 H46 Q54 44 60 38 Q60 49 50 49 H14 Q4 49 4 38 Z" },
  ],
};
