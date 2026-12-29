'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import {
  beginAttempt,
  fetchBtpState,
  forfeitAttempt,
  moveAttempt,
  pickAttempt,
  proErrorText,
  rerollAttempt,
  spinAttempt,
  type BtpAttempt,
  type BtpCompetition,
  type BtpState,
  type Result,
} from '@/lib/pro/api';
import { noteServerTime, refreshPro } from '@/lib/pro/store';
import { formatCash } from '@/lib/tradeup/bank';
import type { DecadeEra, SpinPair } from '@/lib/tradeup/billionDollar';
import {
  playEvalPickSound,
  playEvalShortSound,
  playH2HCountTick,
  playResultsVictorySound,
  playUiConfirmSound,
  WHEEL_SPIN_DURATION_MS,
} from '@/lib/tradeup/gameAudio';
import { playerToH2HPick, type SyncedH2HPick } from '@/lib/tradeup/h2hDraftBridge';
import { hapticLight, hapticSlam, hapticSuccess, hapticTap } from '@/lib/tradeup/haptics';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { getTeam } from '@/lib/tradeup/teams';
import { LINEUP_POSITIONS } from '@/lib/tradeup/startingLineup';
import type { BtpStart } from '../cups/CashCupsScreen';
import { BankDeposit, useBankBefore } from '../progression/stage/BankDeposit';
import { FxCanvas, type FxHandle } from '../progression/stage/FxCanvas';
import { TradeUpLoading } from '../TradeUpLoading';
import { STEEL } from './art';
import { SeatRow } from './BeatTheProLineup';
import { playerOf } from './LineupTiles';

gsap.registerPlugin(useGSAP);

const BillionTradeEngine = dynamic(
  () => import('../BillionTradeEngine').then((mod) => ({ default: mod.BillionTradeEngine })),
  { loading: () => <TradeUpLoading /> },
);

/** The reels' own spin time. A server answer later than this has missed its landing. */
const REEL_MS = WHEEL_SPIN_DURATION_MS - 400;
const WIN = [...STEEL, '#4ef5a8'];

const boardPair = (a: BtpAttempt | null): SpinPair | null => {
  const team = a?.board ? getTeam(a.board.team) : undefined;
  return team && a?.board ? { team, era: a.board.era as DecadeEra } : null;
};

/** One attempt at the featured lineup, started from Cash Cups: the draft, then its result. */
export function BeatTheProScreen({ start, onExit }: { start: BtpStart; onExit: (note: string | null) => void }) {
  const { state: account } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const bankBefore = useBankBefore();
  const [data, setData] = useState<BtpState>(start.state);
  const [attempt, setAttempt] = useState<BtpAttempt>(start.attempt);
  const [result, setResult] = useState<BtpAttempt | null>(null);
  const [busy, setBusy] = useState(false);
  /** The one being played; the server may already be showing the next. */
  const [competition, setCompetition] = useState<BtpCompetition>(start.state.competition!);

  const refresh = useCallback(async () => {
    const res = await fetchBtpState();
    if (!res.ok) return;
    noteServerTime(res.data.server_now);
    setData(res.data);
    const same = [res.data.competition, res.data.previous].find((c) => c?.id === start.attempt.competition_id);
    if (same) setCompetition(same);
  }, [start.attempt.competition_id]);

  const again = async () => {
    if (busy) return;
    hapticTap();
    playUiConfirmSound();
    setBusy(true);
    const res = await beginAttempt(competition.id);
    setBusy(false);
    if (!res.ok) {
      onExit(proErrorText(res.error));
      return;
    }
    setResult(null);
    setAttempt(res.data);
  };

  const finish = useCallback(
    (done: BtpAttempt) => {
      setResult(done);
      void refresh();
      if (accountId) void refreshPro(accountId);
    },
    [accountId, refresh],
  );

  if (result) {
    return (
      <AttemptResult
        attempt={result}
        competition={competition}
        attemptsLeft={Math.max(0, data.max_attempts - Math.max(data.attempts_used, result.attempt_no))}
        bankBefore={bankBefore}
        busy={busy}
        onAgain={() => void again()}
        onDone={() => onExit(null)}
      />
    );
  }
  return <AttemptDraft key={attempt.id} initial={attempt} target={competition.target} onFinish={finish} onLeave={onExit} />;
}

/* ---------- Attempt ---------- */

/** The Classic arena, with every spin, reroll, pick and move decided by the server. */
function AttemptDraft({
  initial,
  target,
  onFinish,
  onLeave,
}: {
  initial: BtpAttempt;
  target: number;
  onFinish: (done: BtpAttempt) => void;
  onLeave: (message: string | null) => void;
}) {
  const [attempt, setAttempt] = useState(initial);
  const attemptRef = useRef(initial);
  /** Remounts the arena on what the server has, when the two could have drifted apart. */
  const [arena, setArena] = useState({ key: 0, pending: boardPair(initial) });
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const alive = useRef(true);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const spin = useRef<Promise<Result<BtpAttempt>> | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const apply = useCallback((next: BtpAttempt) => {
    attemptRef.current = next;
    if (alive.current) setAttempt(next);
  }, []);

  /** One request at a time, in the order they were made. */
  const enqueue = useCallback(
    (work: () => Promise<Result<BtpAttempt>>) => {
      const job = queue.current.then(async () => {
        let res = await work();
        if (!res.ok && res.error === 'network') res = await work();
        if (res.ok) apply(res.data);
        return res;
      });
      queue.current = job.catch(() => undefined);
      return job;
    },
    [apply],
  );

  /** The next board is fetched as soon as it's due, so the reels already know where to land. */
  const readySpin = useCallback(() => {
    if (!spin.current) {
      spin.current = enqueue(() => spinAttempt(attemptRef.current.id)).then((res) => {
        if (!res.ok) spin.current = null;
        return res;
      });
    }
    return spin.current;
  }, [enqueue]);

  useEffect(() => {
    if (!attemptRef.current.board) void readySpin();
  }, [readySpin]);

  const resync = useCallback(
    async (message: string) => {
      const res = await spinAttempt(attemptRef.current.id);
      if (!alive.current) return;
      if (!res.ok) {
        onLeave(`${message} Your picks are saved.`);
        return;
      }
      if (res.data.status !== 'open') {
        onFinish(res.data);
        return;
      }
      apply(res.data);
      spin.current = Promise.resolve(res);
      setError(message);
      setArena((a) => ({ key: a.key + 1, pending: boardPair(res.data) }));
    },
    [apply, onFinish, onLeave],
  );

  const resolveRoll = useCallback(async (): Promise<SpinPair | null> => {
    setError(null);
    const at = performance.now();
    const res = await readySpin();
    if (!res.ok) {
      void resync(proErrorText(res.error));
      return null;
    }
    const pair = boardPair(res.data);
    if (performance.now() - at > REEL_MS) {
      setArena((a) => ({ key: a.key + 1, pending: pair }));
      return null;
    }
    return pair;
  }, [readySpin, resync]);

  const onReroll = useCallback(
    async (kind: 'team' | 'era') => {
      setError(null);
      const res = await enqueue(() => rerollAttempt(attemptRef.current.id, kind));
      if (res.ok) return boardPair(res.data);
      void resync(proErrorText(res.error));
      return null;
    },
    [enqueue, resync],
  );

  const onPickLock = useCallback(
    async (slot: string, selection: { playerId: string }) => {
      setError(null);
      spin.current = null;
      const res = await enqueue(() => pickAttempt(attemptRef.current.id, selection.playerId, slot));
      if (!res.ok) {
        void resync(proErrorText(res.error));
        throw new Error(res.error);
      }
      if (res.data.status === 'open') void readySpin();
      // The fifth jersey finishes landing before the lights go down.
      else window.setTimeout(() => alive.current && onFinish(res.data), getPrefersReducedMotion() ? 0 : 900);
    },
    [enqueue, onFinish, readySpin, resync],
  );

  const onPickMove = useCallback(
    async (from: string, to: string) => {
      const res = await enqueue(() => moveAttempt(attemptRef.current.id, from, to));
      if (!res.ok) {
        void resync(proErrorText(res.error));
        throw new Error(res.error);
      }
    },
    [enqueue, resync],
  );

  const syncedPicks = useMemo<SyncedH2HPick[]>(
    () =>
      attempt.picks.flatMap((seat) => {
        const { team, player } = playerOf(seat);
        if (!team || !player) return [];
        const { selection, rawValue } = playerToH2HPick(player, seat.slot, seat.era as DecadeEra, team);
        return [{ position: selection.position, selection, raw_value: rawValue }];
      }),
    [attempt.picks],
  );

  const end = async () => {
    if (ending) return;
    hapticTap();
    setEnding(true);
    const res = await forfeitAttempt(attemptRef.current.id);
    if (alive.current) onLeave(res.ok ? 'That attempt has ended.' : proErrorText(res.error));
  };

  return (
    <div className="btp-draft">
      <BillionTradeEngine
        key={arena.key}
        challengeMode="franchise"
        onExit={() => onLeave(null)}
        deferOnlineReveal
        syncedPicks={syncedPicks}
        onPickLock={onPickLock}
        onPickMove={onPickMove}
        franchise={{
          pendingSpin: arena.pending,
          resolveRoll,
          exitLabel: 'Back',
          goal: `Beat ${formatCash(target)}`,
          review: <p className="btp-scoring" role="status">Scoring your lineup</p>,
          arena: true,
          reroll: attempt.reroll,
          onReroll,
        }}
      />
      {error ? (
        <p className="btp-toast" role="alert">
          {error}
        </p>
      ) : null}
      {attempt.stuck ? (
        <div className="btp-stuck" role="alertdialog" aria-label="No players fit">
          <p>Nobody on this board fits your open seats. Move a player to another seat, or end this attempt.</p>
          <button type="button" onClick={() => void end()} disabled={ending}>
            End attempt
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ---------- Result ---------- */

function AttemptResult({
  attempt,
  competition,
  attemptsLeft,
  bankBefore,
  busy,
  onAgain,
  onDone,
}: {
  attempt: BtpAttempt;
  competition: BtpCompetition;
  attemptsLeft: number;
  bankBefore: number | null;
  busy: boolean;
  onAgain: () => void;
  onDone: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fx = useRef<FxHandle>(null);
  const totalRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const prizeRef = useRef<HTMLParagraphElement>(null);
  const [reduce] = useState(() => getPrefersReducedMotion());
  const [settled, setSettled] = useState(false);
  const { target } = competition;
  const total = attempt.total ?? 0;
  const won = attempt.status === 'won';
  const seats = useMemo(
    () => LINEUP_POSITIONS.flatMap((slot) => attempt.picks.find((p) => p.slot === slot) ?? []),
    [attempt.picks],
  );
  /** Target sits at 86% so a winning bar has somewhere to go. */
  const scale = 0.86 / target;

  useGSAP(
    () => {
      const write = (n: number) => {
        if (totalRef.current) totalRef.current.textContent = formatCash(n);
        barRef.current?.style.setProperty('--p', Math.min(1, n * scale).toFixed(4));
      };
      const rows = gsap.utils.toArray<HTMLElement>('.btp-row', root.current);
      if (reduce) {
        write(total);
        root.current?.classList.toggle('is-won', won);
        setSettled(true);
        return;
      }
      write(0);
      gsap.set(rows, { opacity: 0, x: -26 });
      gsap.set('.btp-reveal-val', { opacity: 0, y: 6 });
      const v = { n: 0 };
      let sum = 0;
      const tl = gsap.timeline({ delay: 0.35, defaults: { ease: 'power3.out' } });
      tl.to(rows, { opacity: 1, x: 0, duration: 0.42, stagger: 0.07 });
      seats.forEach((seat, i) => {
        sum += seat.value ?? 0;
        // The last seat decides it: hold for a beat first.
        const at = i === 4 ? '+=0.5' : '+=0.16';
        tl.add(() => {
          playEvalPickSound(i);
          hapticLight();
        }, at)
          .to(rows[i]!.querySelector('.btp-reveal-val'), { opacity: 1, y: 0, duration: 0.26 }, '<')
          .to(v, { n: sum, duration: i === 4 ? 0.9 : 0.42, ease: i === 4 ? 'power2.inOut' : 'power2.out', onUpdate: () => write(Math.round(v.n)) }, '<');
      });
      tl.add(() => {
        write(total);
        root.current?.classList.toggle('is-won', won);
        setSettled(true);
        if (!won) {
          playEvalShortSound();
          return;
        }
        hapticSlam();
        playResultsVictorySound();
        const at = fx.current?.point(totalRef.current);
        if (at) {
          fx.current?.burst({ at, count: 52, colors: WIN, speed: [260, 820], gravity: 340, life: [0.6, 1.2] });
          fx.current?.burst({ at, count: 26, sprite: 'flake', colors: WIN, size: [5, 9], speed: [160, 440], gravity: 240, drag: 1.7, life: [1.6, 2.8] });
        }
      }, '+=0.12');
    },
    { scope: root },
  );

  useGSAP(
    () => {
      if (!settled) return;
      if (won) {
        hapticSuccess();
        playH2HCountTick(1);
      }
      if (reduce) return;
      gsap.fromTo('.btp-out', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: 0.45, ease: 'power3.out', stagger: 0.08 });
    },
    { scope: root, dependencies: [settled] },
  );

  const beatenByOther = competition.status === 'won' && competition.winner && !won;
  const headline = won ? 'You beat the Pro' : attempt.status === 'late' ? 'The competition closed first' : total === target ? 'A tie' : 'Not enough';
  const line = won
    ? `First to pass ${competition.pro}’s ${formatCash(target)}.`
    : attempt.status === 'late'
      ? beatenByOther
        ? `${competition.winner!.name} beat it before you finished.`
        : 'Time ran out before you finished.'
      : total === target
        ? 'A tie doesn’t win. You need to go past the target.'
        : `${formatCash(target - total)} short of ${competition.pro}.`;
  const canRetry = !won && competition.status === 'live' && attemptsLeft > 0;

  return (
    <div ref={root} className="btp btp--result">
      <main className="btp-scroll">
        <section className="btp-score" aria-live="polite">
          <p>Your lineup</p>
          <strong ref={totalRef}>$0</strong>
          <span className="btp-bar" ref={barRef} aria-hidden>
            <i />
            <b />
          </span>
          <p className="btp-score__target">
            Target <b>{formatCash(target)}</b>
          </p>
        </section>

        <ul className="btp-rows">
          {seats.map((seat) => (
            <SeatRow key={seat.slot} seat={seat} valueRef="btp-reveal-val" />
          ))}
        </ul>

        {settled ? (
          <section className="btp-outcome">
            <h1 className="btp-out">{headline}</h1>
            <p className="btp-out">{line}</p>
            {won ? (
              <>
                <p className="btp-outcome__prize btp-out" ref={prizeRef}>
                  +{formatCash(competition.prize)}
                </p>
                <div className="btp-out">
                  <BankDeposit
                    amount={competition.prize}
                    confirmed
                    balanceBefore={bankBefore}
                    sourceRef={prizeRef}
                    play={settled}
                    reduceMotion={reduce}
                  />
                </div>
              </>
            ) : null}
          </section>
        ) : null}
      </main>

      <footer className={`btp-foot${settled ? '' : ' is-waiting'}`}>
        {canRetry ? (
          <>
            <p>
              {attemptsLeft} {attemptsLeft === 1 ? 'attempt' : 'attempts'} left
            </p>
            <button type="button" className="btp-cta" onClick={onAgain} disabled={busy || !settled} aria-busy={busy}>
              {busy ? <i className="pm-spin" /> : <span>Try Again</span>}
            </button>
            <button type="button" className="btp-quiet" onClick={onDone} disabled={!settled}>
              Not now
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btp-cta"
            disabled={!settled}
            onClick={() => {
              hapticTap();
              playUiConfirmSound();
              onDone();
            }}
          >
            <span>{won || attempt.status === 'late' ? 'See the Final Lineups' : 'Done'}</span>
          </button>
        )}
      </footer>
      <FxCanvas ref={fx} />
    </div>
  );
}
