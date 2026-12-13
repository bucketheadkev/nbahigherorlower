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
import type { TycoonLevelRow } from '@/lib/account/tycoonCloud';
import { formatCash } from '@/lib/tradeup/bank';
import {
  playErrorSound,
  playLevelUpSound,
  playMenuOpenSound,
  playRewardClaimSound,
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { hapticError, hapticLight, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { holdInterruptions } from '@/lib/tradeup/interruptions';
import {
  TYCOON_ARENA_IMAGES,
  tycoonArenaTierForLevel,
  type TycoonArenaTier,
} from '@/lib/tradeup/tycoon/assets';
import { TYCOON_LEVELS, TYCOON_MAX_LEVEL } from '@/lib/tradeup/tycoon/config';
import { AccountAuthSheet, type AccountSheetView } from './AccountAuthSheet';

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

function formatDuration(ms: number): string {
  const mins = Math.max(0, Math.ceil(ms / 60_000));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h <= 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

const TIER_LABEL: Record<TycoonArenaTier, string> = {
  basic: 'Basic Arena',
  premium: 'Premium Arena',
  elite: 'Elite Arena',
};

const TIER_RANGE: Record<TycoonArenaTier, [number, number]> = {
  basic: [1, 2],
  premium: [3, 5],
  elite: [6, 7],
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
      return 'Reach $1B in your Bank to buy a franchise.';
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

/** Small leaf that eases its own number — the screen never re-renders per frame. */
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
  const [shown, setShown] = useState(from ?? value);
  const shownRef = useRef(from ?? value);

  useEffect(() => {
    if (instant) {
      shownRef.current = value;
      setShown(value);
      return;
    }
    const start = shownRef.current;
    if (start === value) return;
    let raf = 0;
    let t0 = 0;
    const step = (t: number) => {
      if (!t0) t0 = t;
      const p = Math.min(1, (t - t0) / durationMs);
      const e = 1 - Math.pow(1 - p, 3);
      const v = Math.round(start + (value - start) * e);
      shownRef.current = v;
      setShown(v);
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

  return <>{format(shown)}</>;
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

const UPGRADE_ICON_PATHS: Record<string, ReactNode> = {
  concessions: (
    <>
      <path d="M7 8h10l-1.3 12.2a1 1 0 0 1-1 .8H9.3a1 1 0 0 1-1-.8Z" />
      <path d="M6 8h12M12 8l1.6-4.6 2.4.6" fill="none" />
    </>
  ),
  suites: (
    <>
      <path d="M4 18h16M5 18V9l7-4.5L19 9v9" fill="none" />
      <path d="M9 18v-5h6v5" />
    </>
  ),
  seating: (
    <>
      <path d="M5 11V7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v4" fill="none" />
      <path d="M4 11h16v5H4Z" />
      <path d="M6 16v3M18 16v3" fill="none" />
    </>
  ),
  broadcast: (
    <>
      <rect x="3.5" y="8" width="12" height="9" rx="1.6" />
      <path d="m15.5 11 5-3v9l-5-3" fill="none" />
    </>
  ),
  district: (
    <>
      <path d="M3.5 20h17M5 20V10h5v10M10 20V5h6v15M16 20v-8h3.5v8" fill="none" />
    </>
  ),
  arena: (
    <>
      <path d="M7 4h10v4a5 5 0 0 1-10 0Z" />
      <path d="M7 6H4.5a2.5 2.5 0 0 0 2.6 3M17 6h2.5a2.5 2.5 0 0 1-2.6 3M12 13v4M8.5 20h7" fill="none" />
    </>
  ),
};

function UpgradeIcon({ code }: { code: string }) {
  return (
    <svg className="frx-ico frx-ico--upgrade" viewBox="0 0 24 24" aria-hidden>
      <g fill="currentColor" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        {UPGRADE_ICON_PATHS[code] ?? UPGRADE_ICON_PATHS.arena}
      </g>
    </svg>
  );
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
  tier,
  accent,
  dim = false,
  pulseKey,
}: {
  tier: TycoonArenaTier;
  accent?: string;
  dim?: boolean;
  pulseKey?: number;
}) {
  const style = accent ? ({ '--frx-accent': accent } as CSSProperties) : undefined;
  return (
    <div className={`frx-stage frx-stage--${tier}${dim ? ' is-dim' : ''}`} style={style}>
      <span className="frx-stage__halo" aria-hidden />
      <span className="frx-stage__floor" aria-hidden />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        key={`${tier}-${pulseKey ?? 0}`}
        className="frx-stage__img"
        src={TYCOON_ARENA_IMAGES[tier]}
        alt={TIER_LABEL[tier]}
        draggable={false}
        decoding="async"
      />
    </div>
  );
}

function LevelBadge({ level, size = 'md' }: { level: number; size?: 'md' | 'lg' }) {
  return (
    <span className={`frx-badge frx-badge--${size}`} aria-label={`Level ${level}`}>
      <span className="frx-badge__lvl">LVL</span>
      <span className="frx-badge__num">{level}</span>
    </span>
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
  kind: 'acquire' | 'upgrade';
  fromLevel: number | null;
  toLevel: number;
  title: string;
  name: string;
  fromRate: number;
  toRate: number;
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
  const fromTier = data.fromLevel == null ? null : tycoonArenaTierForLevel(data.fromLevel);
  const transformed = data.kind === 'upgrade' && fromTier != null && fromTier !== toTier;
  const kicker =
    data.kind === 'acquire' ? 'Franchise acquired' : transformed ? 'Arena transformed' : 'Level up';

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
          {transformed && fromTier ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="frx-cele__img is-out" src={TYCOON_ARENA_IMAGES[fromTier]} alt="" draggable={false} />
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="frx-cele__img is-in" src={TYCOON_ARENA_IMAGES[toTier]} alt={TIER_LABEL[toTier]} draggable={false} />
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
        <LevelBadge level={data.toLevel} size="lg" />
        <h2 className="frx-cele__title">{data.kind === 'acquire' ? data.name : data.title}</h2>
        {transformed ? <p className="frx-cele__tier">{TIER_LABEL[toTier]}</p> : null}
        <div className="frx-cele__rates">
          <div className="frx-cele__rate">
            <span className="frx-cele__rate-val">
              <TweenNumber
                from={data.fromRate}
                value={data.toRate}
                instant={reduced}
                delayMs={700}
                durationMs={1100}
                format={compactCash}
              />
              <small>/hr</small>
            </span>
            <span className="frx-cele__rate-lbl">Hourly income</span>
          </div>
          <div className="frx-cele__rate">
            <span className="frx-cele__rate-val">
              +
              <TweenNumber
                from={data.fromBonus}
                value={data.toBonus}
                instant={reduced}
                delayMs={820}
                durationMs={1100}
                format={compactCash}
              />
            </span>
            <span className="frx-cele__rate-lbl">Classic bonus</span>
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
  x0: number;
  y0: number;
  dx: number;
  dy: number;
}

function MoneyFlight({ flight }: { flight: Flight }) {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="frx-flight" aria-hidden>
      {Array.from({ length: 8 }, (_, i) => {
        const spread = (i - 3.5) * 9;
        return (
          <span
            key={`${flight.id}-${i}`}
            className="frx-flight__x"
            style={
              {
                left: `${flight.x0 + spread}px`,
                top: `${flight.y0}px`,
                '--dx': `${flight.dx - spread}px`,
                animationDelay: `${i * 45}ms`,
              } as CSSProperties
            }
          >
            <span
              className="frx-flight__y"
              style={{ '--dy': `${flight.dy}px`, animationDelay: `${i * 45}ms` } as CSSProperties}
            >
              <i className="frx-flight__bill">$</i>
            </span>
          </span>
        );
      })}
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
  const [customOpen, setCustomOpen] = useState(false);
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const [bankFreeze, setBankFreeze] = useState<number | null>(null);
  const [bankPulse, setBankPulse] = useState(false);
  const [gain, setGain] = useState<{ id: number; amount: number } | null>(null);
  const [previewTier, setPreviewTier] = useState<TycoonArenaTier>('basic');
  const [nameDraft, setNameDraft] = useState('');
  const [primaryDraft, setPrimaryDraft] = useState(PRIMARY_SWATCHES[0]);
  const [secondaryDraft, setSecondaryDraft] = useState(SECONDARY_SWATCHES[0]);
  const [formError, setFormError] = useState<string | null>(null);

  const bankRef = useRef<HTMLDivElement | null>(null);
  const collectRef = useRef<HTMLButtonElement | null>(null);
  const timers = useRef<number[]>([]);

  useEffect(
    () => () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    },
    [],
  );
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
  const classic = state?.classicRevenue ?? null;
  const levels: TycoonLevelRow[] = state?.levels?.length ? state.levels : TYCOON_LEVELS.map((l) => ({ ...l }));
  const acquireCost = levels.find((l) => l.level === 1)?.cost ?? TYCOON_LEVELS[0].cost;
  const guestBlocked = !permanent || error?.code === 'permanent_account_required';
  // Same display path as Home (server + device trivia + optimistic floor).
  // Preview fixtures have no auth bank store — fall back to the fixture snapshot.
  const bankActual = authBank ?? state?.bank.balance ?? 0;
  const bankShown = bankFreeze ?? bankActual;
  const mutating = busy != null && busy !== 'refresh';
  const visibleError = error && error.code !== 'permanent_account_required' ? error : null;

  /* ── collect ── */
  const onCollect = useCallback(async () => {
    if (mutating || !owned) return;
    hapticTap();
    const beforeDisplay = bankActual;
    const beforeServer = state?.bank.balance ?? beforeDisplay;
    const btn = collectRef.current?.getBoundingClientRect();
    setBankFreeze(beforeDisplay);
    const res = await model.collect();
    if (!res) {
      setBankFreeze(null);
      playErrorSound();
      hapticError();
      return;
    }
    const gained = Math.max(0, res.bank.balance - beforeServer);
    playRewardClaimSound('bank');
    hapticSuccess();
    setGain({ id: Date.now(), amount: gained });
    later(() => setGain(null), 1600);
    const target = bankRef.current?.getBoundingClientRect();
    const pulse = () => {
      setBankPulse(true);
      later(() => setBankPulse(false), 700);
    };
    if (reduced || !btn || !target) {
      setBankFreeze(null);
      pulse();
      return;
    }
    const x0 = btn.left + btn.width / 2;
    const y0 = btn.top + btn.height / 2;
    setFlight({
      id: Date.now(),
      x0,
      y0,
      dx: target.left + 18 - x0,
      dy: target.top + target.height / 2 - y0,
    });
    later(() => {
      setBankFreeze(null);
      pulse();
    }, 760);
    later(() => setFlight(null), 1250);
  }, [bankActual, later, model, mutating, owned, reduced, state?.bank.balance]);

  /* ── upgrade ── */
  const openUpgrade = useCallback(() => {
    if (!next || next.isAcquire || mutating) return;
    playMenuOpenSound();
    hapticLight();
    model.clearError();
    setUpgradeOpen(true);
  }, [model, mutating, next]);

  const confirmUpgrade = useCallback(async () => {
    if (!owned || !next || next.isAcquire || mutating) return;
    playUiConfirmSound();
    hapticTap();
    const before = { level: owned.level, rate: owned.passivePerHour, bonus: owned.classicBonus };
    const res = await model.upgrade(next.level);
    if (!res || !res.owned) {
      playErrorSound();
      hapticError();
      return;
    }
    setUpgradeOpen(false);
    const tierChanged = tycoonArenaTierForLevel(before.level) !== tycoonArenaTierForLevel(res.owned.level);
    playLevelUpSound(tierChanged || res.owned.level >= TYCOON_MAX_LEVEL);
    hapticSuccess();
    setCelebration({
      kind: 'upgrade',
      fromLevel: before.level,
      toLevel: res.owned.level,
      title: levels.find((l) => l.level === res.owned!.level)?.title ?? next.title,
      name: res.owned.displayName,
      fromRate: before.rate,
      toRate: res.owned.passivePerHour,
      fromBonus: before.bonus,
      toBonus: res.owned.classicBonus,
    });
  }, [levels, model, mutating, next, owned]);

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
      title: levels.find((l) => l.level === res.owned!.level)?.title ?? 'Franchise Acquisition',
      name: res.owned.displayName,
      fromRate: 0,
      toRate: res.owned.passivePerHour,
      fromBonus: 0,
      toBonus: res.owned.classicBonus,
    });
  }, [levels, model, mutating, nameDraft, primaryDraft, secondaryDraft]);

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

  const tierPreviews = useMemo(
    () =>
      (Object.keys(TIER_RANGE) as TycoonArenaTier[]).map((tier) => {
        const [lo, hi] = TIER_RANGE[tier];
        const top = levels.find((l) => l.level === hi);
        return { tier, lo, hi, topRate: top?.passivePerHour ?? 0 };
      }),
    [levels],
  );

  /* ── render ── */

  if (!model.enabled) {
    return <div className="frx" data-franchise-screen />;
  }

  const firstLoad = loading && !state;
  const loadFailed = !state && !loading && visibleError != null;
  const tier = tycoonArenaTierForLevel(owned?.level ?? null);

  return (
    <div className={`frx${reduced ? ' frx--calm' : ''}`} data-franchise-screen>
      <span className="frx__bg" aria-hidden />
      <div className="frx__col">
        <header className="frx-head">
          <h1 className="frx-head__title">My Franchise</h1>
          <div className="frx-head__right">
            <div
              ref={bankRef}
              className={`frx-bank${bankPulse ? ' is-pulse' : ''}`}
              aria-label={`Bank ${formatCash(bankShown)}`}
            >
              <MoneyIcon />
              <span className="frx-bank__val">
                <TweenNumber value={bankShown} instant={reduced} durationMs={700} format={compactCash} />
              </span>
            </div>
            {owned ? (
              <button
                type="button"
                className="frx-head__gear"
                aria-label="Customize franchise"
                onClick={openCustomize}
                disabled={mutating}
              >
                <BrushIcon />
              </button>
            ) : null}
          </div>
        </header>

        {previewKind ? <p className="frx-previewtag">Preview · simulated ({previewKind})</p> : null}

        {firstLoad ? (
          <div className="frx-skel" aria-busy="true" aria-label="Loading franchise">
            <span className="frx-skel__line frx-skel__line--title" />
            <ArenaStage tier="basic" dim />
            <span className="frx-skel__block" />
            <span className="frx-skel__block frx-skel__block--short" />
          </div>
        ) : loadFailed ? (
          <div className="frx-fail">
            <ArenaStage tier="basic" dim />
            <Alert message="Couldn't load your franchise." onRetry={() => void model.refresh()} />
          </div>
        ) : owned ? (
          /* ─────────── OWNER ─────────── */
          <>
            <section className="frx-id">
              <Crest name={owned.displayName} primary={owned.primaryColor} secondary={owned.secondaryColor} />
              <div className="frx-id__text">
                <button type="button" className="frx-id__name" onClick={openCustomize} disabled={mutating}>
                  <span className="frx-id__name-txt">{owned.displayName}</span>
                  <PencilIcon />
                </button>
                <div className="frx-id__meta">
                  <LevelBadge level={owned.level} />
                  <span className="frx-id__tier">{TIER_LABEL[tier]}</span>
                </div>
              </div>
            </section>

            <ArenaStage tier={tier} accent={owned.secondaryColor} />

            <section
              className={`frx-earn${live.capped ? ' is-capped' : ''}${!live.passiveEnabled ? ' is-paused' : ''}`}
              aria-label="Live earnings"
            >
              <div className="frx-earn__top">
                <span className="frx-earn__status">
                  <i className="frx-earn__dot" aria-hidden />
                  {!live.passiveEnabled
                    ? 'Earnings paused'
                    : live.capped
                      ? '24h limit reached'
                      : live.collectible > 0
                        ? 'Ready to collect'
                        : 'Earning'}
                </span>
                {live.passiveEnabled && !live.capped && live.capRemainingMs > 0 ? (
                  <span className="frx-earn__cap">Full in {formatDuration(live.capRemainingMs)}</span>
                ) : null}
              </div>
              <div className="frx-earn__row">
                <p className="frx-earn__amount" aria-live="off">
                  <TweenNumber value={live.collectible} instant={reduced} durationMs={950} format={formatCash} />
                </p>
                {gain ? (
                  <span key={gain.id} className="frx-earn__gain">
                    +{compactCash(gain.amount)}
                  </span>
                ) : null}
              </div>
              <button
                ref={collectRef}
                type="button"
                className={`frx-btn frx-btn--green frx-btn--xl${busy === 'collect' ? ' is-busy' : ''}`}
                disabled={!live.passiveEnabled || live.collectible <= 0 || mutating}
                onClick={() => void onCollect()}
              >
                {busy === 'collect' ? 'Collecting…' : 'Collect'}
              </button>
            </section>

            <section className="frx-rev" aria-label="Revenue">
              <div className="frx-rev__cell">
                <span className="frx-rev__val is-green">{compactCash(owned.passivePerHour)}</span>
                <span className="frx-rev__lbl">Per hour</span>
              </div>
              <div className="frx-rev__cell">
                <span className="frx-rev__val is-green">+{compactCash(classic?.bonusPerRun ?? owned.classicBonus)}</span>
                <span className="frx-rev__lbl">Classic bonus</span>
              </div>
              <div className="frx-rev__cell">
                <span className="frx-rev__val">
                  {classic?.enabled ? `${classic.remainingToday}/${classic.dailyCap}` : '—'}
                </span>
                <span className="frx-rev__lbl">Paid runs left</span>
              </div>
            </section>

            {visibleError && !upgradeOpen && !customOpen ? (
              <Alert message={friendlyError(visibleError.code)} onDismiss={model.clearError} />
            ) : null}

            {next && !next.isAcquire ? (
              <section className="frx-up" aria-label="Next upgrade">
                <div className="frx-up__head">
                  <span className="frx-up__kicker">Next upgrade</span>
                  <LevelBadge level={next.level} />
                </div>
                <div className="frx-up__name">
                  <span className="frx-up__icon">
                    <UpgradeIcon code={next.code} />
                  </span>
                  <span>{next.title}</span>
                </div>
                <div className="frx-up__rates">
                  <span>
                    {compactCash(owned.passivePerHour)}
                    <i className="frx-arrow" aria-hidden>→</i>
                    <b>{compactCash(next.passivePerHour)}</b>
                    <small>/hr</small>
                  </span>
                  <span>
                    +{compactCash(owned.classicBonus)}
                    <i className="frx-arrow" aria-hidden>→</i>
                    <b>+{compactCash(next.classicBonus)}</b>
                    <small>Classic</small>
                  </span>
                </div>
                <ProgressBar value={bankActual} max={next.cost} />
                <div className="frx-up__foot">
                  <span className="frx-up__price">
                    {compactCash(Math.min(bankActual, next.cost))}
                    <span> / {compactCash(next.cost)}</span>
                  </span>
                  {next.canAfford ? (
                    <button
                      type="button"
                      className="frx-btn frx-btn--green frx-btn--md"
                      onClick={openUpgrade}
                      disabled={mutating}
                    >
                      Upgrade
                    </button>
                  ) : (
                    <span className="frx-up__need">{compactCash(next.cost - bankActual)} more</span>
                  )}
                </div>
              </section>
            ) : (
              <section className="frx-max" aria-label="Max level">
                <span className="frx-max__icon">
                  <UpgradeIcon code="arena" />
                </span>
                <div>
                  <p className="frx-max__title">Max level</p>
                  <p className="frx-max__sub">{levels.find((l) => l.level === owned.level)?.title}</p>
                </div>
              </section>
            )}
          </>
        ) : (
          /* ─────────── PROSPECT ─────────── */
          <>
            <section className="frx-pitch">
              <p className="frx-pitch__line">Own a franchise and earn money even while you&rsquo;re away.</p>
            </section>

            <ArenaStage tier={previewTier} pulseKey={0} />

            <div className="frx-tiers" role="tablist" aria-label="Arena tiers">
              {tierPreviews.map((t) => (
                <button
                  key={t.tier}
                  type="button"
                  role="tab"
                  aria-selected={previewTier === t.tier}
                  className={`frx-tier${previewTier === t.tier ? ' is-on' : ''}`}
                  onClick={() => {
                    if (previewTier === t.tier) return;
                    playUiTapSound();
                    hapticTap();
                    setPreviewTier(t.tier);
                  }}
                >
                  <span className="frx-tier__name">{TIER_LABEL[t.tier].replace(' Arena', '')}</span>
                  <span className="frx-tier__lv">
                    L{t.lo}–{t.hi}
                  </span>
                  <span className="frx-tier__rate">up to {compactCash(t.topRate)}/hr</span>
                </button>
              ))}
            </div>

            {visibleError && !buyOpen ? (
              <Alert message={friendlyError(visibleError.code)} onDismiss={model.clearError} />
            ) : null}

            <section className="frx-buy">
              <div className="frx-buy__head">
                <span className="frx-buy__kicker">Bank</span>
                <span className="frx-buy__price">
                  <b className={bankActual >= acquireCost ? 'is-green' : ''}>
                    {compactCash(Math.min(bankActual, acquireCost))}
                  </b>
                  <span> / {compactCash(acquireCost)}</span>
                </span>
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
              ) : state?.eligible && next?.isAcquire && next.canAfford ? (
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
                  <dt>Hourly income</dt>
                  <dd className="is-green">+{compactCash(next?.passivePerHour ?? 0)}/hr</dd>
                </div>
                <div>
                  <dt>Classic bonus</dt>
                  <dd className="is-green">+{compactCash(next?.classicBonus ?? 0)}</dd>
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
        open={upgradeOpen && Boolean(owned && next && !next.isAcquire)}
        locked={busy === 'upgrade'}
        onClose={closeSheet(() => setUpgradeOpen(false))}
        kicker={next ? `Level ${next.level}` : undefined}
        title={next?.title ?? ''}
      >
        {owned && next ? (
          <>
            <div className="frx-confirm">
              <dl className="frx-confirm__rows">
                <div>
                  <dt>Price</dt>
                  <dd className="is-cost">−{formatCash(next.cost)}</dd>
                </div>
                <div>
                  <dt>Bank after</dt>
                  <dd>{formatCash(Math.max(0, bankActual - next.cost))}</dd>
                </div>
                <div>
                  <dt>Hourly income</dt>
                  <dd>
                    {compactCash(owned.passivePerHour)} <i className="frx-arrow">→</i>{' '}
                    <b className="is-green">{compactCash(next.passivePerHour)}</b>
                  </dd>
                </div>
                <div>
                  <dt>Classic bonus</dt>
                  <dd>
                    +{compactCash(owned.classicBonus)} <i className="frx-arrow">→</i>{' '}
                    <b className="is-green">+{compactCash(next.classicBonus)}</b>
                  </dd>
                </div>
              </dl>
            </div>
            {visibleError ? <p className="frx-sheet__err">{friendlyError(visibleError.code)}</p> : null}
            <div className="frx-sheet__actions">
              <button
                type="button"
                className="frx-btn frx-btn--ghost"
                disabled={mutating}
                onClick={closeSheet(() => setUpgradeOpen(false))}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`frx-btn frx-btn--green${busy === 'upgrade' ? ' is-busy' : ''}`}
                disabled={mutating || !next.canAfford}
                onClick={() => void confirmUpgrade()}
              >
                {busy === 'upgrade' ? 'Upgrading…' : `Upgrade · ${compactCash(next.cost)}`}
              </button>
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
      {flight ? <MoneyFlight flight={flight} /> : null}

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