'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useLocale } from '@/hooks/useLocale';
import { fetchWallRecord, jerseyOf, openJerseyMaker, type WallMember, type WallRecord } from '@/lib/account/wallJerseys';
import { formatCash } from '@/lib/tradeup/bank';
import { playUiBackSound, playUiConfirmSound } from '@/lib/tradeup/gameAudio';
import { hapticLight } from '@/lib/tradeup/haptics';
import { JERSEY_ASPECT, JERSEY_CLOTH } from '@/lib/tradeup/jersey/render';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { wallDate, wallText } from './copy';
import { JerseyCanvas } from './JerseyCanvas';
import { trapTab } from './trapTab';

gsap.registerPlugin(useGSAP);

/** Compact enough for four across: $1.24B, $860M. */
function short(n: number): string {
  if (n >= 1e9) return `$${(Math.floor(n / 1e7) / 100).toFixed(2)}B`;
  if (n >= 1e6) return `$${Math.floor(n / 1e6)}M`;
  return formatCash(n);
}

interface JerseyDetailProps {
  member: WallMember;
  /** Where the jersey hangs, so it can come forward from there and go back. */
  from: DOMRect;
  canEdit: boolean;
  onClose: () => void;
}

export function JerseyDetail({ member, from, canEdit, onClose }: JerseyDetailProps) {
  const { locale } = useLocale();
  const t = (key: Parameters<typeof wallText>[1], vars?: Record<string, string>) => wallText(locale, key, vars);
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [record, setRecord] = useState<WallRecord | null | undefined>(undefined);
  const closing = useRef(false);
  const look = jerseyOf(member);

  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    // The cloth itself runs edge to edge; only its soft shadow spills past.
    const size = () => setWidth(Math.floor(Math.min(el.clientWidth / JERSEY_CLOTH.w, (el.clientHeight / JERSEY_CLOTH.h) * JERSEY_ASPECT)));
    size();
    window.addEventListener('resize', size);
    return () => window.removeEventListener('resize', size);
  }, []);

  useEffect(() => {
    let live = true;
    void fetchWallRecord(member.user).then((r) => live && setRecord(r));
    return () => {
      live = false;
    };
  }, [member.user]);

  const home = () => {
    const el = root.current?.querySelector<HTMLElement>('.wd-jersey');
    if (!el) return {};
    const r = el.getBoundingClientRect();
    return { x: from.x + from.width / 2 - (r.x + r.width / 2), y: from.y + from.height / 2 - (r.y + r.height / 2), scale: from.width / r.width };
  };

  const { contextSafe } = useGSAP(
    () => {
      if (!width || getPrefersReducedMotion()) return;
      gsap
        .timeline()
        .from('.wd-back', { autoAlpha: 0, duration: 0.3, ease: 'power1.out' }, 0)
        .from('.wd-jersey', { ...home(), duration: 0.52, ease: 'power3.out' }, 0)
        .from('.wd-light', { autoAlpha: 0, duration: 0.6, ease: 'power1.out' }, 0.16)
        .from('.wd-info > *', { autoAlpha: 0, y: 14, duration: 0.36, ease: 'power2.out', stagger: 0.05 }, 0.24);
    },
    { dependencies: [width > 0], scope: root },
  );

  const leave = contextSafe((then?: () => void) => {
    if (closing.current) return;
    closing.current = true;
    const done = () => {
      onClose();
      then?.();
    };
    if (getPrefersReducedMotion()) {
      done();
      return;
    }
    gsap.killTweensOf(root.current!.querySelectorAll('.wd-back, .wd-jersey, .wd-light, .wd-info > *'));
    gsap.set('.wd-jersey', { x: 0, y: 0, scale: 1 });
    gsap
      .timeline({ onComplete: done })
      .to('.wd-info, .wd-close', { autoAlpha: 0, duration: 0.14 }, 0)
      .to('.wd-back, .wd-light', { autoAlpha: 0, duration: 0.3, ease: 'power1.in' }, 0)
      .to('.wd-jersey', { ...home(), duration: 0.34, ease: 'power2.inOut' }, 0);
  });
  const leaveRef = useRef(leave);
  leaveRef.current = leave;

  const close = () => {
    hapticLight();
    playUiBackSound();
    leave();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>('.wd-close')?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
      else trapTab(e, root.current);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus({ preventScroll: true });
    };
  }, []);

  const stats = record
    ? [
        [t('games'), record.games.toLocaleString('en-US')],
        [t('wins'), record.wins.toLocaleString('en-US')],
        [t('rate'), record.games ? `${Math.round((record.wins / record.games) * 100)}%` : '0%'],
        [t('best'), short(record.best)],
      ]
    : [t('games'), t('wins'), t('rate'), t('best')].map((label) => [label, '']);

  return createPortal(
    <div ref={root} className="wd" role="dialog" aria-modal="true" aria-label={`${look.name} ${look.num}, ${member.user}`}>
      <div className="wd-back" onClick={close} />
      <div className="wd-light" aria-hidden />
      <button type="button" className="wall-x wd-close" aria-label={t('close')} onClick={close}>
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="m1.5 1.5 9 9M10.5 1.5l-9 9" />
        </svg>
      </button>
      <div className="wd-body">
        <div ref={stage} className="wd-stage">
          {width ? (
            <div className="wd-jersey" style={{ width, height: width / JERSEY_ASPECT }}>
              <JerseyCanvas name={look.name} num={look.num} team={look.team} width={width} size="lg" />
            </div>
          ) : null}
        </div>
        <div className="wd-info">
          <div className="wd-emblem">
            <b className="wd-medal">No. {member.n.toLocaleString('en-US')}</b>
            <div className="wd-plate">
              <h2>{member.user}</h2>
              <p>{t('inducted', { date: wallDate(member.at, locale) })}</p>
              {record === null ? null : (
                <dl aria-busy={record === undefined}>
                  {stats.map(([label, value]) => (
                    <div key={label}>
                      <dd>{value || <i />}</dd>
                      <dt>{label}</dt>
                    </div>
                  ))}
                </dl>
              )}
            </div>
          </div>
          {canEdit ? (
            <button
              type="button"
              className="wall-btn"
              onClick={() => {
                hapticLight();
                playUiConfirmSound();
                leaveRef.current(openJerseyMaker);
              }}
            >
              {t(member.look ? 'edit' : 'makeYours')}
            </button>
          ) : null}
        </div>
      </div>
    </div>,
    document.body,
  );
}
