// The death tracker's and the death markers' settings: game variables 0199
// to 0216 in 2.209, kept together in the save.
// [2209 DeathMarkerSettingsPopup::init; DeathTrackerOptionsPopup::init;
//  GameManager::firstLoad sets 0200 and 0202]

export interface DeathOptions {
  /** 0199: the distribution scrolls to the biggest cluster. On by default. */
  autoScroll: boolean;
  /** 0200: your own deaths as markers. On by default. */
  local: boolean;
  /** 0201: markers appear without their pop-in. */
  noAnim: boolean;
  /** 0202: where all players die. On by default. */
  global: boolean;
  /** 0204: local markers in colour 1 instead of colour 2. */
  switchColour: boolean;
  /** 0205: how often markers show: 0 Never .. 5 Always; Normal (2) by default. */
  frequency: number;
  /** 0206: no marker sounds. */
  noSound: boolean;
  /** 0207: no markers at all. */
  disabled: boolean;
  /** 0208: no count or rate labels. */
  hideLabels: boolean;
  /** 0210: only the global label where you died. */
  limitedLabels: boolean;
  /** 0211: the respawn hold and the gap between markers, in hundredths: 50..200. */
  timescale: number;
  /** 0216: markers stay up while you play. */
  live: boolean;
}

/** The frequency names. [2209 PTR_s_Never_014efb70] */
export const FREQUENCY_NAMES = ["Never", "Rare", "Normal", "Common", "Often", "Always"] as const;

export function defaultDeathOptions(): DeathOptions {
  return {
    autoScroll: true,
    local: true,
    noAnim: false,
    global: true,
    switchColour: false,
    frequency: 2,
    noSound: false,
    disabled: false,
    hideLabels: false,
    limitedLabels: false,
    timescale: 100,
    live: false,
  };
}

export function mergeDeathOptions(raw: unknown): DeathOptions {
  const base = defaultDeathOptions();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return base;
  const r = raw as Record<string, unknown>;
  const b = (k: keyof DeathOptions): boolean => (typeof r[k] === "boolean" ? (r[k] as boolean) : (base[k] as boolean));
  const n = (k: keyof DeathOptions, lo: number, hi: number): number =>
    typeof r[k] === "number" && Number.isFinite(r[k]) ? Math.max(lo, Math.min(hi, Math.round(r[k] as number))) : (base[k] as number);
  return {
    autoScroll: b("autoScroll"),
    local: b("local"),
    noAnim: b("noAnim"),
    global: b("global"),
    switchColour: b("switchColour"),
    frequency: n("frequency", 0, 5),
    noSound: b("noSound"),
    disabled: b("disabled"),
    hideLabels: b("hideLabels"),
    limitedLabels: b("limitedLabels"),
    timescale: n("timescale", 50, 200),
    live: b("live"),
  };
}

/** The timescale as a factor. [2209 DeathMarkerLayer::timescale] */
export function timescaleOf(o: DeathOptions): number {
  return o.timescale < 1 ? 1 : o.timescale / 100;
}

/**
 * The frequency slider's value for a setting, and back: five steps of 0.2.
 * [2209 DeathMarkerSettingsPopup::init, onFrequencySlider]
 */
export function frequencyToSlider(f: number): number {
  return Math.max(0, Math.min(5, f)) / 5;
}
export function sliderToFrequency(v: number): number {
  return Math.max(0, Math.min(5, Math.trunc(v * 5 + 1e-6)));
}

/** The timescale slider: 50 + 10 per fifteenth. [2209 DeathMarkerSettingsPopup::onTimescaleSlider] */
export function timescaleToSlider(t: number): number {
  return (Math.max(50, Math.min(200, t)) - 50) / 150;
}
export function sliderToTimescale(v: number): number {
  const step = Math.max(0, Math.min(15, Math.trunc(v * 15 + 1e-6)));
  return 50 + step * 10;
}
