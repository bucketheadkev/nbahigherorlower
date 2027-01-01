'use client';

import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { ARENAS, COACHES, full, short, teamName } from '@/lib/franchise/format';
import { buyStep, type ArenaId, type CoachId, type Run } from '@/lib/franchise/store';
import { playBankCashSound, playFranchiseSpendSound, playUiTapSound } from '@/lib/tradeup/gameAudio';
import { hapticHeavy, hapticLight } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';
import { TEAMS } from '@/lib/tradeup/teams';
import { CloseButton, Count, Go } from './parts';

gsap.registerPlugin(useGSAP);

const STEPS = ['Team', 'Arena', 'Coach'] as const;

/** The billion arrives. A tap moves on. */
function BudgetReveal({ budget, onDone }: { budget: number; onDone: () => void }) {
  const root = useRef<HTMLButtonElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  const still = getPrefersReducedMotion();
  useGSAP(
    () => {
      playBankCashSound();
      if (still) return;
      const q = gsap.utils.selector(root);
      gsap
        .timeline({ defaults: { ease: 'power3.out' } })
        .fromTo(q('.fb-glow'), { scale: 0.3, opacity: 0 }, { scale: 1, opacity: 1, duration: 1.2 }, 0)
        .fromTo(q('.fb-kick'), { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 0.1)
        .fromTo(q('.fb-sum'), { scale: 0.72, opacity: 0 }, { scale: 1, opacity: 1, duration: 0.5, ease: 'back.out(1.5)' }, 0.1)
        .add(() => hapticHeavy(), 1.35)
        .fromTo(q('.fb-sum'), { scale: 1.1 }, { scale: 1, duration: 0.6, ease: 'elastic.out(1, 0.5)', immediateRender: false }, 1.35)
        .fromTo(q('.fb-tail'), { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.4 }, 1.45);
    },
    { scope: root },
  );
  useEffect(() => {
    const id = window.setTimeout(() => done.current(), still ? 1600 : 2900);
    return () => window.clearTimeout(id);
  }, [still]);
  return (
    <button ref={root} type="button" className="fb" onClick={() => done.current()} aria-label={`Your budget is ${full(budget)}. Continue`}>
      <span className="fb-glow" aria-hidden />
      <span className="fb-kick">Your budget</span>
      <Count className="fb-sum" value={budget} from={still ? budget : 0} seconds={1.3} format={full} />
      <span className="fb-tail">Build a champion with it</span>
    </button>
  );
}

export function FranchiseSetup({ run, busy, onClose }: { run: Run; busy: boolean; onClose: () => void }) {
  const step = run.team ? (run.arena ? 2 : 1) : 0;
  // A fresh franchise opens on the money. Coming back to one goes straight to work.
  const [intro, setIntro] = useState(run.version === 1);
  const [team, setTeam] = useState<string | null>(null);
  const [arena, setArena] = useState<ArenaId>('standard');
  const [coach, setCoach] = useState<CoachId>('balanced');
  const root = useRef<HTMLDivElement>(null);
  const { config } = run;

  useGSAP(
    () => {
      if (intro || getPrefersReducedMotion()) return;
      const q = gsap.utils.selector(root);
      gsap.fromTo(q('.fs-body > *'), { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.42, stagger: 0.05, ease: 'power3.out', clearProps: 'transform,opacity' });
    },
    { scope: root, dependencies: [step, intro] },
  );

  if (intro) return <BudgetReveal budget={config.budget} onDone={() => setIntro(false)} />;

  const price =
    step === 0 ? (team ? config.team_price : 0) : step === 1 ? config.arenas.find((a) => a.id === arena)!.price : config.coaches.find((c) => c.id === coach)!.price;
  const after = run.left - price;
  const choose = (fn: () => void, sound: () => void = playUiTapSound) => {
    hapticLight();
    sound();
    fn();
  };
  const buy = async () => {
    const kind = (['team', 'arena', 'coach'] as const)[step]!;
    const choice = step === 0 ? team : step === 1 ? arena : coach;
    if (!choice) return;
    if (await buyStep(kind, choice)) hapticHeavy();
  };

  return (
    <div ref={root} className={`fs is-${STEPS[step]!.toLowerCase()}`}>
      <header className="fs-head">
        <CloseButton onClick={onClose} />
        <div className="fg-budget" aria-live="polite">
          <small>Budget left</small>
          <Count value={run.left} format={full} />
        </div>
        <ol className="fs-steps" aria-label={`Step ${step + 1} of 3`}>
          {STEPS.map((s, i) => (
            <li key={s} className={i < step ? 'is-done' : i === step ? 'is-on' : ''}>
              {s}
            </li>
          ))}
        </ol>
      </header>

      <div className="fs-body" key={step}>
        {step === 0 ? (
          <>
            <h2 className="fs-h">Buy your team</h2>
            {(['East', 'West'] as const).map((conf) => (
              <section key={conf} className="fs-conf" aria-label={`${conf}ern Conference`}>
                <h3>{conf}ern Conference</h3>
                <div className="fs-teams">
                  {TEAMS.filter((t) => t.conference === conf).map((t) => {
                    const { primary } = getTeamColors(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={team === t.id ? 'is-on' : ''}
                        style={{ background: primary, color: contrastOnPrimary(primary) }}
                        aria-pressed={team === t.id}
                        aria-label={teamName(t.id).full}
                        onClick={() => choose(() => setTeam(t.id), playFranchiseSpendSound)}
                      >
                        {t.id}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </>
        ) : step === 1 ? (
          <>
            <h2 className="fs-h">Build your arena</h2>
            {config.arenas.map((a) => (
              <button key={a.id} type="button" className={`fs-arena is-${a.id}${arena === a.id ? ' is-on' : ''}`} aria-pressed={arena === a.id} onClick={() => choose(() => setArena(a.id))}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/images/fran/arena-${a.id}.webp`} alt="" draggable={false} />
                <span>
                  <b>{ARENAS[a.id].name}</b>
                  <small>{ARENAS[a.id].line}</small>
                </span>
                <em>
                  <b>{short(a.price)}</b>
                  <small>+{a.home_pct}% at home</small>
                </em>
              </button>
            ))}
          </>
        ) : (
          <>
            <h2 className="fs-h">Hire your coach</h2>
            <p className="fs-sub">Your game plan. Draft players who fit it.</p>
            {config.coaches.map((c) => (
              <button key={c.id} type="button" className={`fs-coach${coach === c.id ? ' is-on' : ''}`} aria-pressed={coach === c.id} onClick={() => choose(() => setCoach(c.id))}>
                <CoachMark id={c.id} />
                <span>
                  <b>{COACHES[c.id].name}</b>
                  <small>{COACHES[c.id].line}</small>
                  <small className="is-fit">Fits: {COACHES[c.id].fits}</small>
                </span>
                <em>{short(c.price)}</em>
              </button>
            ))}
          </>
        )}
      </div>

      <footer className="fs-foot">
        {step === 0 && !team ? (
          <p className="fs-pick">Every team costs {short(config.team_price)}</p>
        ) : (
          <p className="fs-pick">
            {step === 0 && team ? (
              <span>
                <b>{teamName(team).full}</b>
                <small>{TEAMS.find((t) => t.id === team)?.conference}ern Conference</small>
              </span>
            ) : (
              <span>
                <b>{step === 1 ? ARENAS[arena].name : `${COACHES[coach].name} coach`}</b>
                <small>{step === 1 ? 'Before hiring a coach' : 'For your five starters'}</small>
              </span>
            )}
            <span className="is-right">
              <b className="is-green">{short(after)}</b>
              <small>left after</small>
            </span>
          </p>
        )}
        <Go quiet disabled={step === 0 && !team} busy={busy} onClick={() => void buy()}>
          {step === 0 ? 'Buy team' : step === 1 ? 'Build arena' : 'Hire coach'}
          {price ? ` ${short(price)}` : ''}
        </Go>
      </footer>
    </div>
  );
}

const MARKS: Record<CoachId, string> = {
  balanced: 'M12 4v16M7 20h10M4 8h16M4 8l-2 6h5l-2-6M20 8l-2 6h5l-2-6',
  offensive: 'M4 18 10 12 14 15 21 6M15 6h6v6',
  defensive: 'M12 3 20 6v6c0 5-4 8-8 9-4-1-8-4-8-9V6Z',
  pace: 'M3 8h9M2 12h7M4 16h8M14 5l7 7-7 7',
  interior: 'M4 20h16M6 20V10l6-5 6 5v10M10 20v-5h4v5',
  elite: 'M12 3l2.700 5.700 6.300.800-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.800Z',
};
export function CoachMark({ id }: { id: CoachId }) {
  return (
    <svg className={`fs-mark is-${id}`} viewBox="0 0 24 24" aria-hidden>
      <path d={MARKS[id]} />
    </svg>
  );
}
