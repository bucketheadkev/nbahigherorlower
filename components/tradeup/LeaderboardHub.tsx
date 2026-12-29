'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { useLocale } from '@/hooks/useLocale';
import { HubSegments } from './HubSegments';
import { LeaderboardScreen } from './LeaderboardScreen';
import { WallOfFamePage } from './WallOfFameScreen';

export type BoardSection = 'board' | 'wall';

/** The Leaderboard tab: the rankings, and the Wall of Fame beside them. */
export const LeaderboardHub = memo(function LeaderboardHub({
  active,
  section,
  onSection,
}: {
  active: boolean;
  section: BoardSection;
  onSection: (next: BoardSection) => void;
}) {
  const { t } = useLocale();
  /** The wall loads on first visit, then keeps its page and scroll. */
  const [wallSeen, setWallSeen] = useState(section === 'wall');
  useEffect(() => {
    if (section === 'wall') setWallSeen(true);
  }, [section]);

  const tabs = useMemo(
    () => (
      <HubSegments<BoardSection>
        label={t('nav.leaderboard')}
        value={section}
        options={[
          { id: 'board', text: t('nav.leaderboard') },
          { id: 'wall', text: t('nav.wall') },
        ]}
        onChange={onSection}
      />
    ),
    [onSection, section, t],
  );

  return (
    <>
      <div hidden={section !== 'board'}>
        <LeaderboardScreen tabs={tabs} />
      </div>
      {wallSeen || section === 'wall' ? (
        <div hidden={section !== 'wall'}>
          <WallOfFamePage active={active && section === 'wall'} tabs={tabs} />
        </div>
      ) : null}
    </>
  );
});
