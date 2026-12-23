'use client';

import type { CSSProperties } from 'react';
import { GUIDE_TIERS, type GuideCopy } from '@/lib/i18n/guides';
import { hapticTap } from '@/lib/tradeup/haptics';
import { playSettingsTapSound } from '@/lib/tradeup/gameAudio';
import { requestOpenCommunityVote } from '@/lib/tradeup/openCommunityVote';
import { GuideLink } from './GameGuide';

const TOP = GUIDE_TIERS[0]!.max;

export function PlayerValuesPage({ copy }: { copy: GuideCopy['values'] }) {
  return (
    <>
      <p className="gg-lead gg-values__lead">{copy.lead}</p>
      <p className="gg-text">{copy.sub}</p>

      {/* Each row's lit segment is that tier's real range on a $0 to $225M line. */}
      <ul className="gg-tiers" aria-label={copy.chartLabel}>
        {GUIDE_TIERS.map(({ tier, min, max }) => (
          <li
            key={tier}
            className={`gg-tier gg-tier--${tier.toLowerCase()}`}
            style={{ '--from': min / TOP, '--span': (max - min) / TOP } as CSSProperties}
          >
            <strong>{tier}</strong>
            <span className="gg-tier__range">
              <span>${min}M</span>
              <i>–</i>
              <span>${max}M</span>
            </span>
          </li>
        ))}
      </ul>

      <p className="gg-lead gg-insight">
        {copy.insight[0]} <strong className="gg-money">$200M</strong> {copy.insight[1]}
      </p>

      <section className="gg-sec gg-vote">
        <header className="gg-sec__head">
          <h3>{copy.voteTitle}</h3>
        </header>
        <p className="gg-text">{copy.voteLine}</p>
        <GuideLink
          onClick={() => {
            hapticTap();
            playSettingsTapSound();
            requestOpenCommunityVote();
          }}
        >
          {copy.voteLink}
        </GuideLink>
      </section>
    </>
  );
}
