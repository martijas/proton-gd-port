// solve() spread over worker threads (botWorker.ts).
//
// The workers hold the snapshots and do the stepping and scoring; this thread
// keeps the beam, the lineages and the checkpoint ring, and makes every
// decision in the same order solve() makes it, so the two find the same
// inputs. A node's snapshot stays on the worker that made it, and so do its
// children; when one worker ends up with far more of the beam than the rest
// (after a dead end narrows the search to one line), snapshots are moved,
// from worker to worker over their own ports as part of the step's expansion.
//
// In a two-player level's dual the players are split (see MoveSet): a node's
// children are every pairing of player 1's input with player 2's, and the
// workers are told each node's split and player 2's input so they step the
// same moves this thread expects, in the same order.

import { MessageChannel, Worker, type MessagePort, type Transferable } from "node:worker_threads";
import { availableParallelism, freemem } from "node:os";
import type { Level } from "../src/level/types";
import type { Sim, SimSnapshot } from "../src/physics/types";
import {
  CLASSIC_BRANCHES,
  DEFAULT_BOT_CONFIG,
  MoveSet,
  PLATFORMER_BRANCHES,
  RELEASE,
  bubbleMaxX,
  materializeInputs,
  moveEvents,
  planFromCheckpoint,
  rootNode,
  selectDiverse,
  stopRequested,
  stopSignal,
  type BotConfig,
  type Checkpoint,
  type DeathReport,
  type Lineage,
  type MacroInput,
  type Node,
  type PlanStep,
  type SolveResult,
} from "./bot";
import type { WorkerInit, WorkerRequest } from "./botWorker";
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

export interface ParallelOptions {
  threads: number;
  levelId: number;
  /** The level, when the workers cannot load `levelId` themselves (a test's hand-built level). */
  level?: Level;
  seed?: number;
  /** The inputs played before the solve starts, and the tick they were played to (--from). */
  prefix?: MacroInput[];
  from?: number;
}

/** A node's snapshot: which worker holds it, under which id. Shared by every Node that refers to it. */
interface Handle {
  w: number;
  id: number;
  refs: number;
}

class Pool {
  private readonly workers: Worker[] = [];
  private readonly pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>[] = [];
  private nextReq = 0;
  readonly free: number[][] = [];

  private constructor() {}

  static async start(threads: number, init: WorkerInit): Promise<{ pool: Pool; starts: { x: number; y: number; hash: number; tick: number }[] }> {
    const pool = new Pool();
    const ready: Promise<{ x: number; y: number; hash: number; tick: number }>[] = [];
    for (let i = 0; i < threads; i++) {
      // V8's default heap cap for a worker (about 4 GB) is too small for one
      // that holds a big share of a wide beam on a level with many moving
      // objects (Dash at W=1024). The machine's memory is the real limit,
      // and run-bot's memory guard stops the search cleanly before it.
      const w = new Worker(new URL("./botWorker.mjs", import.meta.url), {
        workerData: init,
        execArgv: [],
        resourceLimits: { maxOldGenerationSizeMb: 16384 },
      });
      const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
      pool.workers.push(w);
      pool.pending.push(pending);
      pool.free.push([]);
      ready.push(
        new Promise((resolve, reject) => {
          w.on("message", (m: { id: number; ok: boolean; value?: unknown; error?: string }) => {
            if (m.id === -1) return resolve(m.value as { x: number; y: number; hash: number; tick: number });
            const p = pending.get(m.id);
            if (!p) return;
            pending.delete(m.id);
            if (m.ok) p.resolve(m.value);
            else p.reject(new Error(`worker ${i}: ${m.error}`));
          });
          w.on("error", (e) => {
            reject(e);
            for (const p of pending.values()) p.reject(e);
          });
        }),
      );
    }
    const starts = await Promise.all(ready);
    // A port between every pair of workers, for moving snapshots without this thread.
    const ports: (MessagePort | null)[][] = Array.from({ length: threads }, () => new Array(threads).fill(null));
    for (let a = 0; a < threads; a++) {
      for (let b = a + 1; b < threads; b++) {
        const { port1, port2 } = new MessageChannel();
        ports[a][b] = port1;
        ports[b][a] = port2;
      }
    }
    await Promise.all(ports.map((list, w) => pool.call(w, { op: "peers", ports: list }, list.filter((p) => p !== null))));
    return { pool, starts };
  }

  get size(): number {
    return this.workers.length;
  }

  call<T>(w: number, msg: WorkerRequest, transfer: Transferable[] = []): Promise<T> {
    const id = this.nextReq++;
    return new Promise<T>((resolve, reject) => {
      this.pending[w].set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.workers[w].postMessage({ id, msg }, transfer);
    });
  }

  async stop(): Promise<void> {
    await Promise.all(this.workers.map((w) => w.terminate()));
  }
}

/**
 * Roughly what one worker needs for a level: its own sim, and the snapshots
 * of the beam and the checkpoint ring it holds, which grow with the level's
 * trigger state. GRIEF (189k objects) takes about 1.1 GB a worker a minute
 * in, and more once dead ends widen the beam.
 */
export function workerBytes(level: Level): number {
  return 128e6 + level.objects.length * 6e3;
}

/**
 * One worker per hardware thread, as many as three quarters of the free
 * memory holds: 32 workers on GRIEF would take 40 GB or more.
 */
export function defaultThreads(level: Level): { threads: number; memoryBound: boolean } {
  const cores = Math.max(1, availableParallelism());
  const fits = Math.max(1, Math.floor((freemem() * 0.75) / workerBytes(level)));
  return { threads: Math.min(cores, fits), memoryBound: fits < cores };
}

const handleOf = (n: Node): Handle => n.snap as unknown as Handle;

export async function solveParallel(sim: Sim, overrides: Partial<BotConfig>, opts: ParallelOptions): Promise<SolveResult> {
  const cfg: BotConfig = { ...DEFAULT_BOT_CONFIG, ...overrides };
  const t0 = performance.now();
  const platformer = sim.level.header.platformer;
  const moves = new MoveSet(platformer ? PLATFORMER_BRANCHES : CLASSIC_BRANCHES);
  const { log, onDeadEnd, ...plainCfg } = cfg;
  const { pool, starts } = await Pool.start(opts.threads, {
    levelId: opts.levelId,
    level: opts.level ?? null,
    seed: opts.seed,
    prefix: opts.prefix ?? null,
    from: opts.from ?? null,
    cfg: plainCfg,
  });
  for (const s of starts) {
    if (s.tick !== sim.tick || s.x !== sim.state.x || s.y !== sim.state.y || s.hash !== sim.stateHash()) {
      await pool.stop();
      throw new Error("a worker's sim does not start where this one does");
    }
  }
  log?.(`${opts.threads} worker threads ready in ${((performance.now() - t0) / 1000).toFixed(1)}s`);
  try {
    return await search();
  } finally {
    await pool.stop();
  }

  async function search(): Promise<SolveResult> {
    const k = pool.size;
    const retain = (n: Node): void => {
      handleOf(n).refs++;
    };
    const release = (n: Node): void => {
      const h = handleOf(n);
      if (--h.refs === 0) pool.free[h.w].push(h.id);
    };
    const drop = (h: Handle): void => {
      if (h.refs === 0) pool.free[h.w].push(h.id);
    };

    const startTick = sim.tick;
    const root: Lineage = { parent: null, tick: startTick, input: RELEASE, input2: null, ticks: 0, events: null, subtreeMaxX: sim.state.x };
    const rootHandle: Handle = { w: 0, id: 0, refs: 0 };
    let beam: Node[] = [rootNode(sim, rootHandle as unknown as SimSnapshot, root)];
    beam.forEach(retain);
    for (let w = 1; w < k; w++) pool.free[w].push(0);
    const setBeam = (next: Node[]): void => {
      next.forEach(retain);
      beam.forEach(release);
      beam = next;
    };

    let tick = startTick;
    let used = 0;
    let nodes = 0;
    let W = cfg.W;
    let D = cfg.D;
    let backoff = cfg.checkpointEvery;
    let furthestTick = startTick;
    let deadEndFrontier = Number.NEGATIVE_INFINITY;
    let lastCheckpointTick = startTick - cfg.checkpointEvery;
    const ring: Checkpoint[] = [];
    const dropRing = (from: number): void => {
      for (const cp of ring.splice(from)) cp.beam.forEach(release);
    };
    let best: { report: DeathReport; lineage: Lineage } | null = null;
    let stopReason: SolveResult["stopReason"] = "dead end";
    let focusedOn: Lineage | null = null;

    const focusNode = (death: Lineage): { ringIdx: number; node: Node } | null => {
      for (let i = ring.length - 1; i >= 0; i--) {
        const cp = ring[i];
        if (cp.tick > death.tick - cfg.focusBack) continue;
        let cur: Lineage | null = death;
        while (cur && cur.tick > cp.tick) cur = cur.parent;
        if (!cur) return null;
        cp.byLineage ??= new Map(cp.beam.map((n) => [n.lineage, n]));
        const node = cp.byLineage.get(cur);
        return node ? { ringIdx: i, node } : null;
      }
      return null;
    };

    const latestCheckpoint = (): Checkpoint | null => {
      for (let i = ring.length - 1; i >= 0; i--) if (ring[i].tick <= tick) return ring[i];
      return null;
    };

    const report = (from: Handle, plan: PlanStep[], held: boolean): Promise<DeathReport> =>
      pool.call<DeathReport>(from.w, { op: "report", id: from.id, plan, held });

    const reportFor = (parent: Node, lineage: Lineage, held: boolean): Promise<DeathReport> => {
      const cp = latestCheckpoint();
      const viaCp = cp ? planFromCheckpoint(cp, lineage) : null;
      if (viaCp) return report(handleOf(viaCp.node), viaCp.plan, held);
      return report(handleOf(parent), [{ input: lineage.input, input2: lineage.input2, ticks: lineage.ticks }], held);
    };

    const finish = (completed: boolean, lineage: Lineage | null, rep0: DeathReport | null): SolveResult => {
      const wallMs = performance.now() - t0;
      const empty: DeathReport = {
        furthest: { tick, x: 0, y: 0, mode: sim.state.mode, held: false },
        bestX: 0,
        bestPercent: 0,
        killer: null,
        playerRect: null,
        trace: [],
        nearMisses: [],
      };
      const rep = rep0 ?? empty;
      return {
        ...rep,
        completed,
        ticks: rep.furthest.tick,
        inputs: lineage ? materializeInputs(lineage) : [],
        simTicksUsed: used,
        nodes,
        wallMs,
        stopReason: completed ? "completed" : stopReason,
      };
    };

    /**
     * Which snapshots to move off a worker holding much more than its share
     * of the beam, and where to. The moves ride along with this step's
     * expansion: the holder hands each one straight to its new worker, which
     * expands it there.
     */
    const balance = (): Map<Handle, number> => {
      const plan = new Map<Handle, number>();
      if (beam.length < 2 * k) return plan;
      const target = Math.ceil(beam.length / k);
      const byWorker: Node[][] = Array.from({ length: k }, () => []);
      for (const n of beam) byWorker[handleOf(n).w].push(n);
      if (Math.max(...byWorker.map((l) => l.length)) <= target * 1.25) return plan;
      const surplus: Node[] = [];
      for (const list of byWorker) if (list.length > target) surplus.push(...list.slice(target));
      let si = 0;
      for (let w = 0; w < k && si < surplus.length; w++) {
        for (let room = target - byWorker[w].length; room > 0 && si < surplus.length; room--) {
          const h = handleOf(surplus[si++]);
          if (!plan.has(h)) plan.set(h, w);
        }
      }
      return plan;
    };

    for (;;) {
      if (used >= cfg.maxTicks) {
        stopReason = "tick budget";
        break;
      }
      if (performance.now() - t0 > cfg.maxWallMs) {
        stopReason = "wall clock";
        break;
      }
      if (stopRequested()) {
        stopReason = stopSignal.reason;
        break;
      }
      if (tick - lastCheckpointTick >= cfg.checkpointEvery) {
        beam.forEach(retain);
        ring.push({ tick, beam, byLineage: null });
        if (ring.length > cfg.ringSize) ring.shift()!.beam.forEach(release);
        lastCheckpointTick = tick;
      }
      if (tick > furthestTick) furthestTick = tick;
      if (tick > deadEndFrontier + cfg.checkpointEvery) {
        backoff = cfg.checkpointEvery;
        deadEndFrontier = Number.NEGATIVE_INFINITY;
      }

      const moving = balance();
      // Each worker's request: see WorkerRequest "expand".
      const send: { to: number; ids: number[] }[][] = Array.from({ length: k }, () => []);
      const recv: number[][] = Array.from({ length: k }, () => []);
      /** A moving snapshot's place among those its new worker receives this step. */
      const arrival = new Map<Handle, number>();
      {
        const bySource = new Map<string, Handle[]>();
        for (const [h, to] of moving) {
          const key = `${h.w}>${to}`;
          (bySource.get(key) ?? bySource.set(key, []).get(key)!).push(h);
        }
        const received = new Array<number>(k).fill(0);
        for (const [key, handles] of bySource) {
          const [from, to] = key.split(">").map(Number);
          send[from].push({ to, ids: handles.map((h) => h.id) });
          recv[to].push(from);
          for (const h of handles) arrival.set(h, received[to]++);
        }
      }
      const workerOf = (n: Node): number => moving.get(handleOf(n)) ?? handleOf(n).w;
      const counts = new Array<number>(k).fill(0);
      for (const n of beam) counts[workerOf(n)]++;
      const reqs = counts.map((c, w) => {
        const req = new Int32Array(3 + c * 3 + pool.free[w].length);
        req[0] = D;
        req[1] = c;
        req[2] = pool.free[w].length;
        req.set(pool.free[w].splice(0), 3 + c * 3);
        return req;
      });
      const filled = new Array<number>(k).fill(0);
      const children = new Array<number>(k).fill(0);
      // Where each node's children start in its worker's result. (Their keys come in the same order, alive ones only.)
      const where: { w: number; at: number }[] = beam.map((n) => {
        const h = handleOf(n);
        const w = workerOf(n);
        const o = 3 + filled[w]++ * 3;
        const req = reqs[w];
        const arrived = arrival.get(h);
        req[o] = arrived === undefined ? h.id : -(arrived + 1);
        req[o + 1] = n.split ? 1 : 0;
        req[o + 2] = moves.indexOf(n.input2);
        const at = children[w];
        children[w] += moves.of(n.split, n.input2).length;
        return { w, at };
      });
      const results = await Promise.all(
        reqs.map((req, w) =>
          req.length > 3 || send[w].length > 0
            ? pool.call<ExpandResult>(w, { op: "expand", req, send: send[w], recv: recv[w] }, [req.buffer])
            : null,
        ),
      );
      // The moved snapshots now live on their new workers; the old copies go next step.
      for (const [h, to] of moving) {
        pool.free[h.w].push(h.id);
        h.w = to;
        h.id = results[to]!.imported[arrival.get(h)!];
      }
      const keysOf: string[][] = results.map((r) => (r && r.keys.length ? r.keys.split(KEY_SEPARATOR) : []));
      const nextKey = new Array<number>(k).fill(0);
      for (const r of results) if (r) {
        used += r.used;
        nodes += r.num.length / EXPAND_FIELDS;
      }

      const next: Node[] = [];
      const seen = new Map<string, number>();
      for (let bi = 0; bi < beam.length; bi++) {
        const node = beam[bi];
        const { w, at } = where[bi];
        const r = results[w]!;
        const list = moves.of(node.split, node.input2);
        for (let b = 0; b < list.length; b++) {
          const move = list[b];
          const { input, input2 } = move;
          const o = (at + b) * EXPAND_FIELDS;
          const num = r.num;
          const stepped = num[o + F_STEPPED];
          const x = num[o + F_X];
          const lineage: Lineage = {
            parent: node.lineage,
            tick: tick + stepped,
            input,
            input2,
            ticks: stepped,
            events: moveEvents(node, move, tick),
            subtreeMaxX: x,
          };
          const outcome = num[o + F_OUTCOME];
          if (outcome === 2) {
            bubbleMaxX(node.lineage, x);
            return finish(true, lineage, await reportFor(node, lineage, input.jump));
          }
          if (outcome === 1) {
            bubbleMaxX(node.lineage, x);
            if (!best || x > best.report.bestX) best = { report: await reportFor(node, lineage, input.jump), lineage };
            continue;
          }
          if (outcome === 3) continue;
          const childHandle: Handle = { w, id: num[o + F_CHILD], refs: 0 };
          const key = keysOf[w][nextKey[w]++];
          const score = num[o + F_SCORE];
          const prevIdx = seen.get(key);
          if (prevIdx !== undefined && next[prevIdx].score >= score) {
            drop(childHandle);
            continue;
          }
          const child: Node = {
            snap: childHandle as unknown as SimSnapshot,
            input,
            input2,
            lineage,
            score,
            split: num[o + F_SPLIT] === 1,
            y: num[o + F_Y],
            form: num[o + F_FORM],
            ...(num[o + F_SPLIT] === 1 ? { y2: num[o + F_Y2], form2: num[o + F_FORM2] } : {}),
          };
          if (prevIdx !== undefined) {
            drop(handleOf(next[prevIdx]));
            next[prevIdx] = child;
          } else {
            seen.set(key, next.length);
            next.push(child);
          }
        }
      }

      if (next.length === 0) {
        const focus = best && cfg.focusBack > 0 && best.lineage !== focusedOn ? focusNode(best.lineage) : null;
        if (focus) {
          focusedOn = best!.lineage;
          const deadTick = tick;
          setBeam([focus.node]);
          dropRing(focus.ringIdx + 1);
          tick = ring[focus.ringIdx].tick;
          lastCheckpointTick = tick;
          log?.(`dead end at tick ${deadTick} → focusing on the furthest death's line from tick ${tick}`);
          continue;
        }
        let cpIdx = -1;
        for (let i = ring.length - 1; i >= 0; i--) {
          if (ring[i].tick <= tick - backoff) {
            cpIdx = i;
            break;
          }
        }
        if (cpIdx < 0 && ring.length > 0) cpIdx = 0;
        if (cpIdx < 0 || backoff > cfg.maxBackoff) {
          stopReason = "dead end";
          break;
        }
        const cp = ring[cpIdx];
        const deadTick = tick;
        deadEndFrontier = Math.max(deadEndFrontier, furthestTick);
        setBeam([...cp.beam].sort((a, b) => b.lineage.subtreeMaxX - a.lineage.subtreeMaxX));
        dropRing(cpIdx + 1);
        tick = cp.tick;
        lastCheckpointTick = cp.tick;
        backoff *= 2;
        W = Math.min(W * 2, cfg.maxW);
        D = Math.max(1, D >> 1);
        const fd = best?.report;
        const fdText = fd
          ? `; furthest death at tick ${fd.furthest.tick} (${fd.furthest.x.toFixed(2)},${fd.furthest.y.toFixed(2)}) ${fd.furthest.mode}` +
            (fd.killer ? ` by #${fd.killer.index} (obj ${fd.killer.id})` : "")
          : "";
        log?.(`dead end at tick ${deadTick} → reopening ${beam.length} nodes at tick ${cp.tick} (W=${W}, D=${D}, next backoff ${backoff})${fdText}`);
        if (best && onDeadEnd) onDeadEnd(materializeInputs(best.lineage));
        continue;
      }

      next.sort((a, b) => b.score - a.score);
      const kept = selectDiverse(next, W, cfg.diversityCap);
      setBeam(kept);
      for (const n of next) drop(handleOf(n));
      tick += D;
    }

    if (best) return finish(false, best.lineage, best.report);
    const lead = beam.reduce((a, b) => (b.lineage.subtreeMaxX > a.lineage.subtreeMaxX ? b : a), beam[0]);
    return finish(false, lead.lineage, await report(handleOf(lead), [], lead.input.jump));
  }
}
