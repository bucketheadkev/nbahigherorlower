'use client';

/**
 * Franchise Tycoon hub tab — owner dashboard, acquisition flow, upgrades.
 * Every value comes from the tycoon snapshot (server) or the mirrored level config.
 * Gated by isFranchiseTycoonUiEnabled() (TradeUpApp only mounts this pane when on).
 */

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useGameReducedMotion } from '@/hooks/useGameReducedMotion';
import { useTycoonFranchise, type TycoonFranchiseModel } from '@/hooks/useTycoonFranchise';
import { readTycoonPreviewKind, useTycoonFranchisePreview } from '@/hooks/useTycoonFranchisePreview';
import type { TycoonCategoryState } from '@/lib/account/tycoonCloud';
import { formatCash } from '@/lib/tradeup/bank';
import {
  playErrorSound,
  playLevelUpSound,
  playMenuOpenSound,
  playNavTickSound,
  playBankCashSound,
  playRewardClaimSound,
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { hapticError, hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import {
  TYCOON_ARENA_IMAGES,
  tycoonArenaStageClass,
  tycoonArenaTierForLevel,
  type TycoonArenaTier,
} from '@/lib/tradeup/tycoon/assets';
import {
  categoryIncomeDaily,
  TYCOON_ACQUIRE_COST,
  TYCOON_ARENA_STAGES,
  TYCOON_CATEGORIES,
  TYCOON_CATEGORY_MAX_LEVEL,
  tycoonArenaProgress,
  tycoonArenaStage,
  tycoonUpgradeStep,
  type TycoonCategoryCode,
} from '@/lib/tradeup/tycoon/config';
import {
  ConstructionDirector,
  FACILITIES,
  HUB_TRAY_ORDER,
  architectureForUpgrades,
  buildPropertyScene,
  isFranchiseHubPreviewEnabled,
  isFranchisePropertyV2Enabled,
  planPurchaseBuild,
  presentScene,
  sceneInputFromSnapshot,
  type BuildPlan,
  type PropertyScene,
} from '@/lib/tradeup/franchiseProperty';
import { AccountAuthSheet, type AccountSheetView } from './AccountAuthSheet';
import { FranchisePropertyPanel } from './franchiseProperty/FranchisePropertyPanel';
import { FranchiseHubPreviewPanel } from './franchiseProperty/FranchiseHubPreview';
import { HomeRisingBubbles } from './home/HomeRisingBubbles';

interface FranchiseScreenProps {
  active?: boolean;
}

/* ───────────────────────── formatting ───────────────────────── */

function trimNum(n: number, digits: number): string {
  return n.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

/** $1.5B · $650K · $12M — compact, never rounds a value up across a unit boundary. */
function compactCash(value: number): string {
  const n = Math.max(0, Math.floor(value));
  if (n >= 1_000_000_000) return `$${trimNum(Math.floor(n / 10_000_000) / 100, 2)}B`;
  if (n >= 1_000_000) return `$${trimNum(Math.floor(n / 10_000) / 100, 2)}M`;
  if (n >= 10_000) return `$${trimNum(Math.floor(n / 100) / 10, 1)}K`;
  return formatCash(n);
}

const TIER_LABEL: Record<TycoonArenaTier, string> = {
  basic: 'Community bowl',
  premium: 'Renovated bowl',
  elite: 'Championship bowl',
};

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 ._'-]{1,31}$/;

const PRIMARY_SWATCHES = ['#0B1F3A', '#1A3FA8', '#0F5A3C', '#6B1022', '#3A1A6B', '#111418', '#B3122E', '#0E6C78'];
const SECONDARY_SWATCHES = ['#F26A2C', '#F5B700', '#FFFFFF', '#29E490', '#4DA3FF', '#C0C6D0', '#E0263C', '#B266FF'];

function friendlyError(code: string): string {
  switch (code) {
    case 'network':
      return 'Connection lost. Nothing was charged — try again.';
    case 'insufficient_funds':
      return 'Not enough Bank money for this yet.';
    case 'not_eligible':
      return 'You need $25M available in your Bank.';
    case 'permanent_account_required':
      return 'Create an account to own a franchise.';
    case 'passive_disabled':
      return 'Earnings are paused right now.';
    case 'already_owned':
      return 'You already own a franchise.';
    case 'invalid_name':
      return 'Use 2–32 letters, numbers, spaces or . _ \' -';
    case 'invalid_color':
      return 'Pick one of the team colors.';
    case 'level_skip':
    case 'invalid_level':
      return 'That upgrade is out of date. Refreshing.';
    default:
      return 'Something went wrong. Try again.';
  }
}

/* ───────────────────────── number tween ───────────────────────── */

/** Leaf tween that writes the DOM on rAF — no React state per frame. */
const TweenNumber = memo(function TweenNumber({
  value,
  format,
  durationMs = 900,
  instant = false,
  delayMs = 0,
  from,
}: {
  value: number;
  format: (n: number) => string;
  durationMs?: number;
  instant?: boolean;
  delayMs?: number;
  from?: number;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const shownRef = useRef(from ?? value);
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (instant) {
      shownRef.current = value;
      el.textContent = formatRef.current(value);
      return;
    }
    const start = shownRef.current;
    if (start === value) {
      el.textContent = formatRef.current(value);
      return;
    }
    let raf = 0;
    let t0 = 0;
    const step = (t: number) => {
      if (!t0) t0 = t;
      const p = Math.min(1, (t - t0) / durationMs);
      const e = 1 - Math.pow(1 - p, 3);
      const v = Math.round(start + (value - start) * e);
      shownRef.current = v;
      el.textContent = formatRef.current(v);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    const timer = window.setTimeout(() => {
      raf = requestAnimationFrame(step);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(raf);
    };
  }, [value, durationMs, instant, delayMs]);

  return <span ref={ref}>{format(from ?? value)}</span>;
});

/* ───────────────────────── icons ───────────────────────── */

function MoneyIcon() {
  return (
    <svg className="frx-ico frx-ico--money" viewBox="0 0 24 24" aria-hidden>
      <rect x="2.5" y="6" width="19" height="12" rx="2.4" fill="currentColor" opacity="0.22" />
      <rect x="2.5" y="6" width="19" height="12" rx="2.4" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="12" cy="12" r="2.9" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="6.3" cy="12" r="0.9" fill="currentColor" />
      <circle cx="17.7" cy="12" r="0.9" fill="currentColor" />
    </svg>
  );
}

function BrushIcon() {
  return (
    <svg className="frx-ico" viewBox="0 0 24 24" aria-hidden>
      <path
        d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1.2 0 1.9-.8 1.9-1.7 0-.5-.2-.9-.5-1.2-.3-.3-.5-.7-.5-1.2 0-1 .8-1.7 1.8-1.7h2.1a4.4 4.4 0 0 0 4.4-4.4C21.2 6.6 17.1 3.2 12 3.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <circle cx="7.4" cy="11.2" r="1.35" fill="currentColor" />
      <circle cx="10.2" cy="7.4" r="1.35" fill="currentColor" />
      <circle cx="14.9" cy="7.6" r="1.35" fill="currentColor" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg className="frx-ico frx-ico--pencil" viewBox="0 0 24 24" aria-hidden>
      <path d="M4 20h4L19 9l-4-4L4 16v4Z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg className="frx-ico frx-ico--lock" viewBox="0 0 24 24" aria-hidden>
      <rect x="5" y="10.5" width="14" height="10" rx="2.2" fill="currentColor" />
      <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
    </svg>
  );
}

const UPGRADE_META: Record<
  string,
  { blurb: string; accent: string; art: ReactNode }
> = {
  arena_capacity: {
    blurb: 'Build the practice campus that fuels every roster.',
    accent: '#ff8b4a',
    art: (
      <>
        <path d="M7 15.4V11a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v4.4" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <rect x="5.4" y="15.4" width="21.2" height="7.4" rx="1.4" fill="currentColor" opacity="0.28" />
        <rect x="5.4" y="15.4" width="21.2" height="7.4" rx="1.4" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M8.4 22.8v4.2M23.6 22.8v4.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </>
    ),
  },
  ticket_sales: {
    blurb: 'Own the front door and pack every tip-off.',
    accent: '#7dffc0',
    art: (
      <>
        <rect x="6" y="8.5" width="20" height="15" rx="2" fill="currentColor" opacity="0.25" />
        <rect x="6" y="8.5" width="20" height="15" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M10 8.5v15M22 8.5v15" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="16" cy="16" r="2.2" fill="currentColor" />
      </>
    ),
  },
  concessions: {
    blurb: 'Feed the district with a street-front food court.',
    accent: '#ffc35a',
    art: (
      <>
        <path d="M8.2 10.2h15.6l-1.5 16.2a1.4 1.4 0 0 1-1.4 1.2H11.1a1.4 1.4 0 0 1-1.4-1.2Z" fill="currentColor" opacity="0.28" />
        <path d="M8.2 10.2h15.6l-1.5 16.2a1.4 1.4 0 0 1-1.4 1.2H11.1a1.4 1.4 0 0 1-1.4-1.2Z" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M7.2 10.2h17.6M16 10.2 18.2 4.8l3.2.8" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="16" cy="18.4" r="2.1" fill="currentColor" />
      </>
    ),
  },
  merchandise: {
    blurb: 'Grow the team store into flagship retail.',
    accent: '#ffc35a',
    art: (
      <>
        <path d="M11 8.2 8 11.4v3.2h3.2V25h9.6V14.6H24v-3.2L21 8.2l-2.2 2.4h-5.6Z" fill="currentColor" opacity="0.28" />
        <path d="M11 8.2 8 11.4v3.2h3.2V25h9.6V14.6H24v-3.2L21 8.2l-2.2 2.4h-5.6Z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </>
    ),
  },
  broadcasting: {
    blurb: 'Broadcast the brand from a dedicated media campus.',
    accent: '#7ad0ff',
    art: (
      <>
        <rect x="4.6" y="11.2" width="16.4" height="12.2" rx="2" fill="currentColor" opacity="0.28" />
        <rect x="4.6" y="11.2" width="16.4" height="12.2" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="m21 14.4 6.4-3.6v13.2L21 20.4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <circle cx="12.6" cy="17.2" r="2.2" fill="currentColor" />
      </>
    ),
  },
  sponsorships: {
    blurb: 'Light the plaza with partners who pay to stand with the club.',
    accent: '#4da3ff',
    art: (
      <>
        <path d="M6 22.5 16 7.5l10 15" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M10.2 22.5h11.6" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="16" cy="16.4" r="2" fill="currentColor" />
      </>
    ),
  },
  luxury_suites: {
    blurb: 'Put VIP guests next door for the highest-value nights.',
    accent: '#4da3ff',
    art: (
      <>
        <path d="M5 27h22M7 27V14.2L16 8.4l9 5.8V27" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M12.2 27v-7.4h7.6V27" fill="currentColor" opacity="0.35" />
        <rect x="12.2" y="19.6" width="7.6" height="7.4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 16.2h12" stroke="currentColor" strokeWidth="1.5" />
      </>
    ),
  },
  parking: {
    blurb: 'Capture the arrival and departure of every crowd.',
    accent: '#c0c6d0',
    art: (
      <>
        <rect x="5" y="10" width="22" height="14" rx="2" fill="currentColor" opacity="0.22" />
        <rect x="5" y="10" width="22" height="14" rx="2" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M12.2 21V13.2h4.4a2.6 2.6 0 0 1 0 5.2h-4.4" fill="none" stroke="currentColor" strokeWidth="1.7" />
      </>
    ),
  },
  entertainment: {
    blurb: 'Keep fans on campus before and after tip-off.',
    accent: '#e55622',
    art: (
      <>
        <path d="M4.6 27.2h22.8" stroke="currentColor" strokeWidth="1.7" />
        <path d="M6.4 27.2V15.2h6.4v12" fill="currentColor" opacity="0.28" />
        <path d="M6.4 27.2V15.2h6.4v12M12.8 27.2V9.2h8.4v18M21.2 27.2v-8.2h5.2v8.2" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M15.2 13.4h3.6M15.2 17.2h3.6" stroke="currentColor" strokeWidth="1.4" />
      </>
    ),
  },
  global_expansion: {
    blurb: 'Run the franchise from a landmark headquarters.',
    accent: '#29e490',
    art: (
      <>
        <path d="M9.2 6.4h13.6v5.2a6.8 6.8 0 0 1-13.6 0Z" fill="currentColor" opacity="0.3" />
        <path d="M9.2 6.4h13.6v5.2a6.8 6.8 0 0 1-13.6 0Z" fill="none" stroke="currentColor" strokeWidth="1.7" />
        <path d="M9.2 9.2H6.2A3.2 3.2 0 0 0 9.4 13M22.8 9.2h3A3.2 3.2 0 0 1 22.6 13M16 18.4v5.2M10.8 27.2h10.4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </>
    ),
  },
};

const SHORT_TITLE: Record<string, string> = {
  arena_capacity: 'Training',
  ticket_sales: 'Box Office',
  concessions: 'Food',
  merchandise: 'Store',
  broadcasting: 'Media',
  sponsorships: 'Ads',
  luxury_suites: 'Hotel',
  parking: 'Parking',
  entertainment: 'Shows',
  global_expansion: 'HQ',
};

/** Visual prestige tiers — adapted to category max level 10. */
function upgradeVisualTier(level: number): string {
  if (level >= 10) return 'gold';
  if (level >= 8) return 'purple';
  if (level >= 5) return 'blue';
  if (level >= 1) return 'silver';
  return 'base';
}

function UpgradeIcon({ code }: { code: string }) {
  const art = UPGRADE_META[code]?.art ?? UPGRADE_META.global_expansion.art;
  return (
    <svg className="frx-ico frx-ico--upgrade" viewBox="0 0 32 32" aria-hidden>
      {art}
    </svg>
  );
}

function bankScaleClass(value: number): string {
  const n = formatCash(value).length;
  if (n >= 16) return ' is-tight';
  if (n >= 14) return ' is-mid';
  return '';
}

function Crest({ name, primary, secondary }: { name: string; primary: string; secondary: string }) {
  const initial = (name.trim()[0] ?? 'F').toUpperCase();
  return (
    <svg className="frx-crest" viewBox="0 0 40 46" aria-hidden>
      <path d="M20 2 37 8v14c0 11.2-7.4 18.6-17 22C10.4 40.6 3 33.2 3 22V8Z" fill={secondary} />
      <path d="M20 5.6 33.8 10.4V22c0 9.3-6 15.6-13.8 18.6C12.2 37.6 6.2 31.3 6.2 22V10.4Z" fill={primary} />
      <path d="M6.6 26h26.8" stroke={secondary} strokeWidth="2.2" opacity="0.85" />
      <text
        x="20"
        y="23"
        textAnchor="middle"
        fontFamily="Avenir Next Condensed, Avenir Next, sans-serif"
        fontWeight="800"
        fontStyle="italic"
        fontSize="16"
        fill="#ffffff"
      >
        {initial}
      </text>
    </svg>
  );
}

/* ───────────────────────── shared pieces ───────────────────────── */

function ArenaStage({
  level,
  accent,
  dim = false,
  pulseKey,
  name,
}: {
  level: number;
  accent?: string;
  dim?: boolean;
  pulseKey?: number;
  name?: string;
}) {
  const tier = tycoonArenaTierForLevel(level);
  const style = accent ? ({ '--frx-accent': accent } as CSSProperties) : undefined;
  return (
    <div
      className={`frx-stage frx-stage--${tier} ${tycoonArenaStageClass(level)}${dim ? ' is-dim' : ''}`}
      style={style}
    >
      <span className="frx-stage__halo" aria-hidden />
      <span className="frx-stage__floor" aria-hidden />
      <span className="frx-stage__lights" aria-hidden />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={`${level}-${pulseKey ?? 0}`}
        className="frx-stage__img"
        src={TYCOON_ARENA_IMAGES[tier]}
        alt={name ?? tycoonArenaStage(level)?.name ?? TIER_LABEL[tier]}
        draggable={false}
        decoding="async"
      />
    </div>
  );
}

function ArenaProgress({ upgrades }: { upgrades: number }) {
  const progress = tycoonArenaProgress(upgrades);
  const pct = Math.round(progress.progress * 100);
  return (
    <section
      className={`frx-arena${progress.maxed ? ' is-max' : ''}`}
      aria-label={`${progress.name}, arena level ${progress.level}`}
    >
      <div className="frx-arena__top">
        <p className="frx-arena__name">{progress.name}</p>
        <p className="frx-arena__lvl">{progress.maxed ? 'Max level' : `Level ${progress.level}`}</p>
      </div>
      {progress.maxed ? (
        <p className="frx-arena__max">Billionaire Arena complete</p>
      ) : (
        <>
          <div
            className="frx-arena__bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
          >
            <span className="frx-arena__fill" style={{ transform: `scaleX(${progress.progress})` }} />
          </div>
          <div className="frx-arena__meta">
            <span>
              {progress.upgrades} / {progress.nextThreshold} upgrades
            </span>
            <span>
              {progress.remaining} upgrade{progress.remaining === 1 ? '' : 's'} until {progress.nextName}
            </span>
          </div>
        </>
      )}
    </section>
  );
}

function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      className={`frx-bar${pct >= 1 ? ' is-full' : ''}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct * 100)}
    >
      <span className="frx-bar__fill" style={{ transform: `scaleX(${pct})` }} />
    </div>
  );
}

function Alert({ message, onRetry, onDismiss }: { message: string; onRetry?: () => void; onDismiss?: () => void }) {
  return (
    <div className="frx-alert" role="alert">
      <span className="frx-alert__msg">{message}</span>
      {onRetry ? (
        <button type="button" className="frx-alert__btn" onClick={onRetry}>
          Retry
        </button>
      ) : null}
      {onDismiss ? (
        <button type="button" className="frx-alert__x" aria-label="Dismiss" onClick={onDismiss}>
          ×
        </button>
      ) : null}
    </div>
  );
}

/* ───────────────────────── sheet shell ───────────────────────── */

function Sheet({
  open,
  onClose,
  title,
  kicker,
  children,
  locked = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  kicker?: string;
  children: ReactNode;
  locked?: boolean;
}) {
  useEffect(() => (open ? holdInterruptions() : undefined), [open]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !locked) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [locked, onClose, open]);

  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <div className="frx-sheet" role="dialog" aria-modal="true" aria-label={title}>
      <button
        type="button"
        className="frx-sheet__scrim"
        aria-label="Close"
        tabIndex={-1}
        onClick={() => {
          if (!locked) onClose();
        }}
      />
      <div className="frx-sheet__card">
        <span className="frx-sheet__grip" aria-hidden />
        {kicker ? <p className="frx-sheet__kicker">{kicker}</p> : null}
        <h2 className="frx-sheet__title">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function IdentityFields({
  name,
  setName,
  primary,
  setPrimary,
  secondary,
  setSecondary,
  autoFocus,
}: {
  name: string;
  setName: (v: string) => void;
  primary: string;
  setPrimary: (v: string) => void;
  secondary: string;
  setSecondary: (v: string) => void;
  autoFocus?: boolean;
}) {
  const withCurrent = (list: string[], cur: string) =>
    list.some((c) => c.toUpperCase() === cur.toUpperCase()) ? list : [cur.toUpperCase(), ...list.slice(0, -1)];

  return (
    <div className="frx-idform">
      <div className="frx-idform__preview">
        <Crest name={name || 'F'} primary={primary} secondary={secondary} />
        <input
          className="frx-idform__input"
          value={name}
          maxLength={32}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          aria-label="Franchise name"
          placeholder="Franchise name"
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <p className="frx-idform__label">Primary</p>
      <div className="frx-swatches" role="radiogroup" aria-label="Primary color">
        {withCurrent(PRIMARY_SWATCHES, primary).map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c.toUpperCase() === primary.toUpperCase()}
            aria-label={c}
            className={`frx-swatch${c.toUpperCase() === primary.toUpperCase() ? ' is-on' : ''}`}
            style={{ '--sw': c } as CSSProperties}
            onClick={() => {
              hapticTap();
              setPrimary(c);
            }}
          />
        ))}
      </div>
      <p className="frx-idform__label">Accent</p>
      <div className="frx-swatches" role="radiogroup" aria-label="Accent color">
        {withCurrent(SECONDARY_SWATCHES, secondary).map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c.toUpperCase() === secondary.toUpperCase()}
            aria-label={c}
            className={`frx-swatch${c.toUpperCase() === secondary.toUpperCase() ? ' is-on' : ''}`}
            style={{ '--sw': c } as CSSProperties}
            onClick={() => {
              hapticTap();
              setSecondary(c);
            }}
          />
        ))}
      </div>
    </div>
  );
}

/* ───────────────────────── celebration ───────────────────────── */

interface Celebration {
  kind: 'acquire' | 'upgrade' | 'evolve';
  fromLevel: number | null;
  toLevel: number;
  title: string;
  name: string;
  fromBonus: number;
  toBonus: number;
}

const SPARKS = Array.from({ length: 16 }, (_, i) => {
  const a = (i / 16) * Math.PI * 2 + (i % 2 ? 0.18 : -0.1);
  const d = 120 + ((i * 37) % 70);
  return { x: Math.round(Math.cos(a) * d), y: Math.round(Math.sin(a) * d * 0.72), delay: (i % 5) * 40 };
});

function CelebrationOverlay({
  data,
  reduced,
  onDone,
}: {
  data: Celebration;
  reduced: boolean;
  onDone: () => void;
}) {
  const [canClose, setCanClose] = useState(reduced);
  useEffect(() => holdInterruptions(), []);
  useEffect(() => {
    if (reduced) return;
    const id = window.setTimeout(() => setCanClose(true), 1100);
    return () => window.clearTimeout(id);
  }, [reduced]);

  const toTier = tycoonArenaTierForLevel(data.toLevel);
  const transformed = data.kind === 'evolve' || data.kind === 'acquire';
  const kicker =
    data.kind === 'acquire'
      ? 'Franchise acquired'
      : data.kind === 'evolve'
        ? 'Arena evolved'
        : 'Upgrade complete';
  const arenaName = tycoonArenaStage(data.toLevel)?.name ?? data.title;

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className={`frx-cele${reduced ? ' is-calm' : ''}${transformed ? ' is-transform' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={kicker}
      onClick={() => {
        if (canClose) onDone();
      }}
    >
      <span className="frx-cele__rays" aria-hidden />
      <span className="frx-cele__glow" aria-hidden />
      <div className="frx-cele__body">
        <p className="frx-cele__kicker">{kicker}</p>
        <div className="frx-cele__arena">
          {data.kind === 'evolve' && data.fromLevel != null ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              className="frx-cele__img is-out"
              src={TYCOON_ARENA_IMAGES[tycoonArenaTierForLevel(data.fromLevel)]}
              alt=""
              draggable={false}
            />
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="frx-cele__img is-in" src={TYCOON_ARENA_IMAGES[toTier]} alt={arenaName} draggable={false} />
          {!reduced ? <span className="frx-cele__sweep" aria-hidden /> : null}
          {!reduced ? (
            <span className="frx-cele__sparks" aria-hidden>
              {SPARKS.map((s, i) => (
                <i
                  key={i}
                  style={{ '--sx': `${s.x}px`, '--sy': `${s.y}px`, animationDelay: `${520 + s.delay}ms` } as CSSProperties}
                />
              ))}
            </span>
          ) : null}
        </div>
        <p className="frx-cele__arena-lvl">Level {data.toLevel}</p>
        <h2 className="frx-cele__title">{data.kind === 'acquire' ? data.name : arenaName}</h2>
        {data.kind === 'upgrade' ? <p className="frx-cele__tier">{data.title}</p> : null}
        {data.kind === 'evolve' ? <p className="frx-cele__tier">{data.name}</p> : null}
        <div className="frx-cele__rates">
          <div className="frx-cele__rate">
            <span className="frx-cele__rate-val">
              +
              <TweenNumber
                from={data.fromBonus}
                value={data.toBonus}
                instant={reduced}
                delayMs={720}
                durationMs={980}
                format={compactCash}
              />
            </span>
            <span className="frx-cele__rate-lbl">Classic finish bonus</span>
          </div>
        </div>
        <button
          type="button"
          className={`frx-btn frx-btn--green frx-cele__go${canClose ? ' is-ready' : ''}`}
          disabled={!canClose}
          onClick={(e) => {
            e.stopPropagation();
            playUiTapSound();
            onDone();
          }}
        >
          Continue
        </button>
      </div>
    </div>,
    document.body,
  );
}

/* ───────────────────────── money flight ───────────────────────── */

interface Flight {
  id: number;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

function CollectFlight({
  flight,
  originRef,
  destRef,
  onArrive,
  onDone,
}: {
  flight: Flight;
  originRef: { current: HTMLElement | null };
  destRef: { current: HTMLElement | null };
  onArrive: () => void;
  onDone: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const arriveRef = useRef(onArrive);
  const doneRef = useRef(onDone);
  arriveRef.current = onArrive;
  doneRef.current = onDone;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const nodes = [...root.querySelectorAll<HTMLElement>('.frx-flight__bill')];
    const count = nodes.length;
    let arrived = false;
    let raf = 0;
    const t0 = performance.now();
    const point = (el: HTMLElement | null, fallback: { x: number; y: number }) => {
      const r = el?.getBoundingClientRect();
      if (!r || r.width <= 0) return fallback;
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    };
    const tick = (now: number) => {
      const elapsed = now - t0;
      const from = point(originRef.current, flight.from);
      const to = point(destRef.current, flight.to);
      for (let i = 0; i < count; i++) {
        const delay = i * 36;
        const dur = 760 + (i % 3) * 46;
        const p = Math.max(0, Math.min(1, (elapsed - delay) / dur));
        const e = p * p; // accelerate toward the Bank number
        const x0 = from.x + (i - (count - 1) / 2) * 8;
        const y0 = from.y;
        const cx = (x0 + to.x) / 2 + (i % 2 === 0 ? 34 : -30) + (i % 3) * 6;
        const cy = Math.min(y0, to.y) - 52 - (i % 4) * 10;
        const x = (1 - e) * (1 - e) * x0 + 2 * (1 - e) * e * cx + e * e * to.x;
        const y = (1 - e) * (1 - e) * y0 + 2 * (1 - e) * e * cy + e * e * to.y;
        const fade = p < 0.08 ? p / 0.08 : p > 0.86 ? (1 - p) / 0.14 : 1;
        nodes[i].style.transform = `translate3d(${x}px, ${y}px, 0) scale(${0.7 + e * 0.32})`;
        nodes[i].style.opacity = String(Math.max(0, fade));
      }
      if (!arrived && elapsed >= 680) {
        arrived = true;
        arriveRef.current();
      }
      if (elapsed < 1120) raf = requestAnimationFrame(tick);
      else doneRef.current();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [destRef, flight, originRef]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div ref={rootRef} className="frx-flight" aria-hidden>
      {Array.from({ length: 11 }, (_, i) => (
        <i key={`${flight.id}-${i}`} className="frx-flight__bill">
          $
        </i>
      ))}
    </div>,
    document.body,
  );
}

/* ───────────────────────── main screen ───────────────────────── */

export function FranchiseScreen({ active = true }: FranchiseScreenProps) {
  const [previewKind] = useState(readTycoonPreviewKind);
  const real = useTycoonFranchise({ active: active && !previewKind, skip: Boolean(previewKind) });
  const preview = useTycoonFranchisePreview(previewKind, active);
  const model: TycoonFranchiseModel = preview ?? real;
  const { state: accountState, setState: setAccountState } = useAccountAuth();
  const permanent = previewKind ? true : accountState.status === 'permanent';
  const authBank = useBankBalance(accountState.status);
  const reduced = useGameReducedMotion();

  const [authOpen, setAuthOpen] = useState(false);
  const [authView, setAuthView] = useState<AccountSheetView>('signup');
  const [buyOpen, setBuyOpen] = useState(false);
  const [buyStep, setBuyStep] = useState<'identity' | 'confirm'>('identity');
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [pendingUpgrade, setPendingUpgrade] = useState<TycoonCategoryState | null>(null);
  const [flashCode, setFlashCode] = useState<string | null>(null);
  const [upgradeFlash, setUpgradeFlash] = useState(0);
  const [collecting, setCollecting] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [bankFreeze, setBankFreeze] = useState<number | null>(null);
  const [bankPulse, setBankPulse] = useState(false);
  const [gain, setGain] = useState<{ id: number; amount: number } | null>(null);
  const [previewLevel, setPreviewLevel] = useState(1);
  const [nameDraft, setNameDraft] = useState('');
  const [primaryDraft, setPrimaryDraft] = useState(PRIMARY_SWATCHES[0]);
  const [secondaryDraft, setSecondaryDraft] = useState(SECONDARY_SWATCHES[0]);
  const [formError, setFormError] = useState<string | null>(null);
  const [upgradePage, setUpgradePage] = useState(0);
  const [upgradesPerPage, setUpgradesPerPage] = useState(6);

  const bankRef = useRef<HTMLDivElement | null>(null);
  const collectRef = useRef<HTMLButtonElement | null>(null);
  const collectAmtRef = useRef<HTMLParagraphElement | null>(null);
  const collectingRef = useRef(false);
  const timers = useRef<number[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-height: 740px)');
    const apply = () => setUpgradesPerPage(mq.matches ? 4 : 6);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  const later = useCallback((fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  // Sign-in / sign-out changes who owns the franchise.
  const lastStatus = useRef(accountState.status);
  const refreshReal = real.refresh;
  useEffect(() => {
    if (previewKind) return;
    if (lastStatus.current !== accountState.status) {
      lastStatus.current = accountState.status;
      void refreshReal();
    }
  }, [accountState.status, previewKind, refreshReal]);

  const { state, live, busy, loading, error } = model;
  const owned = state?.owned ?? null;
  const next = state?.next ?? null;
  const categories = state?.categories?.length
    ? state.categories
    : TYCOON_CATEGORIES.map((category) => ({
        code: category.code,
        title: category.title,
        blurb: category.blurb,
        level: 0,
        maxLevel: TYCOON_CATEGORY_MAX_LEVEL,
        completed: false,
        nextLevel: 1,
        nextCost: 30_000_000,
        canAfford: false,
      }));
  const acquireCost = state?.settings.acquireCost ?? TYCOON_ACQUIRE_COST;
  const guestBlocked = !permanent || error?.code === 'permanent_account_required';
  // Same display path as Home (server + device trivia + optimistic floor).
  // Preview fixtures have no auth bank store — fall back to the fixture snapshot.
  // Same display path as Home (server + device trivia + optimistic floor).
  // Preview fixtures have no live bank store — use the fixture snapshot.
  const bankActual = previewKind ? (state?.bank.balance ?? 0) : (authBank ?? state?.bank.balance ?? 0);
  const bankShown = bankFreeze ?? bankActual;
  const mutating = busy != null && busy !== 'refresh';
  const visibleError = error && error.code !== 'permanent_account_required' ? error : null;

  const pulseBank = useCallback(() => {
    setBankPulse(true);
    later(() => setBankPulse(false), 700);
  }, [later]);

  /* ── property (v2) ── */
  const propertyV2 = useMemo(() => isFranchisePropertyV2Enabled(), []);
  const [hubPreview, setHubPreview] = useState(false);
  useEffect(() => {
    setHubPreview(isFranchiseHubPreviewEnabled());
  }, []);
  const [hubMoreOpen, setHubMoreOpen] = useState(false);
  const [selectedArena, setSelectedArena] = useState(false);
  const accountUserId = 'user' in accountState ? accountState.user.id : null;
  const directorRef = useRef<ConstructionDirector | null>(null);
  if (!directorRef.current) directorRef.current = new ConstructionDirector();
  const purchasingRef = useRef(false);
  const [shownScene, setShownScene] = useState<PropertyScene | null>(null);
  const [build, setBuild] = useState<{ plan: BuildPlan; income: string | null } | null>(null);
  const [incomePulse, setIncomePulse] = useState(false);
  const levelsKey = owned ? JSON.stringify(owned.upgradeLevels ?? {}) : '';
  const confirmedScene = useMemo(
    () => (propertyV2 && state?.owned ? presentScene(buildPropertyScene(sceneInputFromSnapshot(state))) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [propertyV2, levelsKey, owned?.level],
  );

  useEffect(() => {
    if (!confirmedScene || purchasingRef.current || build) return;
    directorRef.current!.setBaseline(confirmedScene, accountUserId);
    setShownScene((prev) => (prev?.signature === confirmedScene.signature ? prev : confirmedScene));
  }, [accountUserId, build, confirmedScene]);

  useEffect(() => {
    if (active) return;
    directorRef.current!.interrupt();
    setBuild(null);
  }, [active]);

  const onBuildDone = useCallback((id: string) => {
    setBuild((cur) => (cur?.plan.id === id ? null : cur));
  }, []);

  /** Plays the construction for a confirmed purchase. Returns false when nothing visual changed. */
  const playPurchaseBuild = useCallback(
    async (snapshot: NonNullable<Awaited<ReturnType<TycoonFranchiseModel['upgrade']>>>, prevDaily: number) => {
      const director = directorRef.current!;
      const prev = director.current();
      const next = presentScene(buildPropertyScene(sceneInputFromSnapshot(snapshot)));
      const requestId = `${snapshot.owned?.upgradedAt ?? snapshot.serverTime}:${next.signature}:${next.upgrades}`;
      const events = director.confirmPurchase(requestId, next, {
        reducedMotion: reduced,
        soundEnabled: true,
        hapticsEnabled: true,
      });
      const plan = prev ? planPurchaseBuild(prev, next, events) : null;
      if (plan) {
        const files = next.layers.filter((l) => plan.revealLayerIds.includes(l.id)).map((l) => l.file);
        await Promise.race([
          Promise.all(
            files.map((src) => {
              const img = new Image();
              img.src = src;
              return img.decode().catch(() => undefined);
            }),
          ),
          new Promise((r) => window.setTimeout(r, 450)),
        ]);
      }
      const nextDaily = snapshot.earnings?.dailyIncome ?? prevDaily;
      const deltaHr = Math.floor(nextDaily / 24) - Math.floor(prevDaily / 24);
      setShownScene(next);
      setBuild(plan ? { plan, income: deltaHr > 0 ? `+${compactCash(deltaHr)}/hr` : null } : null);
      if (plan) {
        later(() => {
          setIncomePulse(true);
          later(() => setIncomePulse(false), 800);
        }, Math.round(plan.durationMs * (plan.kind === 'detail' ? 0.5 : 0.85)));
      }
      return Boolean(plan);
    },
    [later, reduced],
  );

  useEffect(() => {
    if (!propertyV2) return;
    for (const src of ['scaffold-small', 'scaffold-medium', 'scaffold-large', 'dust-sheet', 'sparkle-sheet', 'light-bloom']) {
      const img = new Image();
      img.src = `/images/franchise-property/fx/${src}.webp`;
    }
  }, [propertyV2]);

  /* ── collect ── */
  const onCollect = useCallback(async () => {
    if (mutating || collectingRef.current || !owned) return;
    collectingRef.current = true;
    setCollecting(true);
    hapticTap();
    const beforeDisplay = bankActual;
    const beforeServer = state?.bank.balance ?? beforeDisplay;
    setBankFreeze(beforeDisplay);
    const res = await model.collect();
    if (!res) {
      setBankFreeze(null);
      collectingRef.current = false;
      setCollecting(false);
      playErrorSound();
      hapticError();
      return;
    }
    const gained = Math.max(0, res.bank.balance - beforeServer);
    setGain({ id: Date.now(), amount: gained });
    later(() => setGain(null), 1400);
    const origin = collectAmtRef.current?.getBoundingClientRect() ?? collectRef.current?.getBoundingClientRect();
    const target = bankRef.current?.getBoundingClientRect();
    const finish = () => {
      setBankFreeze(null);
      collectingRef.current = false;
      setCollecting(false);
    };
    if (reduced || !origin || !target) {
      playRewardClaimSound('bank');
      hapticSuccess();
      finish();
      pulseBank();
      return;
    }
    setFlight({
      id: Date.now(),
      from: { x: origin.left + origin.width / 2, y: origin.top + origin.height / 2 },
      to: { x: target.left + target.width / 2, y: target.top + target.height / 2 },
    });
  }, [bankActual, later, model, mutating, owned, pulseBank, reduced, state?.bank.balance]);

  const onFlightArrive = useCallback(() => {
    playBankCashSound(true);
    hapticSuccess();
    setBankFreeze(null);
    pulseBank();
  }, [pulseBank]);

  const onFlightDone = useCallback(() => {
    setFlight(null);
    collectingRef.current = false;
    setCollecting(false);
    setBankFreeze(null);
  }, []);

  /* ── upgrade ── */
  const openUpgrade = useCallback(
    (category: TycoonCategoryState) => {
      if (!category.nextLevel || category.completed || mutating) return;
      playMenuOpenSound();
      hapticLight();
      model.clearError();
      setPendingUpgrade(category);
      setUpgradeOpen(true);
    },
    [model, mutating],
  );

  const confirmUpgrade = useCallback(async () => {
    if (!owned || !pendingUpgrade?.nextLevel || mutating) return;
    playUiConfirmSound();
    hapticTap();
    const before = { level: owned.level, bonus: owned.classicBonus };
    const code = pendingUpgrade.code;
    const title = pendingUpgrade.title;
    const prevDaily = state?.earnings?.dailyIncome ?? live.dailyIncome ?? 0;
    setBankFreeze(bankActual);
    if (propertyV2) purchasingRef.current = true;
    const res = await model.upgrade(code, pendingUpgrade.nextLevel);
    if (!res || !res.owned) {
      purchasingRef.current = false;
      setBankFreeze(null);
      playErrorSound();
      hapticError();
      return;
    }
    setFlashCode(code);
    setUpgradeFlash((n) => n + 1);
    later(() => setBankFreeze(null), 40);
    const evolved = res.owned.level > before.level;
    playLevelUpSound(evolved);
    hapticSuccess();
    pulseBank();
    if (propertyV2) {
      setUpgradeOpen(false);
      setPendingUpgrade(null);
      try {
        await playPurchaseBuild(res, prevDaily);
      } finally {
        purchasingRef.current = false;
      }
      return;
    }
    const nextCat = res.categories.find((row) => row.code === code) ?? null;
    if (nextCat && !nextCat.completed && nextCat.nextLevel != null && nextCat.nextCost != null) {
      setPendingUpgrade(nextCat);
      setUpgradeOpen(true);
    } else {
      setUpgradeOpen(false);
      setPendingUpgrade(null);
    }
    if (evolved) {
      setCelebration({
        kind: 'evolve',
        fromLevel: before.level,
        toLevel: res.owned.level,
        title,
        name: res.owned.displayName,
        fromBonus: before.bonus,
        toBonus: res.owned.classicBonus,
      });
    }
  }, [bankActual, later, live.dailyIncome, model, mutating, owned, pendingUpgrade, playPurchaseBuild, propertyV2, pulseBank, state?.earnings?.dailyIncome]);

  /* ── upgrade tray (v2) ── */
  const [selectedCode, setSelectedCode] = useState<TycoonCategoryCode | null>(null);
  const [revealReq, setRevealReq] = useState<{ category: TycoonCategoryCode; n: number } | null>(null);
  const [shortPulse, setShortPulse] = useState(0);
  const upgradeInFlight = useRef(false);
  const trayRef = useRef<HTMLDivElement | null>(null);
  const preloaded = useRef(new Set<string>());

  /** Warm the art the next level of a category (and a possible arena step) will reveal. */
  const preloadNext = useCallback(
    (code: TycoonCategoryCode) => {
      const cur = directorRef.current?.current();
      if (!cur) return;
      // Cap warm cache — decoding every HD plate contributed to iPhone WebView pressure.
      if (preloaded.current.size > 24) {
        for (const k of [...preloaded.current].slice(0, 8)) preloaded.current.delete(k);
      }
      const levels = { ...cur.levels, [code]: Math.min(TYCOON_CATEGORY_MAX_LEVEL, (cur.levels[code] ?? 0) + 1) };
      const next = presentScene(buildPropertyScene({ owned: true, upgradeLevels: levels }));
      const have = new Set(cur.layers.map((l) => l.file));
      let added = 0;
      for (const l of next.layers) {
        if (have.has(l.file) || preloaded.current.has(l.file)) continue;
        if (l.kind !== 'exterior' && l.kind !== 'arch' && l.kind !== 'prop') continue;
        preloaded.current.add(l.file);
        const img = new Image();
        img.decoding = 'async';
        img.src = l.file;
        if (++added >= 6) break;
      }
    },
    [],
  );

  const selectCategory = useCallback(
    (code: TycoonCategoryCode, from: 'tray' | 'property') => {
      playNavTickSound();
      hapticLight();
      model.clearError();
      setSelectedArena(false);
      setSelectedCode((cur) => (from === 'tray' && cur === code ? null : code));
      if (from === 'tray') setRevealReq((r) => ({ category: code, n: (r?.n ?? 0) + 1 }));
      preloadNext(code);
      if (from === 'property') {
        window.requestAnimationFrame(() => {
          trayRef.current
            ?.querySelector<HTMLElement>(`[data-code="${code}"]`)
            ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
        });
      }
    },
    [model, preloadNext, reduced],
  );

  const selectArenaTile = useCallback(
    (from: 'tray' | 'property') => {
      playNavTickSound();
      hapticLight();
      model.clearError();
      setSelectedCode(null);
      setSelectedArena((cur) => (from === 'tray' ? !cur : true));
      if (from === 'property') {
        window.requestAnimationFrame(() => {
          trayRef.current
            ?.querySelector<HTMLElement>(`[data-code="arena"]`)
            ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', inline: 'center', block: 'nearest' });
        });
      }
    },
    [model, reduced],
  );

  const buyUpgrade = useCallback(
    async (row: TycoonCategoryState) => {
      if (!owned || row.completed || row.nextLevel == null || row.nextCost == null) return;
      if (upgradeInFlight.current || mutating || collecting) return;
      if (bankActual < row.nextCost) {
        playErrorSound();
        hapticError();
        setShortPulse((n) => n + 1);
        later(() => setShortPulse(0), 420);
        return;
      }
      upgradeInFlight.current = true;
      playUiConfirmSound();
      hapticTap();
      const prevDaily = state?.earnings?.dailyIncome ?? live.dailyIncome ?? 0;
      setBankFreeze(bankActual);
      purchasingRef.current = true;
      const res = await model.upgrade(row.code, row.nextLevel);
      upgradeInFlight.current = false;
      if (!res || !res.owned) {
        purchasingRef.current = false;
        setBankFreeze(null);
        playErrorSound();
        hapticError();
        return;
      }
      setFlashCode(row.code);
      setUpgradeFlash((n) => n + 1);
      later(() => setBankFreeze(null), 40);
      pulseBank();
      preloadNext(row.code as TycoonCategoryCode);
      try {
        await playPurchaseBuild(res, prevDaily);
      } finally {
        purchasingRef.current = false;
      }
    },
    [bankActual, collecting, later, live.dailyIncome, model, mutating, owned, playPurchaseBuild, preloadNext, pulseBank, state?.earnings?.dailyIncome],
  );

  /* ── purchase ── */
  const openBuy = useCallback(() => {
    if (mutating) return;
    playMenuOpenSound();
    hapticLight();
    model.clearError();
    setFormError(null);
    setNameDraft('');
    setPrimaryDraft(PRIMARY_SWATCHES[0]);
    setSecondaryDraft(SECONDARY_SWATCHES[0]);
    setBuyStep('identity');
    setBuyOpen(true);
  }, [model, mutating]);

  const buyContinue = useCallback(() => {
    const v = nameDraft.trim();
    if (!NAME_RE.test(v)) {
      setFormError(friendlyError('invalid_name'));
      playErrorSound();
      hapticError();
      return;
    }
    setFormError(null);
    playUiTapSound();
    hapticTap();
    setBuyStep('confirm');
  }, [nameDraft]);

  const confirmBuy = useCallback(async () => {
    if (mutating) return;
    playUiConfirmSound();
    hapticTap();
    const res = await model.purchase({
      displayName: nameDraft.trim(),
      primaryColor: primaryDraft,
      secondaryColor: secondaryDraft,
    });
    if (!res || !res.owned) {
      playErrorSound();
      hapticError();
      return;
    }
    setBuyOpen(false);
    playLevelUpSound(true);
    hapticSuccess();
    setCelebration({
      kind: 'acquire',
      fromLevel: null,
      toLevel: res.owned.level,
      title: res.owned.arenaName || 'Community Arena',
      name: res.owned.displayName,
      fromBonus: 0,
      toBonus: res.owned.classicBonus,
    });
  }, [model, mutating, nameDraft, primaryDraft, secondaryDraft]);

  /* ── customize ── */
  const openCustomize = useCallback(() => {
    if (!owned || mutating) return;
    playMenuOpenSound();
    hapticLight();
    model.clearError();
    setFormError(null);
    setNameDraft(owned.displayName);
    setPrimaryDraft(owned.primaryColor.toUpperCase());
    setSecondaryDraft(owned.secondaryColor.toUpperCase());
    setCustomOpen(true);
  }, [model, mutating, owned]);

  const saveCustomize = useCallback(async () => {
    if (!owned || mutating) return;
    const v = nameDraft.trim();
    if (!NAME_RE.test(v)) {
      setFormError(friendlyError('invalid_name'));
      playErrorSound();
      hapticError();
      return;
    }
    setFormError(null);
    playUiConfirmSound();
    const res = await model.setIdentity({ displayName: v, primaryColor: primaryDraft, secondaryColor: secondaryDraft });
    if (!res) {
      playErrorSound();
      hapticError();
      return;
    }
    hapticSuccess();
    setCustomOpen(false);
  }, [model, mutating, nameDraft, owned, primaryDraft, secondaryDraft]);

  const closeSheet = useCallback(
    (close: () => void) => () => {
      if (mutating) return;
      playUiBackSound();
      close();
      model.clearError();
    },
    [model, mutating],
  );

  const stagePreviews = useMemo(
    () =>
      [1, 4, 8].map((level) => {
        const stage = TYCOON_ARENA_STAGES.find((row) => row.level === level)!;
        return { level, name: stage.name.replace(' Arena', ''), bonus: stage.classicBonus };
      }),
    [],
  );

  /* ── render ── */

  if (!model.enabled) {
    return <div className="frx" data-franchise-screen />;
  }

  const firstLoad = loading && !state;
  const loadFailed = !state && !loading && visibleError != null;

  return (
    <div className={`frx${reduced ? ' frx--calm' : ''}`} data-franchise-screen>
      <span className="frx__bg" aria-hidden />
      <HomeRisingBubbles tone="white" pace="slow" />
      <div className="frx__col">
        {previewKind && !isFranchiseHubPreviewEnabled() ? (
          <p className="frx-previewtag">Preview · simulated ({previewKind})</p>
        ) : null}

        {firstLoad ? (
          <div className="frx-skel" aria-busy="true" aria-label="Loading franchise">
            <span className="frx-skel__line frx-skel__line--title" />
            <span className="frx-skel__block" />
            <span className="frx-skel__block frx-skel__block--short" />
          </div>
        ) : loadFailed ? (
          <div className="frx-fail">
            <Alert message="Couldn't load your franchise." onRetry={() => void model.refresh()} />
          </div>
        ) : owned ? (
          /* ─────────── OWNER DASHBOARD (compact, no vertical scroll) ─────────── */
          (() => {
            const arena = tycoonArenaProgress(owned.upgradesPurchased);
            const incomePerHour = Math.floor((live.dailyIncome ?? 0) / 24);
            const perPage = propertyV2 ? categories.length : upgradesPerPage;
            const pageCount = Math.max(1, Math.ceil(categories.length / perPage));
            const page = Math.min(upgradePage, pageCount - 1);
            const pageRows = categories.slice(page * perPage, page * perPage + perPage);
            if (propertyV2 && shownScene) {
              const hubLevels = owned.upgradeLevels ?? {};
              const trayRows = hubPreview
                ? HUB_TRAY_ORDER.map((code) => categories.find((c) => c.code === code)).filter(Boolean)
                : categories;
              const sel = selectedCode ? (categories.find((c) => c.code === selectedCode) ?? null) : null;
              const selAffordable = Boolean(sel && sel.nextCost != null && bankActual >= sel.nextCost);
              const gainHr = sel?.nextLevel ? Math.floor((tycoonUpgradeStep(sel.nextLevel)?.incomeAddDaily ?? 0) / 24) : 0;
              const unlock = (() => {
                if (!sel?.nextLevel || sel.completed) return null;
                const nextArch = architectureForUpgrades(owned.upgradesPurchased + 1);
                if (nextArch.arch > shownScene.architecture.arch) return { kind: 'arena' as const, text: nextArch.name };
                const stage = FACILITIES.find((f) => f.category === sel.code)?.stages.find((s) => s.atLevel === sel.nextLevel);
                return stage ? { kind: 'stage' as const, text: stage.name } : null;
              })();
              const buyBusy = busy === 'upgrade';
              return (
                <>
                  <header className="frx-hud" aria-label="Franchise overview">
                    <div className="frx-hud__id">
                      <Crest name={owned.displayName} primary={owned.primaryColor} secondary={owned.secondaryColor} />
                      <span className="frx-hud__name">{owned.displayName}</span>
                      <span className="frx-hud__lvl">Lv {arena.level}</span>
                      <button
                        type="button"
                        className="frx-hud__gear"
                        aria-label="Customize franchise"
                        onClick={openCustomize}
                        disabled={mutating}
                      >
                        <BrushIcon />
                      </button>
                    </div>
                    <div className="frx-hud__money">
                      <div
                        ref={bankRef}
                        className={`frx-hud__bank${bankPulse ? ' is-pulse' : ''}${bankScaleClass(bankShown)}`}
                        aria-label={`Bank ${formatCash(bankShown)}`}
                      >
                        <TweenNumber value={bankShown} instant={reduced} durationMs={720} format={formatCash} />
                      </div>
                      <span className={`frx-hud__inc${incomePulse ? ' is-pulse' : ''}`}>
                        <em>+{compactCash(incomePerHour)}</em>/hr
                      </span>
                    </div>
                    <div
                      className="frx-hud__bar"
                      role="progressbar"
                      aria-label={arena.maxed ? 'Arena maxed' : 'Progress to next arena'}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(arena.progress * 100)}
                    >
                      <i style={{ width: `${Math.round(arena.progress * 100)}%` }} />
                    </div>
                  </header>

                  {hubPreview ? (
                    <FranchiseHubPreviewPanel
                      build={build?.plan ?? null}
                      incomeLabel={build?.income ?? null}
                      reduced={reduced}
                      onBuildDone={onBuildDone}
                      selectedCategory={selectedCode}
                      selectedArena={selectedArena}
                      onSelectCategory={(code) => selectCategory(code, 'property')}
                      onSelectArena={() => selectArenaTile('property')}
                      levels={hubLevels}
                      arenaLevel={arena.level}
                    />
                  ) : (
                    <FranchisePropertyPanel
                      scene={shownScene}
                      build={build?.plan ?? null}
                      incomeLabel={build?.income ?? null}
                      reduced={reduced}
                      onBuildDone={onBuildDone}
                      selectedCategory={selectedCode}
                      onSelectCategory={(code) => selectCategory(code, 'property')}
                      revealRequest={revealReq}
                    />
                  )}

                  <section
                    className={`frx-cbar${live.capped ? ' is-capped' : ''}${!live.passiveEnabled ? ' is-paused' : ''}`}
                    aria-label="Collect earnings"
                    onClick={() => {
                      if (live.passiveEnabled && live.collectible > 0 && !mutating && !collecting) void onCollect();
                    }}
                  >
                    <div className="frx-cbar__copy">
                      <span className="frx-cbar__lbl">{live.capped ? 'Vault full' : 'Earnings'}</span>
                      <p ref={collectAmtRef} className="frx-cbar__amt" aria-live="off">
                        <TweenNumber value={live.collectible} instant={reduced} durationMs={950} format={compactCash} />
                      </p>
                      {gain ? (
                        <span key={gain.id} className="frx-cbar__gain">
                          +{compactCash(gain.amount)}
                        </span>
                      ) : null}
                    </div>
                    <button
                      ref={collectRef}
                      type="button"
                      className={`frx-cbar__btn${busy === 'collect' || collecting ? ' is-busy' : ''}`}
                      disabled={!live.passiveEnabled || live.collectible <= 0 || mutating || collecting}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onCollect();
                      }}
                    >
                      {busy === 'collect' || collecting ? '…' : 'Collect'}
                    </button>
                  </section>

                  {visibleError && !customOpen ? (
                    <Alert message={friendlyError(visibleError.code)} onDismiss={model.clearError} />
                  ) : null}

                  <section className={`frx-upg${hubPreview ? ' frx-upg--hub' : ''}${sel || selectedArena ? ' is-open' : ''}`} aria-label="Franchise upgrades">
                    {selectedArena ? (
                      <div key="arena-progress" className={`frx-upg__panel${arena.maxed ? ' is-max' : ''}`} data-upgrade-panel="arena">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img className="frx-upg__picon" src="/images/franchise-property/hub-preview/arena.webp" alt="" draggable={false} />
                        <div className="frx-upg__info">
                          <span className="frx-upg__name">Arena</span>
                          {arena.maxed ? (
                            <span className="frx-upg__lv">
                              Level {arena.level} <b className="frx-upg__maxtag">Max</b>
                            </span>
                          ) : (
                            <span className="frx-upg__lv">
                              Level {arena.level}
                              <span className="frx-upg__gain">{Math.round(arena.progress * 100)}% to next</span>
                            </span>
                          )}
                          <span className="frx-upg__unlock is-arena">
                            {arena.maxed ? 'Maximum arena unlocked' : `Next milestone · ${architectureForUpgrades(owned.upgradesPurchased + (arena.remaining || 1)).name}`}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="frx-upg__close"
                          aria-label="Close arena"
                          onClick={() => {
                            playUiBackSound();
                            hapticLight();
                            setSelectedArena(false);
                          }}
                        >
                          <svg viewBox="0 0 16 16" aria-hidden>
                            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                          </svg>
                        </button>
                      </div>
                    ) : sel ? (
                      <div
                        key={`${sel.code}`}
                        className={`frx-upg__panel${sel.completed ? ' is-max' : ''}`}
                        data-upgrade-panel={sel.code}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img className="frx-upg__picon" src={`/images/franchise-property/icons/${sel.code}.webp`} alt="" draggable={false} />
                        <div className="frx-upg__info">
                          <span className="frx-upg__name">{sel.title}</span>
                          {sel.completed || sel.nextLevel == null ? (
                            <span className="frx-upg__lv">
                              Level {sel.level} <b className="frx-upg__maxtag">Max</b>
                            </span>
                          ) : (
                            <span className="frx-upg__lv">
                              Level {sel.level} <b aria-hidden>→</b> <strong>{sel.nextLevel}</strong>
                              <span className="frx-upg__gain">+{compactCash(gainHr)}/hr</span>
                            </span>
                          )}
                          {unlock ? (
                            <span className={`frx-upg__unlock is-${unlock.kind}`}>
                              {unlock.kind === 'arena' ? 'Arena upgrade · ' : 'Builds · '}
                              {unlock.text}
                            </span>
                          ) : null}
                        </div>
                        {sel.completed || sel.nextCost == null ? null : (
                          <button
                            type="button"
                            className={`frx-upg__buy${selAffordable ? '' : ' is-short'}${buyBusy ? ' is-busy' : ''}${shortPulse ? ' is-shake' : ''}`}
                            aria-disabled={!selAffordable || buyBusy || collecting}
                            onClick={() => void buyUpgrade(sel)}
                          >
                            {selAffordable ? (
                              <>
                                <span className="frx-upg__buyk">Upgrade</span>
                                <span className="frx-upg__buyp">{compactCash(sel.nextCost)}</span>
                              </>
                            ) : (
                              <>
                                <span className="frx-upg__buyk">Need</span>
                                <span className="frx-upg__buyp">{compactCash(sel.nextCost - bankActual)}</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          className="frx-upg__close"
                          aria-label="Close upgrade"
                          onClick={() => {
                            playUiBackSound();
                            hapticLight();
                            setSelectedCode(null);
                          }}
                        >
                          <svg viewBox="0 0 16 16" aria-hidden>
                            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                          </svg>
                        </button>
                      </div>
                    ) : null}
                    <div className={`frx-upg__traywrap${hubPreview ? ' frx-upg__traywrap--hub' : ''}`}>
                      <div
                        ref={trayRef}
                        className={`frx-upg__tray${hubPreview ? ' frx-upg__tray--hub-primary' : ''}`}
                        role="listbox"
                        aria-label="Upgrades"
                        aria-orientation="horizontal"
                      >
                        {(hubPreview ? trayRows : categories).map((row) => {
                          if (!row) return null;
                          const affordable = Boolean(!row.completed && row.nextCost != null && bankActual >= row.nextCost);
                          const flashed = upgradeFlash > 0 && flashCode === row.code;
                          const on = selectedCode === row.code;
                          return (
                            <button
                              key={flashed ? `c-${row.code}-${upgradeFlash}` : row.code}
                              type="button"
                              role="option"
                              aria-selected={on}
                              data-code={row.code}
                              className={`frx-ucard${on ? ' is-on' : ''}${row.completed ? ' is-max' : affordable ? ' is-ready' : ' is-short'}${flashed ? ' is-flash' : ''}`}
                              onClick={() => selectCategory(row.code as TycoonCategoryCode, 'tray')}
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img className="frx-ucard__icon" src={`/images/franchise-property/icons/${row.code}.webp`} alt="" draggable={false} />
                              <span className="frx-ucard__name">{SHORT_TITLE[row.code] ?? row.title}</span>
                              <span className="frx-ucard__lvl">Lv {row.level}</span>
                              <span className="frx-ucard__price">{row.completed ? 'MAX' : compactCash(row.nextCost ?? 0)}</span>
                            </button>
                          );
                        })}
                        {hubPreview ? (
                          <button
                            type="button"
                            role="option"
                            aria-selected={selectedArena}
                            data-code="arena"
                            className={`frx-ucard${selectedArena ? ' is-on' : ''}${arena.maxed ? ' is-max' : ' is-ready'}`}
                            onClick={() => selectArenaTile('tray')}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img className="frx-ucard__icon" src="/images/franchise-property/hub-preview/arena.webp" alt="" draggable={false} />
                            <span className="frx-ucard__name">Arena</span>
                            <span className="frx-ucard__lvl">Lv {arena.level}</span>
                            <span className="frx-ucard__price">{arena.maxed ? 'MAX' : `${Math.round(arena.progress * 100)}%`}</span>
                          </button>
                        ) : null}
                      </div>
                      {hubPreview ? (
                        <>
                          <button
                            type="button"
                            className={`frx-upg__more${hubMoreOpen ? ' is-open' : ''}`}
                            aria-expanded={hubMoreOpen}
                            aria-controls="frx-hub-secondary-tray"
                            onClick={() => setHubMoreOpen((v) => !v)}
                          >
                            {hubMoreOpen ? 'Less' : 'More'}
                          </button>
                          {hubMoreOpen ? (
                            <div
                              id="frx-hub-secondary-tray"
                              className="frx-upg__tray frx-upg__tray--hub-secondary"
                              role="listbox"
                              aria-label="More upgrades"
                              aria-orientation="horizontal"
                            >
                              {categories
                                .filter((c) => !(HUB_TRAY_ORDER as readonly string[]).includes(c.code))
                                .map((row) => {
                                  const affordable = Boolean(!row.completed && row.nextCost != null && bankActual >= row.nextCost);
                                  const on = selectedCode === row.code;
                                  return (
                                    <button
                                      key={`more-${row.code}`}
                                      type="button"
                                      role="option"
                                      aria-selected={on}
                                      data-code={row.code}
                                      className={`frx-ucard frx-ucard--secondary${on ? ' is-on' : ''}${row.completed ? ' is-max' : affordable ? ' is-ready' : ' is-short'}`}
                                      onClick={() => selectCategory(row.code as TycoonCategoryCode, 'tray')}
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img className="frx-ucard__icon" src={`/images/franchise-property/icons/${row.code}.webp`} alt="" draggable={false} />
                                      <span className="frx-ucard__name">{SHORT_TITLE[row.code] ?? row.title}</span>
                                      <span className="frx-ucard__lvl">Lv {row.level}</span>
                                      <span className="frx-ucard__price">{row.completed ? 'MAX' : compactCash(row.nextCost ?? 0)}</span>
                                    </button>
                                  );
                                })}
                            </div>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </section>
                </>
              );
            }
            return (
              <>
                <header className="frx-dashhead">
                  <h1 className="frx-dashhead__title">Franchise</h1>
                  <button
                    type="button"
                    className="frx-dashhead__gear"
                    aria-label="Customize franchise"
                    onClick={openCustomize}
                    disabled={mutating}
                  >
                    <BrushIcon />
                  </button>
                </header>

                <section className="frx-fin" aria-label="Financial overview">
                  <div
                    ref={bankRef}
                    className={`frx-fin__bank${bankPulse ? ' is-pulse' : ''}${bankScaleClass(bankShown)}`}
                    aria-label={`Bank ${formatCash(bankShown)}`}
                  >
                    <TweenNumber value={bankShown} instant={reduced} durationMs={720} format={formatCash} />
                  </div>
                  <div className="frx-fin__meta">
                    <span className={`frx-fin__income${incomePulse ? ' is-pulse' : ''}`}>
                      <em>+{compactCash(incomePerHour)}</em>/hr
                    </span>
                    <span className="frx-fin__lvl">
                      Lv {arena.level}
                      {arena.maxed ? ' · Max' : ''}
                    </span>
                  </div>
                  <div className="frx-fin__bar" aria-hidden>
                    <i style={{ width: `${Math.round(arena.progress * 100)}%` }} />
                  </div>
                </section>

                <section
                  className={`frx-collect${live.capped ? ' is-capped' : ''}${!live.passiveEnabled ? ' is-paused' : ''}`}
                  aria-label="Collect earnings"
                  onClick={() => {
                    if (live.passiveEnabled && live.collectible > 0 && !mutating && !collecting) void onCollect();
                  }}
                >
                  <div className="frx-collect__copy">
                    <span className="frx-collect__lbl">Available</span>
                    <p ref={collectAmtRef} className="frx-collect__amt" aria-live="off">
                      <TweenNumber value={live.collectible} instant={reduced} durationMs={950} format={compactCash} />
                    </p>
                    {gain ? (
                      <span key={gain.id} className="frx-collect__gain">
                        +{compactCash(gain.amount)}
                      </span>
                    ) : null}
                  </div>
                  <button
                    ref={collectRef}
                    type="button"
                    className={`frx-btn frx-btn--green frx-collect__btn${busy === 'collect' || collecting ? ' is-busy' : ''}`}
                    disabled={!live.passiveEnabled || live.collectible <= 0 || mutating || collecting}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onCollect();
                    }}
                  >
                    {busy === 'collect' || collecting ? '…' : 'Collect'}
                  </button>
                </section>

                {visibleError && !upgradeOpen && !customOpen ? (
                  <Alert message={friendlyError(visibleError.code)} onDismiss={model.clearError} />
                ) : null}

                <section className={`frx-gridwrap${propertyV2 ? ' frx-gridwrap--v2' : ''}`} aria-label="Franchise upgrades">
                  <div className={propertyV2 ? 'frx-grid frx-grid--v2' : `frx-grid frx-grid--${upgradesPerPage}`}>
                    {pageRows.map((row) => {
                      const meta = UPGRADE_META[row.code] ?? UPGRADE_META.global_expansion;
                      const affordable = Boolean(row.nextCost != null && bankActual >= row.nextCost);
                      const flashed = upgradeFlash > 0 && flashCode === row.code;
                      const tier = upgradeVisualTier(row.level);
                      return (
                        <button
                          key={flashed ? `u-${row.code}-${upgradeFlash}` : row.code}
                          type="button"
                          className={`frx-tile tier-${tier}${row.completed ? ' is-max' : ''}${affordable ? ' is-ready' : ''}${!row.completed && !affordable ? ' is-short' : ''}${flashed ? ' is-flash' : ''}`}
                          style={{ '--frx-up': meta.accent } as CSSProperties}
                          disabled={mutating || collecting}
                          onClick={() => {
                            if (row.completed) {
                              hapticLight();
                              return;
                            }
                            openUpgrade(row);
                          }}
                        >
                          <span className="frx-tile__art" aria-hidden>
                            {propertyV2 ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={`/images/franchise-property/icons/${row.code}.webp`} alt="" draggable={false} />
                            ) : (
                              <UpgradeIcon code={row.code} />
                            )}
                          </span>
                          <span className="frx-tile__name">{SHORT_TITLE[row.code] ?? row.title}</span>
                          <span className="frx-tile__lvl">Lv {row.level}</span>
                          <span className="frx-segs frx-segs--tile" aria-hidden>
                            {Array.from({ length: TYCOON_CATEGORY_MAX_LEVEL }, (_, i) => (
                              <i key={i} className={i < row.level ? 'is-on' : i === row.level && !row.completed ? 'is-next' : ''} />
                            ))}
                          </span>
                          <span className={`frx-tile__price${!row.completed && !affordable ? ' is-short' : ''}`}>
                            {row.completed ? 'MAX' : compactCash(row.nextCost ?? 0)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {pageCount > 1 ? (
                    <nav className="frx-pager" aria-label="Upgrade pages">
                      <button
                        type="button"
                        className="frx-pager__btn"
                        disabled={page <= 0}
                        onClick={() => {
                          hapticLight();
                          setUpgradePage((p) => Math.max(0, p - 1));
                        }}
                      >
                        ‹
                      </button>
                      <span className="frx-pager__dots" aria-hidden>
                        {Array.from({ length: pageCount }, (_, i) => (
                          <i key={i} className={i === page ? 'is-on' : ''} />
                        ))}
                      </span>
                      <button
                        type="button"
                        className="frx-pager__btn"
                        disabled={page >= pageCount - 1}
                        onClick={() => {
                          hapticLight();
                          setUpgradePage((p) => Math.min(pageCount - 1, p + 1));
                        }}
                      >
                        ›
                      </button>
                    </nav>
                  ) : null}
                </section>
              </>
            );
          })()
        ) : (
          /* ─────────── PROSPECT ─────────── */
          <>
            <header className="frx-dashhead">
              <h1 className="frx-dashhead__title">Franchise</h1>
            </header>
            <section className="frx-fin frx-fin--prospect" aria-label="Bank balance">
              <div
                ref={bankRef}
                className={`frx-fin__bank${bankPulse ? ' is-pulse' : ''}${bankScaleClass(bankShown)}`}
                aria-label={`Bank ${formatCash(bankShown)}`}
              >
                <TweenNumber value={bankShown} instant={reduced} durationMs={720} format={formatCash} />
              </div>
            </section>
            <section className="frx-pitch">
              <p className="frx-pitch__line">Own a franchise and earn money even while you&rsquo;re away.</p>
            </section>

            <ArenaStage level={previewLevel} pulseKey={0} name={tycoonArenaStage(previewLevel)?.name} />
            <ArenaProgress upgrades={tycoonArenaStage(previewLevel)?.upgradesRequired ?? 0} />

            <div className="frx-tiers" role="tablist" aria-label="Arena stages">
              {stagePreviews.map((t) => (
                <button
                  key={t.level}
                  type="button"
                  role="tab"
                  aria-selected={previewLevel === t.level}
                  className={`frx-tier${previewLevel === t.level ? ' is-on' : ''}`}
                  onClick={() => {
                    if (previewLevel === t.level) return;
                    playUiTapSound();
                    hapticTap();
                    setPreviewLevel(t.level);
                  }}
                >
                  <span className="frx-tier__name">{t.name}</span>
                  <span className="frx-tier__lv">Level {t.level}</span>
                </button>
              ))}
            </div>

            {visibleError && !buyOpen ? (
              <Alert message={friendlyError(visibleError.code)} onDismiss={model.clearError} />
            ) : null}

            <section className="frx-buy">
              <div className="frx-buy__head">
                <span className="frx-buy__kicker">Acquire</span>
                <span className="frx-buy__price">{formatCash(acquireCost)}</span>
              </div>
              <ProgressBar value={bankActual} max={acquireCost} />
              {guestBlocked ? (
                <button
                  type="button"
                  className="frx-btn frx-btn--orange frx-btn--xl"
                  onClick={() => {
                    playMenuOpenSound();
                    setAuthView('signup');
                    setAuthOpen(true);
                  }}
                >
                  Create account to own
                </button>
              ) : (state?.eligible || bankActual >= acquireCost) && !guestBlocked ? (
                <button
                  type="button"
                  className="frx-btn frx-btn--green frx-btn--xl frx-btn--glint"
                  onClick={openBuy}
                  disabled={mutating}
                >
                  Buy franchise
                </button>
              ) : (
                <div className="frx-buy__locked">
                  <LockIcon />
                  <span>{compactCash(Math.max(0, acquireCost - bankActual))} to go</span>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* ── Buy sheet ── */}
      <Sheet
        open={buyOpen}
        locked={busy === 'purchase'}
        onClose={closeSheet(() => setBuyOpen(false))}
        kicker={buyStep === 'identity' ? 'Step 1 of 2' : 'Step 2 of 2'}
        title={buyStep === 'identity' ? 'Name your franchise' : 'Confirm purchase'}
      >
        {buyStep === 'identity' ? (
          <>
            <IdentityFields
              name={nameDraft}
              setName={setNameDraft}
              primary={primaryDraft}
              setPrimary={setPrimaryDraft}
              secondary={secondaryDraft}
              setSecondary={setSecondaryDraft}
            />
            {formError ? <p className="frx-sheet__err">{formError}</p> : null}
            <div className="frx-sheet__actions">
              <button type="button" className="frx-btn frx-btn--ghost" onClick={closeSheet(() => setBuyOpen(false))}>
                Cancel
              </button>
              <button type="button" className="frx-btn frx-btn--green" onClick={buyContinue}>
                Continue
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="frx-confirm">
              <div className="frx-confirm__who">
                <Crest name={nameDraft} primary={primaryDraft} secondary={secondaryDraft} />
                <span>{nameDraft.trim()}</span>
              </div>
              <dl className="frx-confirm__rows">
                <div>
                  <dt>Price</dt>
                  <dd className="is-cost">−{formatCash(next?.cost ?? acquireCost)}</dd>
                </div>
                <div>
                  <dt>Bank after</dt>
                  <dd>{formatCash(Math.max(0, bankActual - (next?.cost ?? acquireCost)))}</dd>
                </div>
                <div>
                  <dt>Classic bonus</dt>
                  <dd className="is-green">+{formatCash(next?.classicBonus ?? 0)}</dd>
                </div>
              </dl>
            </div>
            {visibleError ? <p className="frx-sheet__err">{friendlyError(visibleError.code)}</p> : null}
            <div className="frx-sheet__actions">
              <button
                type="button"
                className="frx-btn frx-btn--ghost"
                disabled={mutating}
                onClick={() => {
                  playUiBackSound();
                  model.clearError();
                  setBuyStep('identity');
                }}
              >
                Back
              </button>
              <button
                type="button"
                className={`frx-btn frx-btn--green${busy === 'purchase' ? ' is-busy' : ''}`}
                disabled={mutating}
                onClick={() => void confirmBuy()}
              >
                {busy === 'purchase' ? 'Buying…' : `Buy · ${compactCash(next?.cost ?? acquireCost)}`}
              </button>
            </div>
          </>
        )}
      </Sheet>

      {/* ── Upgrade sheet ── */}
      <Sheet
        open={upgradeOpen && Boolean(owned && pendingUpgrade)}
        locked={busy === 'upgrade'}
        onClose={closeSheet(() => {
          setUpgradeOpen(false);
          setPendingUpgrade(null);
        })}
        kicker={pendingUpgrade ? SHORT_TITLE[pendingUpgrade.code] ?? pendingUpgrade.title : undefined}
        title={
          pendingUpgrade
            ? pendingUpgrade.completed
              ? 'Max level'
              : `Lv ${pendingUpgrade.level} → ${pendingUpgrade.nextLevel}`
            : ''
        }
      >
        {owned && pendingUpgrade ? (
          <>
            <div className="frx-confirm frx-confirm--upgrade">
              <span className="frx-confirm__ico" aria-hidden>
                <UpgradeIcon code={pendingUpgrade.code} />
              </span>
              {pendingUpgrade.completed || pendingUpgrade.nextCost == null ? (
                <p className="frx-sheet__note">This upgrade is maxed out.</p>
              ) : (
                <dl className="frx-confirm__rows">
                  <div>
                    <dt>Income</dt>
                    <dd>
                      {compactCash(categoryIncomeDaily(pendingUpgrade.level))}/day
                      <span className="frx-confirm__arrow">→</span>
                      <em className="is-green">
                        {compactCash(categoryIncomeDaily(pendingUpgrade.nextLevel ?? pendingUpgrade.level + 1))}/day
                      </em>
                    </dd>
                  </div>
                  <div>
                    <dt>Increase</dt>
                    <dd className="is-green">
                      +{compactCash(tycoonUpgradeStep(pendingUpgrade.nextLevel ?? 0)?.incomeAddDaily ?? 0)}/day
                    </dd>
                  </div>
                  <div>
                    <dt>Bank after</dt>
                    <dd>{formatCash(Math.max(0, bankActual - pendingUpgrade.nextCost))}</dd>
                  </div>
                </dl>
              )}
            </div>
            {visibleError ? <p className="frx-sheet__err">{friendlyError(visibleError.code)}</p> : null}
            <div className="frx-sheet__actions">
              <button
                type="button"
                className="frx-btn frx-btn--ghost"
                disabled={mutating}
                onClick={closeSheet(() => {
                  setUpgradeOpen(false);
                  setPendingUpgrade(null);
                })}
              >
                Close
              </button>
              {pendingUpgrade.completed || pendingUpgrade.nextCost == null ? null : (
                <button
                  type="button"
                  className={`frx-btn frx-btn--green${busy === 'upgrade' ? ' is-busy' : ''}${bankActual < pendingUpgrade.nextCost ? ' is-short' : ''}`}
                  disabled={mutating || bankActual < pendingUpgrade.nextCost}
                  onClick={() => void confirmUpgrade()}
                >
                  {busy === 'upgrade'
                    ? 'Upgrading…'
                    : bankActual < pendingUpgrade.nextCost
                      ? `Need ${compactCash(pendingUpgrade.nextCost - bankActual)}`
                      : `Upgrade · ${compactCash(pendingUpgrade.nextCost)}`}
                </button>
              )}
            </div>
          </>
        ) : null}
      </Sheet>

      {/* ── Customize sheet ── */}
      <Sheet
        open={customOpen && Boolean(owned)}
        locked={busy === 'identity'}
        onClose={closeSheet(() => setCustomOpen(false))}
        title="Customize"
      >
        <IdentityFields
          name={nameDraft}
          setName={setNameDraft}
          primary={primaryDraft}
          setPrimary={setPrimaryDraft}
          secondary={secondaryDraft}
          setSecondary={setSecondaryDraft}
        />
        {formError || visibleError ? (
          <p className="frx-sheet__err">{formError ?? friendlyError(visibleError!.code)}</p>
        ) : null}
        <div className="frx-sheet__actions">
          <button
            type="button"
            className="frx-btn frx-btn--ghost"
            disabled={mutating}
            onClick={closeSheet(() => setCustomOpen(false))}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`frx-btn frx-btn--green${busy === 'identity' ? ' is-busy' : ''}`}
            disabled={mutating}
            onClick={() => void saveCustomize()}
          >
            {busy === 'identity' ? 'Saving…' : 'Save'}
          </button>
        </div>
      </Sheet>

      {celebration ? (
        <CelebrationOverlay data={celebration} reduced={reduced} onDone={() => setCelebration(null)} />
      ) : null}
      {flight ? (
        <CollectFlight
          flight={flight}
          originRef={collectAmtRef}
          destRef={bankRef}
          onArrive={onFlightArrive}
          onDone={onFlightDone}
        />
      ) : null}

      {!previewKind ? (
        <AccountAuthSheet
          open={authOpen}
          initialView={authView}
          state={accountState}
          onStateChange={setAccountState}
          onClose={() => setAuthOpen(false)}
        />
      ) : null}
    </div>
  );
}