// Ultra LDM's vector stylesheet: the rules every redrawn frame follows.
//
// Ultra LDM keeps every object exactly where, how big, how turned and how
// tinted it is — only the picture inside each atlas frame changes. A frame's
// design is a short list of flat shapes drawn into that frame's region, so the
// renderer, the hitboxes and the physics never know anything happened.
//
// THE LOOK
//   - Flat fills, no gradients, no texture, no shading.
//   - One stroke: white, STROKE uhd px wide, round joins. White is what the
//     object's colour channel tints, so the outline takes the object's colour
//     exactly the way the game's own white edges do.
//   - Fills are "dark" (black: the body of a spike or block), "light" (white:
//     a part that should glow in the object's colour), "mid" (grey: a
//     secondary part), or "none".
//   - KEY COLOURS: some art is not tinted by a colour channel at all — orbs,
//     pads, portals, coins — and its colour is how a player tells a yellow orb
//     from a pink one or a ship portal from a ball portal. Those designs fill
//     with one flat "#rrggbb" taken from the original (its main hue, fully
//     saturated, no gradient). The stroke stays white.
//   - Glows, sparkles and soft shading are left out entirely (an empty design).
//
// COORDINATES
//   A design is drawn in its frame's trimmed region at uhd resolution, y down,
//   (0,0) the region's top-left and (w,h) its bottom-right — exactly the pixels
//   the preview tool's crop shows. The bake scales it to the hd and sd sheets.
//   Anything outside the region is clipped, so keep strokes inset by STROKE/2
//   from an edge you want fully visible.

/** The one stroke width, in uhd px (4 px is one GD unit). */
export const STROKE = 6;

/** How far a stroke along a region edge must be inset to show in full. */
export const INSET = STROKE / 2;

/** A named fill, or a flat key colour "#rrggbb" (see KEY COLOURS above). */
export type Fill = "dark" | "light" | "mid" | "none" | `#${string}`;

export const FILL_COLOUR: Record<"dark" | "light" | "mid", string> = {
  dark: "#000000",
  light: "#ffffff",
  mid: "#7f7f7f",
};

export const LINE_COLOUR = "#ffffff";

/** The colour a fill paints, or null for none. Throws on a malformed key colour. */
export function fillColour(f: Fill): string | null {
  if (f === "none") return null;
  if (f === "dark" || f === "light" || f === "mid") return FILL_COLOUR[f];
  if (/^#[0-9a-fA-F]{6}$/.test(f)) return f;
  throw new Error(`"${f}" is not a fill (dark, light, mid, none or #rrggbb)`);
}

/**
 * What every shape can say about its paint.
 *
 * `fill` defaults to "dark" for closed shapes. `line` defaults to true (the
 * standard stroke); a number scales the stroke width (0.5 is a hairline, 2 a
 * heavy edge); false draws no stroke.
 */
export interface Paint {
  fill?: Fill;
  line?: boolean | number;
}

/** A polygon through flat x,y pairs: [x0, y0, x1, y1, ...]. */
export interface PolyShape extends Paint {
  t: "poly";
  p: readonly number[];
}

/** An open polyline, stroke only: [x0, y0, x1, y1, ...]. */
export interface LineShape {
  t: "line";
  p: readonly number[];
  line?: number;
}

/** An axis-aligned rectangle, optionally with rounded corners of radius `r`. */
export interface RectShape extends Paint {
  t: "rect";
  x: number;
  y: number;
  w: number;
  h: number;
  r?: number;
}

export interface CircleShape extends Paint {
  t: "circle";
  x: number;
  y: number;
  r: number;
}

export interface EllipseShape extends Paint {
  t: "ellipse";
  x: number;
  y: number;
  rx: number;
  ry: number;
  /** Degrees, clockwise (y is down). */
  rot?: number;
}

/**
 * A circular arc, stroke only. Angles in degrees, 0 pointing right (+x),
 * increasing clockwise on screen (y is down), drawn from a0 to a1.
 */
export interface ArcShape {
  t: "arc";
  x: number;
  y: number;
  r: number;
  a0: number;
  a1: number;
  line?: number;
}

/**
 * An SVG path in region coordinates: M, L, H, V, Q, C and Z, absolute
 * (upper case) or relative (lower case). No arcs (A) — use a circle, ellipse
 * or arc shape for those. Closed (Z) subpaths are filled; open ones are only
 * stroked. Use fill: "none" for an outline only.
 */
export interface PathShape extends Paint {
  t: "path";
  d: string;
  /** "evenodd" punches holes where subpaths overlap (a ring, a frame). */
  rule?: "nonzero" | "evenodd";
}

export type Shape = PolyShape | LineShape | RectShape | CircleShape | EllipseShape | ArcShape | PathShape;

/**
 * One frame's redraw. Shapes paint in order, later on top. An empty list
 * means the frame draws nothing at all (a glow, a sparkle, a shine).
 */
export type Design = readonly Shape[];

/** Frame name (exactly as the atlas names it) → its design. */
export type DesignSet = Readonly<Record<string, Design>>;

/** The empty design, for glows and other frames Ultra LDM leaves out. */
export const BLANK: Design = [];
