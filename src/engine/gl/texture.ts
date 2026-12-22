// Atlas pages as textures.
//
// Everything is uploaded premultiplied. The art on disk is straight alpha, and
// at a typical camera zoom the uhd sheets are minified about two and a half
// times — filtering straight alpha across a transparent edge bleeds the
// transparent texel's colour (black) into the sprite and leaves a dark halo on
// every outline in the game. Premultiplying at upload is what avoids it, and it
// is also what lets one blend state serve both normal and additive drawing.
//
// No mipmaps: the sheets are tightly packed, so a lower level would bleed one
// sprite into its neighbour. A sheet can be 4096 px, which every WebGL2
// implementation supports.

import { assetUrl } from "../../assets/paths";
import { UPLOAD_UNIT } from "./spriteBatch";

export interface UploadOptions {
  /** Clamp is right for an atlas: a frame must never wrap onto its neighbour. */
  wrap?: number;
  filter?: number;
}

export function uploadTexture(
  gl: WebGL2RenderingContext,
  source: TexImageSource,
  options: UploadOptions = {},
): WebGLTexture {
  const texture = gl.createTexture();
  if (!texture) throw new Error("could not create a texture");
  const filter = options.filter ?? gl.LINEAR;
  const wrap = options.wrap ?? gl.CLAMP_TO_EDGE;
  // Uploading means binding, and a bind lands on whichever unit is active — so
  // an upload takes over whatever the last caller left active and then, at the
  // end of this function, leaves it empty. Every upload goes through the one
  // scratch unit so it can never reach a unit something is drawing from.
  gl.activeTexture(gl.TEXTURE0 + UPLOAD_UNIT);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return texture;
}

// Decoding off the main thread.
//
// An <img> is decoded where texImage2D first needs it, on the main thread, in
// the middle of the upload: a 4096 px sheet takes over 100 ms there. An
// ImageBitmap is decoded on a worker before the upload asks for it, and one
// made premultiplied and without colour management is exactly what the upload
// above makes of an <img> (UNPACK_PREMULTIPLY_ALPHA_WEBGL,
// UNPACK_COLORSPACE_CONVERSION_WEBGL NONE). "Exactly" is checked, not
// assumed: once per page both ways are read back from a throwaway context,
// and only a browser that gives the same bytes both ways gets bitmaps.

const BITMAP_OPTIONS: ImageBitmapOptions = {
  premultiplyAlpha: "premultiply",
  colorSpaceConversion: "none",
  imageOrientation: "none",
};

/**
 * 2×2, straight alpha 1, 127, 128 and 254 under odd colours: the values where
 * premultiplying rounds differently if the two paths round differently.
 */
const PROBE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR4nGP4z+jLyHsiuZ7h12/mBt9Zz/8BAD/vCEo5We7aAAAAAElFTkSuQmCC";

/** The <img> path every texture took before bitmaps, kept as the fallback. */
function loadImage(url: string, what: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`${what} could not be loaded`));
    img.src = url;
  });
}

/** Uploads `source` as every texture is uploaded and reads its texels back. */
function readBack(gl: WebGL2RenderingContext, source: TexImageSource, w: number, h: number): Uint8Array {
  const texture = uploadTexture(gl, source, { filter: gl.NEAREST });
  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  const out = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(fbo);
  gl.deleteTexture(texture);
  return out;
}

async function checkBitmaps(): Promise<boolean> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return false;
  const bytes = Uint8Array.from(atob(PROBE_PNG), (c) => c.charCodeAt(0));
  // Rejects outright where the options are not understood.
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), BITMAP_OPTIONS);
  try {
    const image = await loadImage(`data:image/png;base64,${PROBE_PNG}`, "probe");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const gl = canvas.getContext("webgl2", { powerPreference: "high-performance" });
    if (!gl) return false;
    try {
      const a = readBack(gl, image, 2, 2);
      const b = readBack(gl, bitmap, 2, 2);
      if (gl.getError() !== gl.NO_ERROR) return false;
      return a.every((v, i) => v === b[i]);
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } finally {
    bitmap.close();
  }
}

let bitmapCheck: Promise<boolean> | null = null;

/** Whether ImageBitmaps upload to the same texels as <img>s here: asked once. */
function bitmapsMatch(): Promise<boolean> {
  bitmapCheck ??= checkBitmaps().catch(() => false);
  return bitmapCheck;
}

/**
 * Fetches and decodes an image under assets/ for `uploadTexture`, as an
 * ImageBitmap decoded off the main thread where that gives the same texels,
 * and as an <img> otherwise. Not cached: upload it, then `releaseSource` it.
 * Rejects with "<path> could not be loaded", which the boot screen looks for.
 */
export async function decodeBitmap(path: string): Promise<TexImageSource> {
  const url = assetUrl(path);
  const failed = () => new Error(`${path} could not be loaded`);
  // The check and the fetch overlap; only the first decode waits on the check.
  const check = bitmapsMatch();
  const response = fetch(url);
  response.catch(() => undefined);
  if (!(await check)) {
    response.then((r) => r.body?.cancel(), () => undefined);
    return loadImage(url, path);
  }
  let blob: Blob;
  try {
    const res = await response;
    if (!res.ok) throw failed();
    blob = await res.blob();
  } catch {
    throw failed();
  }
  try {
    return await createImageBitmap(blob, BITMAP_OPTIONS);
  } catch {
    throw failed();
  }
}

/** Frees a decoded image once it is uploaded: closes an ImageBitmap, leaves anything else. */
export function releaseSource(src: TexImageSource): void {
  if (typeof ImageBitmap !== "undefined" && src instanceof ImageBitmap) src.close();
}
