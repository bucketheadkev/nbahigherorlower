'use client';

import type { MouseEventHandler, PointerEventHandler } from 'react';
import type { ProfileIconId } from '@/lib/tradeup/progression/config';
import { ProfileEmblem } from '../progression/ProfileEmblem';

interface HomeProfileMarkProps {
  label: string;
  /** Equipped avatar. Classic, or missing, shows the shared silhouette. */
  icon?: ProfileIconId | null;
  /** Rewards waiting to be claimed. */
  badge?: number;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
}

/** Circular player mark — original generic human silhouette (not a basketball). */
export function HomeProfileMark({ label, icon, badge = 0, onClick, onPointerDown }: HomeProfileMarkProps) {
  const body = (
    <>
      <ProfileEmblem className="home-profile__svg" icon={icon} />
      {badge > 0 ? (
        <span className="home-profile__badge" aria-hidden>
          {badge > 9 ? '9+' : badge}
        </span>
      ) : null}
    </>
  );

  if (!onClick) {
    return (
      <span className="home-profile" aria-label={label || undefined}>
        {body}
      </span>
    );
  }

  return (
    <button
      type="button"
      className="home-profile home-profile--btn ui-tap"
      aria-label={badge > 0 ? `${label} · ${badge} rewards ready` : label}
      onPointerDown={onPointerDown}
      onClick={onClick}
    >
      {body}
    </button>
  );
}
