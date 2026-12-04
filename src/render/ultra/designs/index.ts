// Every Ultra LDM design, by frame name. Each family file holds the designs
// for one group of objects; a frame may appear in only one of them.

import type { DesignSet } from "../style";
import { designs as checkpointCheckpoint } from "./checkpoint-checkpoint";
import { designs as collectibleD } from "./collectible-d";
import { designs as collectibleMisc1 } from "./collectible-misc-1";
import { designs as collectiblePixelitem1 } from "./collectible-pixelitem-1";
import { designs as collectiblePixelitem10 } from "./collectible-pixelitem-10";
import { designs as collectiblePixelitem11 } from "./collectible-pixelitem-11";
import { designs as collectiblePixelitem12 } from "./collectible-pixelitem-12";
import { designs as collectiblePixelitem2 } from "./collectible-pixelitem-2";
import { designs as collectiblePixelitem3 } from "./collectible-pixelitem-3";
import { designs as collectiblePixelitem4 } from "./collectible-pixelitem-4";
import { designs as collectiblePixelitem5 } from "./collectible-pixelitem-5";
import { designs as collectiblePixelitem6 } from "./collectible-pixelitem-6";
import { designs as collectiblePixelitem7 } from "./collectible-pixelitem-7";
import { designs as collectiblePixelitem8 } from "./collectible-pixelitem-8";
import { designs as collectiblePixelitem9 } from "./collectible-pixelitem-9";
import { designs as hazardBlackcogwheel } from "./hazard-blackcogwheel";
import { designs as hazardBlade } from "./hazard-blade";
import { designs as hazardBladetrap } from "./hazard-bladetrap";
import { designs as hazardColorspike } from "./hazard-colorspike";
import { designs as hazardDarkblade } from "./hazard-darkblade";
import { designs as hazardFireball } from "./hazard-fireball";
import { designs as hazardGdh } from "./hazard-gdh";
import { designs as hazardGjbeast1 } from "./hazard-gjbeast-1";
import { designs as hazardInvis } from "./hazard-invis";
import { designs as hazardLightblade } from "./hazard-lightblade";
import { designs as hazardMisc1 } from "./hazard-misc-1";
import { designs as hazardPit1 } from "./hazard-pit-1";
import { designs as hazardPit2 } from "./hazard-pit-2";
import { designs as hazardSpike } from "./hazard-spike";
import { designs as hazardSpinblade } from "./hazard-spinblade";
import { designs as orbMisc1 } from "./orb-misc-1";
import { designs as orbRing } from "./orb-ring";
import { designs as padMisc1 } from "./pad-misc-1";
import { designs as portalBoost } from "./portal-boost";
import { designs as portalPortal1 } from "./portal-portal-1";
import { designs as portalPortal2 } from "./portal-portal-2";
import { designs as portalPortal3 } from "./portal-portal-3";
import { designs as portalPortal4 } from "./portal-portal-4";
import { designs as slopeBlock1 } from "./slope-block-1";
import { designs as slopeBlock2 } from "./slope-block-2";
import { designs as slopeBlockoutline } from "./slope-blockoutline";
import { designs as slopeInvisibleoutline } from "./slope-invisibleoutline";
import { designs as slopeLighttriangle } from "./slope-lighttriangle";
import { designs as slopeMisc1 } from "./slope-misc-1";
import { designs as slopePit } from "./slope-pit";
import { designs as slopePlank } from "./slope-plank";
import { designs as slopeTriangle1 } from "./slope-triangle-1";
import { designs as solidBlockoutline } from "./solid-blockoutline";
import { designs as solidBlockoutlinethick } from "./solid-blockoutlinethick";
import { designs as solidBlockoutlinethickb } from "./solid-blockoutlinethickb";
import { designs as solidColorplank } from "./solid-colorplank";
import { designs as solidInvis } from "./solid-invis";
import { designs as solidLightsquare1 } from "./solid-lightsquare-1";
import { designs as solidLightsquare2 } from "./solid-lightsquare-2";
import { designs as solidLightsquare3 } from "./solid-lightsquare-3";
import { designs as solidLightsquare4 } from "./solid-lightsquare-4";
import { designs as solidMisc1 } from "./solid-misc-1";
import { designs as solidPlank } from "./solid-plank";
import { designs as solidSmalloutline } from "./solid-smalloutline";
import { designs as solidSquare1 } from "./solid-square-1";
import { designs as solidSquare2 } from "./solid-square-2";
import { designs as solidSquare3 } from "./solid-square-3";
import { designs as solidSquare4 } from "./solid-square-4";

const FAMILIES: ReadonlyArray<readonly [string, DesignSet]> = [
  ["checkpoint-checkpoint", checkpointCheckpoint],
  ["collectible-d", collectibleD],
  ["collectible-misc-1", collectibleMisc1],
  ["collectible-pixelitem-1", collectiblePixelitem1],
  ["collectible-pixelitem-10", collectiblePixelitem10],
  ["collectible-pixelitem-11", collectiblePixelitem11],
  ["collectible-pixelitem-12", collectiblePixelitem12],
  ["collectible-pixelitem-2", collectiblePixelitem2],
  ["collectible-pixelitem-3", collectiblePixelitem3],
  ["collectible-pixelitem-4", collectiblePixelitem4],
  ["collectible-pixelitem-5", collectiblePixelitem5],
  ["collectible-pixelitem-6", collectiblePixelitem6],
  ["collectible-pixelitem-7", collectiblePixelitem7],
  ["collectible-pixelitem-8", collectiblePixelitem8],
  ["collectible-pixelitem-9", collectiblePixelitem9],
  ["hazard-blackcogwheel", hazardBlackcogwheel],
  ["hazard-blade", hazardBlade],
  ["hazard-bladetrap", hazardBladetrap],
  ["hazard-colorspike", hazardColorspike],
  ["hazard-darkblade", hazardDarkblade],
  ["hazard-fireball", hazardFireball],
  ["hazard-gdh", hazardGdh],
  ["hazard-gjbeast-1", hazardGjbeast1],
  ["hazard-invis", hazardInvis],
  ["hazard-lightblade", hazardLightblade],
  ["hazard-misc-1", hazardMisc1],
  ["hazard-pit-1", hazardPit1],
  ["hazard-pit-2", hazardPit2],
  ["hazard-spike", hazardSpike],
  ["hazard-spinblade", hazardSpinblade],
  ["orb-misc-1", orbMisc1],
  ["orb-ring", orbRing],
  ["pad-misc-1", padMisc1],
  ["portal-boost", portalBoost],
  ["portal-portal-1", portalPortal1],
  ["portal-portal-2", portalPortal2],
  ["portal-portal-3", portalPortal3],
  ["portal-portal-4", portalPortal4],
  ["slope-block-1", slopeBlock1],
  ["slope-block-2", slopeBlock2],
  ["slope-blockoutline", slopeBlockoutline],
  ["slope-invisibleoutline", slopeInvisibleoutline],
  ["slope-lighttriangle", slopeLighttriangle],
  ["slope-misc-1", slopeMisc1],
  ["slope-pit", slopePit],
  ["slope-plank", slopePlank],
  ["slope-triangle-1", slopeTriangle1],
  ["solid-blockoutline", solidBlockoutline],
  ["solid-blockoutlinethick", solidBlockoutlinethick],
  ["solid-blockoutlinethickb", solidBlockoutlinethickb],
  ["solid-colorplank", solidColorplank],
  ["solid-invis", solidInvis],
  ["solid-lightsquare-1", solidLightsquare1],
  ["solid-lightsquare-2", solidLightsquare2],
  ["solid-lightsquare-3", solidLightsquare3],
  ["solid-lightsquare-4", solidLightsquare4],
  ["solid-misc-1", solidMisc1],
  ["solid-plank", solidPlank],
  ["solid-smalloutline", solidSmalloutline],
  ["solid-square-1", solidSquare1],
  ["solid-square-2", solidSquare2],
  ["solid-square-3", solidSquare3],
  ["solid-square-4", solidSquare4],
];

function merge(): DesignSet {
  const out: Record<string, DesignSet[string]> = {};
  const from = new Map<string, string>();
  for (const [family, set] of FAMILIES) {
    for (const [name, design] of Object.entries(set)) {
      const already = from.get(name);
      if (already) throw new Error(`${name} is designed in both ${already} and ${family}`);
      from.set(name, family);
      out[name] = design;
    }
  }
  return out;
}

export const ULTRA_DESIGNS: DesignSet = merge();

/** Which family file each frame's design lives in. */
export const ULTRA_FAMILIES: ReadonlyArray<readonly [string, DesignSet]> = FAMILIES;
