// A table of numbers, a fixed number to a row, kept in chunks of rows that a
// snapshot shares and the first write after it copies one chunk at a time.
//
// The trigger runtime's per-group and per-object tables (group transforms,
// Follow Player Y's lifts, Advanced Follow's pushes) run to hundreds of
// thousands of numbers in a big level, while a step changes a few rows of
// them. Copying a whole table on the first write after every snapshot made a
// beam search copy megabytes a node and keep them for as long as the node
// lives; this copies the chunks the step touches.

export type CowRowsSnapshot = readonly Float64Array[];

export class CowRows {
  /** Elements in a row. */
  readonly stride: number;
  readonly rows: number;
  /** log2 of the rows in a chunk. */
  private readonly shift: number;
  private readonly mask: number;
  private chunks: Float64Array[];
  /** `chunks` is held by a snapshot too, so the list is copied before a chunk in it is replaced. */
  private listShared = false;
  /** The `gen` each chunk was copied in; a chunk from an earlier one may be shared. */
  private readonly own: Int32Array;
  private gen = 1;

  constructor(rows: number, stride: number, shift: number, fill = 0) {
    this.rows = rows;
    this.stride = stride;
    this.shift = shift;
    this.mask = (1 << shift) - 1;
    const per = 1 << shift;
    const n = Math.ceil(rows / per);
    this.chunks = [];
    for (let c = 0; c < n; c++) {
      const ch = new Float64Array(per * stride);
      if (fill !== 0) ch.fill(fill);
      this.chunks.push(ch);
    }
    this.own = new Int32Array(n).fill(this.gen);
  }

  /** The chunk row `r` is in, to read only, at offset `at(r)`. */
  read(r: number): Float64Array {
    return this.chunks[r >> this.shift];
  }

  at(r: number): number {
    return (r & this.mask) * this.stride;
  }

  /** The chunk row `r` is in, copied first if a snapshot shares it, to write at offset `at(r)`. */
  write(r: number): Float64Array {
    const c = r >> this.shift;
    if (this.own[c] === this.gen) return this.chunks[c];
    if (this.listShared) {
      this.chunks = this.chunks.slice();
      this.listShared = false;
    }
    const ch = this.chunks[c].slice();
    this.chunks[c] = ch;
    this.own[c] = this.gen;
    return ch;
  }

  get(r: number, k = 0): number {
    return this.chunks[r >> this.shift][(r & this.mask) * this.stride + k];
  }

  set(r: number, k: number, v: number): void {
    this.write(r)[(r & this.mask) * this.stride + k] = v;
  }

  /**
   * The table as it is, for a snapshot: shared from here on. The same list
   * comes back until something is written, so comparing two by reference
   * says whether they can differ.
   */
  capture(): CowRowsSnapshot {
    this.listShared = true;
    this.gen++;
    return this.chunks;
  }

  restore(s: CowRowsSnapshot): void {
    this.chunks = s as Float64Array[];
    this.listShared = true;
    this.gen++;
  }

  /** What `capture` would hand out now, without sharing it. */
  get current(): CowRowsSnapshot {
    return this.chunks;
  }

  /** Rows in a chunk, the unit `chunkList` compares in. */
  get rowsPerChunk(): number {
    return 1 << this.shift;
  }
}
