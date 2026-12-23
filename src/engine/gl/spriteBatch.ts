// The instanced sprite batcher.
//
// One unit quad, no vertex buffer at all — the corner comes from gl_VertexID —
// and one instance buffer holding 48 bytes per sprite:
//
//   0  aXform  vec4  float          the 2x2 of rotation x scale x flip x half-size
//   16 aPos    vec2  float          world centre in GD units
//   24 aUv     vec4  float          u0, v0, du, dv, normalised (du is negative when turned)
//   40 aTint   vec4  ubyte, normed  final colour, already resolved on the cpu
//   44 aFlags  vec4  ubyte, integer sheet index, rotated | grey (FLAG_*), blend (BLEND), shape (SHAPE)
//
// Every sheet is bound to its own texture unit for the whole frame — the game
// has eight and the smallest WebGL2 guarantee is sixteen — so a change of sheet
// binds nothing. It does end a draw call: the shader has one sampler, and a
// run of instances on one sheet is drawn with that sampler pointed at the
// sheet's unit (draw). A fragment then costs one texture lookup, where picking
// among sixteen samplers by the instance's sheet cost a small GPU a chain of
// sixteen. A level's sprites arrive sorted by the game's batch nodes, each of
// which is one sheet, so its runs are long. The interface lays text over art
// and they are on different pages, so a page of settings is a few dozen small
// draw calls where it was three.
//
// Blending does not split a batch: the art is uploaded premultiplied and
// drawn with ONE / ONE_MINUS_SRC_ALPHA, and an additive sprite is written
// with an output alpha of zero, which turns that same equation into addition,
// glow and all. How much it adds depends on how the game draws that kind of
// sprite, which is what the blend byte says (BLEND). The scene splits the
// level at its draw layers, so the player can go between them, and inside a
// layer wherever a particle system's z falls between its batches.

import { Program } from "./program";

/** Bytes per instance. Kept a multiple of 16 because drivers prefer it. */
export const INSTANCE_BYTES = 48;
export const INSTANCE_FLOATS = INSTANCE_BYTES / 4;
/** Where in an instance its sheet byte, aFlags.x, sits: the texture unit it samples. */
const SHEET_BYTE = 44;
/** Where in an instance its flag byte, aFlags.y, sits (FLAG_*). */
const FLAG_BYTE = 45;
/** Where in an instance its blend byte, aFlags.z, sits. */
const BLEND_BYTE = 46;
/** Where in an instance its tint's alpha, aTint.a, sits. */
const TINT_ALPHA_BYTE = 43;

/**
 * The blend byte: how an instance meets what is under it.
 *
 * The game draws its additive art with GL_SRC_ALPHA / GL_ONE, which adds the
 * colour it hands GL times that colour's own alpha. What colour it hands GL
 * depends on what is being drawn, so the same blend adds different amounts:
 *
 * - A sprite in one of the object layer's additive batches (every blending
 *   object and every glow) has premultiplied art and a colour cocos has
 *   already multiplied by the sprite's opacity (opacityModifyRGB). So the
 *   art's own alpha and the opacity both count twice: a soft glow, or a
 *   blending object at part opacity or part faded in at the screen's edge,
 *   adds a good deal less than its colour times its opacity.
 * - A particle the system made additive keeps its colour as it is, alpha
 *   apart, so the alpha counts once more than the colour does, and the art's
 *   alpha once more again.
 *
 * - A flat colour with no art behind it — a CCDrawNode's polygons, a
 *   CCLayerGradient's quad — is handed over as it is, alpha apart, so it
 *   adds its colour times its alpha. These are drawn on the flat white
 *   square, where that is ADD.
 *
 * Covering goes three ways. A sprite, or a particle whose system was made
 * normal, hands GL its colour already times its alpha and draws with
 * ONE / ONE_MINUS_SRC_ALPHA: NORMAL, which is also what a flat colour under
 * GL_SRC_ALPHA / GL_ONE_MINUS_SRC_ALPHA comes to. A particle whose system
 * was made additive, and which its object has since switched to normal,
 * still hands GL its colour without its alpha, under that same ONE /
 * ONE_MINUS_SRC_ALPHA: it covers as much as a normal one but lays its whole
 * colour down, STRAIGHT. And art drawn GL_SRC_ALPHA / GL_ONE_MINUS_SRC_ALPHA
 * with its colour as it is — a CCMotionStreak made normal — is weighed by
 * the art's alpha and its own as an additive particle is, and covers by
 * the same: COVER_STRAIGHT.
 *
 * Two more need their own GL blend: a Gradient's multiply (key 174 = 2) is
 * DST_COLOR / ONE_MINUS_SRC_ALPHA, and its invert (key 174 = 3) is
 * ONE_MINUS_DST_COLOR / ONE_MINUS_SRC_COLOR, both with the colour already
 * times its opacity (CCLayerGradient byte 457). draw switches the GL blend
 * for those runs and puts it back.
 * [cocos2d::CCSprite::updateColor (2.2074 libcocos2d.dll VA 0x18008d450;
 *  gd-ida-decomp.cpp:863976-864005: rgb × opacity when +468);
 *  CCImage::_initWithPngData premultiplies (VA 0x18007b5c0ff, :855371ff);
 *  GJBaseGameLayer::setupLayers :434825-435546 and createTextLayers
 *  :419212-419420 (every additive batch 770 / 1);
 *  CCParticleSystemQuad::updateQuadWithParticle :848005-848063 (+584, the
 *  premultiplied path, is only set by updateBlendFunc :844213-844239 for a
 *  normal blend on premultiplied art); CCParticleSystem::setBlendAdditive
 *  :844274-844296 (false on premultiplied art is 1 / 771, +584 untouched);
 *  CCDrawNode and CCLayerGradient: position and colour, no texture, the
 *  colour as given (CCLayerGradient::updateColor :820617-820690);
 *  CCMotionStreak's vertex colour is its colour with the fade as alpha]
 */
export const BLEND = {
  /** Covers what is under it. */
  NORMAL: 0,
  /** Adds as a flat colour drawn GL_SRC_ALPHA / GL_ONE: its colour times its alpha. */
  ADD: 1,
  /** Adds as a sprite in the game's additive batches: art alpha and opacity count twice. */
  ADD_SPRITE: 2,
  /** Adds as an additive particle: its colour as given, times the art's alpha and its own. */
  ADD_PARTICLE: 3,
  /** Covers as NORMAL does, but with its colour as given: its alpha does not dim it. */
  STRAIGHT: 4,
  /** Covers as GL_SRC_ALPHA / GL_ONE_MINUS_SRC_ALPHA on its colour as given: weighed as ADD_PARTICLE is. */
  COVER_STRAIGHT: 5,
  /** Multiplies by what is under it: GL_DST_COLOR / GL_ONE_MINUS_SRC_ALPHA. */
  MULTIPLY: 6,
  /** Inverts what is under it: GL_ONE_MINUS_DST_COLOR / GL_ONE_MINUS_SRC_COLOR. */
  INVERT: 7,
} as const;

/** Where in an instance its shape byte, aFlags.w, sits. */
export const SHAPE_BYTE = 47;

/**
 * The shape byte: what an instance's corners make. A sprite is a
 * parallelogram, the pos ± x ± y of its transform. The flat shapes cocos
 * draws straight from GL primitives — a CCCircleWave's filled circle is a
 * triangle fan — are triangles, which no parallelogram is; a TRIANGLE folds
 * the fourth corner onto the third, so the strip's second triangle has no
 * area and the instance is the triangle (pos − x + y, pos + x + y,
 * pos − x − y). [cocos2d::ccDrawFilledCircle, 2.2074 libcocos2d.dll VA
 *  0x180011230 (GL_TRIANGLE_FAN)]
 */
export const SHAPE = {
  QUAD: 0,
  TRIANGLE: 1,
} as const;

/**
 * Bits of aFlags.y. A frame the packer turned 90°, and art drawn in grey
 * before its tint, as a CCSpriteGrayscale is.
 */
export const FLAG_TURNED = 1;
export const FLAG_GREY = 2;

/** Whether a blend byte (BLEND) adds to what is under it rather than covering it. */
export function blendAdds(blend: number): boolean {
  return (
    blend !== BLEND.NORMAL &&
    blend !== BLEND.STRAIGHT &&
    blend !== BLEND.COVER_STRAIGHT &&
    blend !== BLEND.MULTIPLY &&
    blend !== BLEND.INVERT
  );
}

/** Whether a blend byte needs a GL blend other than ONE / ONE_MINUS_SRC_ALPHA. */
export function blendNeedsGl(blend: number): boolean {
  return blend === BLEND.MULTIPLY || blend === BLEND.INVERT;
}
/**
 * Texture units an instance's sheet byte can name. Units 0-7 hold the eight
 * gameplay sheets, which never change; 8 to 10 hold the level's background
 * and ground, which are separate images rather than atlas pages; 11 and 12
 * hold the icon pages the player's own modes need — two, because a ship
 * carries a cube inside it. WebGL2 guarantees at least sixteen fragment units.
 */
export const MAX_SHEETS = 16;
/** Where the scenery textures live, past the atlas pages. */
export const SHEET_BACKGROUND = 8;
export const SHEET_GROUND = 9;
export const SHEET_GROUND_DETAIL = 10;
/** The icon pages, rebound whenever the player changes mode. */
export const SHEET_PLAYER = 11;
export const SHEET_PLAYER_2 = 12;
/**
 * The interface's packed art page, and two font pages beside it, bound on
 * demand the way the icon pages are. Sixteen units is the WebGL2 minimum, so
 * this is the whole budget rather than a starting point: anything new shares a
 * page instead of taking a unit.
 */
export const SHEET_UI = 13;
export const SHEET_FONT = 14;
export const SHEET_FONT_2 = 15;
/**
 * The scratch unit, which is the last one because the budget is exactly full.
 *
 * Four things use it: the second font page, the middleground's two images, the
 * screen-effect band's texture, and every texture upload — `texImage2D` has to
 * bind somewhere, and the unit it binds to is whichever one happens to be
 * active. Sending uploads here is what keeps them off units 0-14, where an
 * upload used to wipe whatever the last caller had left bound; the interface's
 * font pages went black or drew a background image's pixels as glyphs
 * depending on what had loaded last.
 *
 * So: nothing may assume a binding on this unit survives. Each of them binds
 * it again immediately before it samples it.
 */
export const UPLOAD_UNIT = MAX_SHEETS - 1;

const VERTEX_SOURCE = `#version 300 es
layout(location = 0) in vec4 aXform;
layout(location = 1) in vec2 aPos;
layout(location = 2) in vec4 aUv;
layout(location = 3) in vec4 aTint;
layout(location = 4) in uvec4 aFlags;

// camera: centre x, centre y, and the scale that takes units to clip space
uniform vec4 uCamera;
// the view's turn as cos, sin: clockwise, about the centre, before the scale
uniform vec2 uTurn;
// a mirror portal's flip: x = how far each centre is carried across the view's
// centre (1 - 2f), y = -1 once the sprites themselves are turned over
uniform vec2 uMirror;

out vec2 vUv;
out vec4 vTint;
flat out uint vBlend;
flat out uint vGrey;

void main() {
  // 0,0  1,0  0,1  1,1 as a triangle strip; y runs down the sprite. A
  // triangle (SHAPE.TRIANGLE) puts its fourth corner on its third.
  int id = aFlags.w == ${SHAPE.TRIANGLE}u && gl_VertexID == 3 ? 2 : gl_VertexID;
  vec2 corner = vec2(float(id & 1), float(id >> 1));
  vec2 unit = vec2(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0);
  vec2 pos = vec2(uCamera.x + (aPos.x - uCamera.x) * uMirror.x, aPos.y);
  vec2 world = vec2((aXform.x * unit.x + aXform.z * unit.y) * uMirror.y,
                    aXform.y * unit.x + aXform.w * unit.y) + pos;
  // Turned in units, before the scale: the scale is not the same both ways.
  vec2 d = world - uCamera.xy;
  d = vec2(d.x * uTurn.x + d.y * uTurn.y, -d.x * uTurn.y + d.y * uTurn.x);
  gl_Position = vec4(d * uCamera.zw, 0.0, 1.0);

  bool turned = (aFlags.y & ${FLAG_TURNED}u) != 0u;
  vec2 t = turned ? corner.yx : corner;
  vUv = aUv.xy + t * aUv.zw;
  vTint = aTint;
  vBlend = aFlags.z;
  vGrey = aFlags.y & ${FLAG_GREY}u;
}
`;

const FRAGMENT_SOURCE = `#version 300 es
precision mediump float;

in vec2 vUv;
in vec4 vTint;
flat in uint vBlend;
flat in uint vGrey;

// The sheet this run of instances is on: draw points it at the run's unit.
uniform sampler2D uSheet;

// 1 for the second pass over a partial screen-effect band: see bandAlpha.
uniform float uAddAlpha;

out vec4 fragColor;

void main() {
  bool covers = vBlend == ${BLEND.NORMAL}u || vBlend == ${BLEND.STRAIGHT}u
    || vBlend == ${BLEND.COVER_STRAIGHT}u || vBlend == ${BLEND.MULTIPLY}u
    || vBlend == ${BLEND.INVERT}u;
  // The alpha pass has nothing to add for a sprite that covers, so it does
  // not sample the sheet for one.
  if (uAddAlpha > 0.5 && covers) discard;
  vec4 texel = texture(uSheet, vUv);   // premultiplied
  float a = texel.a * vTint.a;
  if (uAddAlpha > 0.5) {
    // Only an additive sprite's own coverage, squared, as its batch's
    // SRC_ALPHA / ONE blend leaves it in the game's render texture.
    fragColor = vec4(0.0, 0.0, 0.0, a * a);
    return;
  }
  vec3 art = texel.rgb;
  // Even luminance: the three channels weigh the same.
  if (vGrey != 0u) art = vec3((art.r + art.g + art.b) / 3.0);
  vec3 rgb = art * vTint.rgb;
  if (vBlend == ${BLEND.ADD_PARTICLE}u || vBlend == ${BLEND.COVER_STRAIGHT}u) {
    // An additive particle's colour is not premultiplied; SRC_ALPHA weighs it
    // by the art's alpha and its own, adding or covering.
    // (BLEND.ADD_PARTICLE, BLEND.COVER_STRAIGHT)
    rgb *= a;
  } else if (vBlend != ${BLEND.STRAIGHT}u) {
    // Tinting premultiplied colour scales rgb by the tint and by its own
    // alpha, as cocos does to a sprite's colour. A straight particle's colour
    // is not premultiplied, and ONE takes it as it is. (BLEND.STRAIGHT)
    rgb *= vTint.a;
    // A sprite in the game's additive batches: SRC_ALPHA weighs that again.
    // (BLEND.ADD_SPRITE)
    if (vBlend == ${BLEND.ADD_SPRITE}u) rgb *= a;
  }
  // Writing zero alpha for an additive sprite makes the blend add instead of
  // cover, which is how one blend state serves both.
  fragColor = vec4(rgb, covers ? a : 0.0);
}
`;

/**
 * What drawOpaque draws with: the same vertices, and of the fragment shader
 * above only what a BLEND.NORMAL instance that is not grey comes to, in the
 * same order, so the colour it writes is that shader's to the bit.
 */
const OPAQUE_FRAGMENT_SOURCE = `#version 300 es
precision mediump float;

in vec2 vUv;
in vec4 vTint;

uniform sampler2D uSheet;

out vec4 fragColor;

void main() {
  vec4 texel = texture(uSheet, vUv);   // premultiplied
  float a = texel.a * vTint.a;
  vec3 rgb = texel.rgb * vTint.rgb;
  rgb *= vTint.a;
  fragColor = vec4(rgb, a);
}
`;

/** The opaque program and where its uniforms are (drawOpaque). */
interface OpaqueProgram {
  program: Program;
  camera: WebGLUniformLocation | null;
  turn: WebGLUniformLocation | null;
  mirror: WebGLUniformLocation | null;
  sheet: WebGLUniformLocation | null;
}

/**
 * The batch whose program each context last made current. The game has two
 * batches on one context (the interface's and the level's), so a batch that
 * skips re-sending a uniform checks here before it skips `useProgram` too.
 * Anything else that changes the program is followed by `resume` or
 * `beginFrame`, which always make it current.
 */
const current = new WeakMap<WebGL2RenderingContext, SpriteBatch>();

export class SpriteBatch {
  private readonly program: Program;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  private readonly sheetLocation: WebGLUniformLocation | null;
  private readonly cameraLocation: WebGLUniformLocation | null;
  private readonly turnLocation: WebGLUniformLocation | null;
  private readonly mirrorLocation: WebGLUniformLocation | null;
  private readonly addAlphaLocation: WebGLUniformLocation | null;
  /** Draw calls and instances issued since the last `beginFrame`. */
  drawCalls = 0;
  instances = 0;
  /**
   * Set while the scene draws into a screen-effect band that does not hold
   * the background. Such a band is laid over the screen by its alpha, and
   * the zero alpha an additive sprite writes would make a glow over nothing
   * vanish there; the game's additive batches add their coverage squared to
   * the alpha instead. So each draw that holds an additive sprite is
   * followed by a second pass over the same instances that writes only
   * alpha, only for the additive ones, with ONE / ONE.
   * [GJBaseGameLayer's additive batches, blend 770 / 1
   *  (GL_SRC_ALPHA, GL_ONE): parentForZLayer :435785ff]
   */
  bandAlpha = false;
  /**
   * The uMirror pair last sent to this batch's program, NaN for none. A
   * uniform belongs to its program and nothing else writes this one, so a
   * pair equal to the last is already in place.
   */
  private mirrorX = NaN;
  private mirrorSign = NaN;
  /**
   * The unit uSheet was last pointed at, -1 for unknown. Most runs follow a
   * run on another sheet, but a draw that follows one on its own sheet — one
   * draw layer's batch after another's — has nothing to send.
   */
  private sheet = -1;
  /**
   * The GL blend pair this batch last set, -1 for unknown. Blend state is the
   * context's, not the batch's, so this is forgotten wherever other code may
   * have drawn: `beginFrame` and `resume`. Every run puts the usual
   * ONE / ONE_MINUS_SRC_ALPHA back before it returns, as the post pass and
   * every other batch on the context do too.
   */
  private blendSrc = -1;
  private blendDst = -1;
  /**
   * The view as `beginFrame` and `setMirror` last set it: uCamera's four,
   * uTurn's two, uMirror's two. Kept for the opaque program, which is another
   * program and so has uniforms of its own to be told (drawOpaque).
   */
  private readonly view = new Float64Array([0, 0, 0, 0, 0, 0, 1, 1]);
  /**
   * The opaque program: null until the first `drawOpaque` asks for it, false
   * if it would not build, in which case `draw` goes on doing its work.
   */
  private opaque: OpaqueProgram | null | false = null;
  /** Whether the opaque program has been built and checked. */
  private opaqueLinked = false;
  /**
   * What the opaque program's uniforms were last sent, laid out as `view` is,
   * NaN for never; and its sampler's unit. Nothing else writes them, and a
   * program keeps its uniforms while another is current, so these are never
   * forgotten.
   */
  private readonly opaqueView = new Float64Array(8).fill(NaN);
  private opaqueSheet = -1;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.program = new Program(gl, VERTEX_SOURCE, FRAGMENT_SOURCE, "sprites");

    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    if (!vao || !buffer) throw new Error("could not create the sprite batch");
    this.vao = vao;
    this.buffer = buffer;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    // Some storage for the attribute pointers to be set against; each draw
    // call replaces it with exactly its own instances (drawSheets).
    gl.bufferData(gl.ARRAY_BUFFER, INSTANCE_BYTES, gl.STREAM_DRAW);
    const stride = INSTANCE_BYTES;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, stride, 40);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribIPointer(4, 4, gl.UNSIGNED_BYTE, stride, 44);
    gl.vertexAttribDivisor(4, 1);
    gl.bindVertexArray(null);

    this.use();
    this.cameraLocation = this.program.location("uCamera");
    this.turnLocation = this.program.location("uTurn");
    this.mirrorLocation = this.program.location("uMirror");
    if (this.mirrorLocation) gl.uniform2f(this.mirrorLocation, 1, 1);
    this.addAlphaLocation = this.program.location("uAddAlpha");
    this.sheetLocation = this.program.location("uSheet");
  }

  /**
   * Binds the given sheets to units 0 upward, once; nothing rebinds them per
   * draw. Only the units the caller actually has a texture for are touched —
   * the icon pages live past the end of this list and are bound separately, and
   * walking the whole range would unbind them every time a level loads.
   */
  bindSheets(textures: readonly (WebGLTexture | null)[]): void {
    const gl = this.gl;
    // Stops before the icon pages, which is also what keeps it off the
    // interface's units and the scratch unit: a level with a long sheet list
    // would otherwise unbind them and take the menu's text with it.
    const count = Math.min(textures.length, SHEET_PLAYER);
    for (let i = 0; i < count; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, textures[i] ?? null);
    }
  }

  /**
   * Sets the view for the frame: its centre, its size in units, and the
   * degrees it is turned by, clockwise about its centre as cocos turns a node.
   * The interface passes no turn.
   */
  beginFrame(centreX: number, centreY: number, unitsWide: number, unitsHigh: number, degrees = 0): void {
    this.drawCalls = 0;
    this.instances = 0;
    this.forgetState();
    this.use();
    const view = this.view;
    view[0] = centreX;
    view[1] = centreY;
    view[2] = 2 / unitsWide;
    view[3] = 2 / unitsHigh;
    const r = (degrees * Math.PI) / 180;
    view[4] = Math.cos(r);
    view[5] = Math.sin(r);
    if (this.cameraLocation) this.gl.uniform4f(this.cameraLocation, view[0], view[1], view[2], view[3]);
    if (this.turnLocation) this.gl.uniform2f(this.turnLocation, view[4], view[5]);
    this.setMirror(0);
  }

  /**
   * A mirror portal's flip, `f` from 0 (as placed) to 1 (mirrored). Each
   * sprite's centre slides across the view's centre by 1 - 2f and the sprite
   * turns over once f passes a half, rather than squeezing: the game moves
   * each object's x and flips it at the halfway point, then mirrors the layer.
   * [gdp GJBaseGameLayer::toggleFlipped :449092-449158; the per-object x
   *  :90553-90569 and its flip at 0.5 :90570-90593; flipObjects
   *  :433200-433231 for the players; visit :433724-433743]
   */
  setMirror(f: number): void {
    if (!this.mirrorLocation) return;
    const x = 1 - 2 * f;
    const sign = f >= 0.5 ? -1 : 1;
    this.view[6] = x;
    this.view[7] = sign;
    if (x === this.mirrorX && sign === this.mirrorSign) {
      if (current.get(this.gl) !== this) this.use();
      return;
    }
    this.mirrorX = x;
    this.mirrorSign = sign;
    this.use();
    this.gl.uniform2f(this.mirrorLocation, x, sign);
  }

  /**
   * Makes this batch's program current again, with the camera `beginFrame`
   * set, after another program has drawn in the middle of a frame.
   */
  resume(): void {
    this.forgetState();
    this.use();
  }

  private use(): void {
    this.program.use();
    current.set(this.gl, this);
  }

  /**
   * Forgets the GL state this batch skips setting again: another program
   * may have been current, and the blend may have been changed.
   */
  private forgetState(): void {
    this.mirrorX = NaN;
    this.mirrorSign = NaN;
    this.sheet = -1;
    this.blendSrc = -1;
    this.blendDst = -1;
  }

  /** gl.blendFunc, skipped when the pair is already the one set. */
  private blendFunc(src: number, dst: number): void {
    if (src === this.blendSrc && dst === this.blendDst) return;
    this.blendSrc = src;
    this.blendDst = dst;
    this.gl.blendFunc(src, dst);
  }

  /**
   * Draws `count` instances from `data`, which must be laid out as above,
   * starting at instance `start`. Multiply and invert runs change the GL
   * blend and put it back; mixed runs are split so each keeps its own. A run
   * under one GL blend is then a draw call per sheet (drawSheets).
   */
  draw(data: Float32Array, count: number, start = 0): void {
    if (count <= 0) return;
    const gl = this.gl;
    const bytes = this.bytesOf(data);
    const at = data.byteOffset + start * INSTANCE_BYTES + BLEND_BYTE;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    let i = 0;
    while (i < count) {
      const blend = bytes[at + i * INSTANCE_BYTES];
      let j = i + 1;
      if (blendNeedsGl(blend)) {
        while (j < count && bytes[at + j * INSTANCE_BYTES] === blend) j++;
      } else {
        while (j < count && !blendNeedsGl(bytes[at + j * INSTANCE_BYTES])) j++;
      }
      this.applyBlend(blend);
      this.drawSheets(data, j - i, start + i, false);
      // Only additive sprites add to the band's alpha, so a run without one
      // has no second pass. The pass comes after all of the run's colour,
      // not sheet by sheet: a sprite that covers scales the alpha under it,
      // so alpha added before it is drawn would not be the alpha added after.
      if (this.bandAlpha && this.hasAdditive(data, start + i, j - i)) {
        gl.colorMask(false, false, false, true);
        this.blendFunc(gl.ONE, gl.ONE);
        gl.uniform1f(this.addAlphaLocation, 1);
        this.drawSheets(data, j - i, start + i, true);
        gl.uniform1f(this.addAlphaLocation, 0);
        this.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.colorMask(true, true, true, true);
      } else if (blendNeedsGl(blend)) {
        this.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      this.instances += j - i;
      i = j;
    }
    gl.bindVertexArray(null);
  }

  /**
   * One contiguous run under one GL blend, with the batch's vertex array and
   * buffer bound: a draw call for each stretch of it on one sheet, with the
   * sampler pointed at that sheet's unit. The textures stay where they are
   * bound. `alphaPass` is the band's second pass, which draws nothing for a
   * stretch with no additive sprite in it and so skips one.
   */
  private drawSheets(data: Float32Array, count: number, start: number, alphaPass: boolean): void {
    const gl = this.gl;
    const bytes = this.bytesOf(data);
    const at = data.byteOffset + start * INSTANCE_BYTES + SHEET_BYTE;
    let i = 0;
    while (i < count) {
      const sheet = bytes[at + i * INSTANCE_BYTES];
      let j = i + 1;
      while (j < count && bytes[at + j * INSTANCE_BYTES] === sheet) j++;
      if (!alphaPass || this.hasAdditive(data, start + i, j - i)) {
        // New storage of exactly this stretch's size, filled in the same
        // call: the driver never waits on the previous draw, and nothing past
        // the stretch is allocated or cleared. The draw reads instances
        // [0, count).
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, (start + i) * INSTANCE_FLOATS, (j - i) * INSTANCE_FLOATS);
        const unit = sheetUnit(sheet);
        if (unit !== this.sheet) {
          this.sheet = unit;
          gl.uniform1i(this.sheetLocation, unit);
        }
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, j - i);
        this.drawCalls++;
      }
      i = j;
    }
  }

  /**
   * Draws art that covers everything under it — a level's background image —
   * with a program that does only that, and with blending off.
   *
   * The caller's promise: every instance is BLEND.NORMAL, not grey, on one
   * sheet and tinted with an alpha of 255, and every texel it shows is fully
   * opaque. Such a fragment comes out of `draw` with an alpha of one, which
   * under ONE / ONE_MINUS_SRC_ALPHA replaces what is under it, so the picture
   * is the same to the bit; what is saved is the rest of the sprite shader,
   * for every pixel of the screen.
   *
   * What can be told from the instances is checked, and anything else goes
   * to `draw`: so does everything while the band's alpha pass is on
   * (bandAlpha), and until the opaque program is built.
   */
  drawOpaque(data: Float32Array, count: number, start = 0): void {
    if (count <= 0) return;
    const opaque = this.bandAlpha ? null : this.opaqueProgram();
    if (!opaque || !this.plain(data, count, start)) {
      this.draw(data, count, start);
      return;
    }
    const gl = this.gl;
    opaque.program.use();
    // The view this batch is on, sent only where it has changed since this
    // program last drew.
    const view = this.view;
    const sent = this.opaqueView;
    if (view[0] !== sent[0] || view[1] !== sent[1] || view[2] !== sent[2] || view[3] !== sent[3]) {
      gl.uniform4f(opaque.camera, view[0], view[1], view[2], view[3]);
      sent[0] = view[0];
      sent[1] = view[1];
      sent[2] = view[2];
      sent[3] = view[3];
    }
    if (view[4] !== sent[4] || view[5] !== sent[5]) {
      gl.uniform2f(opaque.turn, view[4], view[5]);
      sent[4] = view[4];
      sent[5] = view[5];
    }
    if (view[6] !== sent[6] || view[7] !== sent[7]) {
      gl.uniform2f(opaque.mirror, view[6], view[7]);
      sent[6] = view[6];
      sent[7] = view[7];
    }
    const unit = sheetUnit(this.bytesOf(data)[data.byteOffset + start * INSTANCE_BYTES + SHEET_BYTE]);
    if (unit !== this.opaqueSheet) {
      this.opaqueSheet = unit;
      gl.uniform1i(opaque.sheet, unit);
    }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW, start * INSTANCE_FLOATS, count * INSTANCE_FLOATS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    gl.enable(gl.BLEND);
    // Back to the sprite program, whose uniforms and blend nothing here
    // touched, so nothing this batch remembers is forgotten.
    this.use();
    this.drawCalls++;
    this.instances += count;
  }

  /**
   * The opaque program once it can be drawn with, else null. It is built the
   * first time it is asked for, in the background where the browser can, so
   * a level's first frames do not wait for a compile: they go through `draw`.
   */
  private opaqueProgram(): OpaqueProgram | null {
    if (this.opaque === false) return null;
    if (this.opaqueLinked) return this.opaque;
    try {
      const program = this.opaque?.program ?? new Program(this.gl, VERTEX_SOURCE, OPAQUE_FRAGMENT_SOURCE, "opaque sprites", true);
      this.opaque ??= { program, camera: null, turn: null, mirror: null, sheet: null };
      if (!program.linked()) return null;
      this.opaque.camera = program.location("uCamera");
      this.opaque.turn = program.location("uTurn");
      this.opaque.mirror = program.location("uMirror");
      this.opaque.sheet = program.location("uSheet");
      this.opaqueLinked = true;
      return this.opaque;
    } catch (e) {
      // The picture is the same through `draw`, so a driver that will not
      // build this one costs speed and nothing else.
      console.warn(e);
      this.opaque = false;
      return null;
    }
  }

  /**
   * Whether every instance of a run is what `drawOpaque` may draw as far as
   * the instance says: one sheet, BLEND.NORMAL, not grey, a tint alpha of 255.
   */
  private plain(data: Float32Array, count: number, start: number): boolean {
    const bytes = this.bytesOf(data);
    let at = data.byteOffset + start * INSTANCE_BYTES;
    const sheet = bytes[at + SHEET_BYTE];
    for (let i = 0; i < count; i++, at += INSTANCE_BYTES) {
      if (bytes[at + SHEET_BYTE] !== sheet) return false;
      if (bytes[at + BLEND_BYTE] !== BLEND.NORMAL) return false;
      if ((bytes[at + FLAG_BYTE] & FLAG_GREY) !== 0) return false;
      if (bytes[at + TINT_ALPHA_BYTE] !== 255) return false;
    }
    return true;
  }

  /**
   * The GL blend for a run. Multiply and invert are the Gradient trigger's
   * key-174 modes 2 and 3; everything else stays on the batch's usual
   * ONE / ONE_MINUS_SRC_ALPHA. [triggerGradientCommand :436371-436389]
   */
  private applyBlend(blend: number): void {
    const gl = this.gl;
    if (blend === BLEND.MULTIPLY) this.blendFunc(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA);
    else if (blend === BLEND.INVERT) this.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE_MINUS_SRC_COLOR);
    else this.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Byte views of the arrays handed to `draw`, made once per array rather than per draw. */
  private readonly byteViews = new WeakMap<ArrayBufferLike, Uint8Array>();

  private bytesOf(data: Float32Array): Uint8Array {
    let bytes = this.byteViews.get(data.buffer);
    if (!bytes) {
      bytes = new Uint8Array(data.buffer);
      this.byteViews.set(data.buffer, bytes);
    }
    return bytes;
  }

  /** Whether any of the run's instances adds (aFlags.z, BLEND) rather than covers. */
  private hasAdditive(data: Float32Array, start: number, count: number): boolean {
    const bytes = this.bytesOf(data);
    let at = data.byteOffset + start * INSTANCE_BYTES + BLEND_BYTE;
    for (let i = 0; i < count; i++, at += INSTANCE_BYTES) if (blendAdds(bytes[at])) return true;
    return false;
  }
}

/**
 * The texture unit a sheet byte samples. A byte past the last unit reads the
 * last one, which no instance carries: the units are all spoken for
 * (MAX_SHEETS).
 */
function sheetUnit(sheet: number): number {
  return sheet < MAX_SHEETS ? sheet : MAX_SHEETS - 1;
}
