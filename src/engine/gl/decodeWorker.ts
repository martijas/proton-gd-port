// Fetching and decoding a texture, and the worker that does it.
//
// This file is two things. Imported, it is the decode itself: fetch, then
// createImageBitmap, with the picture made smaller on the way when a scale is
// asked for. Started as a worker (texture.ts does, with this file's own URL)
// it also answers decode jobs, so neither the fetch nor the decode waits for
// a turn of the main thread while that is busy building a level or uploading.
// The main thread runs the same function itself where there is no worker, so
// both ways give the same bitmap.
//
// Nothing here may import the rest of the game: whatever this file imports is
// bundled into the worker as well.

/** What the main thread posts: decode `url` (absolute: a worker's own base is its script) at `scale`. */
export interface DecodeJob {
  id: number;
  url: string;
  options: ImageBitmapOptions;
  scale: number;
}

/** What comes back: the bitmap, transferred, or why there is none. */
export type DecodeReply = { id: number; bitmap: ImageBitmap } | { id: number; error: string };

/** The eight bytes every PNG starts with. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG's header is its first chunk: the size is at a fixed place, bytes 16 to 24. */
export const PNG_HEAD_BYTES = 24;

/**
 * A PNG's width and height from its first 24 bytes, big-endian as the format
 * writes them, or null when the bytes are not a PNG's.
 */
export function pngSize(head: ArrayBuffer): { w: number; h: number } | null {
  if (head.byteLength < PNG_HEAD_BYTES) return null;
  const view = new DataView(head);
  for (let i = 0; i < PNG_SIGNATURE.length; i++) if (view.getUint8(i) !== PNG_SIGNATURE[i]) return null;
  const w = view.getUint32(16);
  const h = view.getUint32(20);
  return w > 0 && h > 0 ? { w, h } : null;
}

/** A side of `px` pixels at `scale`: rounded, and never nothing. */
export function scaledSide(px: number, scale: number): number {
  return Math.max(1, Math.round(px * scale));
}

/**
 * The options that decode a `w` by `h` picture at `scale`. "medium" because at
 * a half and at a quarter it is a plain average of each 2 by 2 (4 by 4) block
 * of texels: nothing reaches past the block, so a sheet's 2 px gutters still
 * keep its sprites apart at a half, and a tile that repeats still meets itself
 * at the seam. A sharper filter reaches across both.
 */
export function resizeOptions(options: ImageBitmapOptions, w: number, h: number, scale: number): ImageBitmapOptions {
  return { ...options, resizeWidth: scaledSide(w, scale), resizeHeight: scaledSide(h, scale), resizeQuality: "medium" };
}

type MakeBitmap = (blob: Blob, options: ImageBitmapOptions) => Promise<ImageBitmap>;

/**
 * Decodes an image file. At a scale under 1 the size comes from the file's
 * own header, so the decode can be told the size to come out at: the browser
 * hands back the small picture and the full-size one is never the page's to
 * hold. A file that is not a PNG is decoded as it is.
 */
export async function decodeBlob(
  blob: Blob,
  options: ImageBitmapOptions,
  scale: number,
  make: MakeBitmap = (b, o) => createImageBitmap(b, o),
): Promise<ImageBitmap> {
  if (scale < 1) {
    const size = pngSize(await blob.slice(0, PNG_HEAD_BYTES).arrayBuffer());
    if (size) return make(blob, resizeOptions(options, size.w, size.h, scale));
  }
  return make(blob, options);
}

/** Fetches `url` and decodes it (decodeBlob). Rejects when either fails. */
export async function fetchBitmap(
  url: string,
  options: ImageBitmapOptions,
  scale: number,
  get: (url: string) => Promise<Response> = (u) => fetch(u),
  make?: MakeBitmap,
): Promise<ImageBitmap> {
  const res = await get(url);
  if (!res.ok) throw new Error(`status ${res.status}`);
  return decodeBlob(await res.blob(), options, scale, make);
}

/** The part of a worker's global scope this file uses. */
interface WorkerScope {
  WorkerGlobalScope?: new () => object;
  onmessage: ((e: MessageEvent<DecodeJob>) => void) | null;
  postMessage(message: DecodeReply, transfer?: Transferable[]): void;
}

// Only as a worker: the main thread imports this file too, and there `self`
// is the window, whose messages are not decode jobs.
const scope = globalThis as unknown as WorkerScope;
if (typeof scope.WorkerGlobalScope === "function" && scope instanceof scope.WorkerGlobalScope) {
  scope.onmessage = (e) => {
    const { id, url, options, scale } = e.data;
    // Jobs overlap: each is its own fetch and its own decode.
    fetchBitmap(url, options, scale).then(
      (bitmap) => scope.postMessage({ id, bitmap }, [bitmap]),
      (err: unknown) => scope.postMessage({ id, error: String(err) }),
    );
  };
}
