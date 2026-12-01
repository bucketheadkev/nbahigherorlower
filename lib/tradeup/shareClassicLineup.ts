/**
 * Capture + share a Classic lineup card (native Capacitor sheet, web share/download fallback).
 * Never mutates run state — callers keep post-run progression intact.
 */

import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ValuedPlayer } from '@/lib/tradeup/billionDollar';
import type { DecadeEra } from '@/lib/tradeup/decadeRosters';
import type { Position } from '@/lib/tradeup/types';
import {
  captureRunShareCard,
  shareRunResultImage,
  type ShareRunResult,
} from '@/lib/tradeup/shareRunResult';
import { ClassicLineupShareCard } from '@/components/tradeup/run/ClassicLineupShareCard';

type SeatedPlayer = ValuedPlayer & { seatedSlot?: Position; era?: DecadeEra };

async function renderShareNode(
  roster: SeatedPlayer[],
  teamValue: number,
): Promise<HTMLElement | null> {
  if (typeof document === 'undefined') return null;
  const host = document.createElement('div');
  host.setAttribute('data-classic-share-host', '1');
  host.style.cssText =
    'position:fixed;left:-10000px;top:0;width:390px;pointer-events:none;opacity:1;z-index:-1;';
  document.body.appendChild(host);
  const root = createRoot(host);
  await new Promise<void>((resolve) => {
    root.render(createElement(ClassicLineupShareCard, { roster, teamValue }));
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
  });
  const card = host.querySelector('[data-share-card]');
  if (!(card instanceof HTMLElement)) {
    root.unmount();
    host.remove();
    return null;
  }
  (card as HTMLElement & { __shareCleanup?: () => void }).__shareCleanup = () => {
    root.unmount();
    host.remove();
  };
  return card;
}

export async function shareClassicLineup(
  roster: SeatedPlayer[],
  teamValue: number,
): Promise<ShareRunResult> {
  const node = await renderShareNode(roster, teamValue);
  if (!node) return { ok: false, cancelled: false, message: 'Could not build share card' };
  const cleanup = (node as HTMLElement & { __shareCleanup?: () => void }).__shareCleanup;
  try {
    const blob = await captureRunShareCard(node, {
      pixelRatio: Math.min(3, Math.max(2, window.devicePixelRatio || 2)),
      backgroundColor: '#020612',
    });
    if (!blob) return { ok: false, cancelled: false, message: 'Could not capture lineup' };
    return await shareRunResultImage(blob);
  } finally {
    cleanup?.();
  }
}
