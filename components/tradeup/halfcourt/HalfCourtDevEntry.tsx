'use client';

import { useEffect, useRef, useState } from 'react';
import { isHalfCourtPracticeEnabled } from '@/lib/tradeup/halfcourt';
import { BankDeposit } from '@/components/tradeup/progression/stage/BankDeposit';
import { HalfCourtDevPlayground } from './HalfCourtDevPlayground';
import { HalfCourtShotScreen } from './HalfCourtShotScreen';

/** Dev-only made result. Credits nothing. `bankPreview` is the balance after the prize. */
function DailyDepositPreview({ onClose }: { onClose: () => void }) {
  const prizeRef = useRef<Element | null>(null);
  const prize = 4_000_000;
  const after = Number(new URLSearchParams(window.location.search).get('bankPreview') ?? 42_000_000);
  return (
    <div className="hc-shot hc-shot--deposit" data-view="made" role="dialog" aria-label="Daily Shot">
      <div className="hc-stage hc-stage--court" aria-hidden>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="hc-court" src="/images/halfcourt/court.webp" alt="" width={576} height={1024} draggable={false} />
      </div>
      <div className="hc-light" aria-hidden />
      <header className="hc-hud">
        <div className="hc-hud__bar">
          <span className="hc-back" aria-hidden />
          <h1 className="hc-title">
            Daily Shot
          </h1>
          <div className="hc-streak is-on" aria-label="4-day streak">
            <span className="hc-streak__n">4</span>
          </div>
        </div>
        <div className="hc-prize">
          <span className="hc-prize__label">Banked today</span>
          <strong className="hc-prize__amt">$4M</strong>
        </div>
      </header>
      <div className="hc-controls">
        <div className="hc-panel is-on hc-result hc-result--made">
          <span className="hc-result__kicker">Shot made</span>
          <strong
            className="hc-result__money"
            ref={(el) => {
              prizeRef.current = el;
            }}
          >
            +$4M
          </strong>
          <BankDeposit
            amount={prize}
            confirmed
            balanceBefore={Math.max(0, after - prize)}
            sourceRef={prizeRef}
            play
          />
          <div className="hc-tomorrow">
            <span className="hc-tomorrow__col">
              <span className="hc-tomorrow__label">Tomorrow</span>
              <strong className="hc-tomorrow__prize">$5M</strong>
            </span>
            <span className="hc-tomorrow__rule" aria-hidden />
            <span className="hc-tomorrow__col">
              <span className="hc-tomorrow__label">Resets in</span>
              <strong className="hc-tomorrow__clock">12:04:11</strong>
            </span>
          </div>
          <button type="button" className="hc-ghost ui-tap" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/** Dev route: premium shooter by default; closing it reveals the mechanics playground. */
export function HalfCourtDevEntry() {
  const [open, setOpen] = useState(true);
  const practice = isHalfCourtPracticeEnabled();
  const [bonusPreview, setBonusPreview] = useState(false);
  const [depositPreview, setDepositPreview] = useState(false);
  const [queryReady, setQueryReady] = useState(false);
  const [bonusRunRef] = useState(() => `bonus-preview-${Date.now()}`);
  useEffect(() => {
    // No splash on this route to lift the boot curtain.
    document.documentElement.classList.remove('oneb-booting');
    const q = new URLSearchParams(window.location.search);
    setBonusPreview(q.get('bonus') === '1');
    setDepositPreview(q.get('depositPreview') === '1');
    setQueryReady(true);
  }, []);
  if (!queryReady) return null;
  return (
    <>
      {!open ? (
        <div style={{ padding: 16, background: '#0b1220' }}>
          <button
            type="button"
            onClick={() => setOpen(true)}
            style={{ padding: '10px 14px', font: 'inherit', borderRadius: 6, cursor: 'pointer' }}
          >
            Open premium shot screen{practice ? ' (practice)' : ''}
          </button>
        </div>
      ) : null}
      {open ? null : <HalfCourtDevPlayground />}
      {depositPreview && open ? <DailyDepositPreview onClose={() => setOpen(false)} /> : null}
      {depositPreview ? null : (
        <HalfCourtShotScreen
          open={open}
          practice={practice && !bonusPreview}
          bonus={
            bonusPreview
              ? {
                  runRef: bonusRunRef,
                  rollover: 32_000_000,
                  onDone: () => setOpen(false),
                }
              : null
          }
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
