'use client';

import { useEffect, useRef } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { useBankBalance } from '@/hooks/useBankBalance';
import { useLocale } from '@/hooks/useLocale';
import { formatCash } from '@/lib/tradeup/bank';
import { rolloverFor } from '@/lib/tradeup/rollover';
import { TickerNumber } from '../onboarding/ticker';
import { RolloverPanel } from './RolloverPanel';

export interface RunEarningsData {
  /** Stable per run; also the server client_run_id. */
  runRef: string;
  runValue: number;
  /** @deprecated Achievements retired — always empty. */
  achievementIds: string[];
  submit: 'pending' | 'ok' | 'skipped' | 'failed';
  /** Server-priced team value once the submit lands. */
  verifiedValue?: number | null;
  /** Guest runs are paid on this device right away. */
  local: boolean;
  /** Set when this run is a Cash Cups entry. */
  circuit?: { name: string } | null;
}

type Copy = { en: string; es: string };

const COPY = {
  title: { en: 'RUN EARNINGS', es: 'GANANCIAS DE LA PARTIDA' },
  change: { en: 'Bank change', es: 'Cambio en el Banco' },
  balance: { en: 'Bank', es: 'Banco' },
  depositing: { en: 'Depositing to your Bank…', es: 'Depositando en tu Banco…' },
  deposited: { en: 'Deposited to your Bank', es: 'Depositado en tu Banco' },
  notDeposited: {
    en: 'This run couldn’t be verified, so nothing was deposited.',
    es: 'No se pudo verificar la partida, así que no se depositó nada.',
  },
  circuit: { en: 'Cash Cups · {name}', es: 'Copas de efectivo · {name}' },
  circuitPending: { en: 'Submitting your official entry…', es: 'Enviando tu entrada oficial…' },
  circuitOk: { en: 'Official entry recorded · standings update live', es: 'Entrada oficial registrada · la tabla se actualiza en vivo' },
  circuitFailed: {
    en: "Couldn't submit — your entry run is still open in Cash Cups",
    es: 'No se pudo enviar: tu partida de entrada sigue abierta en Copas de efectivo',
  },
} satisfies Record<string, Copy>;

function pick(copy: Copy, locale: string): string {
  return locale === 'es' ? copy.es : copy.en;
}

function signed(amount: number): string {
  if (amount === 0) return formatCash(0);
  return `${amount > 0 ? '+' : '−'}${formatCash(Math.abs(amount))}`;
}

export function RunEarnings({ data, reduceMotion }: { data: RunEarningsData; reduceMotion: boolean }) {
  const { locale } = useLocale();
  const { state: account } = useAccountAuth();
  const balance = useBankBalance(account.status);
  const rollover = rolloverFor(data.verifiedValue ?? data.runValue);
  const rolloverCounts = data.local || data.submit === 'ok';
  const change = rolloverCounts ? rollover : 0;
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      ref.current?.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    }, 350);
    return () => window.clearTimeout(id);
  }, [reduceMotion]);

  if (rollover <= 0 && !data.circuit) return null;

  const rolloverStatus = data.local
    ? pick(COPY.deposited, locale)
    : data.submit === 'pending'
      ? pick(COPY.depositing, locale)
      : data.submit === 'ok'
        ? pick(COPY.deposited, locale)
        : pick(COPY.notDeposited, locale);

  return (
    <section ref={ref} className="run-earn" aria-label={pick(COPY.title, locale)}>
      <p className="run-earn__title">{pick(COPY.title, locale)}</p>

      {rollover > 0 ? <RolloverPanel amount={rollover} status={rolloverStatus} reduceMotion={reduceMotion} /> : null}

      {data.circuit ? (
        <ul className="run-earn__rows">
          <li className={`run-earn__row run-earn__row--circuit${data.submit === 'pending' ? ' is-pending' : ''}`}>
            <div>
              <span className="run-earn__label">
                {pick(COPY.circuit, locale).replace('{name}', data.circuit.name)}
              </span>
              <span className="run-earn__detail">
                {pick(
                  data.submit === 'ok'
                    ? COPY.circuitOk
                    : data.submit === 'pending'
                      ? COPY.circuitPending
                      : COPY.circuitFailed,
                  locale,
                )}
              </span>
            </div>
            <strong className="run-earn__value">{formatCash(data.runValue)}</strong>
          </li>
        </ul>
      ) : null}

      <div className="run-earn__foot">
        <div>
          <span>{pick(COPY.change, locale)}</span>
          <strong className="is-up">{signed(change)}</strong>
        </div>
        {balance !== null ? (
          <div className="run-earn__balance">
            <span>{pick(COPY.balance, locale)}</span>
            <TickerNumber className="run-earn__balance-value" value={balance} duration={reduceMotion ? 0 : 900} />
          </div>
        ) : null}
      </div>
    </section>
  );
}
