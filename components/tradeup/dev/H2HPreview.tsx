'use client';

import { useState } from 'react';
import { getDollarValueForSlot } from '@/lib/tradeup/billionDollar';
import { getHistPlayerById } from '@/lib/tradeup/decadeRosters';
import type { H2HQuickOpponent } from '@/lib/multiplayer/h2hQuickAi';
import { H2HModeGate } from '../h2h/v2/H2HModeGate';
import { H2HQuickSearch, type H2HQuickError } from '../h2h/v2/H2HQuickSearch';
import { H2HVersusIntro } from '../h2h/v2/H2HVersusIntro';
import { H2HV2Results } from '../h2h/v2/H2HV2Results';
import { RunCoinIcon } from '../xp/RunCoinIcon';

const MINE = [
  'hist_2010s_GSW_stephen_curry',
  'hist_1990s_CHI_michael_jordan',
  'hist_2010s_MIA_lebron_james',
  'hist_2010s_DAL_dirk_nowitzki',
  'hist_1990s_HOU_hakeem_olajuwon',
];
const THEIRS = [
  'hist_1980s_LAL_magic_johnson',
  'hist_2000s_LAL_kobe_bryant',
  'hist_1980s_BOS_larry_bird',
  'hist_2000s_SAS_tim_duncan',
  'hist_2000s_LAL_shaquille_oneal',
];
const RIVAL: H2HQuickOpponent = { name: 'FadeawayDrew', level: 17, personality: 'balanced', skill: 0.6 };

/**
 * Dev only: `?runResultsPreview=h2h&h2h=home|search|rematch|error|intro|win|loss|close|tie|bank|private|forfeit`.
 * The real 1v1 screens with sample data. Nothing is charged, credited or sent.
 */
export function H2HPreview() {
  const [params] = useState(() => new URLSearchParams(window.location.search));
  const mode = params.get('h2h') ?? 'win';
  const [key] = useState(() => `preview:h2h:${Date.now()}`);
  const [gone, setGone] = useState(false);
  const noop = () => undefined;

  if (mode === 'home') {
    return (
      <H2HModeGate
        myName={params.get('me') ?? 'swang'}
        onQuickMatch={noop}
        onPlayFriend={noop}
        onGetCoins={noop}
        onBack={noop}
        buyPerk={() => new Promise((done) => window.setTimeout(() => done('ok'), 500))}
      />
    );
  }
  if (mode === 'search' || mode === 'rematch' || mode === 'error') {
    return gone ? null : (
      <H2HQuickSearch
        myName="swang"
        myLevel={12}
        opponent={{ ...RIVAL, name: params.get('name') ?? RIVAL.name }}
        known={mode === 'rematch' ? 'rematch' : null}
        pot={200}
        secured={mode !== 'error'}
        error={mode === 'error' ? ((params.get('kind') as H2HQuickError | null) ?? 'failed') : null}
        onCancel={noop}
        onGetCoins={noop}
        onReveal={noop}
        onDone={() => setGone(true)}
      />
    );
  }
  if (mode === 'intro') {
    return gone ? null : (
      <H2HVersusIntro
        myName="swang"
        opponentName="Marcus"
        opponentIsAI={false}
        entryFee={0}
        fullCourt={false}
        iStart
        reduceMotion={false}
        onDone={() => setGone(true)}
      />
    );
  }

  const side = (ids: string[], target?: number) => {
    const raw = ids.map((id, i) => {
      const p = getHistPlayerById(id) ?? getHistPlayerById(MINE[i]!)!;
      const position = (['PG', 'SG', 'SF', 'PF', 'C'] as const)[i]!;
      return { p, position, era: id.split('_')[1] ?? '', value: getDollarValueForSlot(p, position) };
    });
    const sum = raw.reduce((s, r) => s + r.value, 0);
    const k = target ? target / sum : 1;
    let used = 0;
    return raw.map((r, i) => {
      const value = target && i === raw.length - 1 ? target - used : Math.round((r.value * k) / 1_000_000) * 1_000_000;
      used += value;
      return {
        position: r.position,
        value,
        selection: {
          name: r.p.name,
          position: r.position,
          teamId: r.p.teamId,
          teamName: r.p.teamId,
          era: r.era,
          dollarValue: value,
          playerId: r.p.id,
        },
      };
    });
  };

  const [mineAt, theirsAt] = (
    {
      loss: [871_000_000, 958_000_000],
      close: [934_000_000, 922_000_000],
      tie: [900_000_000, 900_000_000],
      bank: [1_017_000_000, 905_000_000],
    } as Record<string, [number, number]>
  )[mode] ?? [962_000_000, 858_000_000];
  const outcome = mode === 'tie' ? 'tie' : mineAt > theirsAt ? 'win' : 'loss';
  const friend = mode === 'private' || mode === 'forfeit';
  const xp = outcome === 'win' ? 150 : 50;

  return (
    <H2HV2Results
      me={{ name: 'swang', picks: side(MINE, mineAt) }}
      opponent={{
        name: friend ? 'Marcus' : RIVAL.name,
        isAI: !friend,
        picks: side(THEIRS, theirsAt).slice(0, mode === 'forfeit' ? 2 : 5),
      }}
      outcome={outcome}
      forfeit={mode === 'forfeit' ? 'opponent' : null}
      entryFee={friend ? 0 : 100}
      potSettled={!friend}
      xpAwarded={xp}
      xpGain={{
        fromTotalXp: 160,
        toTotalXp: 160 + xp,
        gained: xp,
        multiplier: outcome === 'win' ? { label: 'Win', factor: 3 } : null,
      }}
      xpKey={key}
      bankRewardLine={mode === 'private' ? '+$5M BANK · 1/3' : null}
      bankRewardAwarded={mode === 'private'}
      bankRewardAmount={mode === 'private' ? 5_000_000 : 0}
      payoutBank={mode === 'bank' ? 17_000_000 : null}
      payoutCoins={friend ? undefined : outcome === 'win' ? 200 : outcome === 'tie' ? 100 : 0}
      balanceBefore={Number(params.get('bankPreview') ?? 80_000_000) - (mode === 'bank' ? 17_000_000 : 5_000_000)}
      actions={
        friend ? (
          <>
            {mode === 'forfeit' ? null : (
              <button type="button" className="vx-cta ui-tap">
                <span>Rematch</span>
              </button>
            )}
            <button type="button" className="vx-quiet ui-tap">
              Back to 1v1
            </button>
          </>
        ) : (
          <>
            <button type="button" className="vx-cta ui-tap">
              <span>
                Play again
                <RunCoinIcon size={26} glint={false} />
                <b className="vx-cta__fee">100</b>
              </span>
            </button>
            <div className="vx-end__pair">
              <button type="button" className="vx-quiet ui-tap">
                Rematch
              </button>
              <button type="button" className="vx-quiet ui-tap">
                Home
              </button>
            </div>
          </>
        )
      }
    />
  );
}
