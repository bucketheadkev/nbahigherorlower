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
  if (document.fonts?.ready) await document.fonts.ready;
  const card = host.querySelector('[data-share-card]');
  if (!(card instanceof HTMLElement)) {
    root.unmount();
    host.remove();
    return null;
  }
  const prices = [...card.querySelectorAll('.cr-share-card__val')].map((el) => el.textContent?.trim() ?? '');
  const total = card.querySelector('.cr-share-card__total')?.textContent?.trim() ?? '';
  if (prices.length !== 5 || prices.some((price) => !price || price === '$0M') || !total) {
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

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read capture'));
    };
    img.src = url;
  });
}

/**
 * Crop the live evaluation screen: just above the 1B RUN mark (Home hidden),
 * through a little below the fifth player. Same crop on every share.
 */
async function cropEvalCapture(blob: Blob, root: HTMLElement, pixelRatio: number): Promise<Blob | null> {
  const title = root.querySelector('.cr__title');
  const last = root.querySelector('.cr-row.is-last') ?? root.querySelector('.cr__rows li:last-child');
  if (!(title instanceof HTMLElement) || !(last instanceof HTMLElement)) return blob;
  const rootBox = root.getBoundingClientRect();
  const titleBox = title.getBoundingClientRect();
  const lastBox = last.getBoundingClientRect();
  // Fixed frame: a little air above 1B RUN (Home is hidden), a little below the fifth row.
  const padTop = Math.max(12, titleBox.height * 0.42);
  const padBot = Math.max(14, lastBox.height * 0.28);
  let top = Math.max(0, titleBox.top - rootBox.top - padTop);
  const home = root.querySelector('.cr__home');
  if (home instanceof HTMLElement) {
    const homeBottom = home.getBoundingClientRect().bottom - rootBox.top;
    // If Home sits fully above the mark, start just under it. Otherwise Home is hidden and
    // the crop keeps the full 1B RUN button.
    if (homeBottom + 2 < titleBox.top - rootBox.top) top = Math.max(top, homeBottom + 2);
  }
  const bottom = Math.min(rootBox.height, lastBox.bottom - rootBox.top + padBot);
  const height = Math.max(1, bottom - top);
  const img = await loadImage(blob);
  const sx = 0;
  const sy = Math.round(top * pixelRatio);
  const sw = img.width;
  const sh = Math.min(img.height - sy, Math.round(height * pixelRatio));
  const canvas = document.createElement('canvas');
  canvas.width = sw;
  canvas.height = Math.max(1, sh);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  return await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

async function captureLiveEval(root: HTMLElement): Promise<Blob | null> {
  const pixelRatio = Math.min(3, Math.max(2, window.devicePixelRatio || 2));
  root.classList.add('is-capturing');
  try {
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
    });
    const blob = await captureRunShareCard(root, {
      pixelRatio,
      backgroundColor: '#01061f',
      exclude: (el) =>
        el.classList.contains('cr__home') ||
        el.classList.contains('coin-bal') ||
        el.classList.contains('cr__actions') ||
        el.classList.contains('ec-fx') ||
        el.classList.contains('cr__share-error'),
    });
    if (!blob) return null;
    return await cropEvalCapture(blob, root, pixelRatio);
  } finally {
    root.classList.remove('is-capturing');
  }
}

export async function shareClassicLineup(
  roster: SeatedPlayer[],
  teamValue: number,
  liveRoot?: HTMLElement | null,
): Promise<ShareRunResult> {
  void liveRoot;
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
