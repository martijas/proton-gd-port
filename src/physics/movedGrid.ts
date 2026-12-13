// The objects a trigger has moved, filed by where they stand now.
//
// The spatial hash (ObjectSet.hash) is built once from the level as written,
// so whatever a trigger moves has to be offered to the broadphase separately.
// Scanning every moved object for every query costs as much as the level has
// moving objects — tens of thousands in a busy one, for each of the several
// queries a step makes — so they are filed here in a coarse grid instead, and
// refiled as they move. The grid only narrows the search: the caller applies
// the same box test to what it hands back, so it finds exactly what a scan of
// every moved object would.

/** Grid cell size, in units. A power of two, so dividing by it is exact. */
const CELL = 128;
const INV_CELL = 1 / CELL;
/** Cells either way of 0 a key has room for: ±134M units. */
const KEY_HALF = 2 ** 20;
/** An object covering more cells than this is kept on a list of its own. */
const MAX_CELLS = 16;
/** A query covering more cells than this is better off scanning. */
export const MOVED_GRID_MAX_QUERY_CELLS = 256;

/** What `box` holds first for an object not filed, or filed as wide; a filed one holds its first column. */
const NOT_FILED = -(2 ** 31);
const WIDE = NOT_FILED + 1;

export class MovedGrid {
  private readonly cells = new Map<number, Set<number>>();
  /** Objects too big, too far out or not finite enough for the cells. */
  private readonly wide = new Set<number>();
  /**
   * Four numbers an object, side by side so filing touches one place: its
   * cells' first column, first row, last column and last row; or NOT_FILED
   * or WIDE in the first.
   */
  private readonly box: Int32Array;
  /** The call to `query` that last visited each object, so one in several cells is visited once. */
  private readonly seen: Int32Array;
  private gen = 0;

  constructor(n: number) {
    this.box = new Int32Array(n * 4).fill(NOT_FILED);
    this.seen = new Int32Array(n);
  }

  has(i: number): boolean {
    return this.box[i * 4] !== NOT_FILED;
  }

  /**
   * Files object `i` under its bounds, or moves it there. An inside-out box
   * (x0 > x1, which a negative scale makes) is filed over the span between
   * its two ends.
   */
  file(i: number, x0: number, y0: number, x1: number, y1: number): void {
    const ax = Math.floor((x0 < x1 ? x0 : x1) * INV_CELL);
    const bx = Math.floor((x0 < x1 ? x1 : x0) * INV_CELL);
    const ay = Math.floor((y0 < y1 ? y0 : y1) * INV_CELL);
    const by = Math.floor((y0 < y1 ? y1 : y0) * INV_CELL);
    const fits =
      ax >= -KEY_HALF &&
      bx < KEY_HALF &&
      ay >= -KEY_HALF &&
      by < KEY_HALF &&
      (bx - ax + 1) * (by - ay + 1) <= MAX_CELLS;
    const box = this.box;
    const b = i * 4;
    const st = box[b];
    if (fits) {
      if (st === ax && box[b + 1] === ay && box[b + 2] === bx && box[b + 3] === by) return;
      this.unfile(i);
      box[b] = ax;
      box[b + 1] = ay;
      box[b + 2] = bx;
      box[b + 3] = by;
      for (let cx = ax; cx <= bx; cx++) {
        for (let cy = ay; cy <= by; cy++) {
          const key = cellKey(cx, cy);
          let set = this.cells.get(key);
          if (!set) this.cells.set(key, (set = new Set()));
          set.add(i);
        }
      }
      return;
    }
    // NaN bounds fail every comparison above and land here too.
    if (st === WIDE) return;
    this.unfile(i);
    this.wide.add(i);
    box[b] = WIDE;
  }

  private unfile(i: number): void {
    const box = this.box;
    const b = i * 4;
    const st = box[b];
    if (st === WIDE) this.wide.delete(i);
    else if (st !== NOT_FILED) {
      for (let cx = st; cx <= box[b + 2]; cx++) {
        for (let cy = box[b + 1]; cy <= box[b + 3]; cy++) this.cells.get(cellKey(cx, cy))?.delete(i);
      }
    }
    box[b] = NOT_FILED;
  }

  /**
   * Appends to `out`, once each, every filed object that may meet the box
   * (and some that do not), or returns false without touching `out` when the
   * box covers too many cells to be worth it.
   */
  query(qx0: number, qy0: number, qx1: number, qy1: number, out: number[]): boolean {
    const ax = Math.floor(qx0 * INV_CELL);
    const bx = Math.floor(qx1 * INV_CELL);
    const ay = Math.floor(qy0 * INV_CELL);
    const by = Math.floor(qy1 * INV_CELL);
    if (
      !(ax >= -KEY_HALF && bx < KEY_HALF && ay >= -KEY_HALF && by < KEY_HALF) ||
      bx < ax ||
      by < ay ||
      (bx - ax + 1) * (by - ay + 1) > MOVED_GRID_MAX_QUERY_CELLS
    ) {
      return false;
    }
    const gen = ++this.gen;
    const seen = this.seen;
    for (let cx = ax; cx <= bx; cx++) {
      for (let cy = ay; cy <= by; cy++) {
        const set = this.cells.get(cellKey(cx, cy));
        if (!set) continue;
        for (const i of set) {
          if (seen[i] === gen) continue;
          seen[i] = gen;
          out.push(i);
        }
      }
    }
    for (const i of this.wide) out.push(i);
    return true;
  }
}

function cellKey(cx: number, cy: number): number {
  return (cx + KEY_HALF) * (2 * KEY_HALF) + (cy + KEY_HALF);
}
