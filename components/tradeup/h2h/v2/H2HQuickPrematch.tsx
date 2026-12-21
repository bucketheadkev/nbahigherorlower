'use client';

import { useEffect, useState } from 'react';
import { useXpProfile } from '@/hooks/useXpProfile';
import { hapticLight, hapticMedium } from '@/lib/tradeup/haptics';
import {
  playUiBackSound,
  playUiConfirmSound,
  playUiTapSound,
} from '@/lib/tradeup/gameAudio';
import { PERK_DEFS, type PerkId } from '@/lib/tradeup/perks';
import { getPerkStock } from '@/lib/tradeup/perkInventory';
import {
  H2H_QUICK_ENTRY_FEE,
  H2H_QUICK_WIN_PAYOUT,
  h2hQuickFetchRecord,
  readH2HQuickStreak,
  type H2HQuickRecord,
} from '@/lib/multiplayer/h2hQuickMatch';
import { ShopCoinPile } from '../../shop/ShopCoinPile';

interface H2HQuickPrematchProps {
  onFindMatch: () => void;
  onGetPerks: () => void;
  onGetCoins: () => void;
  onBack: () => void;
  busy?: boolean;
  error?: string | null;
}

export function H2HQuickPrematch({
  onFindMatch,
  onGetPerks,
  onGetCoins,
  onBack,
  busy = false,
  error = null,
}: H2HQuickPrematchProps) {
  const { coins } = useXpProfile();
  const [stocks, setStocks] = useState<Record<PerkId, number>>(() => ({
    double_draft: getPerkStock('double_draft'),
    xray: getPerkStock('xray'),
    player_swap: getPerkStock('player_swap'),
  }));
  const [record, setRecord] = useState<H2HQuickRecord>({ wins: 0, losses: 0, ties: 0 });
  const streak = readH2HQuickStreak();
  const canEnter = coins >= H2H_QUICK_ENTRY_FEE && !busy;

  useEffect(() => {
    setStocks({
      double_draft: getPerkStock('double_draft'),
      xray: getPerkStock('xray'),
      player_swap: getPerkStock('player_swap'),
    });
    void h2hQuickFetchRecord()
      .then(setRecord)
      .catch(() => {
        /* offline / missing RPC — local streak still shown */
      });
  }, [coins]);

  return (
    <div className="h2h-hub h2h-hub--lobby h2h-qpre" aria-label="Quick Match lobby">
      <header className="h2x-top">
        <button
          type="button"
          className="h2x-back ui-tap"
          onClick={() => {
            hapticLight();
            playUiBackSound();
            onBack();
          }}
          aria-label="Back"
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="M15 5 8 12l7 7" />
          </svg>
        </button>
        <h1 className="h2x-title">
          QUICK <span>MATCH</span>
        </h1>
        <span className="h2x-top__spacer" aria-hidden />
      </header>

      <div className="h2h-qpre__hero">
        <div className="h2h-qpre__pile" aria-hidden>
          <ShopCoinPile coins={H2H_QUICK_WIN_PAYOUT} featured />
        </div>
        <p className="h2h-qpre__win">WIN {H2H_QUICK_WIN_PAYOUT} COINS</p>
        <p className="h2h-qpre__ai">AI opponent · same draft rules</p>
      </div>

      <ul className="h2h-qpre__facts" aria-label="Entry terms">
        <li>
          <span>Entry</span>
          <strong>
            <i className="h2h-coin" aria-hidden />
            {H2H_QUICK_ENTRY_FEE}
          </strong>
        </li>
        <li>
          <span>Winner gets</span>
          <strong>
            <i className="h2h-coin" aria-hidden />
            {H2H_QUICK_WIN_PAYOUT}
          </strong>
        </li>
        <li>
          <span>Your coins</span>
          <strong>
            <i className="h2h-coin" aria-hidden />
            {coins.toLocaleString('en-US')}
          </strong>
        </li>
      </ul>

      <section className="h2h-qpre__perks" aria-label="Your perks">
        <div className="h2h-qpre__perks-head">
          <h2>Perks</h2>
          <button
            type="button"
            className="h2h-qpre__link ui-tap"
            onClick={() => {
              hapticLight();
              playUiTapSound();
              onGetPerks();
            }}
          >
            GET PERKS
          </button>
        </div>
        <div className="h2h-qpre__perk-row">
          {PERK_DEFS.map((p) => (
            <div key={p.id} className="h2h-qpre__perk">
              <strong>{p.shopTitle}</strong>
              <span>×{stocks[p.id] ?? 0}</span>
            </div>
          ))}
        </div>
      </section>

      {(record.wins > 0 || record.losses > 0 || streak.best > 0) && (
        <p className="h2h-qpre__record">
          {record.wins}W · {record.losses}L
          {streak.current > 0 ? ` · ${streak.current} streak` : ''}
          {streak.best > 0 ? ` · best ${streak.best}` : ''}
        </p>
      )}

      {error ? (
        <p className="h2h-qpre__err" role="alert">
          {error}
        </p>
      ) : null}

      {!canEnter && coins < H2H_QUICK_ENTRY_FEE ? (
        <button
          type="button"
          className="h2h-qpre__cta h2h-qpre__cta--shop ui-tap"
          onClick={() => {
            hapticMedium();
            playUiConfirmSound();
            onGetCoins();
          }}
        >
          GET COINS
        </button>
      ) : (
        <button
          type="button"
          className="h2h-qpre__cta ui-tap"
          disabled={!canEnter}
          onClick={() => {
            if (!canEnter) return;
            hapticMedium();
            playUiConfirmSound();
            onFindMatch();
          }}
        >
          <span>{busy ? 'STARTING…' : 'FIND MATCH'}</span>
          <em>
            <i className="h2h-coin" aria-hidden />
            {H2H_QUICK_ENTRY_FEE}
          </em>
        </button>
      )}
    </div>
  );
}
