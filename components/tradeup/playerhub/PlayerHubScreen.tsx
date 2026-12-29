'use client';

import { memo } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { requestOpenPro } from '@/lib/pro/open';
import { usePro } from '@/lib/pro/store';
import { COMMUNITY_VOTING_ENABLED } from '@/lib/tradeup/communityVoting/config';
import { playMenuOpenSound } from '@/lib/tradeup/gameAudio';
import { hapticTap } from '@/lib/tradeup/haptics';
import { CommunityVotingScreen } from '../communityVoting/CommunityVotingScreen';
import { HubSegments } from '../HubSegments';
import { PRO_ART } from '../pro/art';
import { RequestDesk } from './RequestDesk';

export type PlayerHubSection = 'vote' | 'request';

const SECTIONS = [
  { id: 'vote', text: 'Vote' },
  { id: 'request', text: 'Request' },
] as const;

/** Where players shape the player pool: vote on values, and ask for who's missing. */
export const PlayerHubScreen = memo(function PlayerHubScreen({
  active,
  section,
  onSection,
}: {
  active: boolean;
  section: PlayerHubSection;
  onSection: (next: PlayerHubSection) => void;
}) {
  const { state: account } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const member = usePro(accountId).state?.active === true;

  return (
    <div className="ph" data-section={section}>
      <div className="ph-bg" aria-hidden />
      <header className="ph-head">
        <h1>Player Hub</h1>
        <HubSegments<PlayerHubSection> label="Player Hub" value={section} options={SECTIONS} onChange={onSection} />
      </header>

      {section === 'vote' ? (
        COMMUNITY_VOTING_ENABLED ? (
          <>
            <VotePower member={member} />
            <CommunityVotingScreen />
          </>
        ) : (
          <p className="ph-empty">Community Vote is paused right now.</p>
        )
      ) : (
        <RequestDesk active={active} accountId={accountId} member={member} />
      )}
    </div>
  );
});

function VotePower({ member }: { member: boolean }) {
  const inner = (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={PRO_ART.emblemSmall} alt="Pro" width={200} height={156} draggable={false} />
      <span>
        {member ? (
          <>
            Each of your votes counts <b>10×</b>
          </>
        ) : (
          <>
            Members vote with <b>10×</b> power
          </>
        )}
      </span>
    </>
  );
  if (member) return <p className="ph-power is-on">{inner}</p>;
  return (
    <button
      type="button"
      className="ph-power"
      onClick={() => {
        hapticTap();
        playMenuOpenSound();
        requestOpenPro();
      }}
    >
      {inner}
      <svg className="pm-chev" viewBox="0 0 8 12" aria-hidden>
        <path d="M2 1.75 6.25 6 2 10.25" />
      </svg>
    </button>
  );
}
