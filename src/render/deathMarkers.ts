// The death markers, drawn over the level: a white pin with an X in the
// player's colour at each spot the player died, bigger where they died more,
// popping in one after another with the spot just died at last, and a count
// on a pill over a spot that gathered more than two deaths.
//
// The pins stand in the level's world, so they are placed through the frame
// the level was just drawn in and grow and shrink with its zoom, as the
// attempt label is.
// [2209 DeathMarkerLayer::buildCell: deathMarker_bg_001 anchored at its
//  bottom middle 5 under the cell's centre, deathMarker_x_white_001 at its
//  middle tinted with the player's colour; the count in bigFont on a
//  square02d_001 pill (label + 14 by label + 6, x 1.1) in the same colour,
//  the whole at 0.5. GJBaseGameLayer::addDeathMarkerLayer: colour 2, or 1
//  with Switch Color]

import type { Game } from "../game/game";
import { layoutMarkers, popScale, type PlacedMarker } from "../deathTracker/markers";
import { deathOptionsOf } from "../deathTracker/run";
import { GAME_GROUND_Y } from "../physics/constants";
import { FRAMES } from "../ui/art";
import { NO_ART, type ArtLookup } from "../ui/chrome";
import type { Tint } from "../ui/draw";
import type { UiViewport } from "../ui/viewport";
import type { Widget } from "../ui/widgets";

/** What the camera sees in the game's own world, grown by 20 each way. [2209 PlayLayer::dtMarkerVisibleRect] */
export function markerViewRect(game: Game): { x0: number; y0: number; x1: number; y1: number } {
  const b = game.scene.camera.bounds(0, game.scene.drawnAlpha);
  return { x0: b.x0 - 20, y0: b.y0 + GAME_GROUND_Y - 20, x1: b.x1 + 20, y1: b.y1 + GAME_GROUND_Y + 20 };
}

/** The colour the pins' X and pills take. */
function markerTint(game: Game): Tint {
  const save = game.save.get();
  const o = deathOptionsOf(save);
  const index = o.switchColour ? save.player.colour1 : save.player.colour2;
  return game.strings?.playerColour(index) ?? { r: 255, g: 255, b: 255 };
}

const point: [number, number] = [0, 0];

/** The pins up now: the ones a death brought up, or with Live Markers on, every one in view. */
export function deathMarkerWidgets(game: Game, view: UiViewport): Widget[] {
  const run = game.run;
  const tracker = run?.tracker;
  if (!tracker || !game.sim) return [];
  const o = deathOptionsOf(game.save.get());
  if (o.disabled || !o.local) return [];
  let markers: readonly PlacedMarker[];
  let elapsed = Infinity;
  if (o.live) {
    markers = layoutMarkers(tracker.liveCells(), markerViewRect(game), null, 1, { animate: false, labels: !o.hideLabels }).markers;
  } else {
    if (!tracker.showing || !game.sim.state.dead) return [];
    markers = tracker.showing.markers;
    elapsed = (performance.now() - tracker.showing.startedAt) / 1000;
  }
  if (markers.length === 0) return [];
  const art: ArtLookup = game.ui?.art ?? NO_ART;
  const scene = game.scene;
  const zoom = view.height / scene.camera.unitsHighAt(scene.drawnAlpha);
  const tint = markerTint(game);
  const bgH = art.quad(FRAMES.deathMarkerBg)?.h ?? 29;
  const out: Widget[] = [];
  const labels: Widget[] = [];
  for (const m of markers) {
    const pop = popScale(elapsed - m.delay);
    if (pop <= 0) continue;
    const s = m.scale * pop * zoom;
    scene.viewPoint(m.x, m.y - GAME_GROUND_Y - 5, point);
    const bx = point[0] * view.width;
    const by = point[1] * view.height;
    out.push({ kind: "sprite", x: bx, y: by, frame: FRAMES.deathMarkerBg, scale: s, originX: 0.5, originY: 0 });
    out.push({ kind: "sprite", x: bx, y: by + (bgH / 2) * s, frame: FRAMES.deathMarkerX, scale: s, tint });
    if (m.label > 0) {
      const lp = popScale(elapsed - m.labelDelay);
      if (lp <= 0) continue;
      scene.viewPoint(m.labelX, m.labelY - GAME_GROUND_Y, point);
      labels.push(...countPill(art, String(m.label), point[0] * view.width, point[1] * view.height, 0.5 * lp * zoom, tint));
    }
  }
  return out.concat(labels);
}

/** The count on its pill, its bottom middle at (x, y). */
function countPill(art: ArtLookup, text: string, x: number, y: number, scale: number, tint: Tint): Widget[] {
  const size = art.measure?.("bigFont", text, { scale: 1 }) ?? { width: 20 * text.length, height: 32 };
  const w = (size.width + 14) * scale;
  const h = (size.height + 6) * scale;
  const pw = w * 1.1;
  const ph = h * 1.1;
  const cy = y + h / 2;
  return [
    { kind: "panel", rect: { x: x - pw / 2, y: cy - 2 * scale - ph / 2, w: pw, h: ph }, frame: FRAMES.squareDark, tint },
    { kind: "text", x: x - (size.width * scale) / 2, y: cy - (size.height * scale) / 2, text, font: "bigFont", scale },
  ];
}
