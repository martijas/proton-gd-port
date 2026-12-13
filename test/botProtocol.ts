// What solveParallel (botParallel.ts) and its workers (botWorker.ts) send
// each other for an expansion, kept apart from the worker so the main thread
// can read the layout without loading the worker's own code.

/**
 * Per node and move (MoveSet.of, in order), what stepping it did, packed
 * `EXPAND_FIELDS` numbers to a child at the offsets below, so a whole
 * expansion crosses threads as one transferred buffer and one string. (Posting
 * ten typed arrays and an array of strings per worker per step cost more than
 * the stepping did once the beam was spread over many threads.)
 */
export interface ExpandResult {
  num: Float64Array;
  /** The alive children's bucket keys, in order, joined by KEY_SEPARATOR. */
  keys: string;
  used: number;
  /** The ids the snapshots this step received were stored under, in the order received. */
  imported: number[];
}

/** 0 alive, 1 dead, 2 finished, 3 dropped (still mini past normalSizeAfter). */
export const F_OUTCOME = 0;
export const F_STEPPED = 1;
export const F_X = 2;
export const F_Y = 3;
export const F_FORM = 4;
/** The child's players are split (Node.split), and then player 2's y and form. */
export const F_SPLIT = 5;
export const F_Y2 = 6;
export const F_FORM2 = 7;
export const F_SCORE = 8;
export const F_CHILD = 9;
export const EXPAND_FIELDS = 10;
export const KEY_SEPARATOR = "\n";
