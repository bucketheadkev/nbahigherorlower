'use client';

import { memo } from 'react';
import { useAccountAuth } from '@/hooks/useAccountAuth';
import { requestOpenPro } from '@/lib/pro/open';
import { usePro } from '@/lib/pro/store';
import { COMMUNITY_VOTING_ENABLED } from '@/lib/tradeup/communityVoting/config';
import { playProOpenSound, playUiBackSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { CommunityVotingScreen } from '../communityVoting/CommunityVotingScreen';
import { HubSegments } from '../HubSegments';
import { ProWord } from '../pro/ProWord';
import { RequestDesk } from './RequestDesk';
import { ValueDesk } from './ValueDesk';

export type PlayerHubSection = 'vote' | 'request' | 'values';

const SECTIONS = [
  { id: 'vote', text: 'Vote' },
  { id: 'request', text: 'Request' },
  { id: 'values', text: 'Values' },
] as const;

/** Where players shape the player pool: vote on values, and ask for who's missing. */
export const PlayerHubScreen = memo(function PlayerHubScreen({
  active,
  section,
  onSection,
  onBack,
}: {
  active: boolean;
  section: PlayerHubSection;
  onSection: (next: PlayerHubSection) => void;
  onBack: () => void;
}) {
  const { state: account } = useAccountAuth();
  const accountId = account.status === 'permanent' ? account.profile.user_id : null;
  const pro = usePro(accountId);
  const member = pro.state?.active === true;
  const checking = accountId != null && pro.state == null && pro.error == null;

  return (
    <div className="ph" data-section={section}>
      <div className="ph-bg" aria-hidden />
      <header className="ph-head">
        <button
          type="button"
          className="myruns-head__back ph-back"
          aria-label="Back to Home"
          onClick={() => {
            playUiBackSound();
            hapticLight();
            onBack();
          }}
        >
          <svg viewBox="0 0 24 24" aria-hidden>
            <path d="m14.5 5.500-6.500 6.500 6.500 6.500" />
          </svg>
        </button>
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
      ) : section === 'values' ? (
        <ValueDesk member={member} checking={checking} />
      ) : (
        <RequestDesk active={active} accountId={accountId} member={member} />
      )}
    </div>
  );
});

function VotePower({ member }: { member: boolean }) {
  const inner = (
    <>
      <ProWord id="pro-hub-vote-" className="ph-power__pro" />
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
        playProOpenSound();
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
