// Text objects (id 914): a string a level draws in the game's own face.
//
// The string lives in the object's property 31, url-safe base64 of the plain
// text — "SG9sZA==" is Fingerdash's "Hold". Everything else about the object is
// ordinary: it takes the position, rotation, scale and colour channel every
// other object takes, so once the glyphs are quads they go through the same
// bake and the same per-frame colour path as a block does.
//
// Layout is the interface's, not a second copy of it. `ui/text.ts` already
// measures and wraps this font for the menus, and a level's text has to break
// the same way or the two disagree about what the face is.

import { base64ToBytes } from "../level/decode";
import type { LevelObject } from "../level/types";
import type { Font, FontFile } from "../assets/miscTypes";
import { assetUrl, fetchAsset } from "../assets/paths";
import { uploadTexture } from "../engine/gl/texture";
import { facePxPerUnit, layout } from "../ui/text";

/** Property 31 on a text object: the string, url-safe base64. */
const TEXT_PROP = "31";

const decoder = new TextDecoder();

/**
 * The string a text object draws. One with no string, an empty one or a
 * single space draws "A". Null only for a value that does not decode, which
 * is then not drawn rather than drawn as mojibake.
 * [gdp TextGameObject::customObjectSetup :184531-184535 (key 31, "" when
 *  absent); updateTextObject :184437-184438]
 */
export function textOf(object: LevelObject): string | null {
  const raw = object.props[TEXT_PROP];
  if (!raw) return "A";
  try {
    const text = decoder.decode(base64ToBytes(raw)).replace(/\0+$/, "");
    return text.length === 0 || text === " " ? "A" : text;
  } catch {
    return null;
  }
}

/** Property 488 on a text object: extra space after every letter. */
const KERNING_PROP = "488";

/**
 * The content scale the game's letter spacing is counted in: the extra
 * kerning is added to the pen in the font file's pixels and the pen divided
 * by this, so at the game's high quality one of it is a quarter of a unit
 * whatever page the port shipped for the face.
 * [gdp CCLabelBMFont::createFontChars :816391, :816528, :816546-816553]
 */
export const KERNING_PX_PER_UNIT = 4;

/**
 * A text object's extra letter spacing (key 488), as atoi reads it: 0 when
 * absent, negatives allowed.
 * [gdp TextGameObject::customObjectSetup :184527-184531 -> updateTextKerning
 *  :164173-164177 (+1164); updateTextObject :184465]
 */
export function textKerningOf(object: LevelObject): number {
  const n = parseInt(object.props[KERNING_PROP] ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

/** One glyph, ready to go through an object's transform. */
export interface TextSprite {
  u0: number;
  v0: number;
  du: number;
  dv: number;
  /** Half-extents in level units, before the object's own scale. */
  hw: number;
  hh: number;
  /** Centre, in level units relative to the object's position. */
  cx: number;
  cy: number;
}

/**
 * The glyphs of `text`, centred on the object's own position.
 *
 * The face is drawn at its design size — a capital comes out a little under a
 * block tall — and the object's scale takes it from there, which is how the
 * levels use it: Deadlocked spells its message one object per letter at scale
 * 1, and The Secret Hollow's readouts sit at 0.46.
 */
export function textSprites(text: string, font: Font, pxPerUnit: number, kerning = 0): TextSprite[] {
  // The extra kerning moves the pen on after every letter, the last too, and
  // each letter sits that much past the pen, the first too.
  // [gdp CCLabelBMFont::createFontChars :816391-816394, :816453, :816528]
  const tracking = kerning / KERNING_PX_PER_UNIT;
  const placed = layout(font, pxPerUnit, text, { align: "center", tracking });
  const out: TextSprite[] = [];
  // `layout` puts the block's bottom-left at the origin; an object's position
  // is its centre.
  const ox = placed.width / 2 - tracking;
  const oy = placed.height / 2;
  for (const glyph of placed.glyphs) {
    if (glyph.w <= 0 || glyph.h <= 0) continue;
    out.push({
      u0: glyph.char.x / font.scaleW,
      v0: glyph.char.y / font.scaleH,
      du: glyph.char.w / font.scaleW,
      dv: glyph.char.h / font.scaleH,
      hw: glyph.w / 2,
      hh: glyph.h / 2,
      cx: glyph.x + glyph.w / 2 - ox,
      cy: glyph.y + glyph.h / 2 - oy,
    });
  }
  return out;
}

/**
 * The glyphs of an Item Counter's label (object 1615): one line, its centre
 * line on the object's position, and across it by key 391: its left edge
 * there (1), its right edge (2) or its middle (anything else). Key 488 is
 * extra space before every letter, the first too, in quarters of a unit
 * (the game's high-quality font pixels).
 * [gdp LabelGameObject::createLabel :311131-311137 (at the middle of the
 *  object), updateLabelAlign :310875-310905 (anchor x 0, 1 or 0.5, y 0.5),
 *  updateTextKerning :297571-297579 (+360); CCLabelBMFont::createFontChars
 *  :816389-816392 (+360 added with each pair's kerning)]
 */
export function labelSprites(text: string, font: Font, pxPerUnit: number, align = 0, kerning = 0): TextSprite[] {
  const tracking = kerning / KERNING_PX_PER_UNIT;
  const placed = layout(font, pxPerUnit, text, { tracking });
  // The label is as wide as its advances, and wider by what the last letter's
  // picture has over its own advance; the anchor is taken on that width.
  // [gdp CCLabelBMFont::createFontChars :816549-816553]
  let over = 0;
  for (let i = placed.glyphs.length - 1; i >= 0; i--) {
    const glyph = placed.glyphs[i];
    if (glyph.line > 0) continue;
    over = Math.max(0, glyph.char.w - glyph.char.xa) / pxPerUnit;
    break;
  }
  const wide = placed.width + over;
  const ox = (align === 1 ? 0 : align === 2 ? wide : wide / 2) - tracking;
  const oy = placed.height / 2;
  const out: TextSprite[] = [];
  for (const glyph of placed.glyphs) {
    if (glyph.line > 0) break;
    if (glyph.w <= 0 || glyph.h <= 0) continue;
    out.push({
      u0: glyph.char.x / font.scaleW,
      v0: glyph.char.y / font.scaleH,
      du: glyph.char.w / font.scaleW,
      dv: glyph.char.h / font.scaleH,
      hw: glyph.w / 2,
      hh: glyph.h / 2,
      cx: glyph.x + glyph.w / 2 - ox,
      cy: glyph.y + glyph.h / 2 - oy,
    });
  }
  return out;
}

/** The most letters a counter's label draws: "-2,147,483,648" is fourteen. */
export const LABEL_GLYPHS = 16;

/**
 * Half the size of a box, about the object's position, that holds a counter's
 * label whatever it reads and whichever way it is aligned.
 */
export function labelReach(font: Font, pxPerUnit: number, kerning = 0): { hw: number; hh: number } {
  let widest = 0;
  for (const ch of "0123456789-.,") {
    const char = font.chars[ch.charCodeAt(0)];
    if (char) widest = Math.max(widest, char.xa, char.w + Math.abs(char.xo));
  }
  return {
    hw: LABEL_GLYPHS * (widest / pxPerUnit + Math.abs(kerning) / KERNING_PX_PER_UNIT),
    hh: font.lineHeight / pxPerUnit,
  };
}

/** The highest font a level can ask for. [gdp GameManager::loadFont :111381-111383] */
export const LEVEL_FONT_MAX = 59;

/**
 * The face a level's settings ask for (kA18): the menus' own for 0, else
 * "gjFont" and the number in two digits, held to 0 through 59. A level's
 * text objects, its counters and the attempt label are all drawn in it.
 * [gdp PlayLayer::prepareCreateObjectsFromSetup :102082-102083 (settings
 *  +300) -> GameManager::loadFont :111381-111401; getFontFile :111421-111433]
 */
export function levelFontName(font: number): string {
  const n = Math.min(LEVEL_FONT_MAX, Math.max(0, Math.trunc(Number.isFinite(font) ? font : 0)));
  return n === 0 ? "bigFont" : `gjFont${String(n).padStart(2, "0")}`;
}

/** What the draw list needs in order to bake a level's text. */
export interface LevelFont {
  font: Font;
  pxPerUnit: number;
  /** Texture unit the font page is bound to when the level draws. */
  unit: number;
}

/**
 * Loads one face for a scene that has no interface to share one with — the
 * physics debug page, which is where the renderer is verified.
 *
 * The game does not use this: its menus have already uploaded the face, and
 * a second copy of the same page would cost a texture unit out of a budget
 * that is exactly full.
 */
export async function loadLevelFont(
  gl: WebGL2RenderingContext,
  name: string,
  unit: number,
): Promise<{ levelFont: LevelFont; texture: WebGLTexture } | null> {
  const file = await fetchAsset<FontFile>("fonts/fonts.json");
  const font = file.fonts[name];
  if (!font) return null;
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`${font.image} could not be loaded`));
    img.src = assetUrl(font.image);
  });
  const texture = uploadTexture(gl, image);
  return { levelFont: { font, pxPerUnit: facePxPerUnit(file, font), unit }, texture };
}

/**
 * For a page with no interface: gives each level the face its settings name,
 * the menus' own when the build did not ship that one. Each face is loaded
 * once and kept. [gdp GameManager::getFontFile :111421-111433]
 */
export function levelFontLoader(
  gl: WebGL2RenderingContext,
  unit: number,
): (font: number) => Promise<{ levelFont: LevelFont; texture: WebGLTexture } | null> {
  const loaded = new Map<string, Promise<{ levelFont: LevelFont; texture: WebGLTexture } | null>>();
  const face = (name: string) => {
    let got = loaded.get(name);
    if (!got) {
      got = loadLevelFont(gl, name, unit).catch(() => null);
      loaded.set(name, got);
    }
    return got;
  };
  return async (font) => (await face(levelFontName(font))) ?? (await face("bigFont"));
}
