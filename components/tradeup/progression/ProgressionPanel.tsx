'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useProgression } from '@/hooks/useProgression';
import { formatCash } from '@/lib/tradeup/bank';
import { playUiTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import {
  BANK_CYCLE,
  bankMilestoneDef,
  formatBankStepLabel,
  LEVEL_REWARDS,
  levelRewardDef,
  PROFILE_ICONS,
  profileIconDef,
  type ProfileIconId,
  type RewardDef,
} from '@/lib/tradeup/progression/config';
import {
  PROGRESSION_PRESENT_EVENT,
  refreshProgression,
  setProfileIcon,
  type ProgressionView,
} from '@/lib/tradeup/progression/state';
import { xpToAdvance } from '@/lib/tradeup/xp/config';
import { ProfileEmblem } from './ProfileEmblem';
import { PartGlyph, RewardGlyph } from './RewardGlyph';
import { partLabel, rewardParts, rewardSummary, rewardTitle } from './rewardCopy';

type RowState = 'claimed' | 'ready' | 'next' | 'locked';

function xpAtLevel(level: number): number {
  let total = 0;
  for (let l = 1; l < level; l += 1) total += xpToAdvance(l);
  return total;
}

function rowState(def: RewardDef, view: ProgressionView, next: RewardDef | null): RowState {
  if (view.claimed.has(def.key)) return 'claimed';
  if (view.claimable.some((r) => r.key === def.key)) return 'ready';
  if (next?.key === def.key) return 'next';
  return 'locked';
}

const STATE_LABEL: Record<RowState, string> = {
  claimed: 'Claimed',
  ready: 'Ready',
  next: 'Next',
  locked: '',
};

type Inspect =
  | { kind: 'reward'; def: RewardDef; state: RowState; label: string }
  | { kind: 'icon'; id: ProfileIconId };

function RewardRow({
  def,
  state,
  label,
  progress,
  onInspect,
}: {
  def: RewardDef;
  state: RowState;
  label: string;
  progress?: number;
  onInspect: () => void;
}) {
  const parts = rewardParts(def);
  return (
    <li
      className={`pp-row is-${state}${def.major ? ' is-major' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`${label}: ${rewardSummary(def)}${STATE_LABEL[state] ? ` · ${STATE_LABEL[state]}` : ''}`}
      onClick={onInspect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect();
        }
      }}
    >
      <span className="pp-row__tag">{label}</span>
      <span className="pp-row__glyphs">
        {parts.map((p, i) => (
          <PartGlyph key={i} part={p} size={22} />
        ))}
      </span>
      <span className="pp-row__text">
        <span className="pp-row__summary">{rewardSummary(def)}</span>
        {state === 'next' && progress != null ? (
          <span className="pp-row__bar" aria-hidden>
            <span style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, progress))})` }} />
          </span>
        ) : null}
      </span>
      <span className="pp-row__state">
        {state === 'claimed' ? (
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M3.2 8.4l3 3 6.6-6.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : state === 'locked' ? (
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
            <rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" />
            <path d="M5.4 7V5.2a2.6 2.6 0 015.2 0V7" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        ) : null}
        <span>{STATE_LABEL[state]}</span>
      </span>
    </li>
  );
}

interface ProgressionPanelProps {
  open: boolean;
  username: string;
  permanent: boolean;
  onClose: () => void;
  onAccount: () => void;
}

/** Player card dropdown under the hub chrome: level, next reward, icons and the full reward road. */
export function ProgressionPanel({ open, username, permanent, onClose, onAccount }: ProgressionPanelProps) {
  const view = useProgression();
  const [mounted, setMounted] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [saving, setSaving] = useState<ProfileIconId | null>(null);
  const [inspect, setInspect] = useState<Inspect | null>(null);
  const inspectRef = useRef<Inspect | null>(null);
  inspectRef.current = inspect;
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) setInspect(null);
  }, [open]);

  useEffect(() => (open ? holdInterruptions() : undefined), [open]);

  useEffect(() => {
    if (!open) return;
    void refreshProgression();
    closeRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (inspectRef.current) setInspect(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted || !open) return null;

  const { progress, level } = view;
  const next = view.nextLevelReward;
  const bankNext = view.nextBankMilestone;
  const ready = view.claimable.length;

  const prevRewardLevel = LEVEL_REWARDS.filter((r) => r.level <= level).pop()?.level ?? 1;
  const nextFrom = xpAtLevel(prevRewardLevel);
  const nextTo = next ? xpAtLevel(next.index) : nextFrom;
  const nextFill = next ? (progress.totalXp - nextFrom) / Math.max(1, nextTo - nextFrom) : 1;
  const levelsAway = next ? next.index - level : 0;

  const cycle = bankNext?.cycle ?? 1;
  const cycleStart = (cycle - 1) * BANK_CYCLE;
  const cycleFill = Math.max(0, Math.min(1, (view.bankPeak - cycleStart) / BANK_CYCLE));
  const bankRows = [1, 2, 3, 4]
    .map((s) => bankMilestoneDef((cycle - 1) * 4 + s))
    .filter((d): d is RewardDef => d != null);

  const equip = async (id: ProfileIconId) => {
    if (id === view.icon || saving) return;
    playUiTapSound();
    hapticMedium();
    setSaving(id);
    await setProfileIcon(id);
    setSaving(null);
  };

  const claimNow = () => {
    hapticMedium();
    onClose();
    window.dispatchEvent(new Event(PROGRESSION_PRESENT_EVENT));
  };

  const openReward = (def: RewardDef, state: RowState, label: string) => {
    hapticLight();
    playUiTapSound();
    setInspect({ kind: 'reward', def, state, label });
  };

  const closeInspect = () => {
    hapticLight();
    setInspect(null);
  };

  const rewardProgressCopy = (def: RewardDef, state: RowState): string => {
    if (state === 'claimed') return 'Claimed';
    if (state === 'ready') return 'Ready to claim';
    if (def.kind === 'level') {
      const away = def.index - level;
      return away <= 0 ? 'Reached' : `Reach Level ${def.index} · ${away} level${away === 1 ? '' : 's'} to go`;
    }
    const left = Math.max(0, (def.threshold ?? 0) - view.bankPeak);
    return left > 0
      ? `Reach ${formatBankStepLabel(def)} peak Bank · ${formatCash(left)} to go`
      : 'Reached';
  };

  return createPortal(
    <div className="pp" role="dialog" aria-modal="true" aria-label="Player card">
      <button type="button" className="pp__scrim" aria-label="Close player card" onClick={onClose} />
      <section className="pp__card">
        <span className="pp__sheen" aria-hidden />
        <header className="pp__head">
          <span className="pp__emblem">
            <ProfileEmblem icon={view.icon} large />
          </span>
          <span className="pp__who">
            <span className="pp__name">{username}</span>
            <span className="pp__lvl">
              Level <strong>{level}</strong>
            </span>
            <span className="pp__xp" aria-hidden>
              <span style={{ transform: `scaleX(${Math.max(0.03, progress.fill)})` }} />
            </span>
            <span className="pp__xp-num">
              {progress.xpIntoLevel.toLocaleString('en-US')} / {progress.xpForNext.toLocaleString('en-US')} XP
            </span>
          </span>
          <button ref={closeRef} type="button" className="pp__close ui-tap" aria-label="Close" onClick={onClose}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {ready > 0 ? (
          <button type="button" className="pp__claim ui-tap" onClick={claimNow}>
            <span className="pp__claim-glow" aria-hidden />
            Claim {ready} reward{ready === 1 ? '' : 's'}
          </button>
        ) : null}

        {next ? (
          <div
            className={`pp-next${next.major ? ' is-major' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={`Next reward: ${rewardSummary(next)}`}
            onClick={() => openReward(next, rowState(next, view, next), `LV ${next.index}`)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                openReward(next, rowState(next, view, next), `LV ${next.index}`);
              }
            }}
          >
            <span className="pp-next__glyph">
              <RewardGlyph def={next} size={50} large />
            </span>
            <span className="pp-next__body">
              <span className="pp-next__kicker">Next reward · {rewardTitle(next)}</span>
              <span className="pp-next__title">{rewardSummary(next)}</span>
              <span className="pp-next__bar" aria-hidden>
                <span style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, nextFill))})` }} />
              </span>
              <span className="pp-next__meta">
                {levelsAway <= 1
                  ? `${Math.max(0, nextTo - progress.totalXp).toLocaleString('en-US')} XP to go`
                  : `${levelsAway} levels to go`}
              </span>
            </span>
          </div>
        ) : (
          <div className="pp-next is-done">
            <span className="pp-next__body">
              <span className="pp-next__kicker">Level road complete</span>
              <span className="pp-next__title">Every level reward collected</span>
            </span>
          </div>
        )}

        {bankNext ? (
          <div className="pp-bank">
            <span className="pp-bank__glyph">
              <PartGlyph part={{ kind: 'bank', amount: 0 }} size={26} />
            </span>
            <span className="pp-bank__body">
              <span className="pp-bank__top">
                <span>
                  Bank milestone · <b>{formatBankStepLabel(bankNext)}</b>
                </span>
                <span className="pp-bank__coins">+{bankNext.coins.toLocaleString('en-US')}</span>
              </span>
              <span className="pp-bank__bar" aria-hidden>
                <span style={{ transform: `scaleX(${Math.max(0.02, cycleFill)})` }} />
                <i style={{ left: '25%' }} />
                <i style={{ left: '50%' }} />
                <i style={{ left: '75%' }} />
              </span>
              <span className="pp-bank__steps" aria-hidden>
                {bankRows.map((def) => (
                  <span
                    key={def.key}
                    className={`${cycleFill >= (def.step ?? 1) / 4 ? 'is-hit' : ''}${
                      def.key === bankNext.key ? ' is-next' : ''
                    }`}
                  >
                    {formatBankStepLabel(def)}
                  </span>
                ))}
              </span>
              <span className="pp-bank__meta">
                Peak Bank {formatCash(view.bankPeak)} · {bankNext.step === 4 ? '$1B adds Wall of Fame' : `Cycle ${cycle}`}
              </span>
            </span>
          </div>
        ) : null}

        <div className="pp-icons">
          <p className="pp__label">Profile icon</p>
          <ul className="pp-icons__list">
            {PROFILE_ICONS.map((def) => {
              const unlocked = view.unlockedIcons.includes(def.id);
              const equipped = view.icon === def.id;
              return (
                <li key={def.id}>
                  <button
                    type="button"
                    className={`pp-icon ui-tap${equipped ? ' is-equipped' : ''}${unlocked ? '' : ' is-locked'}`}
                    style={{ '--pe-accent': def.accent } as CSSProperties}
                    disabled={unlocked && saving != null}
                    aria-pressed={equipped}
                    aria-label={unlocked ? `${def.name}${equipped ? ' (equipped)' : ''}` : `${def.name} · unlocks at level ${def.level}`}
                    onClick={() => {
                      if (unlocked) {
                        void equip(def.id);
                        return;
                      }
                      hapticLight();
                      playUiTapSound();
                      setInspect({ kind: 'icon', id: def.id });
                    }}
                  >
                    <ProfileEmblem icon={def.id} locked={!unlocked} />
                    {unlocked ? null : <span className="pp-icon__lv">LV {def.level}</span>}
                    {equipped ? <span className="pp-icon__check" aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <button
          type="button"
          className={`pp-all ui-tap${expanded ? ' is-open' : ''}`}
          aria-expanded={expanded}
          onClick={() => {
            hapticLight();
            playUiTapSound();
            setExpanded((v) => !v);
          }}
        >
          <span>All rewards</span>
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {expanded ? (
          <div className="pp-road">
            <p className="pp__label">Level rewards</p>
            <ul className="pp-road__list">
              {LEVEL_REWARDS.map((r) => {
                const def = levelRewardDef(r.level)!;
                const state = rowState(def, view, next);
                const label = `LV ${r.level}`;
                return (
                  <RewardRow
                    key={def.key}
                    def={def}
                    state={state}
                    label={label}
                    progress={nextFill}
                    onInspect={() => openReward(def, state, label)}
                  />
                );
              })}
            </ul>
            <p className="pp__label">
              Bank milestones · cycle {cycle}
              <span className="pp__label-note">Repeats every $1B</span>
            </p>
            <ul className="pp-road__list">
              {bankRows.map((def) => {
                const state = def.index <= view.bankBaseline ? 'claimed' : rowState(def, view, bankNext);
                return (
                  <RewardRow
                    key={def.key}
                    def={def}
                    state={state}
                    label={formatBankStepLabel(def)}
                    progress={cycleFill * 4 - ((def.step ?? 1) - 1)}
                    onInspect={() => openReward(def, state, formatBankStepLabel(def))}
                  />
                );
              })}
            </ul>
            {view.source === 'unavailable' ? (
              <p className="pp__note">Rewards are syncing. Anything you reach is saved and can be claimed later.</p>
            ) : null}
          </div>
        ) : null}

        <button
          type="button"
          className="pp__account ui-tap"
          onClick={() => {
            onClose();
            onAccount();
          }}
        >
          {permanent ? 'Account' : 'Save progress · Sign up'}
        </button>
      </section>

        {inspect ? (
          <div className="pp-inspect" role="dialog" aria-modal="true" aria-label="Reward details">
            <button type="button" className="pp-inspect__scrim" aria-label="Close details" onClick={closeInspect} />
            {inspect.kind === 'icon' ? (
              (() => {
                const def = profileIconDef(inspect.id);
                const unlocked = view.unlockedIcons.includes(def.id);
                const away = Math.max(0, def.level - level);
                return (
                  <div
                    className={`pp-inspect__card is-icon${unlocked ? '' : ' is-locked'}`}
                    style={{ '--pe-accent': def.accent } as CSSProperties}
                  >
                    <span className="pp-inspect__art pp-inspect__art--emblem">
                      <ProfileEmblem icon={def.id} large locked={!unlocked} />
                    </span>
                    <span className="pp-inspect__kicker">Profile icon · Level {def.level}</span>
                    <strong className="pp-inspect__title">{def.name}</strong>
                    <span className="pp-inspect__state">
                      {unlocked ? 'Unlocked' : `${away} level${away === 1 ? '' : 's'} to go`}
                    </span>
                    <button type="button" className="pp-inspect__close ui-tap" onClick={closeInspect}>
                      Close
                    </button>
                  </div>
                );
              })()
            ) : (
              <div className={`pp-inspect__card is-${inspect.state}${inspect.def.major ? ' is-major' : ''}`}>
                <span className="pp-inspect__art">
                  <RewardGlyph def={inspect.def} size={76} large />
                </span>
                <span className="pp-inspect__kicker">{rewardTitle(inspect.def)}</span>
                <ul className="pp-inspect__parts">
                  {rewardParts(inspect.def).map((part, i) => (
                    <li key={i}>
                      <PartGlyph part={part} size={18} />
                      {partLabel(part)}
                    </li>
                  ))}
                  {inspect.def.kind === 'bank' && inspect.def.step === 4 ? <li>Wall of Fame</li> : null}
                </ul>
                <span className="pp-inspect__state">{rewardProgressCopy(inspect.def, inspect.state)}</span>
                {inspect.state === 'ready' ? (
                  <button type="button" className="pp-inspect__claim ui-tap" onClick={claimNow}>
                    Tap to claim
                  </button>
                ) : (
                  <button type="button" className="pp-inspect__close ui-tap" onClick={closeInspect}>
                    Close
                  </button>
                )}
              </div>
            )}
          </div>
        ) : null}
    </div>,
    document.body,
  );
}
