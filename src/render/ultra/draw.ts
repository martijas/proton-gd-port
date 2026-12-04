// Draws an Ultra LDM design into a 2D context. Used by the bake
// (tools/ultra/bake.ts) and the preview (tools/ultra/preview.ts); runs on any
// canvas with the standard path methods, node-canvas included (no Path2D).

import type { AtlasFrame } from "../../assets/atlasTypes";
import { fillColour, LINE_COLOUR, STROKE, type Design, type Fill, type Shape } from "./style";

/** The slice of CanvasRenderingContext2D a design needs. */
export interface PathContext {
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean): void;
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean): void;
  rect(x: number, y: number, w: number, h: number): void;
  fill(rule?: "nonzero" | "evenodd"): void;
  stroke(): void;
  save(): void;
  restore(): void;
  scale(x: number, y: number): void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  lineCap: string;
}

const DEG = Math.PI / 180;

/**
 * Draws `design` into a region `w` × `h` px whose top-left is the context's
 * origin, scaling from the design's own `uw` × `uh` (its uhd region size).
 */
export function drawDesign(ctx: PathContext, design: Design, uw: number, uh: number, w = uw, h = uh): void {
  const sx = w / uw;
  const sy = h / uh;
  ctx.save();
  ctx.scale(sx, sy);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  // The stroke is given in uhd px; under the scale it would shrink with the
  // region, which is what we want — the hd and sd sheets are smaller by that much.
  for (const shape of design) drawShape(ctx, shape);
  ctx.restore();
}

function paint(ctx: PathContext, fill: Fill | undefined, line: boolean | number | undefined, closed: boolean, rule?: "nonzero" | "evenodd"): void {
  const f = fill ?? (closed ? "dark" : "none");
  const colour = fillColour(f);
  if (closed && colour) {
    ctx.fillStyle = colour;
    ctx.fill(rule ?? "nonzero");
  }
  const width = line === false ? 0 : typeof line === "number" ? line * STROKE : STROKE;
  if (width > 0) {
    ctx.strokeStyle = LINE_COLOUR;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

function drawShape(ctx: PathContext, s: Shape): void {
  ctx.beginPath();
  switch (s.t) {
    case "poly": {
      polyline(ctx, s.p);
      ctx.closePath();
      paint(ctx, s.fill, s.line, true);
      return;
    }
    case "line": {
      polyline(ctx, s.p);
      paint(ctx, "none", s.line ?? true, false);
      return;
    }
    case "rect": {
      if (s.r && s.r > 0) roundRect(ctx, s.x, s.y, s.w, s.h, s.r);
      else ctx.rect(s.x, s.y, s.w, s.h);
      paint(ctx, s.fill, s.line, true);
      return;
    }
    case "circle": {
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.closePath();
      paint(ctx, s.fill, s.line, true);
      return;
    }
    case "ellipse": {
      ctx.ellipse(s.x, s.y, s.rx, s.ry, (s.rot ?? 0) * DEG, 0, Math.PI * 2);
      ctx.closePath();
      paint(ctx, s.fill, s.line, true);
      return;
    }
    case "arc": {
      ctx.arc(s.x, s.y, s.r, s.a0 * DEG, s.a1 * DEG, s.a1 < s.a0);
      paint(ctx, "none", s.line ?? true, false);
      return;
    }
    case "path": {
      const closed = tracePath(ctx, s.d);
      paint(ctx, s.fill, s.line, closed, s.rule);
      return;
    }
  }
}

function polyline(ctx: PathContext, p: readonly number[]): void {
  for (let i = 0; i + 1 < p.length; i += 2) {
    if (i === 0) ctx.moveTo(p[0], p[1]);
    else ctx.lineTo(p[i], p[i + 1]);
  }
}

function roundRect(ctx: PathContext, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + k, y);
  ctx.lineTo(x + w - k, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + k);
  ctx.lineTo(x + w, y + h - k);
  ctx.quadraticCurveTo(x + w, y + h, x + w - k, y + h);
  ctx.lineTo(x + k, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - k);
  ctx.lineTo(x, y + k);
  ctx.quadraticCurveTo(x, y, x + k, y);
  ctx.closePath();
}

/** Splits an SVG path into commands and numbers. Throws on anything it can't read. */
export function parsePath(d: string): Array<{ cmd: string; args: number[] }> {
  const out: Array<{ cmd: string; args: number[] }> = [];
  const re = /([MLHVQCZmlhvqcz])|(-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)|([\s,]+)|(.)/g;
  let m: RegExpExecArray | null;
  let current: { cmd: string; args: number[] } | null = null;
  while ((m = re.exec(d))) {
    if (m[1]) {
      current = { cmd: m[1], args: [] };
      out.push(current);
    } else if (m[2]) {
      if (!current) throw new Error(`path "${d}" starts with a number`);
      current.args.push(Number(m[2]));
    } else if (m[4]) {
      throw new Error(`path "${d}" has "${m[4]}", which a design can't use (M L H V Q C Z only)`);
    }
  }
  const arity: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, q: 4, c: 6, z: 0 };
  for (const c of out) {
    const n = arity[c.cmd.toLowerCase()];
    if (n === 0 ? c.args.length !== 0 : c.args.length === 0 || c.args.length % n !== 0) {
      throw new Error(`path "${d}": ${c.cmd} takes ${n === 0 ? "no" : `a multiple of ${n}`} numbers, has ${c.args.length}`);
    }
  }
  return out;
}

/** Traces an SVG path; says whether any subpath was closed. */
function tracePath(ctx: PathContext, d: string): boolean {
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let closed = false;
  for (const { cmd, args } of parsePath(d)) {
    const rel = cmd === cmd.toLowerCase();
    const ox = () => (rel ? x : 0);
    const oy = () => (rel ? y : 0);
    switch (cmd.toLowerCase()) {
      case "m":
        for (let i = 0; i < args.length; i += 2) {
          const nx = args[i] + ox();
          const ny = args[i + 1] + oy();
          if (i === 0) {
            ctx.moveTo(nx, ny);
            sx = nx;
            sy = ny;
          } else ctx.lineTo(nx, ny);
          x = nx;
          y = ny;
        }
        break;
      case "l":
        for (let i = 0; i < args.length; i += 2) {
          x = args[i] + ox();
          y = args[i + 1] + oy();
          ctx.lineTo(x, y);
        }
        break;
      case "h":
        for (const a of args) {
          x = a + ox();
          ctx.lineTo(x, y);
        }
        break;
      case "v":
        for (const a of args) {
          y = a + oy();
          ctx.lineTo(x, y);
        }
        break;
      case "q":
        for (let i = 0; i < args.length; i += 4) {
          const cx = args[i] + ox();
          const cy = args[i + 1] + oy();
          const nx = args[i + 2] + ox();
          const ny = args[i + 3] + oy();
          ctx.quadraticCurveTo(cx, cy, nx, ny);
          x = nx;
          y = ny;
        }
        break;
      case "c":
        for (let i = 0; i < args.length; i += 6) {
          const c1x = args[i] + ox();
          const c1y = args[i + 1] + oy();
          const c2x = args[i + 2] + ox();
          const c2y = args[i + 3] + oy();
          const nx = args[i + 4] + ox();
          const ny = args[i + 5] + oy();
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, nx, ny);
          x = nx;
          y = ny;
        }
        break;
      case "z":
        ctx.closePath();
        x = sx;
        y = sy;
        closed = true;
        break;
    }
  }
  return closed;
}

/** A point on a quadratic or cubic Bézier given as flat x,y pairs (start first), by de Casteljau. */
function bezierAt(pts: number[], t: number): [number, number] {
  let p = pts.slice();
  while (p.length > 2) {
    const next: number[] = [];
    for (let i = 0; i + 3 < p.length; i += 2) next.push(p[i] + (p[i + 2] - p[i]) * t, p[i + 1] + (p[i + 3] - p[i + 1]) * t);
    p = next;
  }
  return [p[0], p[1]];
}

/** Every number a design uses, for the checks: finite, and the bounds it reaches. */
export function designBounds(design: Design): { minX: number; minY: number; maxX: number; maxY: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error("a design has a number that is not finite");
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const s of design) {
    switch (s.t) {
      case "poly":
      case "line":
        for (let i = 0; i + 1 < s.p.length; i += 2) add(s.p[i], s.p[i + 1]);
        break;
      case "rect":
        add(s.x, s.y);
        add(s.x + s.w, s.y + s.h);
        break;
      case "circle":
      case "arc":
        add(s.x - s.r, s.y - s.r);
        add(s.x + s.r, s.y + s.r);
        break;
      case "ellipse": {
        const r = Math.max(s.rx, s.ry);
        add(s.x - r, s.y - r);
        add(s.x + r, s.y + r);
        break;
      }
      case "path": {
        // Curves are sampled: their control points often sit well outside
        // the curve itself, and the drawing is what must stay in the frame.
        let x = 0;
        let y = 0;
        let sx = 0;
        let sy = 0;
        for (const { cmd, args } of parsePath(s.d)) {
          const rel = cmd === cmd.toLowerCase();
          const k = cmd.toLowerCase();
          if (k === "h") for (const a of args) add((x = a + (rel ? x : 0)), y);
          else if (k === "v") for (const a of args) add(x, (y = a + (rel ? y : 0)));
          else if (k === "z") {
            x = sx;
            y = sy;
          } else {
            const step = k === "q" ? 4 : k === "c" ? 6 : 2;
            for (let i = 0; i < args.length; i += step) {
              const bx = rel ? x : 0;
              const by = rel ? y : 0;
              const pts = [x, y];
              for (let j = 0; j < step; j += 2) pts.push(args[i + j] + bx, args[i + j + 1] + by);
              const nx = pts[pts.length - 2];
              const ny = pts[pts.length - 1];
              if (k === "m" || k === "l") add(nx, ny);
              else for (let t = 0; t <= 16; t++) {
                const [px, py] = bezierAt(pts, t / 16);
                add(px, py);
              }
              if (k === "m" && i === 0) {
                sx = nx;
                sy = ny;
              }
              x = nx;
              y = ny;
            }
          }
        }
        break;
      }
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Whether a design keeps to its frame. A design may run past its trimmed
 * region into the rest of the object's untrimmed box: half and quarter
 * sprites (a saw drawn whole, clipped to the half the frame holds) and tiles
 * that overhang so neighbours join. Beyond that box is a coordinate mistake.
 * Returns null when it fits, or what is wrong.
 */
export function designMisfit(design: Design, f: AtlasFrame): string | null {
  const b = designBounds(design);
  if (!b) return null;
  const slack = STROKE * 5;
  const left = -(f.tx ?? 0) - slack;
  const top = -(f.ty ?? 0) - slack;
  const right = (f.sw ?? f.w) - (f.tx ?? 0) + slack;
  const bottom = (f.sh ?? f.h) - (f.ty ?? 0) + slack;
  if (b.minX >= left && b.minY >= top && b.maxX <= right && b.maxY <= bottom) return null;
  return `reaches outside its ${f.w}x${f.h} frame and its ${f.sw ?? f.w}x${f.sh ?? f.h} box: ${Math.round(b.minX)},${Math.round(b.minY)} to ${Math.round(b.maxX)},${Math.round(b.maxY)}`;
}
