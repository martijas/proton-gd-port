// A Stop, Pause or Resume trigger aimed at a group that holds an SFX trigger
// cuts every sound that trigger has started, at once, and the trigger's list
// of sounds starts again. A control id does not reach it.
// [gdp GJBaseGameLayer::stopSFXTrigger, gd-ida-decomp.cpp:446779-446817, from
//  controlTriggersInGroup :468401-468404; the list filled by
//  activateSFXTrigger :447212-447217; FMODAudioEngine::stopChannel
//  :72072-72074]

import { test } from "node:test";
import assert from "node:assert/strict";
import type { MusicOut, SfxOut, VoicePlay } from "../src/audio/levelAudio";
import { LevelAudio } from "../src/audio/levelAudio";
import { AudioScript } from "../src/audio/script";
import { audioParams } from "../src/audio/triggerAudio";
import { NO_INPUT, type Sim } from "../src/physics/types";
import { emptyLevel, simOn, type Placed } from "./levelKit";

type Call = [string, ...unknown[]];
type Grouped = Placed & { groups?: number[] };

/** A recorder that answers every call of the interface and notes it. */
function recorder<T extends object>(answers: Record<string, (...a: never[]) => unknown>): { out: T; calls: Call[] } {
  const calls: Call[] = [];
  const out = new Proxy({} as T, {
    get: (_t, name: string) => (...args: unknown[]) => {
      calls.push([name, ...args]);
      return (answers[name] as ((...a: unknown[]) => unknown) | undefined)?.(...args);
    },
  });
  return { out, calls };
}

interface Rig {
  sim: Sim;
  la: LevelAudio;
  calls: Call[];
  plays(): Array<[number, VoicePlay]>;
  stops(): Call[];
}

function rig(placed: Grouped[], lengths: Record<string, number> = {}): Rig {
  const level = emptyLevel(placed);
  const first = level.objects.length - placed.length;
  placed.forEach((e, k) => {
    if (e.groups) level.objects[first + k].groups = e.groups;
  });
  const sim = simOn(level);
  const voices = new Set<number>();
  const music = recorder<MusicOut>({ playing: () => null });
  const sfx = recorder<SfxOut>({
    play: ((voice: number) => void voices.add(voice)) as never,
    stop: ((voice: number, afterLoop: boolean) => void (afterLoop || voices.delete(voice))) as never,
    stopAll: () => voices.clear(),
    playing: ((voice: number) => voices.has(voice)) as never,
    lengthMs: ((name: string) => lengths[name] ?? 0) as never,
  });
  const la = new LevelAudio(level, 1, "audio/music/StereoMadness.mp3", music.out, sfx.out);
  la.startAttempt(sim, false);
  sfx.calls.length = 0;
  return {
    sim,
    la,
    calls: sfx.calls,
    plays: () => sfx.calls.filter((c) => c[0] === "play").map((c) => [c[1] as number, c[2] as VoicePlay]),
    stops: () => sfx.calls.filter((c) => c[0] === "stop"),
  };
}

function steps(r: Rig, n: number): void {
  for (let i = 0; i < n; i++) {
    r.sim.step(NO_INPUT);
    r.la.update(r.sim, [0, 0]);
  }
}

const SFX = 3602;
const STOP = 1616;
const LOOP = { 392: "5", 413: "1", 406: "1" };

function stop(x: number, target: number, mode: number, byControl = false): Grouped {
  const props: Record<number, string> = { 51: String(target), 580: String(mode) };
  if (byControl) props[535] = "1";
  return { id: STOP, x, y: 300, props };
}

test("a Stop trigger on an SFX trigger's group stops the sound it started, at once", () => {
  const r = rig([{ id: SFX, x: 200, y: 300, props: LOOP, groups: [9] }, stop(400, 9, 0)]);
  steps(r, 200);
  const [voice] = r.plays()[0];
  assert.deepEqual(r.stops(), []);
  steps(r, 400);
  assert.deepEqual(r.stops(), [["stop", voice, false]]);
  assert.deepEqual(r.sim.triggers.events.map((e) => e.kind), ["sfx", "sfxStop"]);
});

test("Pause and Resume stop it too: the game does not look at the mode", () => {
  for (const mode of [1, 2]) {
    const r = rig([{ id: SFX, x: 200, y: 300, props: LOOP, groups: [9] }, stop(400, 9, mode)]);
    steps(r, 600);
    assert.deepEqual(r.stops(), [["stop", r.plays()[0][0], false]], `mode ${mode}`);
  }
});

test("every sound the trigger started goes, and no other trigger's", () => {
  const r = rig([
    // Spawned twice; the other SFX trigger is in no group.
    { id: SFX, x: 200, y: 300, props: { ...LOOP, 62: "1", 87: "1" }, groups: [9] },
    { id: 1268, x: 250, y: 300, props: { 51: "9" } },
    { id: 1268, x: 300, y: 300, props: { 51: "9" } },
    { id: SFX, x: 260, y: 300, props: { ...LOOP, 392: "6" } },
    stop(450, 9, 0),
  ]);
  steps(r, 600);
  const plays = r.plays();
  const mine = plays.filter(([, v]) => v.name === "s5").map(([voice]) => voice);
  assert.equal(mine.length, 2);
  assert.equal(plays.length, 3);
  assert.deepEqual(r.stops(), mine.map((voice) => ["stop", voice, false]));
});

test("a control id does not reach an SFX trigger", () => {
  const r = rig([{ id: SFX, x: 200, y: 300, props: { ...LOOP, 534: "9" }, groups: [9] }, stop(400, 9, 0, true)]);
  steps(r, 600);
  assert.equal(r.plays().length, 1);
  assert.deepEqual(r.stops(), []);
  assert.deepEqual(r.sim.triggers.events.map((e) => e.kind), ["sfx"]);
});

test("a stopped sound stays stopped on a respawn, and one started after the stop plays on", () => {
  const r = rig(
    [
      { id: SFX, x: 200, y: 300, props: LOOP, groups: [9] },
      stop(400, 9, 0),
      { id: SFX, x: 500, y: 300, props: { ...LOOP, 392: "6" }, groups: [9] },
    ],
    { s5: 3000, s6: 3000 },
  );
  steps(r, 720);
  const checkpoint = r.sim.snapshot();
  steps(r, 30);
  r.calls.length = 0;
  r.la.respawn(r.sim, false, r.sim.respawnFrom(checkpoint));
  assert.deepEqual(r.plays().map(([, v]) => v.name), ["s6"]);
});

test("the trigger's list starts again after a stop: the next stop takes only what came since", () => {
  const level = emptyLevel([{ id: SFX, x: 0, y: 0, props: LOOP }]);
  const p = audioParams(level.objects[level.objects.length - 1]);
  const script = new AudioScript(new Map([[9, [p.object]]]));
  const sound = (seq: number, at: number): number => {
    const voice = script.newVoice();
    script.log.push({ kind: "sfx", seq, at, p, voice, stamp: null, replaced: null, preset: null });
    return voice;
  };
  const a = sound(0, 0.1);
  const b = sound(1, 0.2);
  assert.deepEqual(script.voicesOfTrigger(p.object), [a, b]);
  script.log.push({ kind: "sfxStop", seq: 2, at: 0.3, p, voices: script.voicesOfTrigger(p.object) });
  assert.deepEqual(script.voicesOfTrigger(p.object), []);
  // An Edit SFX by trigger group reads the same list.
  assert.deepEqual(script.voicesOfTriggerGroup(9), []);
  const c = sound(3, 0.4);
  assert.deepEqual(script.voicesOfTrigger(p.object), [c]);
  assert.deepEqual(script.voicesOfTriggerGroup(9), [c]);
  const lengthOf = (): number => 0;
  const records = script.voices();
  assert.equal(script.voiceAt(records[0], 0.25, lengthOf).alive, true);
  assert.equal(script.voiceAt(records[0], 0.35, lengthOf).alive, false);
  assert.equal(script.voiceAt(records[1], 0.35, lengthOf).alive, false);
  assert.equal(script.voiceAt(records[2], 0.5, lengthOf).alive, true);
});

test("a stop while a start position loads cuts nothing: the trigger has started no sound yet", () => {
  const level = emptyLevel([{ id: SFX, x: 0, y: 0, props: LOOP }]);
  const index = level.objects.length - 1;
  const music = recorder<MusicOut>({ playing: () => null });
  const sfx = recorder<SfxOut>({ lengthMs: () => 0, playing: () => true });
  const la = new LevelAudio(level, 1, null, music.out, sfx.out);
  // A sim as a start position's warm-up left it: the SFX noted, then the stop.
  const events = [
    { tick: 0, kind: "sfx", id: 5, object: index, at: 0 },
    { tick: 0, kind: "sfxStop", id: 0, object: index, at: 0 },
  ];
  const sim = {
    startPosition: 0,
    spoofedStart: false,
    events: [],
    end: null,
    state: { x: 0, y: 0 },
    state2: null,
    level,
    triggers: { events, musicTime: 0, visual: { options: {} } },
  } as unknown as Sim;
  la.startAttempt(sim, false, 0);
  assert.deepEqual(sfx.calls.filter((c) => c[0] === "play").map((c) => (c[2] as VoicePlay).name), ["s5"]);
  assert.deepEqual(sfx.calls.filter((c) => c[0] === "stop"), []);
});
