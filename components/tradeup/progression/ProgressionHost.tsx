'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BANK_CHANGED_EVENT } from '@/lib/tradeup/bank';
import { warmProgressionSounds } from '@/lib/tradeup/gameAudio';
import { holdInterruptions, INTERRUPTIONS_CHANGED_EVENT, interruptionsHeld } from '@/lib/tradeup/interruptions';
import { LEVEL_REWARDS, type RewardDef } from '@/lib/tradeup/progression/config';
import {
  claimProgressionReward,
  ensureCelebrationBaseline,
  getProgressionView,
  markLevelCelebrated,
  PROGRESSION_CHANGED_EVENT,
  PROGRESSION_PRESENT_EVENT,
  refreshProgression,
  type ProgressionPresentDetail,
  setProfileIcon,
} from '@/lib/tradeup/progression/state';
import { XP_CHANGED_EVENT } from '@/lib/tradeup/xp/storage';
import { LevelUpSequence } from './LevelUpSequence';
import { RewardReveal } from './RewardReveal';

type Stage =
  | { kind: 'level'; from: number; to: number; major: boolean; endFill: number; ready: number; charged?: boolean }
  | { kind: 'reward'; def: RewardDef; position: number; total: number };

/** Lets the screen underneath settle (tab switch, run results) before the takeover. */
const SETTLE_MS = 700;
const REFRESH_DEBOUNCE_MS = 1200;

function isMajorLevel(from: number, to: number): boolean {
  return LEVEL_REWARDS.some((r) => r.level > from && r.level <= to && r.icon != null) || Math.floor(to / 10) > Math.floor(from / 10);
}

function buildStages(): Stage[] {
  const view = getProgressionView();
  const stages: Stage[] = [];
  const celebrated = view.celebratedLevel;
  if (celebrated != null && view.level > celebrated) {
    stages.push({
      kind: 'level',
      from: celebrated,
      to: view.level,
      major: isMajorLevel(celebrated, view.level),
      endFill: view.progress.fill,
      ready: view.claimable.length,
    });
  }
  view.claimable.forEach((def, i) => {
    stages.push({ kind: 'reward', def, position: i + 1, total: view.claimable.length });
  });
  return stages;
}

interface ProgressionHostProps {
  /** Safe surface (hub) — presents on its own. Run screens only present on request. */
  enabled: boolean;
}

/**
 * Level-up celebrations and reward claims, one at a time. Waits for drafts, results and other
 * popups to finish, and holds them off while it is up so nothing ever overlaps.
 */
export function ProgressionHost({ enabled }: ProgressionHostProps) {
  const [mounted, setMounted] = useState(false);
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [index, setIndex] = useState(0);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const activeRef = useRef(false);
  const releaseRef = useRef<(() => void) | null>(null);
  /** "Claim later" after failed claims: stop auto-presenting for a while (manual still works). */
  const snoozeUntil = useRef(0);
  const chargedRef = useRef(false);
  const icon = getProgressionView().icon;

  useEffect(() => {
    setMounted(true);
    warmProgressionSounds();
    void refreshProgression().then(() => ensureCelebrationBaseline());
  }, []);

  const open = useCallback((force: boolean) => {
    if (activeRef.current) return;
    if (!force && (!enabledRef.current || interruptionsHeld() || Date.now() < snoozeUntil.current)) return;
    const charged = force && chargedRef.current;
    chargedRef.current = false;
    const next = buildStages().map((s) => (s.kind === 'level' ? { ...s, charged } : s));
    if (next.length === 0) return;
    activeRef.current = true;
    releaseRef.current = holdInterruptions();
    setIndex(0);
    setStages(next);
  }, []);

  const close = useCallback(() => {
    activeRef.current = false;
    setStages(null);
    setIndex(0);
    releaseRef.current?.();
    releaseRef.current = null;
  }, []);

  useEffect(() => () => releaseRef.current?.(), []);

  useEffect(() => {
    let settle = 0;
    let refresh = 0;
    const schedule = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => open(false), SETTLE_MS);
    };
    const scheduleRefresh = () => {
      window.clearTimeout(refresh);
      refresh = window.setTimeout(() => void refreshProgression(), REFRESH_DEBOUNCE_MS);
    };
    const onXp = () => {
      const view = getProgressionView();
      if (view.source === 'server' || view.source === 'pending') scheduleRefresh();
      schedule();
    };
    const onPresent = (event: Event) => {
      const charged = (event as CustomEvent<ProgressionPresentDetail | null>).detail?.charged === true;
      void refreshProgression().then(() => {
        // The run screen that asked has already moved on (and is no longer holding the UI).
        if (!enabledRef.current && !interruptionsHeld()) return;
        chargedRef.current = charged;
        open(true);
      });
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      scheduleRefresh();
      schedule();
    };
    if (enabled) schedule();
    window.addEventListener(PROGRESSION_CHANGED_EVENT, schedule);
    window.addEventListener(INTERRUPTIONS_CHANGED_EVENT, schedule);
    window.addEventListener(XP_CHANGED_EVENT, onXp);
    window.addEventListener(BANK_CHANGED_EVENT, scheduleRefresh);
    window.addEventListener(PROGRESSION_PRESENT_EVENT, onPresent);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearTimeout(settle);
      window.clearTimeout(refresh);
      window.removeEventListener(PROGRESSION_CHANGED_EVENT, schedule);
      window.removeEventListener(INTERRUPTIONS_CHANGED_EVENT, schedule);
      window.removeEventListener(XP_CHANGED_EVENT, onXp);
      window.removeEventListener(BANK_CHANGED_EVENT, scheduleRefresh);
      window.removeEventListener(PROGRESSION_PRESENT_EVENT, onPresent);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, open]);

  const advance = useCallback(() => {
    if (!stages) return;
    if (index + 1 < stages.length) {
      setIndex(index + 1);
      return;
    }
    // A claim can unlock more (Level cash crossing a Bank milestone): keep the same takeover.
    const more = buildStages().filter((s) => s.kind === 'reward');
    if (more.length > 0) {
      setStages(more);
      setIndex(0);
      return;
    }
    close();
  }, [stages, index, close]);

  if (!mounted || !stages) return null;
  const stage = stages[index];
  if (!stage) return null;

  return createPortal(
    <div className="prog-host">
      {stage.kind === 'level' ? (
        <LevelUpSequence
          key={`lv-${stage.to}`}
          from={stage.from}
          to={stage.to}
          major={stage.major}
          icon={icon}
          endFill={stage.endFill}
          rewardsReady={stage.ready}
          charged={stage.charged === true}
          onDone={() => {
            markLevelCelebrated(stage.to);
            advance();
          }}
        />
      ) : (
        <RewardReveal
          key={stage.def.key}
          def={stage.def}
          position={stage.position}
          total={stage.total}
          onClaim={() => claimProgressionReward(stage.def.key)}
          onEquip={() => {
            if (stage.def.icon) void setProfileIcon(stage.def.icon);
          }}
          onNext={advance}
          onLater={() => {
            snoozeUntil.current = Date.now() + 3 * 60_000;
            close();
          }}
        />
      )}
    </div>,
    document.body,
  );
}
