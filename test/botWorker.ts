// One thread of solveParallel (botParallel.ts). Holds its own sim of the level
// at the solve's start and the snapshots of the nodes it owns, and does the
// stepping, scoring and death reports for them; the main thread decides which
// nodes live.

import { parentPort, workerData, type MessagePort } from "node:worker_threads";
import type { Level } from "../src/level/types";
import type { SimSnapshot } from "../src/physics/types";
import {
  CLASSIC_BRANCHES,
  ClearanceIndex,
  DEFAULT_BOT_CONFIG,
  MoveSet,
  PLATFORMER_BRANCHES,
  PlatformerGuide,
  bucketKey,
  captureTrace,
  childShape,
  makeRanker,
  playPrefix,
  reportFromState,
  missesRequiredMode,
  overItemLimit,
  splitModesSince,
  stepWindow,
  type BotConfig,
  type MacroInput,
  type Move,
  type PlanStep,
} from "./bot";
import { loadBotLevel, loadObjectTable, makeSim } from "./helpers";
import { exportSnapshot, importSnapshot, type ExportedSnapshot } from "./snapTransfer";
import {
  EXPAND_FIELDS,
  F_CHILD,
  F_FORM,
  F_FORM2,
  F_OUTCOME,
  F_SCORE,
  F_SPLIT,
  F_STEPPED,
  F_X,
  F_Y,
  F_Y2,
  KEY_SEPARATOR,
  type ExpandResult,
} from "./botProtocol";

export interface WorkerInit {
  levelId: number;
  /** The level itself, for one that loadBotLevel cannot load (a test's hand-built level). */
  level: Level | null;
  seed?: number;
  prefix: MacroInput[] | null;
  from: number | null;
  cfg: Omit<BotConfig, "log" | "onDeadEnd">;
}

export type WorkerRequest =
  | {
      op: "expand";
      /**
       * [D, node count, free count], then per node its snapshot id, whether
       * its players are split (1/0) and player 2's input as a MoveSet index,
       * then the snapshot ids to free first. A node id below 0 is the
       * -(i + 1)th snapshot this step receives (see `recv`).
       */
      req: Int32Array;
      /** Snapshots to hand to other workers before expanding, straight over their peer ports. */
      send: { to: number; ids: number[] }[];
      /** Workers whose hand-overs this step receives, in order; the result says the ids they were stored under. */
      recv: number[];
    }
  | { op: "peers"; ports: (MessagePort | null)[] }
  | { op: "report"; id: number; plan: PlanStep[]; held: boolean }
  | { op: "stop" };

const init = workerData as WorkerInit;
const cfg = { ...DEFAULT_BOT_CONFIG, ...init.cfg } as BotConfig;
const sim = makeSim(init.level ?? (await loadBotLevel(init.levelId)), loadObjectTable(), init.seed !== undefined ? { seed: init.seed } : undefined);
if (init.prefix && init.from !== null && !playPrefix(sim, init.prefix, init.from)) throw new Error("the prefix dies before the start");
const platformer = sim.level.header.platformer;
const twoPlayer = sim.level.header.twoPlayer;
const moves = new MoveSet(platformer ? PLATFORMER_BRANCHES : CLASSIC_BRANCHES);
const clearanceIndex = new ClearanceIndex(sim, cfg.lookaheadUnits);
const guide = platformer ? new PlatformerGuide(sim) : null;
const rank = makeRanker(sim, cfg, clearanceIndex, guide);

const snaps = new Map<number, SimSnapshot>();
/** Each snapshot's splitModesSince, for cfg.matchModes; none while the players match. */
const modesSince = new WeakMap<SimSnapshot, number>();
let nextId = 0;
const store = (s: SimSnapshot): number => {
  snaps.set(nextId, s);
  return nextId++;
};
store(sim.snapshot());

function snapOf(id: number): SimSnapshot {
  const s = snaps.get(id);
  if (!s) throw new Error(`no snapshot ${id}`);
  return s;
}

function tooLongSplit(since: number | undefined): boolean {
  return since !== undefined && sim.tick - since > cfg.matchModes!;
}

function expand(req: Int32Array): Omit<ExpandResult, "imported"> {
  const D = req[0];
  const count = req[1];
  const nodes = 3; // numbers per node in the request
  const lists = new Array<readonly Move[]>(count);
  let n = 0;
  for (let i = 0; i < count; i++) {
    const at = 3 + i * nodes;
    lists[i] = moves.of(req[at + 1] === 1, moves.at(req[at + 2]));
    n += lists[i].length;
  }
  const num = new Float64Array(n * EXPAND_FIELDS);
  const keys: string[] = [];
  let used = 0;
  let k = 0;
  for (let i = 0; i < count; i++) {
    const snap = snapOf(req[3 + i * nodes]);
    const parentSince = modesSince.get(snap);
    for (const move of lists[i]) {
      sim.restore(snap);
      const stepped = stepWindow(sim, twoPlayer, move, D);
      used += stepped;
      const st = sim.state;
      const o = k * EXPAND_FIELDS;
      num[o + F_STEPPED] = stepped;
      num[o + F_X] = st.x;
      num[o + F_Y] = st.y;
      num[o + F_CHILD] = -1;
      if (st.finished) num[o + F_OUTCOME] = 2;
      else if (st.dead) num[o + F_OUTCOME] = 1;
      else if (cfg.normalSizeAfter !== undefined && st.mini && st.x > cfg.normalSizeAfter) num[o + F_OUTCOME] = 3;
      else if (missesRequiredMode(cfg, st)) num[o + F_OUTCOME] = 3;
      else if (overItemLimit(cfg, sim)) num[o + F_OUTCOME] = 3;
      else if (cfg.matchModes !== undefined && tooLongSplit(splitModesSince(sim, parentSince, stepped))) num[o + F_OUTCOME] = 3;
      else {
        const since = splitModesSince(sim, parentSince, stepped);
        keys.push(bucketKey(sim, move.input, platformer, move.input2));
        const shape = childShape(sim, twoPlayer);
        num[o + F_FORM] = shape.form;
        if (shape.split) {
          num[o + F_SPLIT] = 1;
          num[o + F_Y2] = shape.y2!;
          num[o + F_FORM2] = shape.form2!;
        }
        const r = rank(move.input, move.input2);
        used += r.used;
        num[o + F_SCORE] = r.score;
        const child = r.snap ?? sim.snapshot();
        if (since !== undefined) modesSince.set(child, since);
        num[o + F_CHILD] = store(child);
      }
      k++;
    }
  }
  return { num, keys: keys.join(KEY_SEPARATOR), used };
}

/**
 * Snapshots moving between workers go over a port per pair of workers, so a
 * step that rebalances the beam costs no more round trips than one that does
 * not. A port carries one hand-over per step at most, in step order, so the
 * next one waiting on a port is the one this step expects.
 */
const inbox: { items: ExportedSnapshot[][]; waiting: ((items: ExportedSnapshot[]) => void) | null }[] = [];
let peers: (MessagePort | null)[] = [];

function receive(from: number): Promise<ExportedSnapshot[]> {
  const box = inbox[from];
  if (box.items.length > 0) return Promise.resolve(box.items.shift()!);
  return new Promise((resolve) => {
    box.waiting = resolve;
  });
}

async function handle(msg: WorkerRequest): Promise<unknown> {
  switch (msg.op) {
    case "expand": {
      const { req } = msg;
      // Hand-overs first: another worker may be waiting on them.
      for (const { to, ids } of msg.send)
        peers[to]!.postMessage(
          ids.map((id) => {
            const s = snapOf(id);
            const e = exportSnapshot(sim, s);
            const since = modesSince.get(s);
            if (since !== undefined) e.modesSince = since;
            return e;
          }),
        );
      const imported: number[] = [];
      for (const from of msg.recv)
        for (const e of await receive(from)) {
          const s = importSnapshot(sim, e);
          if (e.modesSince !== undefined) modesSince.set(s, e.modesSince);
          imported.push(store(s));
        }
      for (let i = 3 + req[1] * 3; i < req.length; i++) snaps.delete(req[i]);
      for (let i = 0; i < req[1]; i++) {
        const at = 3 + i * 3;
        if (req[at] < 0) req[at] = imported[-req[at] - 1];
      }
      return { ...expand(req), imported };
    }
    case "peers":
      peers = msg.ports;
      peers.forEach((port, from) => {
        inbox[from] = { items: [], waiting: null };
        port?.on("message", (items: ExportedSnapshot[]) => {
          const box = inbox[from];
          if (box.waiting) {
            const resolve = box.waiting;
            box.waiting = null;
            resolve(items);
          } else box.items.push(items);
        });
      });
      return null;
    case "report": {
      const capture = msg.plan.length ? captureTrace(sim, snapOf(msg.id), msg.plan) : (sim.restore(snapOf(msg.id)), { trace: [], nearMisses: [] });
      return reportFromState(sim, msg.held, capture);
    }
    case "stop":
      process.exit(0);
  }
}

// One request at a time, in the order they came: an expansion waiting on a
// hand-over must not let the next request run before it.
let queue: Promise<void> = Promise.resolve();
parentPort!.on("message", ({ id, msg }: { id: number; msg: WorkerRequest }) => {
  queue = queue.then(async () => {
    try {
      const value = await handle(msg);
      // An expansion's numbers are handed over, not copied.
      const transfer = msg.op === "expand" ? [(value as ExpandResult).num.buffer as ArrayBuffer] : [];
      parentPort!.postMessage({ id, ok: true, value }, transfer);
    } catch (e) {
      parentPort!.postMessage({ id, ok: false, error: e instanceof Error ? e.stack : String(e) });
    }
  });
});
parentPort!.postMessage({ id: -1, ok: true, value: { x: sim.state.x, y: sim.state.y, hash: sim.stateHash(), tick: sim.tick } });
