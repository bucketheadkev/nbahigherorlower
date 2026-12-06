'use client';

import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { useLocale } from '@/hooks/useLocale';
import {
  getGuideContent,
  GUIDE_NAV,
  type GuideExample,
  type GuideIcon,
  type GuideId,
  type GuideSection,
} from '@/lib/i18n/guides';
import { formatCash } from '@/lib/tradeup/bank';
import { BILLION_GOAL, TIER_DOLLAR_BANDS } from '@/lib/tradeup/billionDollar';
import { hapticTap } from '@/lib/tradeup/haptics';
import { teamRowStyle } from '@/lib/tradeup/teamColors';
import { TEAMS } from '@/lib/tradeup/teams';
import type { PlayerTier } from '@/lib/tradeup/tiers';
import type { Position } from '@/lib/tradeup/types';
import { FINAL_TOTAL, LEBRON, LEBRON_LAL, seatedValue, type IntroPlayer } from './onboarding/introData';

interface SettingsGuidePageProps {
  guideId: GuideId;
  onBack: () => void;
}

const TIER_ORDER: PlayerTier[] = ['F', 'D', 'C', 'B', 'A', 'S', 'GOAT'];

/** Flat enamel scenes — solid shapes, no glow soup. */
const ICON_ART: Record<GuideIcon, ReactNode> = {
  spin: (
    <>
      <rect x="4" y="7" width="6.5" height="10" rx="1.2" fill="currentColor" opacity="0.35" />
      <rect x="13.5" y="7" width="6.5" height="10" rx="1.2" fill="currentColor" opacity="0.35" />
      <rect x="5" y="9" width="4.5" height="2.2" rx="0.5" fill="#ff8b4a" />
      <rect x="14.5" y="13" width="4.5" height="2.2" rx="0.5" fill="#4da3ff" />
      <path d="M8 4.5h8l1.2 2.2H6.8Z" fill="#ff8b4a" />
    </>
  ),
  pick: (
    <>
      <circle cx="12" cy="8" r="3.4" fill="#ff8b4a" />
      <path d="M6 19.5c1.2-3.6 3.4-5.2 6-5.2s4.8 1.6 6 5.2" fill="currentColor" opacity="0.4" />
      <path d="M6 19.5c1.2-3.6 3.4-5.2 6-5.2s4.8 1.6 6 5.2Z" fill="none" stroke="#4da3ff" strokeWidth="1.4" />
    </>
  ),
  place: (
    <>
      <path
        d="M8.2 4.2h7.6l.9 2.4 2.3 1.2-.8 3.1-1.5-.3V19.5H7.3v-8.9l-1.5.3-.8-3.1 2.3-1.2.9-2.4Z"
        fill="#4da3ff"
      />
      <circle cx="12" cy="11.2" r="1.5" fill="#03102c" />
      <path d="M9.6 15.2h4.8" stroke="#03102c" strokeWidth="1.5" strokeLinecap="round" />
    </>
  ),
  move: (
    <>
      <path d="M5 9h11l-2.4-2.4" fill="none" stroke="#4da3ff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 15H8l2.4 2.4" fill="none" stroke="#ff8b4a" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  value: (
    <>
      <circle cx="12" cy="12" r="7.2" fill="#0a2a6e" />
      <circle cx="12" cy="12" r="7.2" fill="none" stroke="#4da3ff" strokeWidth="1.4" />
      <path
        d="M14.2 9.4c-.4-.7-1.2-1.1-2.2-1.1-1.3 0-2.2.7-2.2 1.7s.9 1.5 2.2 1.8c1.3.3 2.2.8 2.2 1.8s-.9 1.7-2.2 1.7c-1 0-1.8-.4-2.2-1.1"
        fill="none"
        stroke="#ff8b4a"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path d="M12 7.2v9.6" stroke="#ff8b4a" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
  rollover: (
    <>
      <path d="M4.5 16.5 10 11l3.2 3.2L19.5 8" fill="none" stroke="#29e490" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M14.8 8H19.5v4.6" fill="none" stroke="#29e490" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  bonus: (
    <>
      <path d="M12.6 3.5 6 13h4.4L9.6 20.5 18 11h-4.4L12.6 3.5Z" fill="#ff8b4a" />
    </>
  ),
  achievement: (
    <>
      <circle cx="12" cy="9.2" r="4.6" fill="#ff8b4a" />
      <path d="M9.2 13.2 8 19.5 12 17.2l4 2.3-1.2-6.3" fill="#4da3ff" />
    </>
  ),
  franchise: (
    <>
      <path d="M4 19.5h16M5.5 19.5V11.2c0-1.7 2.9-3 6.5-3s6.5 1.3 6.5 3v8.3" fill="none" stroke="#4da3ff" strokeWidth="1.6" />
      <path d="M10 19.5v-3.6h4v3.6" fill="#ff8b4a" />
    </>
  ),
  leaderboard: (
    <>
      <rect x="4.5" y="12.5" width="4.2" height="7" rx="0.7" fill="#4da3ff" opacity="0.55" />
      <rect x="9.9" y="6.5" width="4.2" height="13" rx="0.7" fill="#ff8b4a" />
      <rect x="15.3" y="10" width="4.2" height="9.5" rx="0.7" fill="#4da3ff" opacity="0.8" />
    </>
  ),
  wall: (
    <>
      <path d="M8 4.2h8v4.2a4 4 0 0 1-8 0V4.2Z" fill="#ff8b4a" />
      <path d="M8 5.6H5.2v1a2.6 2.6 0 0 0 2.8 2.6M16 5.6h2.8v1a2.6 2.6 0 0 1-2.8 2.6" fill="#4da3ff" />
      <path d="M12 13.2v3M9 19.5h6M10 16.2h4" stroke="#4da3ff" strokeWidth="1.5" strokeLinecap="round" />
    </>
  ),
};

function GuideArt({ icon }: { icon: GuideIcon }) {
  return (
    <svg className="sgx-art" viewBox="0 0 24 24" width="28" height="28" aria-hidden>
      {ICON_ART[icon]}
    </svg>
  );
}

function PlayerCard({ player, slot }: { player: IntroPlayer; slot: Position }) {
  const team = TEAMS.find((entry) => entry.id === player.teamId);
  return (
    <li className="run-ledger__player-row sgx-card" style={teamRowStyle(player.teamId) as CSSProperties}>
      <span className="run-ledger__pos">{slot}</span>
      <span className="run-ledger__meta">
        <strong>{player.name}</strong>
        <em>
          {team?.name ?? player.teamId} · {player.era}
        </em>
      </span>
      <span className="sgx-card__right">
        <span className="run-ledger__val">{formatCash(seatedValue(player, slot))}</span>
      </span>
    </li>
  );
}

function Example({ example, locale }: { example: GuideExample; locale: string }) {
  const nav = GUIDE_NAV[locale as keyof typeof GUIDE_NAV] ?? GUIDE_NAV.en;
  if (example === 'versions') {
    return (
      <ul className="sgx-cards">
        <PlayerCard player={LEBRON} slot={LEBRON.primaryPosition} />
        <PlayerCard player={LEBRON_LAL} slot={LEBRON_LAL.primaryPosition} />
      </ul>
    );
  }
  return (
    <dl className="sgx-ledger">
      <div className="sgx-ledger__row">
        <dt>{nav.teamValue}</dt>
        <dd>{formatCash(FINAL_TOTAL)}</dd>
      </div>
      <div className="sgx-ledger__row">
        <dt>{nav.goal}</dt>
        <dd>{formatCash(BILLION_GOAL)}</dd>
      </div>
      <div className="sgx-ledger__row sgx-ledger__row--bank">
        <dt>{nav.toBank}</dt>
        <dd>+{formatCash(Math.max(0, FINAL_TOTAL - BILLION_GOAL))}</dd>
      </div>
    </dl>
  );
}

function Section({ section, locale }: { section: GuideSection; locale: string }) {
  switch (section.kind) {
    case 'steps':
      return (
        <section className="sgx-block" aria-label={section.label}>
          <p className="sgx-label">{section.label}</p>
          <ol className="sgx-steps">
            {section.items.map((item, i) => (
              <li key={item.title} className="sgx-step">
                <span className="sgx-step__icon" data-n={i + 1}>
                  <GuideArt icon={item.icon} />
                </span>
                <span className="sgx-row__copy">
                  <strong>{item.title}</strong>
                  <span>{item.line}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>
      );
    case 'list':
      return (
        <section className="sgx-block" aria-label={section.label}>
          <p className="sgx-label">{section.label}</p>
          <ul className="sgx-panel">
            {section.items.map((item) => (
              <li key={item.title} className={`sgx-row sgx-row--${item.icon}`}>
                <span className="sgx-row__icon">
                  <GuideArt icon={item.icon} />
                </span>
                <span className="sgx-row__copy">
                  <strong>{item.title}</strong>
                  <span>{item.line}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      );
    case 'example':
      return (
        <section className="sgx-block" aria-label={section.label}>
          <p className="sgx-label">{section.label}</p>
          <div className="sgx-panel sgx-panel--example">
            <p className="sgx-example__title">{section.title}</p>
            {section.line ? <p className="sgx-example__line">{section.line}</p> : null}
            <Example example={section.example} locale={locale} />
          </div>
        </section>
      );
    case 'modes':
      return (
        <section className="sgx-block" aria-label={section.label}>
          <p className="sgx-label">{section.label}</p>
          <div className="sgx-modes">
            {section.items.map((mode) => (
              <article key={mode.title} className="sgx-mode">
                <span className="sgx-mode__mark" aria-hidden>
                  {mode.mark}
                </span>
                <strong>{mode.title}</strong>
                <span>{mode.line}</span>
              </article>
            ))}
          </div>
        </section>
      );
    case 'tiers':
      return (
        <section className="sgx-block" aria-label={section.label}>
          <div className="sgx-label-row">
            <p className="sgx-label">{section.label}</p>
            <span className="sgx-note">{section.note}</span>
          </div>
          <ul className="sgx-tiers">
            {TIER_ORDER.map((tier) => {
              const band = TIER_DOLLAR_BANDS[tier];
              const blurb = section.blurbs[tier];
              return (
                <li key={tier} className={`sgx-tier sgx-tier--${tier.toLowerCase()}`}>
                  <span className="sgx-tier__badge">{tier}</span>
                  <span className="sgx-tier__copy">
                    {blurb ? <span className="sgx-tier__blurb">{blurb}</span> : null}
                    <strong className="sgx-tier__range">
                      {formatCash(band.minDollars)} – {formatCash(band.maxDollars)}
                    </strong>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      );
  }
}

/** Full-screen settings guide — How to Play / How Values Work. */
export function SettingsGuidePage({ guideId, onBack }: SettingsGuidePageProps) {
  const { locale } = useLocale();
  const nav = GUIDE_NAV[locale] ?? GUIDE_NAV.en;
  const content = getGuideContent(locale, guideId);
  const isValues = guideId === 'how-values-work';

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  return (
    <div
      className={`settings-guide sgx${isValues ? ' settings-guide--values' : ' settings-guide--play'}`}
      role="dialog"
      aria-modal="true"
      aria-label={content.title}
    >
      <header className="settings-guide__header sgx-head">
        <button
          type="button"
          className="settings-ctrl sgx-back"
          aria-label={nav.back}
          onClick={(e) => {
            e.stopPropagation();
            hapticTap();
            onBack();
          }}
        >
          <svg viewBox="0 0 10 16" width="9" height="14" fill="none" aria-hidden>
            <path d="M8 2 2 8l6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>{nav.back}</span>
        </button>
        <p className="sgx-head__kicker">{content.kicker}</p>
        <h1 className="sgx-head__title">{content.title}</h1>
        <p className="sgx-head__tagline">{content.tagline}</p>
      </header>

      <div className="settings-guide__scroll sgx-scroll">
        {content.sections.map((section) => (
          <Section key={section.label} section={section} locale={locale} />
        ))}
        <div className="settings-guide__scroll-pad" aria-hidden />
      </div>
    </div>
  );
}
