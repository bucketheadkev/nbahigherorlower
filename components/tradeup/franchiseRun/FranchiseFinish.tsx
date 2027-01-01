'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { applyAuthoritativeServerBankBalance, useBankBalance } from '@/hooks/useBankBalance';
import { mySeries, playoffRecord, wins } from '@/lib/franchise/bracket';
import { RESULTS, ROUNDS, SLOTS, isBench, posOf, short, teamName } from '@/lib/franchise/format';
import { claimReward, type FranState, type Result, type Run, type Sim } from '@/lib/franchise/store';
import { ordinal } from '@/lib/rivals/store';
import { formatCash } from '@/lib/tradeup/bank';
import { playFranchiseTitleSound, playRewardClaimSound, playUiBackSound, playXpFillTick, playXpLevelPing } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight, hapticMedium, hapticSlam, hapticSuccess } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { raiseXpTotal, setXpCoins } from '@/lib/tradeup/xp/storage';
import { getTeamColors } from '@/lib/tradeup/teamColors';
import { CourtJersey } from '../draft/CourtJersey';
import { contrastOnPrimary } from '@/lib/tradeup/teamColors';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { RunCoinIcon } from '../xp/RunCoinIcon';
import { Leaders, More, RosterStats, TeamStats } from './FranchiseSeason';
import { CloseButton, Count, Crest, Go } from './parts';

gsap.registerPlugin(useGSAP);

const GOLD = ['#ffd76a', '#ffb93a', '#fff3c4', '#ffffff'];
const whole = (n: number) => Math.round(n).toLocaleString('en-US');

/* ---------- World Champions ---------- */

/** Silence, dark, one light, and the trophy comes up into it. */
export function Title({ run, sim, onDone }: { run: Run; sim: Sim; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const reduce = getPrefersReducedMotion();
  const [ready, setReady] = useState(reduce);
  const mvp = sim.mvp;

  useGSAP(
    () => {
      if (reduce) {
        const stop = playFranchiseTitleSound();
        hapticSuccess();
        return () => stop();
      }
      const q = gsap.utils.selector(root);
      let stop: (() => void) | null = null;
      const rain = (n: number) => {
        const w = window.innerWidth;
        for (const x of [0.15, 0.5, 0.85]) {
          fx.current?.burst({ at: { x: w * x, y: -12 }, count: n, sprite: 'flake', colors: GOLD, speed: [60, 300], angle: [20, 160], gravity: 150, drag: 0.9, size: [5, 10], life: [2.6, 4.2] });
        }
      };
      const flash = (x: string, y: string) => gsap.fromTo(q('.ft-flash'), { left: x, top: y, opacity: 0.85, scale: 0.4 }, { opacity: 0, scale: 1.5, duration: 0.4, ease: 'power2.out' });
      gsap
        .timeline({ defaults: { ease: 'power3.out' }, onComplete: () => setReady(true) })
        .fromTo(q('.ft-dark'), { opacity: 0 }, { opacity: 1, duration: 0.9, ease: 'power1.in' }, 0)
        .add(() => {
          stop = playFranchiseTitleSound();
        }, 1.15)
        .fromTo(q('.ft-spot'), { opacity: 0, scaleX: 0.3 }, { opacity: 1, scaleX: 1, duration: 1, ease: 'power2.out' }, 1.25)
        .add(() => hapticMedium(), 1.3)
        .fromTo(q('.ft-cup'), { yPercent: 75, opacity: 0, scale: 0.86 }, { yPercent: 0, opacity: 1, scale: 1, duration: 2, ease: 'power2.out' }, 1.5)
        .fromTo(q('.ft-halo'), { opacity: 0, scale: 0.5 }, { opacity: 1, scale: 1, duration: 1.4 }, 2.3)
        .add(() => {
          hapticSlam();
          rain(34);
          flash('18%', '24%');
        }, 3.3)
        .fromTo(q('.ft-words span'), { scale: 2.1, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.42, stagger: 0.16, ease: 'power4.in' }, 3.05)
        .add(() => flash('82%', '30%'), 3.75)
        .add(() => rain(22), 4.2)
        .add(() => flash('30%', '46%'), 4.35)
        .fromTo(q('.ft-team'), { y: 22, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 4)
        .fromTo(q('.ft-five > *'), { y: 34, opacity: 0, scale: 0.7 }, { y: 0, opacity: 1, scale: 1, duration: 0.5, stagger: 0.08, ease: 'back.out(1.6)' }, 4.35)
        .fromTo(q('.ft-bench'), { opacity: 0 }, { opacity: 1, duration: 0.5 }, 5)
        .fromTo(q('.ft-mvp'), { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.55 }, 5.4)
        .add(() => hapticHeavy(), 5.5)
        .add(() => rain(16), 5.9);
      gsap.to(q('.ft-halo'), { rotation: 360, duration: 90, ease: 'none', repeat: -1 });
      return () => stop?.();
    },
    { scope: root },
  );

  return (
    <div ref={root} className="ft">
      <span className="ft-dark" aria-hidden />
      <span className="ft-spot" aria-hidden />
      <span className="ft-halo" aria-hidden />
      <span className="ft-flash" aria-hidden />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="ft-cup" src="/images/fran/trophy.webp" alt="Championship trophy" draggable={false} />
      <FxCanvas ref={fx} className="ft-fx" />
      <div className="ft-low">
        <h2 className="ft-words">
          <span>World</span> <span>Champions</span>
        </h2>
        <p className="ft-team">
          <Crest team={sim.me} />
          <b>{teamName(sim.me).full}</b>
        </p>
        <div className="ft-five">
          {SLOTS.filter((s) => !isBench(s)).map((s) => {
            const c = run.roster[s];
            const colors = c ? getTeamColors(c.t) : null;
            return c && colors ? (
              <span
                key={s}
                style={
                  {
                    '--slot-primary': colors.primary,
                    '--slot-accent': colors.accent,
                    '--slot-ink': contrastOnPrimary(colors.primary),
                  } as CSSProperties
                }
              >
                <CourtJersey position={posOf(s)} playerName={c.n} flipped />
              </span>
            ) : null;
          })}
        </div>
        {SLOTS.some((s) => isBench(s) && run.roster[s]) ? (
          <p className="ft-bench">
            {SLOTS.filter(isBench)
              .map((s) => run.roster[s]?.n)
              .filter(Boolean)
              .join(', ')}
          </p>
        ) : null}
        {mvp ? (
          <p className="ft-mvp">
            <small>Finals MVP</small>
            <b>{mvp.name}</b>
            <span>
              {mvp.pts.toFixed(1)} points, {mvp.reb.toFixed(1)} rebounds, {mvp.ast.toFixed(1)} assists
            </span>
          </p>
        ) : null}
      </div>
      <footer className="fg-foot">
        {ready ? (
          <Go onClick={onDone}>See your rewards</Go>
        ) : (
          <button
            type="button"
            className="fg-text"
            onClick={() => {
              playUiBackSound();
              onDone();
            }}
          >
            Skip
          </button>
        )}
      </footer>
    </div>
  );
}

/* ---------- How it ended, and what it paid ---------- */

const TALK: Record<Result, string> = {
  champion: 'You built the best team in the world.',
  finals: 'Four wins short of everything. Run it back.',
  cf: 'One round from the Finals. You’re close.',
  r2: 'A real contender. One more piece could do it.',
  r1: 'You made the dance. Now build to stay in it.',
  playin: 'One game short of the playoffs.',
  miss: 'Spread the money better and go again.',
};

type Kind = 'bank' | 'coins' | 'xp';
const KINDS: Kind[] = ['bank', 'coins', 'xp'];

export function Finish({
  state,
  run,
  sim,
  busy,
  onBracket,
  onAgain,
  onClose,
}: {
  state: FranState;
  run: Run;
  sim: Sim;
  busy: boolean;
  onBracket: () => void;
  onAgain: () => void;
  onClose: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const alive = useRef(true);
  const result = run.result!;
  const reward = run.reward!;
  const champion = result === 'champion';
  const t = sim.teams[sim.me]!;
  const balance = useBankBalance(true);
  const [pills, setPills] = useState(run.paid != null);
  const [show, setShow] = useState<Record<Kind, number> | null>(null);
  const spent = SLOTS.reduce((n, s) => n + (run.roster[s]?.c ?? 0), 0);
  const [pw, pl] = playoffRecord(sim);
  const again = state.coins >= state.config.entry_coins;
  const xp = run.paid?.xp ?? reward.xp * (state.pro ? 2 : 1);
  const amounts: Record<Kind, number> = { bank: reward.bank, coins: reward.coins, xp };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .from(q('.fr-hero > *'), { y: 20, opacity: 0, duration: 0.45, stagger: 0.07 }, 0)
        .from(q('.fe-pay'), { y: 20, opacity: 0, duration: 0.45 }, 0.3)
        .from(q('.fr-body > *'), { y: 22, opacity: 0, duration: 0.4, stagger: 0.05 }, 0.42);
    },
    { scope: root },
  );

  const claim = async () => {
    const coinsBefore = state.coins;
    const next = await claimReward();
    const paid = next?.run?.paid;
    if (!paid) return;
    // Paid on the server already: every balance in the app is right from here, however this closes.
    applyAuthoritativeServerBankBalance(Number(paid.bank_balance));
    setXpCoins(Number(paid.coin_balance));
    raiseXpTotal(Number(paid.xp_total));
    if (!alive.current) return;
    hapticMedium();
    setShow({ bank: Number(paid.bank_balance) - Number(paid.bank), coins: paid.coins ? Number(paid.coin_balance) - paid.coins : coinsBefore, xp: Number(paid.xp_total) - paid.xp });
    setPills(true);
    const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));
    const still = getPrefersReducedMotion();
    await wait(still ? 0 : 360);
    for (const kind of KINDS) {
      if (!alive.current) return;
      if (!Number(paid[kind])) continue;
      const from = root.current?.querySelector(`.fe-pay .is-${kind}`);
      const to = root.current?.querySelector(`.rc-pill.is-${kind} .rc-pill__icon`);
      if (!still && from && to && fx.current) {
        fx.current.stream({
          from: fx.current.point(from),
          to: fx.current.point(to),
          count: kind === 'xp' ? 16 : 12,
          sprite: kind === 'bank' ? 'cash' : kind === 'coins' ? 'coin' : 'spark',
          size: kind === 'xp' ? 7 : 24,
          duration: 0.55,
          stagger: 0.035,
          arc: 50,
          spread: 18,
          colors: kind === 'xp' ? ['#8fb6ff', '#ffffff'] : undefined,
        });
        await wait(430);
        if (!alive.current) return;
      }
      if (kind === 'xp') {
        playXpLevelPing();
        playXpFillTick(6);
      } else playRewardClaimSound(kind);
      hapticHeavy();
      setShow((s) => (s ? { ...s, [kind]: Number(kind === 'bank' ? paid.bank_balance : kind === 'coins' ? paid.coin_balance : paid.xp_total) } : s));
      await wait(still ? 0 : 520);
    }
    hapticSuccess();
  };
  const shown = show ?? { bank: run.paid ? Number(run.paid.bank_balance) : (balance ?? 0), coins: run.paid ? Number(run.paid.coin_balance) : state.coins, xp: Number(run.paid?.xp_total ?? 0) };

  const notes = [
    reward.first_title ? 'Your first championship' : null,
    !reward.first_title && reward.title_streak > 1 ? `${reward.title_streak} titles in a row` : null,
    reward.best_record ? 'Your best record yet' : null,
  ].filter(Boolean);

  return (
    <div ref={root} className={`fr fe${champion ? ' is-champion' : ''}`}>
      {run.paid ? null : <CloseButton onClick={onClose} />}
      {pills ? (
        <div className="rc-pills fe-pills">
          {KINDS.map((k) => (
            <span key={k} className={`rc-pill is-in is-${k}`}>
              <span className="rc-pill__icon">
                {k === 'bank' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/images/home-v2/money.png" alt="" />
                ) : k === 'coins' ? (
                  <RunCoinIcon size={24} glint={false} />
                ) : (
                  <em>XP</em>
                )}
              </span>
              <b>
                <Count value={shown[k]} seconds={0.7} format={k === 'bank' ? formatCash : whole} />
              </b>
            </span>
          ))}
        </div>
      ) : null}
      <div className="fr-scroll">
        <section className="fr-hero" style={{ '--tone': champion ? 'var(--rv-gold)' : '#a9c6ff' } as CSSProperties}>
          {champion ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="fe-cup" src="/images/fran/trophy-sm.webp" alt="" draggable={false} />
          ) : (
            <Crest team={sim.me} />
          )}
          <h2>{RESULTS[result]}</h2>
          <p className="fe-talk">{TALK[result]}</p>
          <p className="fr-who">
            {teamName(sim.me).full}, {t.w}–{t.l}, {ordinal(t.seed)} in the {t.conf}
          </p>
          {notes.length ? <p className="fe-note">{notes.join('. ')}</p> : null}
        </section>

        <section className={`fe-pay${run.paid ? ' is-paid' : ''}`} aria-label="Your rewards">
          <h3>{run.paid ? 'Added to your account' : 'Your rewards'}</h3>
          <p>
            {KINDS.filter((k) => amounts[k] > 0).map((k) => (
              <span key={k} className={`is-${k}`}>
                {k === 'bank' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src="/images/home-v2/money.png" alt="" />
                ) : k === 'coins' ? (
                  <RunCoinIcon size={30} glint={false} />
                ) : null}
                <b>{k === 'bank' ? short(amounts.bank) : k === 'coins' ? amounts.coins : `${amounts.xp} XP`}</b>
                <small>{k === 'bank' ? 'Bank Money' : k === 'coins' ? 'Coins' : state.pro ? 'Pro double XP' : 'Experience'}</small>
              </span>
            ))}
          </p>
        </section>

        <div className="fr-body">
          {sim.rounds.length && result !== 'miss' && result !== 'playin' ? (
            <>
              <h3>Playoff run, {`${pw}–${pl}`}</h3>
              <ol className="fe-path">
                {sim.rounds.map((_, n) => {
                  const s = mySeries(sim, n);
                  if (!s) return null;
                  const foe = s.hi === sim.me ? s.lo : s.hi;
                  const won = s.w === sim.me;
                  return (
                    <li key={n} className={won ? 'is-w' : 'is-l'}>
                      <Crest team={foe} />
                      <span>
                        {teamName(foe).nick}
                        <small>{ROUNDS[n]}</small>
                      </span>
                      <b>
                        {won ? 'Won' : 'Lost'} {wins(s, sim.me)}–{wins(s, foe)}
                      </b>
                    </li>
                  );
                })}
              </ol>
            </>
          ) : null}
          <dl className="fr-facts">
            {sim.mvp ? (
              <div>
                <dt>Finals MVP</dt>
                <dd>
                  {sim.mvp.name}, {sim.mvp.team}
                </dd>
              </div>
            ) : null}
            {sim.champion && !champion ? (
              <div>
                <dt>Champion</dt>
                <dd>{teamName(sim.champion).full}</dd>
              </div>
            ) : null}
            <div>
              <dt>Franchise spending</dt>
              <dd>{short(run.config.budget - run.left)}</dd>
            </div>
            <div>
              <dt>Spent on players</dt>
              <dd>{short(spent)}</dd>
            </div>
            <div>
              <dt>Budget left over</dt>
              <dd>{short(run.left)}</dd>
            </div>
            <div>
              <dt>Career titles</dt>
              <dd>{reward.titles}</dd>
            </div>
          </dl>
          <h3>Team leaders</h3>
          <Leaders stats={sim.stats} />
          <More title="Season team stats">
            <TeamStats sim={sim} />
          </More>
          <More title={sim.stats.length > 5 ? 'All ten players' : 'All five players'}>
            <RosterStats stats={sim.stats} />
          </More>
          {sim.post_stats?.length ? (
            <More title="Playoff player stats">
              <RosterStats stats={sim.post_stats} />
            </More>
          ) : null}
          {sim.rounds.length ? (
            <button
              type="button"
              className="fg-alt fe-bracket"
              onClick={() => {
                hapticLight();
                onBracket();
              }}
            >
              See the full bracket
            </button>
          ) : null}
        </div>
      </div>
      <FxCanvas ref={fx} className="fe-fx" />
      <footer className="fg-foot">
        {run.paid ? (
          <>
            <Go busy={busy} onClick={onAgain}>
              {again ? (
                <>
                  Build another
                  <em>
                    <RunCoinIcon size={22} glint={false} />
                    {state.config.entry_coins}
                  </em>
                </>
              ) : (
                'Get coins'
              )}
            </Go>
            <button
              type="button"
              className="fg-text"
              onClick={() => {
                playUiBackSound();
                onClose();
              }}
            >
              Done
            </button>
          </>
        ) : (
          <Go quiet busy={busy} onClick={() => void claim()}>
            Claim rewards
          </Go>
        )}
      </footer>
    </div>
  );
}
