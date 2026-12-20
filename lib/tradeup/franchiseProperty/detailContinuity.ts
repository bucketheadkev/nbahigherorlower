/**
 * Detail-prop continuity across visual stage thresholds.
 *
 * `detailForLevel` resets to 0 whenever a category crosses a stage threshold.
 * Finished stage artwork must either absorb those props or the runtime must
 * persist them in compatible slots without duplicates. Logical level tests
 * cannot prove finished art continuity — visual tests are pending until art ships.
 */

import { FACILITIES, detailForLevel, stageForLevel, type FacilityDef } from './facilities';
import type { TycoonCategoryCode } from '@/lib/tradeup/tycoon/config';

export type ContinuityPolicy = 'absorb' | 'persist';

export interface StageTransitionContinuity {
  category: TycoonCategoryCode;
  fromLevel: number;
  toLevel: number;
  fromStage: number;
  toStage: number;
  /** Detail props visible just before the purchase. */
  propsBefore: number;
  /** Detail props after (always 0 at a stage threshold via detailForLevel). */
  propsAfter: number;
  prop: string;
  policy: ContinuityPolicy;
  /**
   * Exact absorption contract for the new stage plate, or persist slots.
   * Visual verification is PENDING until the stage WebPs exist.
   */
  absorption: string;
  visualTest: 'pending';
}

function transitionsFor(def: FacilityDef): StageTransitionContinuity[] {
  const out: StageTransitionContinuity[] = [];
  for (let i = 1; i < def.stages.length; i += 1) {
    const to = def.stages[i]!;
    const fromLevel = to.atLevel - 1;
    const toLevel = to.atLevel;
    const fromStage = stageForLevel(def, fromLevel);
    const toStage = stageForLevel(def, toLevel);
    if (fromStage === toStage) continue;
    const propsBefore = detailForLevel(def, fromLevel);
    out.push({
      category: def.category,
      fromLevel,
      toLevel,
      fromStage,
      toStage,
      propsBefore,
      propsAfter: detailForLevel(def, toLevel),
      prop: def.detailProp.prop,
      policy: 'absorb',
      absorption:
        propsBefore === 0
          ? `Stage ${toStage} (“${to.name}”) replaces stage ${fromStage} with no leftover detail props.`
          : `Stage ${toStage} (“${to.name}”) must paint ${propsBefore}× ${def.detailProp.prop} into the new plate (absorbed). Runtime drops the detail layers at the threshold so they are not duplicated.`,
      visualTest: 'pending',
    });
  }
  return out;
}

/** All category stage transitions and their absorption / persist contracts. */
export const DETAIL_CONTINUITY: readonly StageTransitionContinuity[] = FACILITIES.flatMap(transitionsFor);

/** Highlighted cases from the scale-test brief. */
export function parking3to4(): StageTransitionContinuity {
  return DETAIL_CONTINUITY.find((t) => t.category === 'parking' && t.fromLevel === 3 && t.toLevel === 4)!;
}

/** Stage 1→2 threshold (levels 3→4) under the district 1/4/7/10 visual ladder. */
export function concessions3to4(): StageTransitionContinuity {
  return DETAIL_CONTINUITY.find((t) => t.category === 'concessions' && t.fromLevel === 3 && t.toLevel === 4)!;
}

/** @deprecated Alias — visual stages now jump at L4, not L3. */
export function concessions2to3(): StageTransitionContinuity {
  return concessions3to4();
}

export function continuitySummary(): string[] {
  return DETAIL_CONTINUITY.map(
    (t) =>
      `${t.category} L${t.fromLevel}→L${t.toLevel} (stage ${t.fromStage}→${t.toStage}): ${t.propsBefore}× ${t.prop} → absorb; visualTest=${t.visualTest}`,
  );
}
