// The background and the ground: the two flat images a level sits between.
//
// Both are single tiles repeated across the view. The background and the
// middleground stand on the screen rather than in the level: each step they
// move the other way from the camera by a share of its move, the background a
// tenth and the middleground three tenths across and half up, so they read as
// distance. The ground travels with the level.

import { BLEND, INSTANCE_BYTES, INSTANCE_FLOATS, SHEET_BACKGROUND, SHEET_GROUND, SHEET_GROUND_DETAIL } from "../engine/gl/spriteBatch";
import { releaseSource, uploadTexture } from "../engine/gl/texture";
import { middlegroundArtId, type Scenery } from "../assets/scenery";
import type { SceneryImage } from "../assets/miscTypes";
import type { LevelHeader } from "../level/types";
import type { Camera } from "./camera";
import { CHANNEL, type ColorTable, type ResolvedChannel } from "./colors";
import { VIEW_UNITS_HIGH, VIEW_UNITS_WIDE } from "../ui/viewport";
import { flashColour } from "./lightning";

/**
 * How far the background and the middleground move across the screen for
 * each unit the camera's centre moves, at a zoom of 1: what every run starts
 * with, before a BG Speed or MG Speed trigger (3606, 3612) changes them
 * (triggers/runtime.ts CameraState.bgSpeedX and the rest).
 * [gdp GJBaseGameLayer::resetLevelVariables :462922-462923 →
 *  updateBGArtSpeed(0.1, 0.1) :430921-430943, updateMGArtSpeed(0.3, 0.5)
 *  :430959-430972]
 */
export const BACKGROUND_SPEED = { x: 0.1, y: 0.1 } as const;
export const MIDDLEGROUND_SPEED = { x: 0.3, y: 0.5 } as const;
/** The floor the ground hangs from; the simulation's floor is the same line. */
export const FLOOR_Y = 0;
/**
 * The middleground's own height on the screen, before the zoom moves it, by
 * its index (kA25): 25 for the first, 30 for the second and third, 0 for any
 * other. The decompile reads it from a table in the binary (off_9826A8); the
 * values are Geode's inline reimplementation of the same function.
 * [gdp GJMGLayer::defaultYOffsetForBG2 :382677-382686, stored at +364 by
 *  GJMGLayer::init :382963-382964; geode-sdk/bindings 2.2081
 *  inline/GJMGLayer.cpp]
 */
export function middlegroundBaseY(index: number): number {
  if (index === 1) return 25;
  if (index === 2 || index === 3) return 30;
  return 0;
}
/** The game's y of the floor line. */
const GAME_FLOOR = 90;

/**
 * How the line and the middleground meet what is under them. Their channels'
 * blending is the only blend the game ever switches on its scenery, and it
 * sets GL_SRC_ALPHA / GL_ONE on premultiplied art whose colour cocos has
 * already multiplied by its opacity: a sprite in an additive batch, so the
 * line's soft ends and a faded middleground add a good deal less than their
 * colour times their alpha. The background and the ground have no such
 * switch and always cover: the background is even drawn GL_ONE / GL_ZERO.
 * [GJGroundLayer::createLine :382015-382055 (setBlendFunc(770, 1) on +333),
 *  updateLineBlend :382377-382392; GJMGLayer::updateMG01Blend
 *  :383263-383280, updateMG02Blend :383296ff (the batch node's blend, as
 *  setupLayers sets its own); GJBaseGameLayer::updateLevelColors
 *  :418679-418783 reads shouldBlend for 1002, 1013 and 1014 alone;
 *  createBackground :418127 (setBlendFunc(1, 0)); CCSprite::updateColor
 *  :863976-864005]
 */
function sceneryBlend(tint: ResolvedChannel): number {
  return tint.blending ? BLEND.ADD_SPRITE : BLEND.NORMAL;
}

/**
 * Where the background or the middleground has got to on the screen: the
 * foot of the background's first tile, or the middleground's first tile
 * across, in screen units. The game never puts either anywhere: the
 * background starts at the screen's bottom left when it is made, and both
 * then move each step by the camera's own move times their speed and the
 * zoom, the other way, wrapped across by a tile. So they remember where they
 * got to, a restart's jump back included: the step a reset makes moves
 * nothing. Only the background moves up and down this way; the
 * middleground's height is worked out afresh (buildMiddleground).
 * [gdp GJBaseGameLayer::updateCameraBGArt :431053-431113 (the camera's move
 *  +972, zeroed while +10949 says the layer is resetting; the background's
 *  wrap by its width +980), :431141-431165 (the middleground's);
 *  createBackground :418087-418140 (anchor 0,0, never positioned)]
 */
export class BackdropDrift {
  x = 0;
  y = 0;

  reset(): void {
    this.x = 0;
    this.y = 0;
  }

  /**
   * One step of the camera: its centre moved `dx`, `dy` at `zoom`. `wide`
   * is a tile's width on the screen, which x wraps by.
   */
  step(dx: number, dy: number, zoom: number, speedX: number, speedY: number, wide: number): void {
    this.x -= dx * speedX * zoom;
    this.y -= dy * speedY * zoom;
    if (wide > 0) {
      this.x %= wide;
      if (this.x > 0) this.x -= wide;
    }
  }
}

/**
 * The middleground's drift, which also remembers the scale it was last given
 * and how much of its own width then covered the window. The game keeps the
 * tiles' x in the layer's own units, and the layer scales about the screen's
 * bottom left; when the scale changes, the tiles move across by half of what
 * the covered width (window width / scale + 10) changed by, so the point at
 * the middle of the screen stays put. A new layer starts with both at 0, so
 * its first step moves it by half the whole covered width.
 * [gdp GJMGLayer::scaleGround :383203-383223 (the scale +360, returns the
 *  change in +336); GJMGLayer::updateGroundWidth :383172-383175 (+336 =
 *  window width / scale + 10); GJBaseGameLayer::updateCameraBGArt
 *  :431129-431133 (only when the scale differs, half the change added to the
 *  move), :431158-431166 (added to the tiles' x and wrapped by a tile);
 *  GJMGLayer::create :383068-383074 (both start at 0)]
 */
export class MiddlegroundDrift extends BackdropDrift {
  /** The scale last given (GJMGLayer +360); 0 on a new layer. */
  scale = 0;
  /** The width covered at that scale, in the layer's units (+336); 0 on a new layer. */
  cover = 0;

  override reset(): void {
    super.reset();
    this.scale = 0;
    this.cover = 0;
  }

  /**
   * Takes the scale `s` for a window `windowWide` across. x is kept in screen
   * units, the layer's x times the scale.
   */
  rescale(s: number, windowWide: number): void {
    if (s === this.scale || s === 0) return;
    const cover = windowWide / s + 10;
    let layerX = this.scale ? this.x / this.scale : 0;
    layerX += (cover - this.cover) / 2;
    this.x = layerX * s;
    this.scale = s;
    this.cover = cover;
  }
}

/**
 * How much the background is scaled up on the screen: by the larger of the
 * window's two scale factors against the 480 × 320 design, so it covers a
 * wide window. 1.185 at 16:9. [gdp createBackground :418123-418126 →
 *  AppDelegate::bgScale :77139-77145 (CCDirector::getScreenScaleFactorMax,
 *  updateScreenScale :801160-801170)]
 */
export function backgroundScale(designWide: number, designHigh: number): number {
  return Math.max(designWide / VIEW_UNITS_WIDE, designHigh / VIEW_UNITS_HIGH);
}

/**
 * The middleground's scale on the screen: 1.2 at a zoom of 1, shrinking by
 * three tenths of what the zoom does. [gdp updateCameraBGArt :431122-431129]
 */
export function middlegroundScale(zoom: number): number {
  return 1.2 * (1 - (1 - Math.abs(zoom)) * 0.3);
}

/**
 * Where the middleground's foot is on the screen, from the screen's bottom:
 * its `base` (middlegroundBaseY) plus the MG trigger's offset, carried by half
 * the zoom's change, less the camera's height in the level (`bottom`, the
 * view's foot in the game's y) times the middleground's up speed `s`.
 * [gdp updateCameraBGArt :431149 (v30, the not-editor branch; v19 the base,
 *  +364; v20 the speed, +704)]
 */
export function middlegroundFoot(base: number, offsetY: number, zoom: number, bottom: number, s: number = MIDDLEGROUND_SPEED.y): number {
  return (base + offsetY) * (1 - s + zoom * s) - bottom * s;
}

/**
 * The bright line along the top of the ground.
 *
 * `kA17` on the header picks it, and the game clamps the value into 1..3 —
 * which means every level has one, including the twenty that leave the key at
 * zero. Index 1 is a thin line, 2 and 3 a thicker one, and 3 draws it at twice
 * the height. It follows colour channel 1002, which is the channel the editor
 * calls "line" and which nothing else in the port was reading.
 * [gdp GJGroundLayer::createLine, gd-ida-decomp.cpp:381984-382056;
 *  the index reaches it through createGroundLayer :418286 from kA17]
 */
export interface GroundLine {
  u0: number;
  v0: number;
  du: number;
  dv: number;
  unit: number;
  /** Height in units, before the index-3 doubling. */
  height: number;
  /** The art's own width in units. */
  width: number;
  /**
   * Whether the line is stretched across the screen (indexes 2 and 3) rather
   * than kept at its art's width on the screen whatever the zoom (index 1).
   */
  stretch: boolean;
  rotated: boolean;
  scaleY: number;
}

/**
 * How far past the screen's width a stretched line reaches, in screen units.
 * [gdp GJGroundLayer::createLine :382050-382053; updateGroundWidth
 *  :382329-382358 (2209 :754549-754556: (winWidth + 10) / scale over the
 *  art's width)]
 */
export const GROUND_LINE_OVERHANG = 10;

/**
 * Half the line's width in the level's units at `zoom`, on a screen
 * `unitsWide` level units across. The ground layer is scaled by the zoom and
 * the line inside it by what undoes that: the first line by 1 / zoom, so it
 * stays its art's width on the screen; the other two to the screen's width
 * and 10 more. Its middle is the middle of the screen (the layer's width
 * over 2, less 5).
 * [gdp GJGroundLayer::updateGroundWidth :382329-382358; 2209 :754549-754562;
 *  createLine :382050-382053 (only an index over 1 is scaled when made)]
 */
export function groundLineHalfWidth(line: Pick<GroundLine, "width" | "stretch">, zoom: number, unitsWide: number): number {
  return line.stretch ? (unitsWide + GROUND_LINE_OVERHANG / zoom) / 2 : line.width / 2 / zoom;
}

/** Which frame a header's ground-line index asks for. */
export function groundLineFrame(index: number): string {
  return `floorLine_${index >= 2 ? "02" : "01"}_001.png`;
}

/** How tall the line is drawn, relative to its own art. */
export function groundLineScale(index: number): number {
  return index >= 3 ? 2 : 1;
}

/**
 * Whether a background repeats unflipped top to bottom where a turned view
 * reaches past it: the ones whose art tiles seamlessly. Every other one
 * repeats mirrored. [gdp GJBaseGameLayer::createBackground :418087-418113
 * (GL_REPEAT for 16, 35, 37, 40-51 and 53-59, GL_MIRRORED_REPEAT otherwise;
 * anything past 59 is 59)]
 */
export function backgroundRepeats(id: number): boolean {
  const n = Math.min(id, 59);
  return n === 16 || n === 35 || n === 37 || (n >= 40 && n <= 51) || (n >= 53 && n <= 59);
}

/**
 * The ground line a ground layer is made with: the index kept in 1..3. A
 * level's own ground is made with its header's index; the one a Change
 * Ground trigger loads is made with 0, which is the thin first line whatever
 * the header says. [gdp GJGroundLayer::createLine :382007-382015;
 *  GJBaseGameLayer::asyncGLoaded :418864-418868 (createGroundLayer(id, 0));
 *  syncBGTextures :430724-430726 and PlayLayer::setupHasCompleted
 *  :106246-106249 (the header's, +336)]
 */
export function groundLineIndex(index: number): number {
  return Math.min(3, Math.max(1, Math.round(index)));
}
/** The line index a Change Ground trigger's ground is made with. */
export const TRIGGER_GROUND_LINE = 0;

/**
 * The dark shadow at each end of a ground layer: one sprite hanging from the
 * line at the screen's left edge and its mirror image at the right, 0.7 wide,
 * at an opacity of 100 and multiplying what is under them (GL_DST_COLOR /
 * GL_ONE_MINUS_SRC_ALPHA). They are the layer's topmost children, over the
 * tiles and the line, and nothing ever hides them (hideShadows has no
 * caller). [gdp GJGroundLayer::init :382138-382171]
 */
export const GROUND_SHADOW_FRAME = "groundSquareShadow_001.png";
export const GROUND_SHADOW_SCALE_X = 0.7;
export const GROUND_SHADOW_OPACITY = 100;

export interface GroundShadowArt {
  u0: number;
  v0: number;
  du: number;
  dv: number;
  unit: number;
  rotated: boolean;
  /** The trimmed art's centre from the sprite's, and its half size, in units. */
  cx: number;
  cy: number;
  hw: number;
  hh: number;
  /** The sprite's untrimmed size in units, before the 0.7. */
  width: number;
  height: number;
}

/** cocos2d::ccpIntersectPoint: where the lines a-b and c-d cross, or 0, 0. [gdp :872416-872470, :872519-872550] */
function intersectPoint(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): [number, number] {
  const f = Math.fround;
  if ((ax === bx && ay === by) || (cx === dx && cy === dy)) return [0, 0];
  const v12 = f(dx - cx);
  const v13 = f(by - ay);
  const v14 = f(dy - cy);
  const v15 = f(ay - cy);
  const v16 = f(bx - ax);
  const v17 = f(ax - cx);
  const denom = f(f(v14 * v16) - f(v12 * v13));
  let s = f(f(v12 * v15) - f(v14 * v17));
  const t = f(f(v16 * v15) - f(v13 * v17));
  if (denom === 0) {
    if (s !== 0 && t !== 0) return [0, 0];
  } else {
    s = f(s / denom);
  }
  return [f(ax + f(s * f(bx - ax))), f(ay + f(s * f(by - ay)))];
}

/**
 * Where a turned view puts the ground's edge shadows: the x the floor
 * layer's and the ceiling layer's two shadows are given (updateShadowXPos's
 * arguments, in the layer's own units), or null when the ground line does
 * not cross exactly two edges of the screen, which leaves them where they
 * were.
 *
 * The screen, `wide` × `high`, is taken as a box turned `turn` degrees about
 * its centre, and each of its four edges is crossed with the ground line at
 * `lineY` (the floor layer's y on the screen). The left crossing moves out
 * by its distance from the next corner when it lies under the edge after
 * it, the right one likewise from its own corner under the edge before it;
 * a span narrower than 180 × zoom is widened about its middle; and the
 * ceiling's is the floor's mirrored across the screen.
 * [gdp GJBaseGameLayer::updateGroundShadows :418328-418662;
 *  OBB2D::calculateWithCenter :49580-49612 (the corners' order)]
 */
export function turnedGroundShadows(
  turn: number,
  zoom: number,
  wide: number,
  high: number,
  lineY: number,
): { floor: [number, number]; ceiling: [number, number] } | null {
  const f = Math.fround;
  const r = f(turn * 0.017453);
  const c = f(Math.cos(r));
  const s = f(Math.sin(r));
  const mx = f(wide * 0.5);
  const my = f(high * 0.5);
  const ux = f(c * mx);
  const uy = f(s * mx);
  const vx = f(-s * my);
  const vy = f(c * my);
  // Bottom left, bottom right, top right, top left, as the box stood unturned.
  const corner: Array<[number, number]> = [
    [f(f(mx - ux) - vx), f(f(my - uy) - vy)],
    [f(f(mx + ux) - vx), f(f(my + uy) - vy)],
    [f(f(mx + ux) + vx), f(f(my + uy) + vy)],
    [f(f(mx - ux) + vx), f(f(my - uy) + vy)],
  ];
  const y = f(lineY);
  const hit: Array<[number, number]> = [];
  const hits: number[] = [];
  for (let i = 0; i < 4; i++) {
    const a = corner[i];
    const b = corner[(i + 1) % 4];
    const p = intersectPoint(a[0], a[1], b[0], b[1], 0, y, f(wide), y);
    hit.push(p);
    // On the edge: inside the box its two corners span. [:418448-418527]
    if (p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])) hits.push(i);
  }
  if (hits.length !== 2) return null;
  let [a, b] = hits;
  if (hit[a][0] > hit[b][0]) [a, b] = [b, a];
  let left = hit[a][0];
  let right = hit[b][0];
  const a1 = corner[(a + 1) % 4][0];
  const a2 = corner[(a + 2) % 4][0];
  if (left > Math.min(a1, a2) && left < Math.max(a1, a2)) left = f(left - Math.abs(f(hit[a][0] - a1)));
  const b0 = corner[b][0];
  const b3 = corner[(b + 3) % 4][0];
  if (right > Math.min(b0, b3) && right < Math.max(b0, b3)) right = f(right + Math.abs(f(hit[b][0] - b0)));
  // The ceiling's shift, from the span before it is widened. [:418625, :418634]
  let shift = f(f(f(wide) - left) - right);
  const least = f(zoom * 180);
  if (f(right - left) < least) {
    const grow = f(f(least - f(right - left)) * 0.5);
    left = f(left - grow);
    right = f(right + grow);
  }
  if (zoom !== 1) {
    const inv = f(1 / zoom);
    left = f(left * inv);
    shift = f(shift * inv);
    right = f(right * inv);
  }
  return { floor: [left, right], ceiling: [f(shift + left), f(shift + right)] };
}

/**
 * Where the two ground layers' shadows are, in the layers' own units from
 * the screen's left edge: each left shadow's left edge and each right
 * shadow's right edge. Both start a unit outside the screen. A turned view
 * moves them each frame it is turned (turnedGroundShadows) and they go back
 * to the edges on the first frame it is not; a change of zoom, or of
 * whether the view is turned, rescales the layers, which puts the right ones
 * back at the screen's edge and leaves the left ones alone.
 * [gdp GJBaseGameLayer::preUpdateVisibility :452627-452661 (the turned
 *  flag +10936; the layers rescaled when +356 changes); updateCameraBGArt
 *  :431172-431180 (rescaled when the zoom changes); GJGroundLayer::
 *  scaleGround :382478-382497 → updateShadows :382440-382460 (the right one
 *  to width / scale + 1); updateShadowXPos :382513-382540 (left − 1,
 *  right + 1); resetLevelVariables :463021-463028]
 */
export class GroundShadows {
  floorLeft = -1;
  floorRight = Number.NaN;
  ceilingLeft = -1;
  ceilingRight = Number.NaN;
  private zoom = Number.NaN;
  private wide = Number.NaN;
  private turned = false;
  private placed = false;

  /** A level's start or restart: both layers' shadows back at the edges. */
  reset(): void {
    this.floorLeft = this.ceilingLeft = -1;
    this.floorRight = this.ceilingRight = Number.NaN;
    this.zoom = this.wide = Number.NaN;
    this.turned = this.placed = false;
  }

  /**
   * One frame: the view turned `turn` degrees at `zoom`, on a screen `wide`
   * × `high`, the floor layer `lineY` up it.
   */
  update(turn: number, zoom: number, wide: number, high: number, lineY: number): void {
    const edge = wide / zoom + 1;
    const turned = turn !== 0;
    if (zoom !== this.zoom || wide !== this.wide || turned !== this.turned) {
      this.zoom = zoom;
      this.wide = wide;
      this.turned = turned;
      this.floorRight = this.ceilingRight = edge;
    }
    // What the turn adds to the screen's width; without it the game treats
    // the view as unturned. [:452619-452624, :452640]
    const r = Math.fround(turn * 0.017453);
    const pad = turned ? Math.fround(Math.fround(wide * Math.abs(Math.cos(r)) + high * Math.abs(Math.sin(r))) - Math.fround(wide)) : 0;
    if (turned && pad !== 0) {
      this.placed = true;
      const at = turnedGroundShadows(turn, zoom, wide, high, lineY);
      if (!at) return;
      this.floorLeft = at.floor[0] - 1;
      this.floorRight = at.floor[1] + 1;
      this.ceilingLeft = at.ceiling[0] - 1;
      this.ceilingRight = at.ceiling[1] + 1;
    } else if (this.placed) {
      this.placed = false;
      this.floorLeft = this.ceilingLeft = -1;
      this.floorRight = this.ceilingRight = edge;
    }
  }
}

/**
 * A channel's opacity as the byte the ground line and the middleground are
 * given: the game keeps it as a float out of 255, reads it back as a share
 * of 1 and cuts the product with 255 down, never rounding up. The background
 * and ground tiles share the writer; the game sets no opacity on those.
 * [gdp GJEffectManager::activeOpacityForIndex :473676-473680;
 *  GJBaseGameLayer::updateLevelColors :418747 (the line), :418774-418777
 *  (the middleground)]
 */
export function opacityByte(opacity: number): number {
  const stored = Math.fround(Math.fround(opacity) * 255);
  const byte = Math.trunc(Math.fround(Math.fround(stored / 255) * 255));
  return byte < 0 ? 0 : byte > 255 ? 255 : byte;
}

/**
 * How far under its line a ground layer's first image ends, in units: the
 * image's top is this less its own height under the line.
 * [gdp GJGroundLayer::init :382193]
 */
export const GROUND_BAND = 128;

/** `tint`'s colour at full opacity, written into `out`. */
function solid(tint: ResolvedChannel, out: ResolvedChannel): ResolvedChannel {
  out.r = tint.r;
  out.g = tint.g;
  out.b = tint.b;
  out.a = 1;
  out.blending = tint.blending;
  return out;
}

interface Tile {
  texture: WebGLTexture;
  unit: number;
  /** Every texel of the image is fully opaque (SceneryImage.opaque). */
  opaque: boolean;
  /** Tile size in GD units. */
  width: number;
  height: number;
}

export interface Backdrop {
  /** One tile's size in the level's units. */
  width: number;
  height: number;
  /** The bottom left of the tile the drift places, in the level's units. */
  x: number;
  y: number;
}

/**
 * The background's placed tile in the level's units: the drift's place on
 * the screen (in screen units) taken through the view at `zoom`, the tile
 * `scale` times its own size on the screen. The rows and columns either
 * side of it repeat. `left` and `bottom` are the view's, unturned.
 */
export function backdropPlacement(
  tileWidth: number,
  tileHeight: number,
  left: number,
  bottom: number,
  zoom: number,
  scale: number,
  drift: { x: number; y: number },
): Backdrop {
  return {
    width: (tileWidth * scale) / zoom,
    height: (tileHeight * scale) / zoom,
    x: left + drift.x / zoom,
    y: bottom + drift.y / zoom,
  };
}

/** A colour as 0..1 per channel. */
export interface BackdropMean {
  r: number;
  g: number;
  b: number;
}

/** The side of the square an image is shrunk to for its mean (imageMean). */
export const MEAN_SIZE = 16;

/**
 * The mean of `size`² RGBA pixels, 0..1 per channel, straight sRGB values as
 * the sprite shader multiplies them. A transparent pixel counts as what it
 * covers nothing of, so the mean is over the opaque share; all transparent
 * is null.
 */
export function pixelMean(data: Uint8ClampedArray | Uint8Array): BackdropMean | null {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    const w = data[i + 3]! / 255;
    r += data[i]! * w;
    g += data[i + 1]! * w;
    b += data[i + 2]! * w;
    a += w;
  }
  if (a <= 0) return null;
  return { r: r / a / 255, g: g / a / 255, b: b / a / 255 };
}

/**
 * An image's mean colour: drawn into a MEAN_SIZE square with smoothing at its
 * best, which averages each cell, then read back. Null with no canvas to draw
 * into (node) or when the draw fails.
 */
export function imageMean(image: CanvasImageSource): BackdropMean | null {
  try {
    let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null = null;
    if (typeof OffscreenCanvas !== "undefined") {
      ctx = new OffscreenCanvas(MEAN_SIZE, MEAN_SIZE).getContext("2d", { willReadFrequently: true });
    } else if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = MEAN_SIZE;
      canvas.height = MEAN_SIZE;
      ctx = canvas.getContext("2d", { willReadFrequently: true });
    }
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, MEAN_SIZE, MEAN_SIZE);
    return pixelMean(ctx.getImageData(0, 0, MEAN_SIZE, MEAN_SIZE).data);
  } catch {
    return null;
  }
}

export class SceneryRenderer {
  private line: GroundLine | null = null;
  private shadow: GroundShadowArt | null = null;
  /** Where the ground's edge shadows are, and the level x of the screen's left edge this frame. */
  readonly shadows = new GroundShadows();
  /** The lightning's flash is showing: the background and ground wear their flash colours. */
  flash = false;
  private shadowOrigin = 0;
  /** The level x of the middle of the screen this frame, the shake included; null before a frame is placed. */
  private screenCentre: number | null = null;
  private background: Tile | null = null;
  /** Whether the background's rows past the placed one are drawn mirrored. */
  private backgroundMirrors = true;
  /**
   * The middleground's two images. They share one texture unit and are drawn
   * as two passes rather than two units, because the budget is sixteen and all
   * sixteen are already spoken for. One level uses this: Dash.
   */
  private middleground: {
    base: WebGLTexture;
    detail: WebGLTexture | null;
    unit: number;
    baseY: number;
    width: number;
    height: number;
    detailHeight: number;
  } | null = null;
  private ground: Tile | null = null;
  private groundDetail: Tile | null = null;
  /** The two ground images' tints for the frame, kept so none is made each frame. */
  private readonly groundTint: ResolvedChannel = { r: 255, g: 255, b: 255, a: 1, blending: false };
  private readonly ground2Tint: ResolvedChannel = { r: 255, g: 255, b: 255, a: 1, blending: false };
  private scratch = new Float32Array(256 * INSTANCE_FLOATS);
  private bytes = new Uint8Array(this.scratch.buffer);
  count = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /**
   * Every scenery image on the GPU, by its path, each uploaded once with
   * REPEAT however often a level or a trigger asks for it: a texture is the
   * same texels whichever call made it. A load still on its way is shared,
   * and `texture` is null until it lands. An upload takes Scenery.bitmap,
   * decoded off the main thread for this upload alone and let go after it.
   */
  private readonly uploaded = new Map<string, { pending: Promise<WebGLTexture>; texture: WebGLTexture | null }>();

  /** Forgets the uploaded images, for a context that was lost and is to be filled again. */
  forgetTextures(): void {
    this.uploaded.clear();
  }

  /**
   * Takes every scenery image off the GPU but the art now shown — the
   * background, the ground's two and the middleground's two — and whatever
   * `keep` names, for when a level is left: a level's own art and every
   * image its triggers swapped in would otherwise stay for good, 16 MB a
   * background. One taken off is decoded again if asked for.
   *
   * Nothing goes while art is on its way in (setting): what is shown is not
   * settled until it lands, and the next release takes what this one left.
   * Returns how many went.
   */
  releaseUnshown(keep: Iterable<WebGLTexture | null | undefined> = []): number {
    if (this.settingNow > 0) return 0;
    const shown = new Set<WebGLTexture | null | undefined>(keep);
    shown.add(this.background?.texture);
    shown.add(this.ground?.texture);
    shown.add(this.groundDetail?.texture);
    shown.add(this.middleground?.base);
    shown.add(this.middleground?.detail);
    let freed = 0;
    for (const [path, entry] of this.uploaded) {
      if (!entry.texture || shown.has(entry.texture)) continue;
      this.gl.deleteTexture(entry.texture);
      this.uploaded.delete(path);
      freed++;
    }
    return freed;
  }

  /**
   * `mean` is for a background: while the plain sky is wanted (wantMean) its
   * mean colour (backdropMean) is taken from the decoded image while it is in
   * hand, once per image.
   */
  private texture(scenery: Scenery, entry: SceneryImage, mean = false): Promise<WebGLTexture> {
    const held = this.uploaded.get(entry.image);
    if (held) return held.pending;
    const record: { pending: Promise<WebGLTexture>; texture: WebGLTexture | null } = {
      texture: null,
      pending: scenery
        .bitmap(entry)
        .then((image) => {
          try {
            if (mean && this.wantMean && !this.means.has(entry.image)) this.means.set(entry.image, imageMean(image as CanvasImageSource));
            return (record.texture = uploadTexture(this.gl, image, { wrap: this.gl.REPEAT }));
          } finally {
            releaseSource(image);
          }
        })
        .catch((e: unknown) => {
          // One that would not load is asked for afresh next time.
          if (this.uploaded.get(entry.image) === record) this.uploaded.delete(entry.image);
          throw e;
        }),
    };
    this.uploaded.set(entry.image, record);
    return record.pending;
  }

  /** Uploads the three images this level needs. Cheap: they are one PNG each. */
  async setLevel(scenery: Scenery, header: LevelHeader): Promise<(WebGLTexture | null)[]> {
    await this.setBackground(scenery, header.background);
    await this.setGround(scenery, header.ground);
    const out: (WebGLTexture | null)[] = [];
    out[SHEET_BACKGROUND] = this.background?.texture ?? null;
    out[SHEET_GROUND] = this.ground?.texture ?? null;
    out[SHEET_GROUND_DETAIL] = this.groundDetail?.texture ?? null;
    return out;
  }

  /** Swap the background mid-level (Change Background, 3029). */
  setBackground(scenery: Scenery, index: number): Promise<WebGLTexture | null> {
    return this.setting(async () => {
      const entry = scenery.background(index);
      const tile = await this.makeTile(scenery, entry, SHEET_BACKGROUND, true);
      this.background = tile;
      this.backdrop = tile && entry ? { scenery, entry } : null;
      this.backgroundMirrors = !backgroundRepeats(index);
      return this.background?.texture ?? null;
    });
  }

  /** How many of setBackground, setGround and setMiddleground are still loading. */
  private settingNow = 0;

  /**
   * Runs one of the three, counted while it loads. Between two images of
   * one call the first is uploaded and not yet shown, since the call shows
   * its art when it has all of it: releaseUnshown takes nothing off while
   * any call is at that point, or it would take that image.
   */
  private async setting<T>(work: () => Promise<T>): Promise<T> {
    this.settingNow++;
    try {
      return await work();
    } finally {
      this.settingNow--;
    }
  }

  /** The background art now shown and where it came from, for its mean. */
  private backdrop: { scenery: Scenery; entry: SceneryImage } | null = null;
  /**
   * Each background image's mean by its path, kept after the image is let go
   * and after its texture is (releaseUnshown). The decoded image is not
   * held, so a mean is taken as the image is uploaded (texture) or, failing
   * that, from a decode of its own (measure). Null is one that could not be
   * measured.
   */
  private readonly means = new Map<string, BackdropMean | null>();
  /** The backgrounds being decoded again for their mean alone (measure). */
  private readonly measuring = new Set<string>();
  /**
   * Set by the scene while Performance Mode is on: a background is measured
   * as it is uploaded (texture). That is 11 ms of the upload's own frame on
   * a CPU six times slower than a desktop's, which the default look does not
   * pay for a colour it never uses.
   */
  wantMean = false;

  /**
   * The background art's mean colour, 0..1 per channel, which Performance
   * Mode's plain sky shades the background channel by (Scene plainSky); null
   * with no art, where it could not be measured, and while it is still being
   * measured (backdropMeanPending).
   *
   * A background uploaded with the mode off has no mean yet: the mode was
   * turned on in the middle of a level. Asking starts one decode for it, off
   * the main thread, and the answer is there a few frames later.
   */
  get backdropMean(): BackdropMean | null {
    const b = this.backdrop;
    if (!b) return null;
    const mean = this.means.get(b.entry.image);
    if (mean === undefined) this.measure(b.scenery, b.entry);
    return mean ?? null;
  }

  /**
   * Whether the mean of the background shown is on its way: the scene goes
   * on drawing the art for those frames instead of a sky of the wrong shade.
   */
  get backdropMeanPending(): boolean {
    return this.backdrop !== null && !this.means.has(this.backdrop.entry.image);
  }

  /** Decodes a background for its mean alone, once; one that will not load has none. */
  private measure(scenery: Scenery, entry: SceneryImage): void {
    if (this.measuring.has(entry.image)) return;
    this.measuring.add(entry.image);
    scenery
      .bitmap(entry)
      .then(
        (image) => {
          try {
            if (!this.means.has(entry.image)) this.means.set(entry.image, imageMean(image as CanvasImageSource));
          } finally {
            releaseSource(image);
          }
        },
        () => void this.means.set(entry.image, null),
      )
      .finally(() => this.measuring.delete(entry.image));
  }

  /**
   * Whether the background now shown covers all it is drawn over: every
   * texel of its image fully opaque (SceneryImage.opaque).
   */
  get backgroundOpaque(): boolean {
    return this.background?.opaque === true;
  }

  /** Swap the ground mid-level (Change Ground, 3030). */
  setGround(scenery: Scenery, index: number): Promise<{ base: WebGLTexture | null; detail: WebGLTexture | null }> {
    return this.setting(async () => {
      const gnd = scenery.ground(index);
      this.ground = await this.makeTile(scenery, gnd?.base, SHEET_GROUND);
      this.groundDetail = await this.makeTile(scenery, gnd?.detail, SHEET_GROUND_DETAIL);
      return { base: this.ground?.texture ?? null, detail: this.groundDetail?.texture ?? null };
    });
  }

  private async makeTile(scenery: Scenery, entry: SceneryImage | undefined, unit: number, mean = false): Promise<Tile | null> {
    if (!entry) return null;
    const texture = await this.texture(scenery, entry, mean);
    return {
      texture,
      unit,
      opaque: entry.opaque === true,
      width: entry.w / scenery.pxPerUnit,
      height: entry.h / scenery.pxPerUnit,
    };
  }

  /**
   * Uploads the middleground a level asks for, if any. `kA25` on the header
   * picks it, and only Dash sets it in the official set.
   * [gdp GameManager::loadMiddleground, gd-ida-decomp.cpp:111704, whose images
   *  are fg_%02d_001.png and fg_%02d_2_001.png; the index reaches it from
   *  LevelSettingsObject+304, which kA17's neighbour kA25 writes :196207]
   */
  setMiddleground(scenery: Scenery, index: number, unit: number): Promise<void> {
    this.middleground = null;
    if (!(index >= 1)) return Promise.resolve();
    // Any index past the third is the third, for its art and its height.
    // [gdp GJBaseGameLayer::createMiddleground :418223-418236]
    index = middlegroundArtId(index);
    const entry = scenery.foreground(index);
    if (!entry) return Promise.resolve();
    const ppu = scenery.pxPerUnit;
    return this.setting(async () => {
      const base = await this.texture(scenery, entry.base);
      const detail = entry.detail ? await this.texture(scenery, entry.detail) : null;
      this.middleground = {
        base,
        detail,
        unit,
        baseY: middlegroundBaseY(index),
        width: entry.base.w / ppu,
        height: entry.base.h / ppu,
        detailHeight: (entry.detail?.h ?? entry.base.h) / ppu,
      };
    });
  }

  /** The middleground's textures, in the order they are drawn. */
  get middlegroundPasses(): Array<{ texture: WebGLTexture; detail: boolean }> {
    const mg = this.middleground;
    if (!mg) return [];
    const out = [{ texture: mg.base, detail: false }];
    if (mg.detail) out.push({ texture: mg.detail, detail: true });
    return out;
  }

  /** The middleground's tile width on the screen at `zoom`, which its drift wraps by; 0 with none. */
  middlegroundWidth(zoom: number): number {
    return this.middleground ? this.middleground.width * middlegroundScale(zoom) : 0;
  }

  /**
   * One pass of the middleground: a row of tiles standing on the screen,
   * scaled with the zoom, moved across by `drift` and placed up by
   * middlegroundFoot with the MG trigger's `offsetY` and the up speed
   * `speedY`. These are the silhouettes along the bottom of the screen, not a
   * second sky. `alpha` is the frame's place between ticks.
   */
  buildMiddleground(camera: Camera, colors: ColorTable, detail: boolean, drift: BackdropDrift, offsetY: number, alpha = 1, speedY: number = MIDDLEGROUND_SPEED.y): number {
    const mg = this.middleground;
    this.count = 0;
    if (!mg) return 0;
    const zoom = camera.zoomAt(alpha);
    const view = camera.coverBounds(0, alpha);
    const centre = camera.centre(alpha);
    const left = centre.x - camera.unitsWideAt(alpha) / 2;
    const bottom = centre.y - camera.unitsHighAt(alpha) / 2;
    const scale = middlegroundScale(zoom) / zoom;
    const width = mg.width * scale;
    const height = (detail ? mg.detailHeight : mg.height) * scale;
    const x = left + drift.x / zoom;
    // The second image's row is put up by how much shorter it is than the
    // first, in the layer's own units: the two rows share a top, not a foot.
    // [gdp GJMGLayer::init :383004-383025 (the first texture's height less
    //  the second's, set as the second batch's y); loadGroundSprites
    //  :382804-382816 (each tile at its index times the width, y 0, from its
    //  bottom left)]
    const lift = detail ? (mg.height - mg.detailHeight) * scale : 0;
    const foot = bottom + middlegroundFoot(mg.baseY, offsetY, zoom, bottom + GAME_FLOOR, speedY) / zoom + lift;
    const first = Math.floor((view.x0 - x) / width);
    const last = Math.ceil((view.x1 - x) / width);
    const tint = colors.get(detail ? CHANNEL.MIDDLEGROUND_2 : CHANNEL.MIDDLEGROUND);
    this.ensure(last - first + 2);
    let at = 0;
    for (let col = first; col <= last; col++) {
      this.write(at++, x + (col + 0.5) * width, foot + height / 2, width / 2, height / 2, mg.unit, tint, sceneryBlend(tint));
    }
    this.count = at;
    return at;
  }

  /** The ground line this level draws, or null when the art is missing. */
  setLine(line: GroundLine | null): void {
    this.line = line;
  }

  /** The ground's edge shadow art, or null when it is missing. */
  setShadow(art: GroundShadowArt | null): void {
    this.shadow = art;
  }

  /**
   * Places the ground's edge shadows for this frame; buildGround and
   * buildCeiling then draw them. `floorY` is the floor layer's line in the
   * level and `centreX` the middle of the screen there, the shake included:
   * the layers stand on the screen, not in the level. The layer's y on the
   * screen is a unit over its line (corridorArt).
   * [gdp GJBaseGameLayer::preUpdateVisibility :452627-452661]
   */
  placeShadows(camera: Camera, floorY: number, alpha = 1, centreX: number = camera.centre(alpha).x): void {
    const zoom = camera.zoomAt(alpha);
    const wide = camera.unitsWideAt(alpha);
    const high = camera.unitsHighAt(alpha);
    const bottom = camera.centre(alpha).y - high / 2;
    this.shadowOrigin = centreX - wide / 2;
    this.screenCentre = centreX;
    this.shadows.update(camera.rotationAt(alpha), zoom, wide * zoom, high * zoom, (floorY - bottom) * zoom + 1);
  }

  /**
   * A ground layer's two shadows, hanging from the line at `y` (`up`: the
   * floor's; the ceiling's layer is the floor's turned over, so its shadows
   * stand on its line). The layer is scaled by the zoom, so in the level
   * its units are the level's. [gdp GJGroundLayer::init :382138-382171]
   */
  private writeShadows(at: number, y: number, up: boolean): number {
    const art = this.shadow;
    if (!art) return at;
    const left = up ? this.shadows.floorLeft : this.shadows.ceilingLeft;
    const right = up ? this.shadows.floorRight : this.shadows.ceilingRight;
    if (!Number.isFinite(left) || !Number.isFinite(right)) return at;
    const half = (art.width * GROUND_SHADOW_SCALE_X) / 2;
    const sy = up ? 1 : -1;
    const cy = y - sy * (art.height / 2) + sy * art.cy;
    const hw = art.hw * GROUND_SHADOW_SCALE_X;
    const cx = art.cx * GROUND_SHADOW_SCALE_X;
    // The left one as the art is, from its left edge; the right one flipped, from its right edge.
    this.writeShadow(at++, this.shadowOrigin + left + half + cx, cy, hw, sy * art.hh);
    this.writeShadow(at++, this.shadowOrigin + right - half - cx, cy, -hw, sy * art.hh);
    return at;
  }

  private writeShadow(at: number, cx: number, cy: number, hw: number, hh: number): void {
    const art = this.shadow!;
    const f = at * INSTANCE_FLOATS;
    const s = this.scratch;
    s[f] = hw;
    s[f + 1] = 0;
    s[f + 2] = 0;
    s[f + 3] = hh;
    s[f + 4] = cx;
    s[f + 5] = cy;
    s[f + 6] = art.u0;
    s[f + 7] = art.v0;
    s[f + 8] = art.du;
    s[f + 9] = art.dv;
    const o = at * INSTANCE_BYTES;
    this.bytes[o + 40] = 255;
    this.bytes[o + 41] = 255;
    this.bytes[o + 42] = 255;
    this.bytes[o + 43] = GROUND_SHADOW_OPACITY;
    this.bytes[o + 44] = art.unit;
    this.bytes[o + 45] = art.rotated ? 1 : 0;
    this.bytes[o + 46] = BLEND.MULTIPLY;
    this.bytes[o + 47] = 0;
  }

  /**
   * The line art, along `y`, about the middle of the screen: the first line
   * at its own width on the screen, the others stretched across it. `up` is
   * which way the ground it belongs to grows, so the ceiling's copy hangs the
   * other way.
   * [gdp GJGroundLayer::updateGroundWidth :382329-382358; 2209 :754549-754562]
   */
  private writeLine(at: number, camera: Camera, alpha: number, y: number, up: boolean, tint: ResolvedChannel): number {
    const line = this.line;
    if (!line) return at;
    const height = line.height * line.scaleY;
    const f = at * INSTANCE_FLOATS;
    const s = this.scratch;
    s[f] = groundLineHalfWidth(line, camera.zoomAt(alpha), camera.unitsWideAt(alpha));
    s[f + 1] = 0;
    s[f + 2] = 0;
    s[f + 3] = up ? height / 2 : -height / 2;
    s[f + 4] = this.screenCentre ?? camera.centre(alpha).x;
    // The art hangs from the line rather than straddling it, which is what puts
    // the bright edge on the ground instead of in the air above it.
    s[f + 5] = up ? y - height / 2 : y + height / 2;
    s[f + 6] = line.u0;
    s[f + 7] = line.v0;
    s[f + 8] = line.du;
    s[f + 9] = line.dv;
    const o = at * INSTANCE_BYTES;
    this.bytes[o + 40] = tint.r;
    this.bytes[o + 41] = tint.g;
    this.bytes[o + 42] = tint.b;
    this.bytes[o + 43] = opacityByte(tint.a);
    this.bytes[o + 44] = line.unit;
    this.bytes[o + 45] = line.rotated ? 1 : 0;
    this.bytes[o + 46] = sceneryBlend(tint);
    this.bytes[o + 47] = 0;
    return at + 1;
  }

  private write(
    at: number,
    cx: number,
    cy: number,
    hw: number,
    hh: number,
    unit: number,
    tint: ResolvedChannel,
    blend: number,
  ): void {
    const f = at * INSTANCE_FLOATS;
    const s = this.scratch;
    s[f] = hw;
    s[f + 1] = 0;
    s[f + 2] = 0;
    s[f + 3] = hh;
    s[f + 4] = cx;
    s[f + 5] = cy;
    s[f + 6] = 0;
    s[f + 7] = 0;
    s[f + 8] = 1;
    s[f + 9] = 1;
    const o = at * INSTANCE_BYTES;
    this.bytes[o + 40] = tint.r;
    this.bytes[o + 41] = tint.g;
    this.bytes[o + 42] = tint.b;
    this.bytes[o + 43] = opacityByte(tint.a);
    this.bytes[o + 44] = unit;
    this.bytes[o + 45] = 0;
    this.bytes[o + 46] = blend;
    this.bytes[o + 47] = 0;
  }

  private ensure(needed: number): void {
    if (needed * INSTANCE_FLOATS <= this.scratch.length) return;
    this.scratch = new Float32Array(needed * INSTANCE_FLOATS * 2);
    this.bytes = new Uint8Array(this.scratch.buffer);
  }

  /** The alpha byte every tile of the background last built is tinted with (buildBackground). */
  backgroundTintAlpha = 0;

  /** The background's tile width on the screen for this window, which its drift wraps by; 0 with none. */
  backgroundWidth(camera: Camera): number {
    const tile = this.background;
    if (!tile) return 0;
    const zoom = camera.zoomAt(1);
    return tile.width * backgroundScale(camera.unitsWideAt(1) * zoom, camera.unitsHighAt(1) * zoom);
  }

  /**
   * The backdrop: the image, scaled up to the window (backgroundScale) and
   * standing on the screen where `drift` has taken it, repeated across. It
   * starts with its foot at the screen's foot, so a level opens on the
   * bottom of the art, and climbing a tenth as fast as the camera does.
   *
   * Above and below the placed row the game's texture repeats, so this adds
   * rows there, mirrored top to bottom unless the background is one of those
   * that tile seamlessly (backgroundRepeats). [gdp GJBaseGameLayer::visit
   * :433826-433875; createBackground :418087-418140]
   */
  buildBackground(camera: Camera, colors: ColorTable, drift: BackdropDrift, alpha = 1): number {
    const tile = this.background;
    this.count = 0;
    if (!tile) return 0;
    const zoom = camera.zoomAt(alpha);
    const high = camera.unitsHighAt(alpha);
    const wide = camera.unitsWideAt(alpha);
    const view = camera.coverBounds(0, alpha);
    const centre = camera.centre(alpha);
    const scale = backgroundScale(wide * zoom, high * zoom);
    const place = backdropPlacement(tile.width, tile.height, centre.x - wide / 2, centre.y - high / 2, zoom, scale, drift);
    const first = Math.floor((view.x0 - place.x) / place.width);
    const last = Math.ceil((view.x1 - place.x) / place.width);
    const below = Math.max(0, Math.ceil((place.y - view.y0) / place.height));
    const above = Math.max(0, Math.ceil((view.y1 - place.y - place.height) / place.height));
    // [gdp GJBaseGameLayer::visitWithColorFlash :433481-433513]
    const tint = this.flash ? flashColour(colors.get(CHANNEL.BG), false) : colors.get(CHANNEL.BG);
    this.backgroundTintAlpha = opacityByte(tint.a);
    this.ensure((last - first + 2) * (below + above + 1));
    let at = 0;
    for (let row = -below; row <= above; row++) {
      const flip = this.backgroundMirrors && row % 2 !== 0;
      const y = place.y + (row + 0.5) * place.height;
      for (let col = first; col <= last; col++) {
        this.write(at++, place.x + (col + 0.5) * place.width, y, place.width / 2, flip ? -place.height / 2 : place.height / 2, tile.unit, tint, BLEND.NORMAL);
      }
    }
    this.count = at;
    return at;
  }

  /**
   * Ground tiles, hanging from the floor line and travelling with the level.
   *
   * `floorY` is the play area's floor, not the level's: a flying corridor can
   * sit well above the ground — 57 of the 113 corridor portals in the official
   * levels lift it — and the art has to be where the player actually lands or
   * it appears to be standing on nothing. A turned view gets the columns its
   * corners reach. [gdp GJBaseGameLayer::preUpdateVisibility
   * :452627-452638; updateCameraBGArt :431165-431214]
   *
   * The ground is one row of tiles and no more: the first image's foot is
   * GROUND_BAND under the line whatever its height, the second image's top is
   * on the line, and under the row there is only what is behind it.
   * [gdp GJGroundLayer::init :382193; loadGroundSprites :381836-381852]
   */
  buildGround(camera: Camera, colors: ColorTable, floorY = FLOOR_Y, alpha = 1): number {
    return this.buildGroundRow(camera, colors, floorY, alpha, true);
  }

  /**
   * The ceiling of a flying corridor: the same ground art, mirrored, growing
   * upward from the corridor's top.
   *
   * Only the grounded modes see open sky. Ship, UFO, wave and swing are inside
   * a corridor with a real ceiling the player collides with, and the game draws
   * it out of the ground tiles turned over — without it a ship section is a
   * black gap the player bumps into for no visible reason, which is exactly
   * what Stereo Madness's ship part and Blast Processing's wave part looked
   * like.
   *
   * Mirroring is a negative half-height: the shader takes the texture
   * coordinate from the corner index and the geometry from the transform, so
   * flipping one leaves the other alone. It is the floor's one row turned
   * over. [gdp GJBaseGameLayer::createGroundLayer :418312]
   */
  buildCeiling(camera: Camera, colors: ColorTable, ceilingY: number, alpha = 1): number {
    this.count = 0;
    if (!this.ground || !Number.isFinite(ceilingY)) return 0;
    // Nothing to draw when the corridor's top is above the view.
    if (ceilingY > camera.coverBounds(0, alpha).y1) return 0;
    return this.buildGroundRow(camera, colors, ceilingY, alpha, false);
  }

  /** One ground layer at the line `y`: the floor's (`up`) or the ceiling's, which is the floor's turned over. */
  private buildGroundRow(camera: Camera, colors: ColorTable, y: number, alpha: number, up: boolean): number {
    const tile = this.ground;
    this.count = 0;
    if (!tile) return 0;
    const view = camera.coverBounds(0, alpha);
    const sy = up ? 1 : -1;
    // The tiles take the channel's colour and never its opacity: they stay solid.
    // [gdp GJGroundLayer::updateGround01Color :381902-381922;
    //  GJBaseGameLayer::updateLevelColors :418722-418725, :418740-418753]
    // [gdp GJBaseGameLayer::visitWithColorFlash :433492-433518]
    const base = solid(this.flash ? flashColour(colors.get(CHANNEL.GROUND), true) : colors.get(CHANNEL.GROUND), this.groundTint);
    // [gdp GJGroundLayer::updateGround02Color :381941-381965;
    //  GJBaseGameLayer::updateLevelColors :418726-418732]
    const detailTint = solid(this.flash ? flashColour(colors.get(CHANNEL.GROUND_2), true) : colors.get(CHANNEL.GROUND_2), this.ground2Tint);
    const detail = this.groundDetail;
    const first = Math.floor(view.x0 / tile.width);
    const last = Math.ceil(view.x1 / tile.width);
    const detailFirst = detail ? Math.floor(view.x0 / detail.width) : 0;
    const detailLast = detail ? Math.ceil(view.x1 / detail.width) : -1;
    this.ensure(last - first + 1 + Math.max(0, detailLast - detailFirst + 1) + 8);
    let at = 0;
    // The first image: its top is (GROUND_BAND - its height) under the line.
    // [gdp GJGroundLayer::loadGroundSprites :381840-381851]
    const baseY = y - sy * (GROUND_BAND - tile.height) - sy * (tile.height / 2);
    for (let col = first; col <= last; col++) {
      this.write(at++, (col + 0.5) * tile.width, baseY, tile.width / 2, (sy * tile.height) / 2, tile.unit, base, BLEND.NORMAL);
    }
    // The second image, where the ground has one, sits on top of the first
    // with its top on the line.
    if (detail) {
      for (let col = detailFirst; col <= detailLast; col++) {
        this.write(at++, (col + 0.5) * detail.width, y - sy * (detail.height / 2), detail.width / 2, (sy * detail.height) / 2, detail.unit, detailTint, BLEND.NORMAL);
      }
    }
    at = this.writeLine(at, camera, alpha, y, up, colors.get(CHANNEL.LINE));
    at = this.writeShadows(at, y, up);
    this.count = at;
    return at;
  }

  get data(): Float32Array {
    return this.scratch;
  }
}
