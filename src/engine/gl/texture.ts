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
import { fetchBitmap, resizeOptions, scaledSide, type DecodeJob, type DecodeReply } from "./decodeWorker";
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
// ImageBitmap is decoded before the upload asks for it, and one made
// premultiplied and without colour management is exactly what the upload
// above makes of an <img> (UNPACK_PREMULTIPLY_ALPHA_WEBGL,
// UNPACK_COLORSPACE_CONVERSION_WEBGL NONE). "Exactly" is checked, not
// assumed: both ways are read back from a throwaway context, and only a
// browser that gives the same bytes both ways gets bitmaps. The answer is the
// browser's own arithmetic, so it is kept for the next visit (BitmapDecoder).
//
// The fetch and the decode both happen on a worker (decodeWorker.ts): a level
// is being built, and other textures uploaded, on this thread while its art
// arrives, and a fetch started here only moves on when this thread has a turn
// to spare. This thread is left with the upload.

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

/** What the check found: whether bitmaps may be used at all, and whether one may be made smaller as it is decoded. */
export interface BitmapVerdict {
  bitmaps: boolean;
  resize: boolean;
}

const NO_BITMAPS: BitmapVerdict = { bitmaps: false, resize: false };

/** How far a channel of the probe made smaller may sit from the average of its texels. */
const RESIZE_SLACK = 3;

/**
 * Whether `small`, one texel, is the average of the `full` picture's
 * premultiplied texels. A browser that averaged the straight colours instead
 * would let the colour of a transparent texel into every sprite's edge (the
 * dark halo premultiplying is there to avoid); on the probe that lands 19 or
 * more away in every colour channel, so it cannot pass for rounding.
 */
export function averagesPremultiplied(full: ArrayLike<number>, small: ArrayLike<number>): boolean {
  const texels = full.length / 4;
  if (texels < 1 || small.length !== 4) return false;
  for (let c = 0; c < 4; c++) {
    let sum = 0;
    for (let i = c; i < full.length; i += 4) sum += full[i];
    if (Math.abs(small[c] - sum / texels) > RESIZE_SLACK) return false;
  }
  return true;
}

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

/**
 * Reads the probe back as an <img>, as a bitmap, and as a bitmap decoded at
 * half size. Null when the check could not be made (no context to read from,
 * say), which is no answer about the browser and is not remembered.
 */
async function checkBitmaps(): Promise<BitmapVerdict | null> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return null;
  const bytes = Uint8Array.from(atob(PROBE_PNG), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: "image/png" });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, BITMAP_OPTIONS);
  } catch {
    // Rejects outright where the options are not understood.
    return NO_BITMAPS;
  }
  const small = await createImageBitmap(blob, resizeOptions(BITMAP_OPTIONS, 2, 2, 0.5)).catch(() => null);
  try {
    const image = await loadImage(`data:image/png;base64,${PROBE_PNG}`, "probe");
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const gl = canvas.getContext("webgl2", { powerPreference: "high-performance" });
    if (!gl) return null;
    try {
      const a = readBack(gl, image, 2, 2);
      const b = readBack(gl, bitmap, 2, 2);
      // A browser that does not know the resize options hands back all 2×2.
      const c = small && small.width === 1 && small.height === 1 ? readBack(gl, small, 1, 1) : null;
      if (gl.getError() !== gl.NO_ERROR) return null;
      const bitmaps = a.every((v, i) => v === b[i]);
      return { bitmaps, resize: bitmaps && c !== null && averagesPremultiplied(b, c) };
    } finally {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } finally {
    bitmap.close();
    small?.close();
  }
}

/**
 * Draws a decoded picture at `scale` on a canvas, for where the decode cannot
 * be trusted to do it. A canvas holds premultiplied colour, so its filtering
 * leaves no halo, and the upload takes a canvas's texels as they are.
 *
 * Never by more than a half in one go: a canvas made smaller takes each texel
 * from the four source texels nearest its centre, which at a half is the
 * whole 2 by 2 block and at a quarter would be the middle of a 4 by 4 one,
 * dropping the rest (a line one texel wide could go missing altogether).
 */
function shrink(source: HTMLImageElement | ImageBitmap, scale: number): TexImageSource {
  const img = typeof HTMLImageElement !== "undefined" && source instanceof HTMLImageElement;
  const fullW = img ? source.naturalWidth : source.width;
  const fullH = img ? source.naturalHeight : source.height;
  let canvas: HTMLCanvasElement | null = null;
  for (const step of shrinkSteps(scale)) {
    const next = document.createElement("canvas");
    next.width = scaledSide(fullW, step);
    next.height = scaledSide(fullH, step);
    const g = next.getContext("2d");
    // Without a canvas to draw on the picture stays the size it has reached.
    if (!g) break;
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "medium";
    g.drawImage(canvas ?? source, 0, 0, next.width, next.height);
    if (canvas) canvas.width = canvas.height = 0;
    canvas = next;
  }
  if (!canvas) return source;
  if (!img) (source as ImageBitmap).close();
  return canvas;
}

/**
 * The scales a picture passes through on its way down to `scale`, the last
 * being `scale` itself: each at most a half of the one before.
 */
export function shrinkSteps(scale: number): number[] {
  const steps: number[] = [];
  if (!(scale > 0 && scale < 1)) return steps;
  for (let at = 0.5; at > scale; at /= 2) steps.push(at);
  steps.push(scale);
  return steps;
}

/** The decode worker as the decoder uses it. */
export interface DecodeWorker {
  postMessage(job: DecodeJob): void;
  onmessage: ((e: { data: DecodeReply }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessageerror: ((e: unknown) => void) | null;
}

/** Everything the decoder takes from the browser, so a test can stand in for it. */
export interface DecodeEnv {
  /** Runs the check (checkBitmaps); null when it could not be made. */
  check(): Promise<BitmapVerdict | null>;
  /** Where the check's answer is kept between visits, when anywhere. */
  storage(): Pick<Storage, "getItem" | "setItem"> | null;
  /** The browser build the answer belongs to. */
  userAgent: string;
  /** Starts the worker; null or a throw where there cannot be one. */
  startWorker(): DecodeWorker | null;
  /** The same decode on this thread (decodeWorker.ts fetchBitmap). */
  fetchBitmap(url: string, options: ImageBitmapOptions, scale: number): Promise<ImageBitmap>;
  /** The <img> path. Rejects with "<what> could not be loaded". */
  loadImage(url: string, what: string): Promise<HTMLImageElement>;
  shrink(source: HTMLImageElement | ImageBitmap, scale: number): TexImageSource;
  /** `url` in full: a worker resolves a relative one against its own script. */
  absolute(url: string): string;
}

/** The storage key the check's answer is under: one per browser build. */
export function verdictKey(userAgent: string): string {
  return `gd:bitmaps:${userAgent}`;
}

const VERDICTS: Record<string, BitmapVerdict> = {
  "0": NO_BITMAPS,
  "1": { bitmaps: true, resize: false },
  "2": { bitmaps: true, resize: true },
};

const closeBitmap = (bitmap: ImageBitmap): void => bitmap.close();
const ignore = (): void => undefined;

/** Fetches and decodes pictures for `uploadTexture`: see decodeBitmap. */
export class BitmapDecoder {
  /** The check's answer once it is known, from this visit or an earlier one. */
  private known: BitmapVerdict | null = null;
  private checking: Promise<BitmapVerdict> | null = null;
  /** Undefined until the first decode asks; null once there is no worker to use. */
  private worker: DecodeWorker | null | undefined;
  private readonly jobs = new Map<number, { resolve: (b: ImageBitmap) => void; reject: (e: unknown) => void }>();
  private lastJob = 0;

  constructor(private readonly env: DecodeEnv) {}

  /**
   * The check's answer if it is already known. Remembered across visits: the
   * check makes a second WebGL context and reads it back, a quarter of a
   * second of a slow machine's main thread on every boot, to learn how this
   * browser rounds — which only a new version of it could change, and a new
   * version has a new user agent and so a new key.
   */
  private remembered(): BitmapVerdict | null {
    if (this.known) return this.known;
    try {
      const stored = this.env.storage()?.getItem(verdictKey(this.env.userAgent));
      if (stored != null) this.known = VERDICTS[stored] ?? null;
    } catch {
      // Storage that cannot be read: the check runs, as it always did.
    }
    return this.known;
  }

  /** Whether ImageBitmaps upload to the same texels as <img>s here: asked once. */
  verdict(): Promise<BitmapVerdict> {
    this.checking ??= (async () => {
      const remembered = this.remembered();
      if (remembered) return remembered;
      const found = await this.env.check().catch(() => null);
      if (found) {
        try {
          this.env.storage()?.setItem(verdictKey(this.env.userAgent), !found.bitmaps ? "0" : found.resize ? "2" : "1");
        } catch {
          // Full or forbidden: asked again next visit.
        }
      }
      // A check that could not be made counts as a no for this visit only.
      return (this.known = found ?? NO_BITMAPS);
    })();
    return this.checking;
  }

  /** The worker, started on first use and kept: every level opened has art to decode. */
  private decodeWorker(): DecodeWorker | null {
    if (this.worker !== undefined) return this.worker;
    let worker: DecodeWorker | null = null;
    try {
      worker = this.env.startWorker();
    } catch {
      worker = null;
    }
    if (worker) {
      worker.onmessage = (e) => {
        const reply = e.data;
        const job = this.jobs.get(reply.id);
        if (!job) {
          // Given up on (the worker reported an error) and decoded here
          // since: nobody is waiting for this one, so it is let go.
          if ("bitmap" in reply) reply.bitmap.close();
          return;
        }
        this.jobs.delete(reply.id);
        if ("bitmap" in reply) job.resolve(reply.bitmap);
        else job.reject(new Error(reply.error));
      };
      // A worker whose script would not load or run: everything it was asked
      // for, and everything after, is decoded on this thread instead.
      const lost = (): void => {
        if (this.worker === worker) this.worker = null;
        const waiting = [...this.jobs.values()];
        this.jobs.clear();
        for (const job of waiting) job.reject(new Error("the decode worker stopped"));
      };
      worker.onerror = lost;
      worker.onmessageerror = lost;
    }
    this.worker = worker;
    return worker;
  }

  /** One picture as a bitmap: from the worker, and on this thread when that fails for any reason. */
  private async bitmap(url: string, scale: number): Promise<ImageBitmap> {
    const worker = this.decodeWorker();
    if (worker) {
      try {
        return await new Promise<ImageBitmap>((resolve, reject) => {
          const id = ++this.lastJob;
          this.jobs.set(id, { resolve, reject });
          try {
            worker.postMessage({ id, url: this.env.absolute(url), options: BITMAP_OPTIONS, scale });
          } catch (e) {
            this.jobs.delete(id);
            reject(e);
          }
        });
      } catch {
        // This thread tries; if the picture really is missing it says so.
      }
    }
    return this.env.fetchBitmap(url, BITMAP_OPTIONS, scale);
  }

  /**
   * Fetches and decodes the picture at `url` at `scale`, as a bitmap where
   * that gives the same texels as an <img> and as an <img> otherwise.
   * Rejects with "<what> could not be loaded".
   */
  async decode(url: string, what: string, scale = 1): Promise<TexImageSource> {
    const start = (at: number): Promise<ImageBitmap> => {
      const job = this.bitmap(url, at);
      job.catch(ignore);
      return job;
    };
    // On a first visit the check and the decode overlap, and only the first
    // decode waits on the check. After that the answer is known at once, and
    // a browser that gets <img>s never starts a decode it would throw away.
    const remembered = this.remembered();
    let job = remembered ? null : start(scale);
    const verdict = remembered ?? (await this.verdict());
    if (!verdict.bitmaps) {
      job?.then(closeBitmap, ignore);
      const image = await this.env.loadImage(url, what);
      return scale < 1 ? this.env.shrink(image, scale) : image;
    }
    // Made smaller by the decode itself where that was checked, and by hand
    // from the whole picture where it was not.
    const direct = scale >= 1 || verdict.resize;
    if (!direct && job) {
      job.then(closeBitmap, ignore);
      job = null;
    }
    job ??= start(direct ? scale : 1);
    let bitmap: ImageBitmap;
    try {
      bitmap = await job;
    } catch {
      throw new Error(`${what} could not be loaded`);
    }
    return direct ? bitmap : this.env.shrink(bitmap, scale);
  }
}

let shared: BitmapDecoder | null = null;

/** The page's one decoder: one worker, and one answer from the check. */
function decoder(): BitmapDecoder {
  shared ??= new BitmapDecoder({
    check: checkBitmaps,
    storage: () => (typeof localStorage === "undefined" ? null : localStorage),
    userAgent: typeof navigator === "undefined" ? "" : navigator.userAgent,
    // A module of the page's own, at a URL of its own: a host's content policy
    // may refuse a worker made from a blob of text.
    startWorker: () =>
      typeof Worker === "function"
        ? (new Worker(new URL("./decodeWorker.ts", import.meta.url), { type: "module" }) as unknown as DecodeWorker)
        : null,
    fetchBitmap,
    loadImage,
    shrink,
    absolute: (url) => new URL(url, document.baseURI).href,
  });
  return shared;
}

/**
 * Fetches and decodes an image under assets/ for `uploadTexture`, as an
 * ImageBitmap decoded off the main thread where that gives the same texels,
 * and as an <img> otherwise. Not cached: upload it, then `releaseSource` it.
 * Rejects with "<path> could not be loaded", which the boot screen looks for.
 *
 * `scale` under 1 gives the picture that much smaller each way. Whoever draws
 * it must take its size from the asset's JSON, as everything does, and never
 * from the picture: the JSON still gives the size it has on disk.
 */
export function decodeBitmap(path: string, scale = 1): Promise<TexImageSource> {
  return decoder().decode(assetUrl(path), path, scale);
}

// Art that ships at one size.
//
// The gameplay sheets are exported three times over (uhd, hd, sd) and the
// texture setting picks an export. The interface page, the fonts, the icon
// pages, the backgrounds and the grounds exist at uhd only — 200 MiB of
// texture in a level that the setting never reached. They are brought down to
// the tier in use here instead, as they are decoded: 1 at uhd, a half at hd,
// a quarter at sd.
//
// Not all of it is uhd, though. The menu's backdrop and a level's own text
// face are drawn at 2 px to a unit, which is what hd is: halved again they
// would be the one soft thing in an hd picture. So a picture comes down only
// as far as the tier's own density, never below it.

let looseScale = 1;

/** The pixels to a unit of uhd art, which the tier scales are fractions of. */
const UHD_PX_PER_UNIT = 4;

/**
 * The scale art drawn at `pxPerUnit` is decoded at when uhd art is decoded at
 * `tierScale`: the same density as the tier's, or its own where that is less.
 */
export function looseScaleFor(tierScale: number, pxPerUnit: number = UHD_PX_PER_UNIT): number {
  if (!(tierScale > 0 && tierScale < 1)) return 1;
  if (!(pxPerUnit > 0)) return tierScale;
  return Math.min(1, (tierScale * UHD_PX_PER_UNIT) / pxPerUnit);
}

/**
 * Sets the scale `decodeLoose` decodes at: 1, 0.5 or 0.25, to match the sheets
 * in use. Chosen once, at boot, before anything is decoded; a picture already
 * uploaded keeps the size it was decoded at.
 */
export function setLooseScale(scale: number): void {
  looseScale = scale > 0 && scale < 1 ? scale : 1;
}

/**
 * `decodeBitmap` for art that ships at one size: decoded at the scale of the
 * tier in use. `pxPerUnit` is the density the art is drawn at where that is
 * not uhd's 4 (looseScaleFor).
 */
export function decodeLoose(path: string, pxPerUnit?: number): Promise<TexImageSource> {
  return decodeBitmap(path, looseScaleFor(looseScale, pxPerUnit));
}

/** Frees a decoded image once it is uploaded: closes an ImageBitmap, empties a canvas, leaves an <img>. */
export function releaseSource(src: TexImageSource): void {
  if (typeof ImageBitmap !== "undefined" && src instanceof ImageBitmap) src.close();
  else if (typeof HTMLCanvasElement !== "undefined" && src instanceof HTMLCanvasElement) src.width = src.height = 0;
}
