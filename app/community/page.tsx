import type { Metadata } from 'next';
import { LegalPageShell } from '@/components/legal/LegalPageShell';
import { COMMUNITY_GUIDELINES, type LegalSection } from '@/lib/legal/privacyPolicyContent';
import '../legal-pages.css';

export const metadata: Metadata = {
  title: 'Community Guidelines — 1B Run',
  description: 'Community Guidelines for 1B Run by KovA Studios.',
};

export default function CommunityPage() {
  return (
    <LegalPageShell kicker="KovA Studios" title={COMMUNITY_GUIDELINES.title}>
      <p className="legal-page__meta">{COMMUNITY_GUIDELINES.effectiveDate}</p>
      <p className="legal-page__intro">{COMMUNITY_GUIDELINES.intro}</p>
      {COMMUNITY_GUIDELINES.sections.map((section: LegalSection) => (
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
