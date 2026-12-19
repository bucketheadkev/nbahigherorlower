/**
 * Franchise screen composition planner (mobile-first, portrait).
 *
 * Stack, top to bottom: safe area · title + level badge + Bank · progress + hourly
 * income · property · available earnings + Collect · 2×5 upgrade grid · bottom nav.
 * The global account header is not shown on this page.
 */

import { fitScene, type SceneFit, type ScreenRect } from './projection';
import { propertyFocusRect } from './scene';

export interface ViewportSpec {
  name: string;
  width: number;
  height: number;
  safeTop: number;
  safeBottom: number;
}

/** Required QA viewports (CSS px) with iOS portrait safe areas. */
export const FRANCHISE_QA_VIEWPORTS: readonly ViewportSpec[] = [
  { name: 'iPhone SE (375×667)', width: 375, height: 667, safeTop: 20, safeBottom: 0 },
  { name: 'iPhone X / 11 Pro (375×812)', width: 375, height: 812, safeTop: 44, safeBottom: 34 },
  { name: 'iPhone 12–14 (390×844)', width: 390, height: 844, safeTop: 47, safeBottom: 34 },
  { name: 'iPhone 14 Pro / 15 (393×852)', width: 393, height: 852, safeTop: 59, safeBottom: 34 },
  { name: 'iPhone Pro Max / Plus (430×932)', width: 430, height: 932, safeTop: 59, safeBottom: 34 },
];

/** Existing hub dock reservation (`--frx-dock`: 5.6rem + safe-area bottom). */
export const BOTTOM_NAV_HEIGHT = 89.6;

export const LAYOUT_TOKENS = {
  sidePad: 12,
  padTop: 6,
  headerRow: 44,
  headerGap: 4,
  metaRow: 22,
  sectionGap: 6,
  earningsRow: 52,
  gridColumns: 2,
  gridRows: 5,
  gridGap: 6,
  gridColGap: 8,
  rowMin: 44,
  rowMax: 56,
  padBottom: 6,
  propertyMin: 150,
  /** Property never gets taller than width / this (keeps the lot readable, not cropped). */
  propertyMinAspect: 1.5,
} as const;

export interface FranchiseLayoutPlan {
  viewport: ViewportSpec;
  header: ScreenRect;
  meta: ScreenRect;
  property: ScreenRect;
  earnings: ScreenRect;
  grid: ScreenRect;
  gridRowHeight: number;
  gridCellWidth: number;
  nav: ScreenRect;
  propertyAspect: number;
  fit: SceneFit;
  /** True when every block fits with no scrolling. */
  fits: boolean;
  /** Spare px left after all blocks reached their maximum size. */
  spare: number;
}

export function planFranchiseLayout(v: ViewportSpec, textScale = 1): FranchiseLayoutPlan {
  const t = LAYOUT_TOKENS;
  const rowMin = Math.ceil(t.rowMin * Math.max(1, textScale));
  const rowMax = Math.max(rowMin, t.rowMax);
  const navH = BOTTOM_NAV_HEIGHT + v.safeBottom;
  const available = v.height - v.safeTop - navH;
  const fixed =
    t.padTop +
    t.headerRow +
    t.headerGap +
    t.metaRow +
    t.sectionGap * 3 +
    t.earningsRow +
    t.padBottom +
    (t.gridRows - 1) * t.gridGap;

  let rowH = rowMin;
  let propertyH = available - fixed - t.gridRows * rowH;
  const propertyMax = Math.floor(v.width / t.propertyMinAspect);
  let spare = 0;
  if (propertyH > propertyMax) {
    let extra = propertyH - propertyMax;
    propertyH = propertyMax;
    const grow = Math.min(rowMax - rowH, Math.floor(extra / t.gridRows));
    rowH += grow;
    extra -= grow * t.gridRows;
    spare = extra;
  }
  propertyH = Math.floor(propertyH);

  let y = v.safeTop + t.padTop;
  const innerW = v.width - t.sidePad * 2;
  const header = { x: t.sidePad, y, w: innerW, h: t.headerRow };
  y += t.headerRow + t.headerGap;
  const meta = { x: t.sidePad, y, w: innerW, h: t.metaRow };
  y += t.metaRow + t.sectionGap;
  const property = { x: 0, y, w: v.width, h: propertyH };
  y += propertyH + t.sectionGap;
  const earnings = { x: t.sidePad, y, w: innerW, h: t.earningsRow };
  y += t.earningsRow + t.sectionGap;
  const gridH = t.gridRows * rowH + (t.gridRows - 1) * t.gridGap;
  const grid = { x: t.sidePad, y, w: innerW, h: gridH };
  y += gridH + t.padBottom;
  const nav = { x: 0, y: v.height - navH, w: v.width, h: navH };

  return {
    viewport: v,
    header,
    meta,
    property,
    earnings,
    grid,
    gridRowHeight: rowH,
    gridCellWidth: Math.floor((innerW - t.gridColGap) / t.gridColumns),
    nav,
    propertyAspect: propertyH > 0 ? v.width / propertyH : Infinity,
    fit: fitScene(v.width, Math.max(1, propertyH), propertyFocusRect()),
    fits: propertyH >= t.propertyMin && y <= nav.y + 0.5,
    spare: Math.max(0, Math.floor(spare)),
  };
}
