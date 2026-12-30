'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { useLocale } from '@/hooks/useLocale';
import {
  cleanJerseyName,
  cleanJerseyNumber,
  JERSEY_NAME_MAX,
  JERSEY_NUMBERS,
  saveMyJersey,
  type JerseyRefusal,
  type WallMember,
} from '@/lib/account/wallJerseys';
import { playAccountSuccessSound, playUiBackSound, playUiConfirmSound, playWallTapSound } from '@/lib/tradeup/gameAudio';
import { hapticError, hapticLight, hapticMedium, hapticSelection, hapticSuccess } from '@/lib/tradeup/haptics';
import { JERSEY_ASPECT } from '@/lib/tradeup/jersey/render';
import { JERSEY_TEAMS } from '@/lib/tradeup/jersey/teams';
import { getPrefersReducedMotion } from '@/lib/tradeup/motionPreference';
import { wallText, type WallCopy } from './copy';
import { JerseyCanvas } from './JerseyCanvas';
import { trapTab } from './trapTab';

gsap.registerPlugin(useGSAP);

const WHY: Record<JerseyRefusal, WallCopy> = {
  blocked: 'blocked',
  name: 'badName',
  number: 'badNumber',
  account: 'account',
  offline: 'offline',
};

interface JerseyMakerProps {
  member: WallMember;
  onClose: () => void;
  /** Stored. The wall takes over from here. */
  onSaved: () => void;
}

/** One screen: the jersey, what goes on it, and the button that hangs it. */
export function JerseyMaker({ member, onClose, onSaved }: JerseyMakerProps) {
  const { locale } = useLocale();
  const t = (key: WallCopy, vars?: Record<string, string>) => wallText(locale, key, vars);
  const editing = Boolean(member.look);
  const [name, setName] = useState(() => member.look?.name ?? cleanJerseyName(member.user).trim());
  const [num, setNum] = useState(() => member.look?.num ?? (member.n > 0 && member.n < 100 ? String(member.n) : '1'));
  const [team, setTeam] = useState(() => member.look?.team ?? JERSEY_TEAMS[0]!.id);
  const [width, setWidth] = useState(0);
  const [saving, setSaving] = useState(false);
  const [why, setWhy] = useState<JerseyRefusal | null>(null);
  const lastNum = useRef(num);
  if (num) lastNum.current = num;

  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  // The preview takes whatever height is left, and the screen follows the keyboard so the jersey
  // stays in view while the name is typed.
  useLayoutEffect(() => {
    const el = root.current;
    const box = stage.current;
    if (!el || !box) return;
    const size = () => setWidth(Math.max(0, Math.floor(Math.min(box.clientWidth, box.clientHeight * JERSEY_ASPECT, 400))));
    const ro = new ResizeObserver(size);
    ro.observe(box);
    const vv = window.visualViewport;
    let tallest = window.innerHeight;
    const fit = () => {
      if (!vv) return;
      tallest = Math.max(tallest, window.innerHeight);
      const typing = document.activeElement instanceof HTMLInputElement && vv.height < tallest - 120;
      el.toggleAttribute('data-typing', typing);
      el.style.height = typing ? `${vv.height}px` : '';
      el.style.top = typing ? `${vv.offsetTop}px` : '';
    };
    vv?.addEventListener('resize', fit);
    vv?.addEventListener('scroll', fit);
    size();
    return () => {
      ro.disconnect();
      vv?.removeEventListener('resize', fit);
      vv?.removeEventListener('scroll', fit);
    };
  }, []);

  useLayoutEffect(() => {
    const on = rail.current?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (on && rail.current) rail.current.scrollLeft = on.offsetLeft - (rail.current.clientWidth - on.offsetWidth) / 2;
  }, []);

  const { contextSafe } = useGSAP(
    () => {
      if (getPrefersReducedMotion()) return;
      gsap
        .timeline()
        .from(root.current, { autoAlpha: 0, duration: 0.24, ease: 'power1.out' }, 0)
        .from('.jm-stage', { y: 26, scale: 0.94, duration: 0.55, ease: 'power3.out' }, 0.05)
        .from('.jm-panel', { y: 34, autoAlpha: 0, duration: 0.42, ease: 'power3.out' }, 0.12);
    },
    { scope: root },
  );
  const settle = contextSafe(() => {
    if (getPrefersReducedMotion()) return;
    gsap.fromTo('.jm-jersey', { scale: 0.965 }, { scale: 1, duration: 0.3, ease: 'back.out(2.4)', overwrite: true });
  });

  const close = () => {
    if (saving) return;
    hapticLight();
    playUiBackSound();
    onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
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

  const step = (by: number) => {
    void hapticSelection();
    playWallTapSound();
    const i = JERSEY_NUMBERS.indexOf(num || lastNum.current);
    setNum(JERSEY_NUMBERS[(i + by + JERSEY_NUMBERS.length) % JERSEY_NUMBERS.length]!);
    setWhy(null);
  };

  const pickTeam = (id: string) => {
    if (id === team) return;
    void hapticSelection();
    playWallTapSound();
    setTeam(id);
    settle();
  };

  const ready = /[^ .'-]/.test(name);
  const join = async () => {
    if (saving) return;
    (document.activeElement as HTMLElement | null)?.blur();
    hapticMedium();
    playUiConfirmSound();
    setSaving(true);
    setWhy(null);
    const refused = await saveMyJersey({ name: name.trim(), num: num || lastNum.current, team });
    if (refused) {
      hapticError();
      setSaving(false);
      setWhy(refused);
      return;
    }
    hapticSuccess();
    playAccountSuccessSound();
    onSaved();
  };

  const chosen = JERSEY_TEAMS.find((x) => x.id === team);
  const wrongName = why === 'blocked' || why === 'name';

  return createPortal(
    <div ref={root} className="jm" role="dialog" aria-modal="true" aria-label={t('makeTitle')} tabIndex={-1}>
      <div className="jm-bg" aria-hidden />
      <button type="button" className="wall-x jm-close" aria-label={t('close')} onClick={close}>
        <svg viewBox="0 0 12 12" aria-hidden>
          <path d="m1.5 1.5 9 9M10.5 1.5l-9 9" />
        </svg>
      </button>
      <h2 className="jm-title">{t(editing ? 'edit' : 'makeTitle')}</h2>

      <div ref={stage} className="jm-stage">
        {width > 0 ? (
          <div className="jm-jersey" style={{ width, height: width / JERSEY_ASPECT }}>
            <JerseyCanvas name={name.trim()} num={num || lastNum.current} team={team} width={width} size="lg" />
          </div>
        ) : null}
      </div>

      <form
        className="jm-panel"
        onSubmit={(e) => {
          e.preventDefault();
          nameInput.current?.blur();
        }}
      >
        <div className="jm-fields">
          <label className={`jm-name${wrongName ? ' is-wrong' : ''}`}>
            <span>
              {t('name')}
              <em>
                {name.length}/{JERSEY_NAME_MAX}
              </em>
            </span>
            <input
              ref={nameInput}
              type="text"
              value={name}
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              aria-invalid={wrongName}
              disabled={saving}
              onChange={(e) => {
                setName((e.nativeEvent as InputEvent).isComposing ? e.target.value.slice(0, JERSEY_NAME_MAX) : cleanJerseyName(e.target.value));
                setWhy(null);
              }}
              onCompositionEnd={(e) => setName(cleanJerseyName(e.currentTarget.value))}
              onBlur={() => setName((v) => cleanJerseyName(v).trim())}
            />
          </label>
          <div className="jm-num" role="group" aria-label={t('number')}>
            <span>{t('number')}</span>
            <div>
              <button type="button" aria-label={t('lower')} disabled={saving} onClick={() => step(-1)}>
                <svg viewBox="0 0 14 14" aria-hidden>
                  <path d="M2 7h10" />
                </svg>
              </button>
              <input
                type="text"
                inputMode="numeric"
                enterKeyHint="done"
                autoComplete="off"
                aria-label={t('number')}
                value={num}
                disabled={saving}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  setNum(cleanJerseyNumber(e.target.value));
                  setWhy(null);
                }}
                onBlur={() => setNum((v) => v || lastNum.current)}
              />
              <button type="button" aria-label={t('higher')} disabled={saving} onClick={() => step(1)}>
                <svg viewBox="0 0 14 14" aria-hidden>
                  <path d="M2 7h10M7 2v10" />
                </svg>
              </button>
            </div>
          </div>
        </div>

        <div className="jm-team">
          <span id="jm-team">
            {t('team')} <b>{chosen?.name}</b>
          </span>
          <div ref={rail} className="jm-rail" role="radiogroup" aria-labelledby="jm-team">
            {JERSEY_TEAMS.map((x) => (
              <button key={x.id} type="button" role="radio" aria-checked={x.id === team} aria-label={x.name} data-team={x.id} disabled={saving} onClick={() => pickTeam(x.id)}>
                <JerseyCanvas name="" num="" team={x.id} width={52} size="sm" />
                <span>{x.id}</span>
              </button>
            ))}
          </div>
        </div>

        {why ? (
          <p className="jm-why" role="alert">
            {t(WHY[why])}
          </p>
        ) : null}
        <button type="button" className="wall-btn jm-join" disabled={saving || !ready} onClick={() => void join()}>
          {t(saving ? 'saving' : editing ? 'save' : 'join')}
        </button>
      </form>
    </div>,
    document.body,
  );
}
