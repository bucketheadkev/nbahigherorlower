'use client';

import { useState } from 'react';
import { useProgression } from '@/hooks/useProgression';
import { EXCLUSIVE_AVATARS, type ProfileIconId } from '@/lib/tradeup/progression/config';
import { setProfileIcon } from '@/lib/tradeup/progression/state';
import { playUiConfirmSound, playUiTapSound } from '@/lib/tradeup/gameAudio';
import { hapticLight, hapticTap } from '@/lib/tradeup/haptics';
import { ProfileEmblem } from '../progression/ProfileEmblem';

/** Classic plus the four exclusive avatars. Locked ones stay visible and say how to unlock them. */
export function AvatarPicker({ permanent }: { permanent: boolean }) {
  const view = useProgression();
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const choose = async (id: ProfileIconId, locked: boolean, unlock: string) => {
    if (busy) return;
    hapticTap();
    if (locked) {
      playUiTapSound();
      setNote(unlock);
      return;
    }
    if (id === view.icon) {
      setNote(null);
      return;
    }
    if (!permanent) {
      setNote('Sign in to keep an avatar.');
      return;
    }
    setBusy(true);
    const ok = await setProfileIcon(id);
    setBusy(false);
    if (ok) {
      playUiConfirmSound();
      hapticLight();
      setNote(null);
    } else setNote('Could not save that avatar. Try again.');
  };

  return (
    <section className="ap-avatars" aria-label="Profile avatars">
      <div className="ap__section-head">
        <h2 className="ap__section-title">Avatars</h2>
        <span className="ap__section-note">Tap to equip</span>
      </div>
      <div className="ap-avatars__grid">
        <button
          type="button"
          className={`ap-avatars__pick${view.icon === 'chrome' ? ' is-on' : ''}`}
          aria-pressed={view.icon === 'chrome'}
          aria-label="Classic avatar"
          onClick={() => void choose('chrome', false, '')}
        >
          <ProfileEmblem />
        </button>
        {EXCLUSIVE_AVATARS.map((avatar) => {
          const owned = view.unlockedIcons.includes(avatar.id);
          const on = view.icon === avatar.id;
          return (
            <button
              key={avatar.id}
              type="button"
              className={`ap-avatars__pick${on ? ' is-on' : ''}${owned ? '' : ' is-locked'}`}
              aria-pressed={on}
              aria-label={owned ? `${avatar.name} avatar` : `${avatar.name} avatar, locked. ${avatar.unlock}`}
              onClick={() => void choose(avatar.id, !owned, avatar.unlock)}
            >
              <ProfileEmblem icon={avatar.id} locked={!owned} />
              {owned ? null : (
                <span className="ap-avatars__lock" aria-hidden>
                  <svg viewBox="0 0 16 16" width="12" height="12">
                    <rect x="3" y="7" width="10" height="7" rx="1.6" fill="currentColor" />
                    <path d="M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7" fill="none" stroke="currentColor" strokeWidth="1.6" />
                  </svg>
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="ap-avatars__note" role="status">
        {note ?? ' '}
      </p>
    </section>
  );
}
