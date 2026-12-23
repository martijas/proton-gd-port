// Texture decoding: the decode a worker and the main thread share
// (decodeWorker.ts), the half-size path for art that ships at one size, the
// worker's fallbacks, and the bitmap check's remembered answer (texture.ts).
// A browser is stood in for by a DecodeEnv; the shipped-art checks need the
// asset build.

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, openSync, readSync, closeSync, readFileSync } from "node:fs";
import {
  PNG_HEAD_BYTES,
  decodeBlob,
  fetchBitmap,
  pngSize,
  resizeOptions,
  scaledSide,
  type DecodeJob,
  type DecodeReply,
} from "../src/engine/gl/decodeWorker";
import {
  BitmapDecoder,
  averagesPremultiplied,
  looseScaleFor,
  shrinkSteps,
  verdictKey,
  type BitmapVerdict,
  type DecodeEnv,
  type DecodeWorker,
} from "../src/engine/gl/texture";
import type { IconFile } from "../src/assets/iconTypes";
import type { SceneryFile, SceneryImage } from "../src/assets/miscTypes";
import { builtPath } from "./helpers";

const OPTIONS: ImageBitmapOptions = { premultiplyAlpha: "premultiply", colorSpaceConversion: "none", imageOrientation: "none" };

/** The first 24 bytes of a `w` by `h` PNG. */
function pngHead(w: number, h: number): ArrayBuffer {
  const head = new ArrayBuffer(PNG_HEAD_BYTES);
  const view = new DataView(head);
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].forEach((b, i) => view.setUint8(i, b));
  view.setUint32(8, 13);
  [0x49, 0x48, 0x44, 0x52].forEach((b, i) => view.setUint8(12 + i, b));
  view.setUint32(16, w);
  view.setUint32(20, h);
  return head;
}

/** A stand-in bitmap that remembers what it was made from. */
interface FakeBitmap {
  options: ImageBitmapOptions;
  closed: boolean;
  close(): void;
}

function fakeBitmap(options: ImageBitmapOptions): ImageBitmap {
  const bitmap: FakeBitmap = {
    options,
    closed: false,
    close() {
      this.closed = true;
    },
  };
  return bitmap as unknown as ImageBitmap;
}

const made = (bitmap: unknown): FakeBitmap => bitmap as FakeBitmap;
const make = (_blob: Blob, options: ImageBitmapOptions): Promise<ImageBitmap> => Promise.resolve(fakeBitmap(options));

test("a PNG's size is read from its header, and nothing else is taken for one", () => {
  assert.deepEqual(pngSize(pngHead(4096, 2048)), { w: 4096, h: 2048 });
  assert.equal(pngSize(pngHead(4096, 2048).slice(0, 23)), null, "too short to hold a size");
  assert.equal(pngSize(pngHead(0, 2048)), null, "no width");
  const jpeg = pngHead(4096, 2048);
  new DataView(jpeg).setUint8(0, 0xff);
  assert.equal(pngSize(jpeg), null, "not a PNG's first bytes");
});

test("a scaled side is rounded and never nothing", () => {
  assert.equal(scaledSide(4096, 0.5), 2048);
  assert.equal(scaledSide(442, 0.25), 111);
  assert.equal(scaledSide(1, 0.25), 1);
  assert.deepEqual(resizeOptions(OPTIONS, 4096, 2048, 0.5), { ...OPTIONS, resizeWidth: 2048, resizeHeight: 1024, resizeQuality: "medium" });
});

test("at full size a picture is decoded with exactly the options it always was", async () => {
  const blob = new Blob([pngHead(4096, 4096)]);
  const bitmap = await decodeBlob(blob, OPTIONS, 1, make);
  assert.equal(made(bitmap).options, OPTIONS, "the same options object: no resize keys at all");
});

test("under full size the decode is told the size to come out at, from the file's own header", async () => {
  const blob = new Blob([pngHead(4096, 1024), new Uint8Array(64)]);
  assert.deepEqual(made(await decodeBlob(blob, OPTIONS, 0.5, make)).options, {
    ...OPTIONS,
    resizeWidth: 2048,
    resizeHeight: 512,
    resizeQuality: "medium",
  });
  assert.deepEqual(made(await decodeBlob(blob, OPTIONS, 0.25, make)).options, {
    ...OPTIONS,
    resizeWidth: 1024,
    resizeHeight: 256,
    resizeQuality: "medium",
  });
  const other = new Blob([new Uint8Array(64)]);
  assert.equal(made(await decodeBlob(other, OPTIONS, 0.5, make)).options, OPTIONS, "a file that is not a PNG is decoded as it is");
});

test("a fetch that does not come back ok is a failed decode", async () => {
  const get = (status: number) => (): Promise<Response> => Promise.resolve(new Response(pngHead(8, 8), { status }));
  assert.deepEqual(made(await fetchBitmap("a.png", OPTIONS, 0.5, get(200), make)).options.resizeWidth, 4);
  await assert.rejects(fetchBitmap("a.png", OPTIONS, 1, get(404), make), /status 404/);
});

test("the resize check passes a premultiplied average and fails a straight one", () => {
  // The probe's four texels as straight colour and alpha (texture.ts PROBE_PNG).
  const straight = [
    [255, 1, 77, 1],
    [13, 200, 99, 127],
    [250, 251, 3, 128],
    [77, 154, 231, 254],
  ];
  const premultiplied = straight.flatMap(([r, g, b, a]) => [...[r, g, b].map((c) => Math.round((c * a) / 255)), a]);
  const mean = (values: number[][], c: number): number => values.reduce((sum, v) => sum + v[c], 0) / values.length;
  const texels = straight.map((_, i) => premultiplied.slice(i * 4, i * 4 + 4));
  const right = [0, 1, 2, 3].map((c) => Math.round(mean(texels, c)));
  assert.ok(averagesPremultiplied(premultiplied, right));
  // Averaging colour and alpha apart, then premultiplying: the halo.
  const alpha = mean(straight, 3);
  const wrong = [...[0, 1, 2].map((c) => Math.round((mean(straight, c) * alpha) / 255)), Math.round(alpha)];
  assert.ok(!averagesPremultiplied(premultiplied, wrong));
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(wrong[c] - right[c]) >= 19, "far outside rounding in every colour channel");
  // One texel of the four, which is what "pixelated" would hand back.
  assert.ok(!averagesPremultiplied(premultiplied, texels[3]));
  assert.ok(!averagesPremultiplied(premultiplied, []));
});

/** A worker that keeps its jobs for the test to answer. */
class FakeWorker implements DecodeWorker {
  onmessage: ((e: { data: DecodeReply }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onmessageerror: ((e: unknown) => void) | null = null;
  readonly jobs: DecodeJob[] = [];
  /** Answers every job as it arrives when set. */
  auto: ((job: DecodeJob) => DecodeReply) | null = (job) => ({ id: job.id, bitmap: fakeBitmap({ ...job.options, resizeWidth: job.scale }) });

  postMessage(job: DecodeJob): void {
    this.jobs.push(job);
    const auto = this.auto;
    if (auto) queueMicrotask(() => this.onmessage?.({ data: auto(job) }));
  }
}

interface Rig {
  env: DecodeEnv;
  decoder: BitmapDecoder;
  worker: FakeWorker;
  stored: Map<string, string>;
  checks: number;
  workersStarted: number;
  mainDecodes: { url: string; scale: number }[];
  images: string[];
  shrunk: { source: unknown; scale: number }[];
}

const UA = "TestBrowser/1";

function rig(over: Partial<DecodeEnv> & { verdict?: BitmapVerdict | null; remembered?: string } = {}): Rig {
  const worker = new FakeWorker();
  const stored = new Map<string, string>();
  if (over.remembered !== undefined) stored.set(verdictKey(UA), over.remembered);
  const out: Rig = { worker, stored, checks: 0, workersStarted: 0, mainDecodes: [], images: [], shrunk: [] } as unknown as Rig;
  const verdict = over.verdict === undefined ? { bitmaps: true, resize: true } : over.verdict;
  out.env = {
    check: () => {
      out.checks++;
      return Promise.resolve(verdict);
    },
    storage: () => ({ getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => void stored.set(k, v) }),
    userAgent: UA,
    startWorker: () => {
      out.workersStarted++;
      return worker;
    },
    fetchBitmap: (url, options, scale) => {
      out.mainDecodes.push({ url, scale });
      return Promise.resolve(fakeBitmap(options));
    },
    loadImage: (url) => {
      out.images.push(url);
      return Promise.resolve({ img: url } as unknown as HTMLImageElement);
    },
    shrink: (source, scale) => {
      out.shrunk.push({ source, scale });
      return { shrunk: scale } as unknown as TexImageSource;
    },
    absolute: (url) => `https://host.example/game/${url}`,
    ...over,
  };
  out.decoder = new BitmapDecoder(out.env);
  return out;
}

test("a remembered answer is used without running the check, and the worker does the decode", async () => {
  const r = rig({ remembered: "2" });
  const bitmap = await r.decoder.decode("assets/ui/ui-0.png", "ui/ui-0.png", 0.5);
  assert.equal(r.checks, 0, "no second context, no read-back");
  assert.deepEqual(r.worker.jobs, [{ id: 1, url: "https://host.example/game/assets/ui/ui-0.png", options: OPTIONS, scale: 0.5 }]);
  assert.equal(made(bitmap).options.resizeWidth, 0.5, "the worker's own bitmap is what comes back");
  assert.deepEqual(r.mainDecodes, [], "nothing decoded on this thread");
  assert.deepEqual(await r.decoder.verdict(), { bitmaps: true, resize: true });
  assert.equal(r.checks, 0);
});

test("the check runs once on a first visit and its answer is kept under the browser build", async () => {
  const r = rig({ verdict: { bitmaps: true, resize: true } });
  await Promise.all([r.decoder.decode("a.png", "a.png"), r.decoder.decode("b.png", "b.png"), r.decoder.decode("c.png", "c.png")]);
  assert.equal(r.checks, 1);
  assert.equal(r.worker.jobs.length, 3, "each decode started while the check was still running");
  assert.equal(r.stored.get(verdictKey(UA)), "2");
  assert.ok(verdictKey(UA).includes(UA));
  assert.notEqual(verdictKey("TestBrowser/2"), verdictKey(UA), "a new build asks again");
  // The next visit reads it back.
  const next = new BitmapDecoder(r.env);
  await next.decode("a.png", "a.png");
  assert.equal(r.checks, 1);
});

test("each answer is remembered as itself", async () => {
  for (const [verdict, text] of [
    [{ bitmaps: false, resize: false }, "0"],
    [{ bitmaps: true, resize: false }, "1"],
    [{ bitmaps: true, resize: true }, "2"],
  ] as const) {
    const r = rig({ verdict });
    assert.deepEqual(await r.decoder.verdict(), verdict);
    assert.equal(r.stored.get(verdictKey(UA)), text);
    assert.deepEqual(await new BitmapDecoder(r.env).verdict(), verdict, `"${text}" reads back`);
  }
});

test("a check that could not be made is a no for this visit and is not remembered", async () => {
  const r = rig({ verdict: null });
  const image = await r.decoder.decode("assets/a.png", "a.png");
  assert.deepEqual(image, { img: "assets/a.png" });
  assert.equal(r.stored.size, 0);
  const thrown = rig({ check: () => Promise.reject(new Error("no context")) });
  assert.deepEqual(await thrown.decoder.verdict(), { bitmaps: false, resize: false });
  assert.equal(thrown.stored.size, 0);
});

test("storage that throws, holds nonsense or is missing leaves the check running as before", async () => {
  const broken = rig({
    storage: () => ({
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
    }),
  });
  assert.ok(await broken.decoder.decode("a.png", "a.png"));
  assert.equal(broken.checks, 1);
  const nonsense = rig({ remembered: "yes" });
  await nonsense.decoder.decode("a.png", "a.png");
  assert.equal(nonsense.checks, 1);
  assert.equal(nonsense.stored.get(verdictKey(UA)), "2", "and the nonsense is replaced");
  const none = rig({ storage: () => null });
  await none.decoder.decode("a.png", "a.png");
  assert.equal(none.checks, 1);
});

test("a browser whose bitmaps differ gets <img>s, with no decode thrown away once that is known", async () => {
  const r = rig({ remembered: "0" });
  assert.deepEqual(await r.decoder.decode("assets/a.png", "a.png"), { img: "assets/a.png" });
  assert.equal(r.workersStarted, 0);
  assert.deepEqual(r.mainDecodes, []);
  // Under full size the <img> is drawn smaller by hand.
  assert.deepEqual(await r.decoder.decode("assets/b.png", "b.png", 0.5), { shrunk: 0.5 });
  assert.deepEqual(r.shrunk, [{ source: { img: "assets/b.png" }, scale: 0.5 }]);
});

test("on a first visit a decode already started is closed when the answer is <img>s", async () => {
  const r = rig({ verdict: { bitmaps: false, resize: false } });
  let early: ImageBitmap | null = null;
  r.worker.auto = (job) => ({ id: job.id, bitmap: (early = fakeBitmap(job.options)) });
  assert.deepEqual(await r.decoder.decode("assets/a.png", "a.png"), { img: "assets/a.png" });
  await new Promise((done) => setTimeout(done, 0));
  assert.ok(early && made(early).closed);
});

test("where the decode cannot be trusted to make a picture smaller, the whole picture is drawn smaller by hand", async () => {
  const r = rig({ remembered: "1" });
  assert.deepEqual(await r.decoder.decode("assets/a.png", "a.png", 0.5), { shrunk: 0.5 });
  assert.deepEqual(r.worker.jobs.map((j) => j.scale), [1], "decoded whole");
  // At full size nothing changes.
  assert.equal(made(await r.decoder.decode("assets/a.png", "a.png")).options.resizeWidth, 1);
  assert.equal(r.shrunk.length, 1);
  // Learned on a first visit, after a half-size decode had already started: that one is closed.
  const first = rig({ verdict: { bitmaps: true, resize: false } });
  const bitmaps: ImageBitmap[] = [];
  first.worker.auto = (job) => {
    const bitmap = fakeBitmap(job.options);
    bitmaps.push(bitmap);
    return { id: job.id, bitmap };
  };
  assert.deepEqual(await first.decoder.decode("assets/a.png", "a.png", 0.5), { shrunk: 0.5 });
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(first.worker.jobs.map((j) => j.scale), [0.5, 1]);
  assert.ok(made(bitmaps[0]).closed, "the half-size one");
  assert.equal(first.shrunk[0].source, bitmaps[1], "the whole one is what was drawn smaller");
});

test("a job the worker fails is decoded on this thread, and only a picture that fails there too is an error", async () => {
  const r = rig({ remembered: "2" });
  r.worker.auto = (job) => ({ id: job.id, error: "TypeError: Failed to fetch" });
  assert.ok(await r.decoder.decode("assets/a.png", "a.png", 0.5));
  assert.deepEqual(r.mainDecodes, [{ url: "assets/a.png", scale: 0.5 }]);
  const missing = rig({ remembered: "2", fetchBitmap: () => Promise.reject(new Error("status 404")) });
  missing.worker.auto = (job) => ({ id: job.id, error: "Error: status 404" });
  await assert.rejects(missing.decoder.decode("assets/atlas/x.png", "atlas/x.png"), /^Error: atlas\/x\.png could not be loaded$/);
});

test("with no worker to start, every decode is on this thread", async () => {
  for (const startWorker of [
    (): DecodeWorker | null => null,
    (): DecodeWorker | null => {
      throw new Error("refused");
    },
  ]) {
    let started = 0;
    const r = rig({
      remembered: "2",
      startWorker: () => {
        started++;
        return startWorker();
      },
    });
    await r.decoder.decode("assets/a.png", "a.png");
    await r.decoder.decode("assets/b.png", "b.png", 0.5);
    assert.equal(started, 1, "asked for once");
    assert.deepEqual(r.mainDecodes, [
      { url: "assets/a.png", scale: 1 },
      { url: "assets/b.png", scale: 0.5 },
    ]);
  }
});

test("a worker that stops hands back what it was asked for and is not asked again", async () => {
  for (const event of ["onerror", "onmessageerror"] as const) {
    const r = rig({ remembered: "2" });
    r.worker.auto = null;
    const waiting = [r.decoder.decode("assets/a.png", "a.png"), r.decoder.decode("assets/b.png", "b.png")];
    await new Promise((done) => setTimeout(done, 0));
    assert.equal(r.worker.jobs.length, 2);
    r.worker[event]?.(new Error("script would not load"));
    await Promise.all(waiting);
    assert.deepEqual(r.mainDecodes.map((d) => d.url), ["assets/a.png", "assets/b.png"]);
    await r.decoder.decode("assets/c.png", "c.png");
    assert.equal(r.worker.jobs.length, 2, "no third job");
    assert.equal(r.mainDecodes.length, 3);
  }
});

test("a bitmap that comes back from a worker already given up on is closed", async () => {
  const r = rig({ remembered: "2" });
  r.worker.auto = null;
  const waiting = r.decoder.decode("assets/a.png", "a.png");
  await new Promise((done) => setTimeout(done, 0));
  r.worker.onerror?.(new Error("one job threw"));
  await waiting;
  const late = fakeBitmap(OPTIONS);
  r.worker.onmessage?.({ data: { id: r.worker.jobs[0].id, bitmap: late } });
  assert.ok(made(late).closed, "nobody was waiting for it");
});

test("a picture made smaller by hand is never more than halved in one go", () => {
  assert.deepEqual(shrinkSteps(0.5), [0.5]);
  assert.deepEqual(shrinkSteps(0.25), [0.5, 0.25]);
  assert.deepEqual(shrinkSteps(0.125), [0.5, 0.25, 0.125]);
  assert.deepEqual(shrinkSteps(0.75), [0.75]);
  for (const full of [1, 2, 0, -1, Number.NaN]) assert.deepEqual(shrinkSteps(full), [], `${full} is not smaller`);
});

test("art drawn at less than uhd's density comes down only as far as the tier's", () => {
  // uhd art: the tier's scale as it is.
  assert.equal(looseScaleFor(0.5), 0.5);
  assert.equal(looseScaleFor(0.25, 4), 0.25);
  // 2 px a unit is what hd is: whole at hd, a half at sd.
  assert.equal(looseScaleFor(0.5, 2), 1);
  assert.equal(looseScaleFor(0.25, 2), 0.5);
  // 1 px a unit is what sd is.
  assert.equal(looseScaleFor(0.25, 1), 1);
  // At uhd nothing is made smaller, whatever it is drawn at.
  for (const px of [1, 2, 4, 8, undefined]) assert.equal(looseScaleFor(1, px), 1);
  // A density that cannot be read is taken for uhd's.
  for (const px of [0, -2, Number.NaN]) assert.equal(looseScaleFor(0.5, px), 0.5);
});

test("a posting that throws is decoded on this thread", async () => {
  const r = rig({ remembered: "2" });
  r.worker.postMessage = () => {
    throw new Error("could not be cloned");
  };
  await r.decoder.decode("assets/a.png", "a.png");
  assert.deepEqual(r.mainDecodes, [{ url: "assets/a.png", scale: 1 }]);
});

// The shipped art. A picture decoded smaller is still placed by the sizes in
// its JSON, as fractions of the page, so those have to be the file's own; and
// a half only stays a plain 2×2 average, gutter for gutter and seam for seam,
// when both sides are even.

const ASSETS = builtPath("assets");
const built = existsSync(`${ASSETS}/ui.json`) && existsSync(`${ASSETS}/ui/ui-0.png`);

function fileSize(image: string): { w: number; h: number } | null {
  const fd = openSync(`${ASSETS}/${image}`, "r");
  try {
    const head = new Uint8Array(PNG_HEAD_BYTES);
    readSync(fd, head, 0, PNG_HEAD_BYTES, 0);
    return pngSize(head.buffer);
  } finally {
    closeSync(fd);
  }
}

const json = <T>(path: string): T => JSON.parse(readFileSync(`${ASSETS}/${path}`, "utf8")) as T;

test("every picture that ships at one size is the size its JSON says, with even sides", { skip: !built }, () => {
  const loose: { image: string; w: number; h: number }[] = [];
  const ui = json<{ page: string; pageWidth: number; pageHeight: number; menu?: Record<string, { image: string; w: number; h: number }> }>("ui.json");
  loose.push({ image: ui.page, w: ui.pageWidth, h: ui.pageHeight });
  for (const tile of Object.values(ui.menu ?? {})) loose.push(tile);
  const fonts = json<{ fonts: Record<string, { image: string; scaleW: number; scaleH: number }> }>("fonts/fonts.json");
  for (const font of Object.values(fonts.fonts)) loose.push({ image: font.image, w: font.scaleW, h: font.scaleH });
  for (const page of json<IconFile>("icons/icons.json").pages) loose.push(page);
  const scenery = json<SceneryFile>("scenery.json");
  const layered = (set: Record<string, { base: SceneryImage; detail?: SceneryImage }>): SceneryImage[] =>
    Object.values(set).flatMap((entry) => (entry.detail ? [entry.base, entry.detail] : [entry.base]));
  loose.push(...Object.values(scenery.backgrounds), ...layered(scenery.grounds), ...layered(scenery.foregrounds));

  assert.ok(loose.length > 100, `only ${loose.length} pictures found`);
  for (const { image, w, h } of loose) {
    assert.deepEqual(fileSize(image), { w, h }, `${image} is not the size its JSON gives`);
    assert.ok(w % 2 === 0 && h % 2 === 0, `${image} has an odd side (${w}x${h}), so a half would not be a 2x2 average`);
    // Anything that repeats sideways also has to meet itself at a quarter.
    assert.equal(w % 4, 0, `${image} is ${w} wide, which a quarter does not divide`);
  }
});
