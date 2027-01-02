'use client';

import { useEffect } from 'react';
import {
  COMMUNITY_GUIDELINES,
  PRIVACY_POLICY,
  SUPPORT_CONTENT,
  TERMS_OF_USE,
  type LegalSection,
} from '@/lib/legal/privacyPolicyContent';
import { hapticTap } from '@/lib/tradeup/haptics';
import '@/app/legal-pages.css';

export type LegalPageId = 'privacy' | 'terms' | 'community' | 'support';

interface SettingsLegalPageProps {
  pageId: LegalPageId;
  onBack: () => void;
  /** Raise the overlay above full-screen purchase sheets such as No Ads. */
  stacked?: boolean;
}

type SectionDoc = {
  title: string;
  effectiveDate: string;
  intro: string;
  sections: Array<LegalSection & { trailing?: string }>;
};

const DOCS: Record<Exclude<LegalPageId, 'support'>, SectionDoc> = {
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_USE,
  community: COMMUNITY_GUIDELINES,
};

function LegalSections({ doc }: { doc: SectionDoc }) {
  return (
    <>
      <p className="legal-page__meta">{doc.effectiveDate}</p>
      <p className="legal-page__intro">{doc.intro}</p>
      {doc.sections.map((section) => (
        <section key={section.heading} className="legal-page__section">
          <h2 className="legal-page__heading">{section.heading}</h2>
          {section.paragraphs.map((paragraph) => (
            <p key={paragraph.slice(0, 48)} className="legal-page__body">
              {paragraph}
            </p>
          ))}
          {section.bullets ? (
            <ul className="legal-page__list">
              {section.bullets.map((item) => (
                <li key={item.slice(0, 48)}>{item}</li>
              ))}
            </ul>
          ) : null}
          {section.trailing ? <p className="legal-page__body">{section.trailing}</p> : null}
        </section>
      ))}
    </>
  );
}

/** In-settings Privacy / Terms / Community / Support overlay. */
export function SettingsLegalPage({ pageId, onBack, stacked = false }: SettingsLegalPageProps) {
  const title =
    pageId === 'support'
      ? SUPPORT_CONTENT.title
      : DOCS[pageId].title;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  return (
    <div
      className={`legal-page legal-page--overlay${stacked ? ' is-stacked' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <header className="legal-page__header">
        <div className="legal-page__column">
          <button
            type="button"
            className="legal-page__back"
            onClick={(event) => {
              event.stopPropagation();
              hapticTap();
              onBack();
            }}
          >
            ← Back
          </button>
          <div className="legal-page__titles">
            <p className="legal-page__kicker">KovA Studios</p>
            <h1 className="legal-page__title">{title}</h1>
          </div>
        </div>
      </header>

      <main className="legal-page__scroll">
        <div className="legal-page__column">
          {pageId === 'support' ? (
            <>
              <p className="legal-page__intro">{SUPPORT_CONTENT.paragraphs[0]}</p>
              <p className="legal-page__contact">
                <a href="mailto:onebillionrun@gmail.com">{SUPPORT_CONTENT.paragraphs[1]}</a>
              </p>
              <p className="legal-page__body">{SUPPORT_CONTENT.paragraphs[2]}</p>
              <p className="legal-page__body">
                To report a username, Wall of Fame jersey, or other public content, email the same
                address with the name as it appears in the game.
              </p>
            </>
          ) : (
            <LegalSections doc={DOCS[pageId]} />
          )}
        </div>
      </main>
      <div className="legal-page__scroll-pad" aria-hidden />
    </div>
  );
}
