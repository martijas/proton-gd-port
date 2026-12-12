// Key bindings: which keys do what in a level, and the player's own changes.
//
// The game keeps a table of actions, each with the chords (a key and its
// modifiers) bound to it, and loads its defaults on first run. The port keeps
// only the keyboard half: a chord here is a KeyboardEvent.code with Ctrl, Alt
// and Shift, written "Ctrl+KeyR". The save keeps the player's table under
// `keybinds` once they change anything; until then the defaults apply.
//
// Who reads this: the level's input (engine/loop.ts: jump and move) and the
// play screen (play.ts: restart, checkpoints, practice hitboxes) ask
// `actionsFor(save, event)` or `actionDown(save, held, action)` rather than
// testing key codes. Escape always pauses and is not bindable, as in the game.
//
// [2209 GJKeybindManager::loadDefaults, encodeChord, groupForAction,
//  groupsConflict, actionToString, chordToString;
//  KeybindingsLayer::getActionTable (the (action, tab) pairs)]

export type KeybindTable = Readonly<Record<number, readonly string[]>>;

/** The tabs the keybindings popup shows the port's actions on. */
export type KeybindTab = "gameplay" | "practice";

export interface KeybindAction {
  id: number;
  name: string;
  tab: KeybindTab;
}

/** Action ids, by what they do. [2209 GJKeybindManager::actionToString] */
export const ACTION = {
  musicUp: 1001,
  musicDown: 1002,
  sfxUp: 1004,
  sfxDown: 1005,
  jumpP1: 10001,
  jumpP2: 10002,
  leftP1: 10003,
  rightP1: 10004,
  leftP2: 10005,
  rightP2: 10006,
  placeCheckpoint: 10007,
  deleteCheckpoint: 10008,
  pause: 10009,
  restart: 10010,
  fullReset: 10011,
  practiceHitboxes: 10012,
  practiceMode: 10013,
  startPosPrev: 10016,
  startPosNext: 10017,
  startPosNone: 10018,
  autoCheckpoints: 10019,
  platformerCheckpoints: 10020,
  ignoreDamage: 10021,
  timeSpeedUp: 10022,
  timeSpeedDown: 10023,
  hitboxOnDeath: 10024,
  allDeathMarkers: 10025,
  globalDeathMarkers: 10026,
  localDeathMarkers: 10027,
  deathMarkerLabels: 10028,
  liveDeathMarkers: 10030,
  hitboxTrail: 10031,
  trailOnDeath: 10032,
} as const;

/**
 * The Gameplay and Practice tabs, in the game's order. The Editor, Tools and
 * View tabs are the editor's, which the port does not have.
 * [2209 KeybindingsLayer::getActionTable, tabs 0 and 1]
 */
export const ACTIONS: readonly KeybindAction[] = [
  { id: 10001, name: "Jump P1", tab: "gameplay" },
  { id: 10002, name: "Jump P2", tab: "gameplay" },
  { id: 10003, name: "Move Left P1", tab: "gameplay" },
  { id: 10004, name: "Move Right P1", tab: "gameplay" },
  { id: 10005, name: "Move Left P2", tab: "gameplay" },
  { id: 10006, name: "Move Right P2", tab: "gameplay" },
  { id: 10009, name: "Pause", tab: "gameplay" },
  { id: 10010, name: "Restart Level", tab: "gameplay" },
  { id: 10011, name: "Full Reset", tab: "gameplay" },
  { id: 10025, name: "All Death Markers", tab: "gameplay" },
  { id: 10026, name: "Global Death Markers", tab: "gameplay" },
  { id: 10027, name: "Local Death Markers", tab: "gameplay" },
  { id: 10028, name: "Death Marker Labels", tab: "gameplay" },
  { id: 10030, name: "Live Death Markers", tab: "gameplay" },
  { id: 1001, name: "Music Volume Up", tab: "gameplay" },
  { id: 1002, name: "Music Volume Down", tab: "gameplay" },
  { id: 1004, name: "SFX Volume Up", tab: "gameplay" },
  { id: 1005, name: "SFX Volume Down", tab: "gameplay" },
  { id: 10007, name: "Place Checkpoint", tab: "practice" },
  { id: 10008, name: "Delete Checkpoint", tab: "practice" },
  { id: 10012, name: "Practice Hitboxes", tab: "practice" },
  { id: 10013, name: "Practice Mode", tab: "practice" },
  { id: 10019, name: "Auto-Checkpoints", tab: "practice" },
  { id: 10020, name: "Platformer Checkpoints", tab: "practice" },
  { id: 10021, name: "Ignore Damage", tab: "practice" },
  { id: 10024, name: "Hitbox On Death", tab: "practice" },
  { id: 10031, name: "Hitbox Trail", tab: "practice" },
  { id: 10032, name: "Trail On Death", tab: "practice" },
  { id: 10016, name: "Start Pos: Previous", tab: "practice" },
  { id: 10017, name: "Start Pos: Next", tab: "practice" },
  { id: 10018, name: "Start Pos: None", tab: "practice" },
  { id: 10022, name: "Time Speed: Up", tab: "practice" },
  { id: 10023, name: "Time Speed: Down", tab: "practice" },
];

const KNOWN = new Set(ACTIONS.map((a) => a.id));

export function isKnownAction(id: number): boolean {
  return KNOWN.has(id);
}

export function actionName(id: number): string {
  return ACTIONS.find((a) => a.id === id)?.name ?? "?";
}

/**
 * The game's keyboard defaults. The game binds Space and W to Jump P1 and Up
 * to Jump P2 (W is the second player's in neither); Pause has no key (Escape
 * is wired in), and P is Practice Hitboxes.
 * [2209 GJKeybindManager::loadDefaults, the keyboard rows: 0x20 Space, 0x57 W,
 *  0x26 Up, 0x41 A, 0x44 D, 0x25 Left, 0x27 Right, 0x5a Z, 0x58 X, 0x52 R,
 *  Ctrl+0x52, 0x50 P]
 */
export const DEFAULT_KEYBINDS: KeybindTable = {
  10001: ["Space", "KeyW"],
  10002: ["ArrowUp"],
  10003: ["KeyA"],
  10004: ["KeyD"],
  10005: ["ArrowLeft"],
  10006: ["ArrowRight"],
  10007: ["KeyZ"],
  10008: ["KeyX"],
  10010: ["KeyR"],
  10011: ["Ctrl+KeyR"],
  10012: ["KeyP"],
};

/** Keys that are never bound: Escape belongs to the menus, and modifiers alone are not a chord. */
const UNBINDABLE = new Set(["Escape", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "ShiftLeft", "ShiftRight", "MetaLeft", "MetaRight", "OSLeft", "OSRight", "ContextMenu", "Unidentified", ""]);

export function isBindableCode(code: string): boolean {
  return !UNBINDABLE.has(code) && /^[A-Za-z0-9]{1,24}$/.test(code);
}

/** A chord as the save writes it. [2209 GJKeybindManager::encodeChord(key, ctrl, alt, shift)] */
export function encodeChord(code: string, ctrl = false, alt = false, shift = false): string {
  return `${ctrl ? "Ctrl+" : ""}${alt ? "Alt+" : ""}${shift ? "Shift+" : ""}${code}`;
}

export interface Chord {
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

export function parseChord(chord: string): Chord {
  const parts = chord.split("+");
  const code = parts.pop() ?? "";
  return { code, ctrl: parts.includes("Ctrl"), alt: parts.includes("Alt"), shift: parts.includes("Shift") };
}

/** The chord a key event makes. Meta counts as Ctrl, as Cmd does on a Mac. */
export function chordOf(e: { code: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean }): string {
  return encodeChord(e.code, !!(e.ctrlKey || e.metaKey), !!e.altKey, !!e.shiftKey);
}

/** A key's name as the chip shows it: "R", "1", "Up", "Space", "Numpad 4". [2209 GJKeybindManager::chordToString] */
export function keyLabel(code: string): string {
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  m = /^Arrow(Up|Down|Left|Right)$/.exec(code);
  if (m) return m[1];
  m = /^Numpad(.+)$/.exec(code);
  if (m) return `Num ${m[1]}`;
  const named: Record<string, string> = {
    Space: "Space",
    Enter: "Enter",
    Tab: "Tab",
    Backspace: "Backspace",
    Delete: "Delete",
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Comma: ",",
    Period: ".",
    Slash: "/",
    Backquote: "`",
    CapsLock: "Caps",
    PageUp: "PgUp",
    PageDown: "PgDn",
  };
  return named[code] ?? code;
}

/** A chord as the chip shows it: "Ctrl+R". */
export function chordLabel(chord: string): string {
  const c = parseChord(chord);
  return `${c.ctrl ? "Ctrl+" : ""}${c.alt ? "Alt+" : ""}${c.shift ? "Shift+" : ""}${keyLabel(c.code)}`;
}

/** An action's group: 0 for the global ones (volume), else its id over 10000. [2209 GJKeybindManager::groupForAction] */
export function groupForAction(id: number): number {
  return id < 1 ? 0 : Math.floor(id / 10000);
}

/** Whether two actions may not share a chord: the same group, or either is global. [2209 GJKeybindManager::groupsConflict] */
export function groupsConflict(a: number, b: number): boolean {
  return a === 0 || b === 0 || a === b;
}

/** The table in force: the save's, or the defaults. */
export function keybindsOf(save: { keybinds?: Record<string, string[]> }): KeybindTable {
  const own = save.keybinds;
  if (!own) return DEFAULT_KEYBINDS;
  const out: Record<number, readonly string[]> = {};
  for (const [id, chords] of Object.entries(own)) out[Number(id)] = chords;
  return out;
}

export function chordsFor(table: KeybindTable, action: number): readonly string[] {
  return table[action] ?? [];
}

/** Every action a chord is bound to. [2209 GJKeybindManager::actionsForChord] */
export function actionsForChord(table: KeybindTable, chord: string): number[] {
  const out: number[] = [];
  for (const [id, chords] of Object.entries(table)) if (chords.includes(chord)) out.push(Number(id));
  return out;
}

/** What a key going down does. */
export function actionsFor(save: { keybinds?: Record<string, string[]> }, e: Parameters<typeof chordOf>[0]): number[] {
  return actionsForChord(keybindsOf(save), chordOf(e));
}

/**
 * Whether an action is held, from the codes currently down. Held actions
 * (jump, move) take only their unmodified chords, so holding Shift does not
 * drop a jump.
 */
export function actionDown(save: { keybinds?: Record<string, string[]> }, held: ReadonlySet<string>, action: number): boolean {
  for (const chord of chordsFor(keybindsOf(save), action)) {
    const c = parseChord(chord);
    if (held.has(c.code)) return true;
  }
  return false;
}

/** The actions that already use a chord and would clash with `action`. [2209 KeybindCapturePopup::updateConflictLabel] */
export function conflictsFor(table: KeybindTable, action: number, chord: string): number[] {
  const group = groupForAction(action);
  return actionsForChord(table, chord).filter((other) => other !== action && groupsConflict(group, groupForAction(other)));
}

function copy(table: KeybindTable): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [id, chords] of Object.entries(table)) if (chords.length > 0) out[id] = [...chords];
  return out;
}

/**
 * The table with `chord` bound to `action`, and taken off every action it
 * clashed with ("Overrides ..."). A new object, so a cached table stays valid.
 * [2209 GJKeybindManager::bindChord]
 */
export function bindChord(table: KeybindTable, action: number, chord: string): Record<string, string[]> {
  const out = copy(table);
  for (const other of conflictsFor(table, action, chord)) {
    out[other] = (out[other] ?? []).filter((c) => c !== chord);
    if (out[other].length === 0) delete out[other];
  }
  const mine = out[action] ?? [];
  if (!mine.includes(chord)) out[action] = [...mine, chord];
  return out;
}

/** The table with `chord` taken off `action`. [2209 GJKeybindManager::unbindChord] */
export function unbindChord(table: KeybindTable, action: number, chord: string): Record<string, string[]> {
  const out = copy(table);
  out[action] = (out[action] ?? []).filter((c) => c !== chord);
  if (out[action].length === 0) delete out[action];
  return out;
}

/** The export file's version; an import from a newer one is refused. */
export const KEYBINDS_FILE_VERSION = 1;

/** The file Export writes. [2209 GJKeybindManager::buildBindsBlob, exportBindingsToFile] */
export function exportKeybinds(table: KeybindTable): string {
  return JSON.stringify({ game: "gd-port-keybinds", version: KEYBINDS_FILE_VERSION, binds: copy(table) }, null, 1);
}

export interface KeybindImport {
  binds: Record<string, string[]>;
  /** Actions in the file with at least one chord. */
  actions: number;
  /** Actions in the file this version does not know, left out. */
  unknown: number;
}

/**
 * A file Import was given, or null when it is invalid, empty, or from a newer
 * version. [2209 GJKeybindManager::parseImportFile]
 */
export function parseKeybindsFile(text: string): KeybindImport | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const file = raw as { version?: unknown; binds?: unknown };
  if (typeof file.version !== "number" || file.version > KEYBINDS_FILE_VERSION) return null;
  if (typeof file.binds !== "object" || file.binds === null) return null;
  const binds: Record<string, string[]> = {};
  let unknown = 0;
  for (const [id, chords] of Object.entries(file.binds as Record<string, unknown>)) {
    if (!Array.isArray(chords)) continue;
    const good = [...new Set(chords.filter((c): c is string => typeof c === "string" && isBindableCode(parseChord(c).code) && encodeChord(...chordParts(c)) === c))];
    if (good.length === 0) continue;
    if (!isKnownAction(Number(id))) {
      unknown++;
      continue;
    }
    binds[String(Number(id))] = good.slice(0, 8);
  }
  const actions = Object.keys(binds).length;
  if (actions === 0) return null;
  return { binds, actions, unknown };
}

function chordParts(chord: string): [string, boolean, boolean, boolean] {
  const c = parseChord(chord);
  return [c.code, c.ctrl, c.alt, c.shift];
}

/** Whether the visible table is just the defaults. */
export function isDefault(table: KeybindTable): boolean {
  const a = copy(table);
  const b = copy(DEFAULT_KEYBINDS);
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k].join() === b[k].join());
}
