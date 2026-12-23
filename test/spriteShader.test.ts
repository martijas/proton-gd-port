// The sprite batch's draw calls, against a WebGL2 context that only keeps
// score: which program, sampler unit, blend and instances each draw call was
// made with. The pictures themselves need a GPU; what is checked here is
// that every instance is still drawn once, in order, sampling its own sheet
// under its own blend, and that no state is sent twice.

import { test } from "node:test";
import assert from "node:assert/strict";

import { BLEND, FLAG_GREY, FLAG_TURNED, INSTANCE_BYTES, INSTANCE_FLOATS, MAX_SHEETS, SHAPE, SpriteBatch } from "../src/engine/gl/spriteBatch";

const GL = {
  VERTEX_SHADER: 0x8b31,
  FRAGMENT_SHADER: 0x8b30,
  COMPILE_STATUS: 0x8b81,
  LINK_STATUS: 0x8b82,
  ARRAY_BUFFER: 0x8892,
  STREAM_DRAW: 0x88e0,
  FLOAT: 0x1406,
  UNSIGNED_BYTE: 0x1401,
  TRIANGLE_STRIP: 5,
  TEXTURE0: 0x84c0,
  TEXTURE_2D: 0x0de1,
  BLEND: 0x0be2,
  ZERO: 0,
  ONE: 1,
  SRC_ALPHA: 0x0302,
  ONE_MINUS_SRC_ALPHA: 0x0303,
  ONE_MINUS_SRC_COLOR: 0x0301,
  DST_COLOR: 0x0306,
  ONE_MINUS_DST_COLOR: 0x0307,
} as const;
const COMPLETION_STATUS_KHR = 0x91b1;

interface FakeProgram {
  id: number;
  vertex: string;
  fragment: string;
  uniforms: Map<string, number[]>;
}

/** One instance as a draw call left it on the screen. */
interface Drawn {
  bytes: Uint8Array;
  program: FakeProgram;
  /** The unit the program's sampler read. */
  unit: number;
  blend: [number, number];
  blending: boolean;
  /** uAddAlpha: 1 for the band's alpha pass. */
  addAlpha: number;
  alphaOnly: boolean;
  camera: number[];
  turn: number[];
  mirror: number[];
}

interface Options {
  /** Offer KHR_parallel_shader_compile, with programs unfinished until `finishBuilds`. */
  parallel?: boolean;
  /** Fail the link of any program whose fragment shader has no uAddAlpha: the opaque one. */
  failOpaque?: boolean;
}

/** A context that records, and a batch on it. */
function setup(options: Options = {}) {
  const calls: string[] = [];
  const drawn: Drawn[] = [];
  const draws: Drawn[][] = [];
  const programs: FakeProgram[] = [];
  const sources = new Map<object, string>();
  let building = options.parallel === true;
  let currentProgram: FakeProgram | null = null;
  let buffer = new Uint8Array(0);
  let blend: [number, number] = [GL.ONE, GL.ONE_MINUS_SRC_ALPHA];
  let blending = true;
  let alphaOnly = false;
  let vaoBound = false;

  const uniform = (name: string) =>
    function (at: { program: FakeProgram; name: string } | null, ...values: number[]) {
      calls.push(name);
      if (!at) return;
      assert.equal(at.program, currentProgram, `${name}(${at.name}) with another program current`);
      at.program.uniforms.set(at.name, values);
    };

  const own: Record<string, unknown> = {
    ...GL,
    getExtension: (name: string) => (options.parallel && name === "KHR_parallel_shader_compile" ? { COMPLETION_STATUS_KHR } : null),
    createShader: () => ({}),
    shaderSource: (shader: object, source: string) => void sources.set(shader, source),
    createProgram: () => {
      const program: FakeProgram = { id: programs.length, vertex: "", fragment: "", uniforms: new Map() };
      programs.push(program);
      return program;
    },
    attachShader: (program: FakeProgram, shader: object) => {
      const source = sources.get(shader) ?? "";
      if (source.includes("gl_Position")) program.vertex = source;
      else program.fragment = source;
    },
    getShaderParameter: () => true,
    getProgramParameter: (program: FakeProgram, what: number) => {
      if (what === COMPLETION_STATUS_KHR) return !building;
      return !(options.failOpaque && !program.fragment.includes("uAddAlpha"));
    },
    getProgramInfoLog: () => "no",
    getShaderInfoLog: () => "",
    useProgram: (program: FakeProgram) => {
      calls.push("useProgram");
      currentProgram = program;
    },
    getUniformLocation: (program: FakeProgram, name: string) =>
      new RegExp(`uniform \\w+ ${name};`).test(program.vertex + program.fragment) ? { program, name } : null,
    uniform1i: uniform("uniform1i"),
    uniform1f: uniform("uniform1f"),
    uniform2f: uniform("uniform2f"),
    uniform4f: uniform("uniform4f"),
    createVertexArray: () => ({}),
    createBuffer: () => ({}),
    bindVertexArray: (vao: object | null) => {
      calls.push("bindVertexArray");
      vaoBound = vao !== null;
    },
    bufferData: (_target: number, data: Float32Array | number, _usage: number, start = 0, length = 0) => {
      calls.push("bufferData");
      if (typeof data === "number") return;
      buffer = new Uint8Array(length * 4);
      buffer.set(new Uint8Array(data.buffer, data.byteOffset + start * 4, length * 4));
    },
    blendFunc: (src: number, dst: number) => {
      calls.push("blendFunc");
      blend = [src, dst];
    },
    enable: (what: number) => {
      calls.push("enable");
      if (what === GL.BLEND) blending = true;
    },
    disable: (what: number) => {
      calls.push("disable");
      if (what === GL.BLEND) blending = false;
    },
    colorMask: (r: boolean, g: boolean, b: boolean, a: boolean) => {
      calls.push("colorMask");
      alphaOnly = !r && !g && !b && a;
    },
    drawArraysInstanced: (_mode: number, _first: number, _vertices: number, count: number) => {
      calls.push("drawArraysInstanced");
      assert.ok(vaoBound, "a draw without the batch's vertex array");
      assert.ok(currentProgram, "a draw without a program");
      assert.equal(buffer.length, count * INSTANCE_BYTES, "the buffer holds exactly the run");
      const program = currentProgram;
      const value = (name: string, fallback: number[]) => program.uniforms.get(name) ?? fallback;
      const call: Drawn[] = [];
      for (let i = 0; i < count; i++) {
        call.push({
          bytes: buffer.slice(i * INSTANCE_BYTES, (i + 1) * INSTANCE_BYTES),
          program,
          unit: value("uSheet", [0])[0],
          blend,
          blending,
          addAlpha: value("uAddAlpha", [0])[0],
          alphaOnly,
          camera: value("uCamera", [0, 0, 0, 0]),
          turn: value("uTurn", [0, 0]),
          mirror: value("uMirror", [0, 0]),
        });
      }
      draws.push(call);
      drawn.push(...call);
    },
  };
  // Whatever else the batch calls is counted and does nothing.
  const gl = new Proxy(own, {
    get(target, name: string) {
      if (name in target) return target[name];
      return () => void calls.push(name);
    },
  }) as unknown as WebGL2RenderingContext;

  const batch = new SpriteBatch(gl);
  return {
    gl,
    batch,
    calls,
    drawn,
    draws,
    programs,
    /** How many times `name` has been called since `mark`. */
    count: (name: string, since = 0) => calls.slice(since).filter((c) => c === name).length,
    mark: () => calls.length,
    currentProgram: () => currentProgram,
    blending: () => blending,
    blend: () => blend,
    finishBuilds: () => {
      building = false;
    },
  };
}

interface Spec {
  sheet: number;
  blend?: number;
  flags?: number;
  shape?: number;
  alpha?: number;
}

/** Instances laid out as the batch wants them, each with a position that says which it is. */
function instances(specs: readonly Spec[], lead = 0): Float32Array {
  const data = new Float32Array((lead + specs.length) * INSTANCE_FLOATS);
  const bytes = new Uint8Array(data.buffer);
  specs.forEach((spec, i) => {
    const f = (lead + i) * INSTANCE_FLOATS;
    data[f] = 1;
    data[f + 3] = 1;
    data[f + 4] = i;
    const b = (lead + i) * INSTANCE_BYTES;
    bytes[b + 40] = 255;
    bytes[b + 41] = 255;
    bytes[b + 42] = 255;
    bytes[b + 43] = spec.alpha ?? 255;
    bytes[b + 44] = spec.sheet;
    bytes[b + 45] = spec.flags ?? 0;
    bytes[b + 46] = spec.blend ?? BLEND.NORMAL;
    bytes[b + 47] = spec.shape ?? SHAPE.QUAD;
  });
  return data;
}

const USUAL: [number, number] = [GL.ONE, GL.ONE_MINUS_SRC_ALPHA];

/** The GL blend the game draws a blend byte with. */
function glBlend(blend: number): [number, number] {
  if (blend === BLEND.MULTIPLY) return [GL.DST_COLOR, GL.ONE_MINUS_SRC_ALPHA];
  if (blend === BLEND.INVERT) return [GL.ONE_MINUS_DST_COLOR, GL.ONE_MINUS_SRC_COLOR];
  return USUAL;
}

/** A small seeded generator, so a failure names its case. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

test("the sprite shader looks its texture up once, through one sampler", () => {
  const { programs } = setup();
  const { vertex, fragment } = programs[0];
  assert.equal(fragment.match(/uniform sampler2D/g)?.length, 1);
  assert.equal(fragment.match(/texture\(/g)?.length, 1);
  assert.match(fragment, /texture\(uSheet, vUv\)/);
  // The sheet is the draw call's now, not the fragment's.
  assert.doesNotMatch(vertex + fragment, /vSheet|sampleSheet/);
  // The instance still carries it, where it always did.
  assert.match(vertex, /layout\(location = 4\) in uvec4 aFlags;/);
});

test("a run ends where the sheet changes", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.draw(instances([{ sheet: 0 }, { sheet: 0 }, { sheet: 3 }, { sheet: 3 }, { sheet: 3 }, { sheet: 0 }, { sheet: 13 }]), 7);
  assert.deepEqual(t.draws.map((d) => d.length), [2, 3, 1, 1]);
  assert.deepEqual(t.draws.map((d) => d[0].unit), [0, 3, 0, 13]);
  assert.equal(t.batch.drawCalls, 4);
  assert.equal(t.batch.instances, 7);
});

test("a run ends where the GL blend changes, on one sheet too", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  const specs: Spec[] = [
    { sheet: 2 },
    { sheet: 2, blend: BLEND.ADD_SPRITE },
    { sheet: 2, blend: BLEND.MULTIPLY },
    { sheet: 2, blend: BLEND.MULTIPLY },
    { sheet: 2, blend: BLEND.INVERT },
    { sheet: 2, blend: BLEND.STRAIGHT },
    { sheet: 2, blend: BLEND.ADD },
  ];
  t.batch.draw(instances(specs), specs.length);
  assert.deepEqual(t.draws.map((d) => d.length), [2, 2, 1, 2]);
  assert.deepEqual(t.draws.map((d) => d[0].blend), [USUAL, glBlend(BLEND.MULTIPLY), glBlend(BLEND.INVERT), USUAL]);
  // The usual blend is back for whatever draws next.
  assert.deepEqual(t.blend(), USUAL);
  // One sheet throughout: the sampler was pointed once.
  assert.equal(t.count("uniform1i"), 1);
});

test("every instance is drawn once, in order, on its own sheet under its own blend", () => {
  for (let seed = 1; seed <= 60; seed++) {
    const random = rng(seed);
    const t = setup();
    t.batch.beginFrame(10, 20, 480, 320, 15);
    const specs: Spec[] = [];
    const n = 1 + Math.floor(random() * 120);
    let sheet = Math.floor(random() * MAX_SHEETS);
    let blend: number = BLEND.NORMAL;
    for (let i = 0; i < n; i++) {
      if (random() < 0.25) sheet = Math.floor(random() * MAX_SHEETS);
      if (random() < 0.3) blend = Math.floor(random() * 8);
      specs.push({
        sheet,
        blend,
        flags: (random() < 0.2 ? FLAG_TURNED : 0) | (random() < 0.1 ? FLAG_GREY : 0),
        shape: random() < 0.1 ? SHAPE.TRIANGLE : SHAPE.QUAD,
        alpha: Math.floor(random() * 256),
      });
    }
    const lead = Math.floor(random() * 4);
    const data = instances(specs, lead);
    // Handed over in pieces, as the scene hands over its layers.
    let at = 0;
    while (at < n) {
      const piece = Math.min(n - at, 1 + Math.floor(random() * 40));
      t.batch.draw(data, piece, lead + at);
      at += piece;
    }
    const all = new Uint8Array(data.buffer);
    assert.equal(t.drawn.length, n, `seed ${seed}`);
    t.drawn.forEach((d, i) => {
      const from = (lead + i) * INSTANCE_BYTES;
      assert.deepEqual(d.bytes, all.slice(from, from + INSTANCE_BYTES), `seed ${seed}, instance ${i}`);
      assert.equal(d.unit, specs[i].sheet, `seed ${seed}, instance ${i}: sheet`);
      assert.deepEqual(d.blend, glBlend(specs[i].blend ?? 0), `seed ${seed}, instance ${i}: blend`);
      assert.equal(d.blending, true);
      assert.equal(d.addAlpha, 0);
      assert.equal(d.program, t.programs[0]);
    });
    assert.equal(t.batch.drawCalls, t.draws.length);
    assert.equal(t.batch.instances, n);
    assert.deepEqual(t.blend(), USUAL, `seed ${seed}`);
  }
});

test("draws are split nowhere else", () => {
  const random = rng(7);
  const specs: Spec[] = [];
  let expected = 0;
  for (let i = 0; i < 500; i++) {
    const spec: Spec = { sheet: Math.floor(random() * 3), blend: random() < 0.2 ? BLEND.MULTIPLY : random() < 0.5 ? BLEND.ADD_SPRITE : BLEND.NORMAL };
    const before = specs[i - 1];
    const special = (s: Spec) => s.blend === BLEND.MULTIPLY;
    if (!before || before.sheet !== spec.sheet || special(before) !== special(spec)) expected++;
    specs.push(spec);
  }
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.draw(instances(specs), specs.length);
  assert.equal(t.draws.length, expected);
});

test("the sampler is pointed only when the sheet changes, and again after another program may have drawn", () => {
  const t = setup();
  const data = instances([{ sheet: 4 }, { sheet: 4 }, { sheet: 9 }]);
  t.batch.beginFrame(0, 0, 480, 320);
  let mark = t.mark();
  t.batch.draw(data, 2);
  assert.equal(t.count("uniform1i", mark), 1);
  // Another layer on the same sheet: nothing to send.
  mark = t.mark();
  t.batch.draw(data, 2);
  t.batch.draw(data, 1, 1);
  assert.equal(t.count("uniform1i", mark), 0);
  mark = t.mark();
  t.batch.draw(data, 1, 2);
  assert.equal(t.count("uniform1i", mark), 1);
  assert.equal(t.drawn.at(-1)?.unit, 9);
  // resume and beginFrame forget it, as they forget the blend.
  for (const again of [() => t.batch.resume(), () => t.batch.beginFrame(0, 0, 480, 320)]) {
    again();
    mark = t.mark();
    t.batch.draw(data, 1, 2);
    assert.equal(t.count("uniform1i", mark), 1);
    assert.equal(t.drawn.at(-1)?.unit, 9);
  }
});

test("a sheet byte past the last unit reads the last unit", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.draw(instances([{ sheet: 200 }]), 1);
  assert.equal(t.drawn[0].unit, MAX_SHEETS - 1);
});

test("the band's alpha pass comes after all of a run's colour, sheet by sheet", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.bandAlpha = true;
  const specs: Spec[] = [{ sheet: 1 }, { sheet: 1, blend: BLEND.ADD_SPRITE }, { sheet: 6, blend: BLEND.ADD }, { sheet: 7 }];
  t.batch.draw(instances(specs), specs.length);
  // Colour for sheets 1, 6 and 7; then alpha for 1 and 6. Sheet 7's sprite
  // covers, and scales the alpha under it: alpha added before it was drawn
  // would come out smaller than alpha added after, which is the order the
  // one-draw-call batch had. Nothing on sheet 7 adds, so it has no alpha draw.
  assert.deepEqual(
    t.draws.map((d) => [d.length, d[0].unit, d[0].addAlpha, d[0].alphaOnly]),
    [
      [2, 1, 0, false],
      [1, 6, 0, false],
      [1, 7, 0, false],
      [2, 1, 1, true],
      [1, 6, 1, true],
    ],
  );
  for (const d of t.draws.slice(3)) assert.deepEqual(d[0].blend, [GL.ONE, GL.ONE]);
  assert.equal(t.batch.drawCalls, 5);
  assert.equal(t.batch.instances, 4);
  assert.deepEqual(t.blend(), USUAL);
  // Off again for what draws next.
  assert.equal(t.programs[0].uniforms.get("uAddAlpha")?.[0], 0);
});

test("a band run with nothing additive has no alpha pass, and a multiply run never has one", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.bandAlpha = true;
  const specs: Spec[] = [{ sheet: 1 }, { sheet: 2, blend: BLEND.STRAIGHT }, { sheet: 2, blend: BLEND.MULTIPLY }, { sheet: 3, blend: BLEND.ADD_PARTICLE }];
  t.batch.draw(instances(specs), specs.length);
  assert.deepEqual(
    t.draws.map((d) => [d[0].unit, d[0].addAlpha]),
    [
      [1, 0],
      [2, 0],
      [2, 0],
      [3, 0],
      [3, 1],
    ],
  );
  assert.deepEqual(t.draws[2][0].blend, glBlend(BLEND.MULTIPLY));
});

test("drawOpaque draws with the plain program, blending off, on the batch's view", () => {
  const t = setup();
  const backdrop = instances([{ sheet: 8 }, { sheet: 8, flags: FLAG_TURNED }]);
  const sprites = instances([{ sheet: 0 }, { sheet: 8 }]);
  t.batch.beginFrame(100, 50, 480, 320, 30);
  t.batch.setMirror(0.75);
  t.batch.drawOpaque(backdrop, 2);
  t.batch.draw(sprites, 2);

  assert.equal(t.programs.length, 2);
  const [main, opaque] = t.programs;
  assert.equal(opaque.vertex, main.vertex);
  assert.equal(opaque.fragment.match(/texture\(/g)?.length, 1);
  assert.doesNotMatch(opaque.fragment, /vBlend|vGrey|uAddAlpha|discard/);

  assert.deepEqual(t.draws.map((d) => d.length), [2, 1, 1]);
  for (const d of t.draws[0]) {
    assert.equal(d.program, opaque);
    assert.equal(d.blending, false);
    assert.equal(d.unit, 8);
    // The view the sprite program was given, to the number.
    assert.deepEqual(d.camera, main.uniforms.get("uCamera"));
    assert.deepEqual(d.turn, main.uniforms.get("uTurn"));
    assert.deepEqual(d.mirror, main.uniforms.get("uMirror"));
  }
  assert.deepEqual(t.draws[0][0].camera, [100, 50, 2 / 480, 2 / 320]);
  assert.deepEqual(t.draws[0][0].mirror, [-0.5, -1]);
  // What follows is the sprite program's again, blended, on its own sheets.
  assert.deepEqual(t.draws.slice(1).map((d) => [d[0].program, d[0].blending, d[0].unit]), [[main, true, 0], [main, true, 8]]);
  assert.equal(t.currentProgram(), main);
  assert.equal(t.blending(), true);
  assert.equal(t.batch.drawCalls, 3);
  assert.equal(t.batch.instances, 4);
});

test("drawOpaque leaves the sprite program current and what the batch remembers true", () => {
  const t = setup();
  const backdrop = instances([{ sheet: 8 }]);
  const sprites = instances([{ sheet: 5 }]);
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.draw(sprites, 1);
  t.batch.drawOpaque(backdrop, 1);
  assert.equal(t.currentProgram(), t.programs[0]);
  // The sprite program's sampler is still on sheet 5, and the batch knows it.
  const mark = t.mark();
  t.batch.draw(sprites, 1);
  assert.equal(t.count("uniform1i", mark), 0);
  assert.equal(t.count("blendFunc", mark), 0);
  assert.equal(t.drawn.at(-1)?.unit, 5);
  assert.equal(t.drawn.at(-1)?.program, t.programs[0]);
});

test("drawOpaque sends its program only what has changed", () => {
  const t = setup();
  const backdrop = instances([{ sheet: 8 }]);
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.drawOpaque(backdrop, 1);
  // The same view next frame: the opaque program already has all of it.
  t.batch.beginFrame(0, 0, 480, 320);
  let mark = t.mark();
  t.batch.drawOpaque(backdrop, 1);
  assert.equal(t.count("uniform4f", mark) + t.count("uniform2f", mark) + t.count("uniform1i", mark), 0);
  // The camera moves: that alone goes.
  t.batch.beginFrame(3, 0, 480, 320);
  mark = t.mark();
  t.batch.drawOpaque(backdrop, 1);
  assert.equal(t.count("uniform4f", mark), 1);
  assert.equal(t.count("uniform2f", mark) + t.count("uniform1i", mark), 0);
  assert.deepEqual(t.drawn.at(-1)?.camera, [3, 0, 2 / 480, 2 / 320]);
  // A mirror set after resume, which forgets what the sprite program was sent.
  t.batch.setMirror(1);
  t.batch.resume();
  mark = t.mark();
  t.batch.drawOpaque(backdrop, 1);
  assert.deepEqual(t.drawn.at(-1)?.mirror, [-1, -1]);
  assert.equal(t.count("uniform2f", mark), 1);
});

test("drawOpaque hands anything that is not plain to draw", () => {
  const cases: [string, Spec[]][] = [
    ["additive", [{ sheet: 8 }, { sheet: 8, blend: BLEND.ADD_SPRITE }]],
    ["straight", [{ sheet: 8, blend: BLEND.STRAIGHT }]],
    ["multiply", [{ sheet: 8, blend: BLEND.MULTIPLY }]],
    ["grey", [{ sheet: 8, flags: FLAG_GREY }]],
    ["see-through", [{ sheet: 8 }, { sheet: 8, alpha: 254 }]],
    ["two sheets", [{ sheet: 8 }, { sheet: 9 }]],
  ];
  for (const [name, specs] of cases) {
    const t = setup();
    t.batch.beginFrame(0, 0, 480, 320);
    t.batch.drawOpaque(instances(specs), specs.length);
    assert.equal(t.drawn.length, specs.length, name);
    for (const [i, d] of t.drawn.entries()) {
      assert.equal(d.program, t.programs[0], name);
      assert.equal(d.blending, true, name);
      assert.equal(d.unit, specs[i].sheet, name);
      assert.deepEqual(d.blend, glBlend(specs[i].blend ?? 0), name);
    }
  }
});

test("drawOpaque is draw while the band's alpha pass is on", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.bandAlpha = true;
  t.batch.drawOpaque(instances([{ sheet: 8 }]), 1);
  assert.equal(t.programs.length, 1);
  assert.equal(t.drawn[0].program, t.programs[0]);
  assert.equal(t.drawn[0].blending, true);
});

test("drawOpaque draws nothing for no instances, and from a start", () => {
  const t = setup();
  t.batch.beginFrame(0, 0, 480, 320);
  const data = instances([{ sheet: 2, blend: BLEND.ADD }, { sheet: 8 }, { sheet: 8 }]);
  t.batch.drawOpaque(data, 0);
  assert.equal(t.drawn.length, 0);
  t.batch.drawOpaque(data, 2, 1);
  assert.equal(t.draws.length, 1);
  assert.equal(t.drawn[0].program, t.programs[1]);
  assert.equal(t.drawn[0].unit, 8);
  assert.deepEqual(t.drawn.map((d) => new Float32Array(d.bytes.buffer)[4]), [1, 2]);
});

test("until the opaque program is built in the background, drawOpaque is draw", () => {
  const t = setup({ parallel: true });
  const backdrop = instances([{ sheet: 8 }]);
  t.batch.beginFrame(0, 0, 480, 320);
  t.batch.drawOpaque(backdrop, 1);
  t.batch.drawOpaque(backdrop, 1);
  assert.equal(t.programs.length, 2, "built once, not once a call");
  assert.deepEqual(t.drawn.map((d) => [d.program.id, d.blending, d.unit]), [[0, true, 8], [0, true, 8]]);
  t.finishBuilds();
  t.batch.drawOpaque(backdrop, 1);
  assert.deepEqual([t.drawn[2].program.id, t.drawn[2].blending, t.drawn[2].unit], [1, false, 8]);
  assert.equal(t.currentProgram(), t.programs[0]);
});

test("a driver that will not build the opaque program costs nothing but the shortcut", () => {
  const t = setup({ failOpaque: true });
  const warn = console.warn;
  let warned = 0;
  console.warn = () => void warned++;
  try {
    const backdrop = instances([{ sheet: 8 }]);
    t.batch.beginFrame(0, 0, 480, 320);
    t.batch.drawOpaque(backdrop, 1);
    t.batch.drawOpaque(backdrop, 1);
    t.batch.drawOpaque(backdrop, 1);
  } finally {
    console.warn = warn;
  }
  assert.equal(warned, 1);
  assert.equal(t.programs.length, 2, "tried once");
  assert.equal(t.drawn.length, 3);
  for (const d of t.drawn) {
    assert.equal(d.program, t.programs[0]);
    assert.equal(d.blending, true);
    assert.equal(d.unit, 8);
  }
  assert.equal(t.currentProgram(), t.programs[0]);
});
