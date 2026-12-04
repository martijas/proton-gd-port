// The fallback for a frame with no hand-made design: its own outline, flat.
//
// The frame keeps its exact shape (its alpha) but loses its picture: the body
// turns black and a band STROKE wide just inside its edge turns white. That is
// the same black-body, white-edge look as the hand-made designs, so an
// undesigned decoration still reads as part of the same flat drawing rather
// than a leftover texture.

/** Alpha at or above this counts as part of the shape when finding its edge. */
const SOLID = 96;
/** Alpha below this is left fully clear (soft shadows and fringes). */
const FAINT = 24;

export interface PixelRegion {
  /** Left, top, width and height in the sheet, in px (already turned for a rotated frame). */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Rewrites one region of an RGBA sheet buffer in place as a flat silhouette.
 * `edge` is the outline's width in px at this sheet's resolution.
 */
export function silhouette(data: Uint8ClampedArray, sheetW: number, r: PixelRegion, edge: number): void {
  const { w, h } = r;
  if (w <= 0 || h <= 0) return;
  const mask = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    let p = ((r.y + j) * sheetW + r.x) * 4 + 3;
    for (let i = 0; i < w; i++, p += 4) mask[j * w + i] = data[p] >= SOLID ? 1 : 0;
  }
  const inner = erode(mask, w, h, Math.max(1, Math.round(edge)));
  for (let j = 0; j < h; j++) {
    let p = ((r.y + j) * sheetW + r.x) * 4;
    for (let i = 0; i < w; i++, p += 4) {
      const a = data[p + 3];
      if (a < FAINT) {
        data[p] = data[p + 1] = data[p + 2] = data[p + 3] = 0;
        continue;
      }
      const k = j * w + i;
      // Inside: black. On the edge band (or a faint fringe outside the solid
      // shape): white. Alpha is kept, which keeps the outline's own smoothing.
      const v = mask[k] && inner[k] ? 0 : 255;
      data[p] = data[p + 1] = data[p + 2] = v;
      data[p + 3] = mask[k] ? 255 : a;
    }
  }
}

/** Clears one region of an RGBA sheet buffer. */
export function clearRegion(data: Uint8ClampedArray, sheetW: number, r: PixelRegion): void {
  for (let j = 0; j < r.h; j++) {
    const start = ((r.y + j) * sheetW + r.x) * 4;
    data.fill(0, start, start + r.w * 4);
  }
}

/**
 * Erodes a 0/1 mask by a square of radius `k`, treating everything outside
 * the region as empty — so a shape that runs to the region's edge gets its
 * outline there too. Separable: rows, then columns.
 */
function erode(mask: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const rows = new Uint8Array(w * h);
  // Distance-to-nearest-empty along each row, from both sides.
  const run = new Int32Array(Math.max(w, h));
  for (let j = 0; j < h; j++) {
    const o = j * w;
    let d = 0;
    for (let i = 0; i < w; i++) run[i] = d = mask[o + i] ? d + 1 : 0;
    d = 0;
    for (let i = w - 1; i >= 0; i--) {
      d = mask[o + i] ? d + 1 : 0;
      rows[o + i] = Math.min(run[i], d) > k ? 1 : 0;
    }
  }
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w; i++) {
    let d = 0;
    for (let j = 0; j < h; j++) run[j] = d = rows[j * w + i] ? d + 1 : 0;
    d = 0;
    for (let j = h - 1; j >= 0; j--) {
      d = rows[j * w + i] ? d + 1 : 0;
      out[j * w + i] = Math.min(run[j], d) > k ? 1 : 0;
    }
  }
  return out;
}
