'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { getMyJersey, getNoJersey, JERSEY_MAKER_EVENT, refreshMyJersey, seekMyJersey, subscribeMyJersey } from '@/lib/account/wallJerseys';
import { holdInterruptions, INTERRUPTIONS_CHANGED_EVENT, interruptionsHeld } from '@/lib/tradeup/interruptions';
import { getProgressionView, PROGRESSION_CHANGED_EVENT } from '@/lib/tradeup/progression/state';
import { qualifiesForWall } from '@/lib/tradeup/wallOfFame';
import { JerseyMaker } from './JerseyMaker';

/** Closed without making one: it stops opening by itself, and waits on the wall instead. */
const laterKey = (user: string) => `oneb_jersey_later_v1:${user.toLowerCase()}`;
/** Longer than the reward screens wait, so anything they have to show goes first. */
const SETTLE_MS = 1600;

/**
 * Opens the jersey screen once for a player on the wall who has no jersey, after their rewards are
 * out of the way, and whenever the wall asks for it.
 */
export function JerseyMakerHost({ enabled, onOpenWall }: { enabled: boolean; onOpenWall: () => void }) {
  const { state } = useAccountAuth();
  const permanent = state.status === 'permanent';
  const username = permanent ? state.profile.username : null;
  const rich = qualifiesForWall(useBankBalance(state.status) ?? 0);
  const mine = useSyncExternalStore(subscribeMyJersey, getMyJersey, getNoJersey);
  const [open, setOpen] = useState(false);
  const release = useRef<(() => void) | null>(null);

  // Read on sign-in, and again when the Bank passes $1B (the server inducts at that moment).
  useEffect(() => {
    if (state.status !== 'loading') void refreshMyJersey(username);
  }, [rich, state.status, username]);

  const show = useCallback(() => {
    if (release.current || !getMyJersey().open || !getMyJersey().member) return;
    release.current = holdInterruptions();
    setOpen(true);
  }, []);
  const hide = useCallback(() => {
    setOpen(false);
    release.current?.();
    release.current = null;
  }, []);
  useEffect(() => () => release.current?.(), []);

  useEffect(() => {
    window.addEventListener(JERSEY_MAKER_EVENT, show);
    return () => window.removeEventListener(JERSEY_MAKER_EVENT, show);
  }, [show]);

  const due = Boolean(enabled && username && mine.open && mine.member && !mine.member.look);
  useEffect(() => {
    if (!due || !username) return;
    let timer = 0;
    const plan = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const { source, claimable } = getProgressionView();
        if (interruptionsHeld() || source === 'pending' || claimable.length > 0) return;
        try {
          if (localStorage.getItem(laterKey(username))) return;
        } catch {
          return;
        }
        show();
      }, SETTLE_MS);
    };
    plan();
    window.addEventListener(INTERRUPTIONS_CHANGED_EVENT, plan);
    window.addEventListener(PROGRESSION_CHANGED_EVENT, plan);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(INTERRUPTIONS_CHANGED_EVENT, plan);
      window.removeEventListener(PROGRESSION_CHANGED_EVENT, plan);
    };
  }, [due, show, username]);

  if (!open || !mine.member) return null;
  return (
    <JerseyMaker
      member={mine.member}
      onClose={() => {
        try {
          if (username) localStorage.setItem(laterKey(username), '1');
        } catch {
          /* private mode: it may open again next time */
        }
        hide();
      }}
      onSaved={() => {
        hide();
        onOpenWall();
        seekMyJersey();
      }}
    />
  );
}
