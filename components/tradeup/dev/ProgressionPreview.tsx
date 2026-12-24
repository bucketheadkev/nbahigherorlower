'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatCash } from '@/lib/tradeup/bank';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { rewardDefForKey, type RewardDef } from '@/lib/tradeup/progression/config';
import { LevelUpSequence } from '../progression/LevelUpSequence';
import { RewardInspect } from '../progression/RewardInspect';
import { RewardReveal } from '../progression/RewardReveal';
import { BankDeposit } from '../progression/stage/BankDeposit';
import { fitText } from '../progression/stage/fitText';
import { getXpCoins } from '@/lib/tradeup/xp';
import { ClassicRunRewards, type ClassicRunRewardsModel } from '../run/ClassicRunRewards';
import { RankUp } from '../rank/RankRewardHost';
import { H2HTriviaResults } from '../h2h/trivia/H2HTriviaResults';

const BASE: ClassicRunRewardsModel = {
  coins: 50,
  xpGained: 250,
  fromTotalXp: 120,
  toTotalXp: 370,
  fromLevel: 2,
  toLevel: 4,
  bankRollover: 42_000_000,
  franchiseBonus: 0,
  triviaBonus: 25_000_000,
  shot: 'made',
  deposit: 'confirmed',
  teamValue: 1_042_000_000,
};

const MISS = { ...BASE, triviaBonus: 0, shot: 'missed' } as const;

/** `?recapPreview=`: the bonus-shot recap. Nothing is credited. Set the balance with `?bankPreview=`. */
const RECAPS: Record<string, ClassicRunRewardsModel> = {
  made: BASE,
  missed: MISS,
  skipped: { ...MISS, shot: 'skipped' },
  franchise: { ...BASE, franchiseBonus: 20_000_000 },
  runbonus: { ...MISS, bankRollover: 0, triviaBonus: 0, shot: 'skipped', runBonus: 3_000_000, teamValue: 864_000_000 },
  madebonus: { ...BASE, runBonus: 3_000_000 },
  even: { ...MISS, bankRollover: 0, teamValue: 1_000_000_000 },
  pending: { ...BASE, deposit: 'pending' },
  slow: { ...BASE, deposit: 'pending' },
  failed: { ...MISS, deposit: 'failed' },
};

/** `?levelPreview=from-to[-charged]`, e.g. `4-5`, `9-10`, `4-11`. */
/** `?rewardPreview=level:5,bank:4`: those rewards in order. `&claim=fail` refuses the claim. */
/** `?inspectPreview=bank:2:next`: the detail card. */
export function ProgressionPreview() {
  const [params, setParams] = useState<URLSearchParams | null>(null);
  const [step, setStep] = useState(0);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_VERCEL_ENV === 'production') return;
    setParams(new URLSearchParams(window.location.search));
    const id = window.setTimeout(() => setSettled(true), 6500);
    return () => window.clearTimeout(id);
  }, []);
  if (!params) return null;

  const close = () => setParams(null);
  if (params.get('bankDepositPreview') === 'rank') {
    const after = Number(params.get('bankPreview') ?? 0);
    return createPortal(
      <RankUp
        items={[{ rankId: 'pro', reward: 5_000_000 }]}
        balanceBefore={after > 5_000_000 ? after - 5_000_000 : 12_000_000}
        onClose={close}
      />,
      document.body,
    );
  }
  if (params.get('bankDepositPreview') === 'trivia') {
    const after = Number(params.get('bankPreview') ?? 42_000_000);
    return createPortal(<TriviaWinDepositPreview after={after} />, document.body);
  }
  if (params.get('bankDepositPreview') === 'trivia1v1') {
    const after = Number(params.get('bankPreview') ?? 42_000_000);
    return createPortal(
      <div className="tradeup-shell" style={{ position: 'fixed', inset: 0, zIndex: 150 }}>
        <H2HTriviaResults
          myName="You"
          oppName="Rim Runner"
          myScore={8}
          oppScore={5}
          questionCount={10}
          outcome="win"
          forfeit={null}
          xpAwarded={90}
          bankRewardLine="+$5M BANK · 1/3"
          bankRewardAwarded
          bankRewardAmount={5_000_000}
          balanceBefore={Math.max(0, after - 5_000_000)}
          actions={
            <button type="button" className="h2h-cta h2h-cta--primary ui-tap" onClick={close}>
              BACK TO 1V1
            </button>
          }
        />
      </div>,
      document.body,
    );
  }
  const recap = params.get('recapPreview');
  if (recap && RECAPS[recap]) {
    const model = RECAPS[recap]!;
    const shown = recap === 'slow' && settled ? { ...model, deposit: 'confirmed' as const } : model;
    // Preview credits nothing, so the held balance is whatever is already on the pill.
    return (
      <ClassicRunRewards
        model={{ ...shown, xpKey: `preview:${recap}`, coinsBefore: Math.max(0, getXpCoins() - shown.coins) }}
        reduceMotion={getPrefersReducedMotion()}
        onBuildAnother={close}
        onHome={close}
      />
    );
  }

  const inspect = params.get('inspectPreview')?.match(/^(\w+:\d+):(\w+)$/);
  const inspectDef = inspect ? rewardDefForKey(inspect[1]!) : null;
  if (inspect && inspectDef) {
    return createPortal(
      <RewardInspect
        def={inspectDef}
        state={inspect[2] === 'ready' || inspect[2] === 'claimed' || inspect[2] === 'next' ? inspect[2] : 'locked'}
        onClose={close}
        onClaim={close}
      />,
      document.body,
    );
  }

  const defs = (params.get('rewardPreview') ?? '')
    .split(',')
    .map((k) => rewardDefForKey(k))
    .filter((d): d is RewardDef => d != null);
  const lv = params.get('levelPreview')?.split('-');
  const from = Number(lv?.[0] ?? 0);
  const to = Number(lv?.[1] ?? 0);
  const hasLevel = to > from && from > 0;
  if (!hasLevel && defs.length === 0) return null;

  const at = hasLevel ? step - 1 : step;
  const def = defs[at];
  if (at >= 0 && !def) return null;
  return createPortal(
    <div className="prog-host">
      <div className="prog-host__dim" aria-hidden />
      {at < 0 ? (
        <LevelUpSequence
          from={from}
          to={to}
          major={Math.floor(to / 10) > Math.floor(from / 10)}
          endFill={0.38}
          rewards={defs}
          charged={lv?.[2] === 'charged'}
          onDone={() => setStep(1)}
        />
      ) : (
        <RewardReveal
          key={def!.key}
          def={def!}
          position={at + 1}
          total={defs.length}
          onClaim={() =>
            new Promise((resolve) =>
              window.setTimeout(
                () =>
                  resolve(
                    params.get('claim') === 'fail'
                      ? { ok: false, error: 'preview' }
                      : { ok: true, def: def!, already: params.get('claim') === 'already', wallOfFame: false },
                  ),
                300,
              ),
            )
          }
          onNext={() => setStep((s) => s + 1)}
          onLater={close}
        />
      )}
    </div>,
    document.body,
  );
}

/** Dev-only trivia clear. Credits nothing. `after` is the balance once the prize is in. */
function TriviaWinDepositPreview({ after }: { after: number }) {
  const source = useRef<Element | null>(null);
  const prize = 10_000_000;
  useLayoutEffect(() => {
    const el = source.current;
    if (el instanceof HTMLElement) fitText(el, `+${formatCash(prize)}`, 23);
  }, [prize]);
  return (
    <div className="tq tq--victory tq--hall_of_fame" role="application" aria-label="1B Trivia">
      <div className="tq__plate" aria-hidden />
      <header className="tq-top">
        <span className="tq-top__back" aria-hidden />
        <div className="tq-top__brand">
          <strong className="tq-top__title">1B Trivia</strong>
        </div>
        <div className="tq-top__coins">0</div>
      </header>
      <main className="tq-win">
        <div className="tq-win__burst" aria-hidden />
        <p className="tq-win__kicker">Hall of Fame · Ladder cleared</p>
        <h1 className="tq-win__amount">
          <span className="tq-money">$1,000,000,000</span>
        </h1>
        <p className="tq-win__slam">Billion-dollar mind</p>
        <div className="tq-win__loot">
          <div className="tq-loot">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="tq-loot__cash" src="/images/home-v2/money.png" alt="" width={34} height={26} draggable={false} />
            <strong
              ref={(el) => {
                source.current = el;
              }}
            >
              +{formatCash(prize)}
            </strong>
            <em>Bank money</em>
          </div>
          <div className="tq-loot tq-loot--xp">
            <span className="tq-loot__xp" aria-hidden>
              XP
            </span>
            <strong>+140</strong>
            <em>Experience</em>
          </div>
        </div>
        <BankDeposit
          amount={prize}
          confirmed
          balanceBefore={Math.max(0, after - prize)}
          sourceRef={source}
          play
        />
        <p className="tq-win__note">Clear all ten to win the cash prize.</p>
        <div className="tq-win__actions">
          <button type="button" className="tq-btn tq-btn--orange ui-tap">
            Play again
          </button>
          <button type="button" className="tq-btn tq-btn--cobalt ui-tap">
            Change difficulty
          </button>
        </div>
      </main>
    </div>
  );
}
