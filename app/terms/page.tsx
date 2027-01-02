import type { Metadata } from 'next';
import { LegalPageShell } from '@/components/legal/LegalPageShell';
import { TERMS_OF_USE, type LegalSection } from '@/lib/legal/privacyPolicyContent';
import '../legal-pages.css';

export const metadata: Metadata = {
  title: 'Terms of Use — 1B Run',
  description: 'Terms of Use for 1B Run by KovA Studios.',
};

export default function TermsPage() {
  return (
    <LegalPageShell kicker="KovA Studios" title={TERMS_OF_USE.title}>
      <p className="legal-page__meta">{TERMS_OF_USE.effectiveDate}</p>
      <p className="legal-page__intro">{TERMS_OF_USE.intro}</p>
      {TERMS_OF_USE.sections.map((section: LegalSection) => (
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
        </section>
      ))}
    </LegalPageShell>
  );
}
