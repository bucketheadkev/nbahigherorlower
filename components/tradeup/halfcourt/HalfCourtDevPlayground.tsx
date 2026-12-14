'use client';

/**
 * Minimal development-only Half-Court Shot surface.
 * No premium art / motion — mechanics + server state only.
 */

import { useMemo, type CSSProperties } from 'react';
import { useHalfCourtShot } from '@/lib/tradeup/halfcourt';

function formatMoney(n: number): string {
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(0)}M`;
  return `$${n.toLocaleString()}`;
}

function formatCountdown(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}h ${m}m ${sec}s`;
}

export function HalfCourtDevPlayground() {
  const hc = useHalfCourtShot({ autoRefresh: true });

  const statusLine = useMemo(() => {
    if (!hc.enabled) return 'Feature flag OFF (set NEXT_PUBLIC_HALFCOURT_SHOT=1)';
    if (hc.phase === 'loading') return 'Loading…';
    if (hc.error) return `Error: ${hc.error}`;
    return `Phase: ${hc.phase}`;
  }, [hc.enabled, hc.error, hc.phase]);

  if (!hc.enabled) {
    return (
      <div style={wrap}>
        <h1 style={h1}>Half-Court Shot (dev)</h1>
        <p>{statusLine}</p>
      </div>
    );
  }

  const power = hc.liveMeter?.power ?? 0;
  const target = hc.liveMeter?.targetCenter ?? 0.5;
  const half = hc.openSession?.targetHalfWidth ?? hc.state?.difficulty.targetHalfWidth ?? 0.055;

  return (
    <div style={wrap}>
      <h1 style={h1}>Half-Court Shot (dev)</h1>
      <p style={muted}>{statusLine}</p>

      <dl style={grid}>
        <dt>Pacific day</dt>
        <dd>{hc.pacificDay ?? '—'}</dd>
        <dt>Streak / display</dt>
        <dd>
          {hc.streak} / {hc.displayStreak}
        </dd>
        <dt>Today’s prize</dt>
        <dd>{formatMoney(hc.todaysPrize)}</dd>
        <dt>Free left</dt>
        <dd>{hc.freeAttemptsRemaining}</dd>
        <dt>Second chance</dt>
        <dd>
          {hc.secondChanceRemaining} ({hc.secondChanceCoins} coins
          {hc.adSecondChanceAvailable ? ' · ad ready' : ' · ad off'})
        </dd>
        <dt>Made today</dt>
        <dd>{hc.madeToday ? 'yes' : 'no'}</dd>
        <dt>Last result</dt>
        <dd>{hc.lastResult ?? '—'}</dd>
        <dt>Reset in</dt>
        <dd>{formatCountdown(hc.resetCountdownMs)}</dd>
      </dl>

      <div style={meterTrack} aria-hidden>
        <div
          style={{
            ...meterZone,
            left: `${Math.max(0, (target - half) * 100)}%`,
            width: `${Math.min(100, half * 2 * 100)}%`,
          }}
        />
        <div style={{ ...meterNeedle, left: `${power * 100}%` }} />
      </div>
      <p style={muted}>
        power {(power * 100).toFixed(1)}% · target {(target * 100).toFixed(1)}% · zone ±
        {(half * 100).toFixed(1)}%
        {hc.liveMeter?.inZone ? ' · IN ZONE' : ''}
      </p>

      <div style={row}>
        {hc.phase === 'idle' || hc.phase === 'result' || hc.phase === 'error' ? (
          <>
            {hc.freeAttemptsRemaining > 0 ? (
              <button type="button" style={btn} onClick={() => void hc.beginFree()}>
                Begin free attempt
              </button>
            ) : null}
            {hc.secondChanceRemaining > 0 ? (
              <button type="button" style={btn} onClick={() => void hc.beginCoinSecondChance()}>
                Second chance ({hc.secondChanceCoins} coins)
              </button>
            ) : null}
            {hc.adSecondChanceAvailable ? (
              <button type="button" style={btn} onClick={() => void hc.beginAdSecondChance()}>
                Second chance (ad)
              </button>
            ) : (
              <button type="button" style={{ ...btn, opacity: 0.45 }} disabled>
                Ad second chance (disabled)
              </button>
            )}
            <button type="button" style={btnSecondary} onClick={() => void hc.refresh()}>
              Refresh
            </button>
          </>
        ) : null}

        {hc.phase === 'ready' || hc.phase === 'charging' || hc.phase === 'arming' ? (
          <button
            type="button"
            style={{
              ...btn,
              ...shootBtn,
              ...(hc.phase === 'charging' ? shootActive : null),
              ...(hc.phase === 'arming' ? { opacity: 0.7 } : null),
            }}
            disabled={hc.phase === 'arming'}
            onPointerDown={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLButtonElement).setPointerCapture(e.pointerId);
              hc.pressShoot();
            }}
            onPointerUp={(e) => {
              e.preventDefault();
              if (hc.phase === 'arming') return;
              void hc.releaseShoot();
            }}
            onPointerCancel={() => hc.cancelCharge()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {hc.phase === 'arming' ? 'ARMING…' : hc.phase === 'charging' ? 'RELEASE' : 'HOLD TO SHOOT'}
          </button>
        ) : null}

        {hc.phase === 'resolving' ? <p>Resolving…</p> : null}

        {hc.phase === 'result' && hc.confirmedResult ? (
          <div style={resultBox}>
            <strong>{hc.confirmedResult.make ? 'MAKE' : 'MISS'}</strong>
            <div>
              hold {hc.confirmedResult.holdMs}ms · prize {formatMoney(hc.confirmedResult.prizeAmount ?? 0)}
              {hc.confirmedResult.prizeAwarded
                ? ` · awarded ${formatMoney(hc.confirmedResult.prizeAwarded)}`
                : ''}
            </div>
            <button type="button" style={btnSecondary} onClick={hc.clearResult}>
              Clear
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

const wrap: CSSProperties = {
  maxWidth: 480,
  margin: '0 auto',
  padding: '24px 16px 48px',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  color: '#e8eef7',
  background: '#0b1220',
  minHeight: '100dvh',
};
const h1: CSSProperties = { fontSize: 18, margin: '0 0 8px', letterSpacing: 0.5 };
const muted: CSSProperties = { opacity: 0.7, fontSize: 12, margin: '0 0 16px' };
const grid: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '140px 1fr',
  gap: '6px 12px',
  fontSize: 13,
  marginBottom: 20,
};
const meterTrack: CSSProperties = {
  position: 'relative',
  height: 28,
  borderRadius: 4,
  background: '#1a2438',
  border: '1px solid #2a3a55',
  overflow: 'hidden',
  marginBottom: 8,
};
const meterZone: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  background: 'rgba(46, 204, 113, 0.35)',
};
const meterNeedle: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  width: 3,
  marginLeft: -1.5,
  background: '#f5a623',
};
const row: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 };
const btn: CSSProperties = {
  border: '1px solid #3d5a80',
  background: '#1b2a44',
  color: '#e8eef7',
  padding: '10px 14px',
  borderRadius: 6,
  font: 'inherit',
  cursor: 'pointer',
  touchAction: 'none',
  userSelect: 'none',
};
const btnSecondary: CSSProperties = { ...btn, opacity: 0.85 };
const shootBtn: CSSProperties = {
  minWidth: '100%',
  minHeight: 64,
  fontSize: 16,
  fontWeight: 700,
  letterSpacing: 1,
  background: '#c45c26',
  borderColor: '#e67e22',
};
const shootActive: CSSProperties = { background: '#e67e22' };
const resultBox: CSSProperties = {
  width: '100%',
  padding: 12,
  border: '1px solid #2a3a55',
  borderRadius: 6,
  background: '#121a2b',
};
