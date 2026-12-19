/**
 * Safe art limits and scale-test readability notes for the Franchise property.
 * No production art is generated here — these are contracts for illustrators.
 */

import { PROP_SIZES, propLocalBox, propertyAsset } from './registry';
import { artworkRect, fitFocus, fitScene, type ScreenRect } from './projection';
import { buildPropertyScene, propertyFocusRect } from './scene';
import { startingViewFocus } from './framing';

/** Planned permanent hoop layer — not purchased capacity or broadcast. */
export const COURT_HOOPS = {
  id: 'court.hoops',
  file: '/images/franchise-property/court/hoops.webp',
  master: 'design/franchise-property/masters/court/hoops.png',
  /** Draw above hardwood (430), below roof_frame (470) and shell_front (500). */
  z: 431,
  note:
    'Two permanent basketball hoops + backboards at the court ends. Independent of arena_capacity seating and broadcasting gear. Transparent outside the hoop silhouettes.',
} as const;

export interface CutawayBand {
  assetId: string;
  courtAssetId: string;
  /** Master px where shell_front starts. */
  frontY0: number;
  /** Master px where court.hardwood ends. */
  courtY1: number;
  /** Overlap height in master px. */
  overlapPx: number;
  /** Court X band that must stay unpainted / masked in the front layer. */
  courtX0: number;
  courtX1: number;
  rule: string;
}

export function a01CourtCutaway(): CutawayBand {
  const front = propertyAsset('arch.a01.shell_front')!;
  const court = propertyAsset('court.hardwood')!;
  const frontY0 = front.rect.y;
  const courtY1 = court.rect.y + court.rect.h;
  return {
    assetId: front.id,
    courtAssetId: court.id,
    frontY0,
    courtY1,
    overlapPx: courtY1 - frontY0,
    courtX0: court.rect.x,
    courtX1: court.rect.x + court.rect.w,
    rule:
      `arch.a01.shell_front (${front.rect.w}×${front.rect.h} @ ${front.rect.x},${frontY0}) overlaps court.hardwood ` +
      `(ends y${courtY1}) by ${courtY1 - frontY0}px. Opaque facade pixels are forbidden in X ${court.rect.x}–${court.rect.x + court.rect.w} ` +
      `for Y ${frontY0}–${courtY1}. Use a transparent cutaway / alpha mask so the court stays visible through the open bowl. ` +
      `Bounding-box overlap alone is not proof of obstruction — validate with the ready hardwood sprite under a pending front wireframe.`,
  };
}

export interface PropReadability {
  prop: string;
  master: ScreenRect;
  /** CSS px at full-property framing for the given viewport. */
  fullPropertyCss: { w: number; h: number; scale: number };
  /** CSS px at empty starting view (gym-tight) for the given viewport. */
  startingViewCss: { w: number; h: number; scale: number };
  verdict: string;
  proposal: string;
}

export function propReadability(prop: string, viewportW: number, viewportH: number): PropReadability {
  const box = propLocalBox(prop);
  const master = artworkRect(box);
  const empty = buildPropertyScene({ owned: true, upgradeLevels: {} });
  const fullFit = fitScene(viewportW, viewportH, propertyFocusRect());
  const startFit = fitFocus(viewportW, viewportH, startingViewFocus(empty));
  const full = { w: master.w * fullFit.scale, h: master.h * fullFit.scale, scale: fullFit.scale };
  const start = { w: master.w * startFit.scale, h: master.h * startFit.scale, scale: startFit.scale };
  const minEdge = Math.min(full.w, full.h);
  let verdict: string;
  let proposal: string;
  if (minEdge < 4) {
    verdict = 'unreadable at full-property phone framing';
    proposal =
      'Enlarge silhouette inside the existing slot (taller/wider PROP_SIZES within the placement) and use high-contrast team colours + a 1px dark outline. Prefer starting-view framing when the prop is the only change.';
  } else if (minEdge < 8) {
    verdict = 'marginal at full-property phone framing';
    proposal = 'Strengthen contrast and thicken silhouette; optional modest size bump within the slot.';
  } else {
    verdict = 'acceptable silhouette size';
    proposal = 'Keep current slot; verify contrast on the final WebP.';
  }
  return { prop, master, fullPropertyCss: full, startingViewCss: start, verdict, proposal };
}

export function scaleTestPropReadability(viewportW: number, viewportH: number): PropReadability[] {
  return [propReadability('section-pennant', viewportW, viewportH), propReadability('parked-car', viewportW, viewportH)];
}

/** Master sizes used by the brief (from PROP_SIZES → artworkRect). */
export function propMasterSize(prop: string): ScreenRect {
  return artworkRect(propLocalBox(prop));
}

export function knownPropMasterSizes(): Record<string, { w: number; h: number; metres: [number, number, number] }> {
  const out: Record<string, { w: number; h: number; metres: [number, number, number] }> = {};
  for (const [prop, metres] of Object.entries(PROP_SIZES)) {
    const r = propMasterSize(prop);
    out[prop] = { w: r.w, h: r.h, metres };
  }
  return out;
}
