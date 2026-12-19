'use client';

import type { MouseEventHandler, PointerEventHandler } from 'react';
import { DEFAULT_PROFILE_ICON, type ProfileIconId } from '@/lib/tradeup/progression/config';
import { ProfileEmblem } from '../progression/ProfileEmblem';

interface HomeProfileMarkProps {
  label: string;
  /** Equipped profile icon; Chrome Basketball when unknown. */
  icon?: ProfileIconId | null;
  /** Rewards waiting to be claimed. */
  badge?: number;
  onClick?: MouseEventHandler<HTMLButtonElement>;
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
}

/** Circular player mark — shared Chrome Basketball default (no unlockable variants). */
export function HomeProfileMark({ label, icon: _icon, badge = 0, onClick, onPointerDown }: HomeProfileMarkProps) {
  const body = (
    <>
      <ProfileEmblem icon={DEFAULT_PROFILE_ICON} className="home-profile__svg" />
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
