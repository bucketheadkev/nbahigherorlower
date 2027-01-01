'use client';

import { useEffect, useState } from 'react';
import { BANK_CHANGED_EVENT } from '@/lib/tradeup/bank';
import { XP_CHANGED_EVENT } from '@/lib/tradeup/xp/storage';
import { progressFromTotalXp } from '@/lib/tradeup/xp/config';
import { DEFAULT_PROFILE_ICON } from '@/lib/tradeup/progression/config';
import {
  ensureWornAvatar,
  getProgressionView,
  PROGRESSION_CHANGED_EVENT,
  type ProgressionView,
} from '@/lib/tradeup/progression/state';

const EMPTY: ProgressionView = {
  source: 'pending',
  progress: progressFromTotalXp(0),
  level: 1,
  claimed: new Set(),
  claimable: [],
  nextLevelReward: null,
  nextBankMilestone: null,
  bankPeak: 0,
  bankBaseline: 0,
  icon: DEFAULT_PROFILE_ICON,
  unlockedIcons: [DEFAULT_PROFILE_ICON],
  celebratedLevel: null,
};

/** Live progression view. Starts empty so SSR and first paint match. */
export function useProgression(): ProgressionView {
  const [view, setView] = useState<ProgressionView>(EMPTY);
  useEffect(() => {
    const refresh = () => {
      ensureWornAvatar();
      setView(getProgressionView());
    };
    refresh();
    const events = [PROGRESSION_CHANGED_EVENT, XP_CHANGED_EVENT, BANK_CHANGED_EVENT, 'storage'];
    for (const e of events) window.addEventListener(e, refresh);
    return () => {
      for (const e of events) window.removeEventListener(e, refresh);
    };
  }, []);
  return view;
}
