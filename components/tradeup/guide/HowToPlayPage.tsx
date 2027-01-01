'use client';

import { useEffect, useState } from 'react';
import type { GuideCopy } from '@/lib/i18n/guides';
import { getTeamColors } from '@/lib/tradeup/teamColors';
import { ArenaJersey } from '../draft/ArenaJersey';
import { WallOfFameGlyph } from '../WallOfFameGlyph';
import { GuideLink } from './GameGuide';
import { guideReducedMotion } from './reducedMotion';

/** Seats in the order they fill, each in a real franchise's colours. Placement is in game-guide.css. */
const SEATS = [
  { pos: 'PG', team: 'LAL' },
  { pos: 'SG', team: 'CHI' },
  { pos: 'SF', team: 'BOS' },
  { pos: 'PF', team: 'NYK' },
  { pos: 'C', team: 'CLE' },
].map((seat) => ({ ...seat, colors: getTeamColors(seat.team) }));

const FIRST_PICK_MS = 380;
const PICK_MS = 170;

interface HowToPlayPageProps {
  copy: GuideCopy['play'];
  active: boolean;
  onOpenBank: () => void;
}

export function HowToPlayPage({ copy, active, onOpenBank }: HowToPlayPageProps) {
  const [still] = useState(() => guideReducedMotion());
  const [filled, setFilled] = useState(still ? SEATS.length : 0);

  /* The five silver shirts take their colours one at a time, as they do in a draft. Plays once. */
  useEffect(() => {
    if (!active || filled >= SEATS.length) return;
    const id = window.setTimeout(() => setFilled((n) => n + 1), filled === 0 ? FIRST_PICK_MS : PICK_MS);
    return () => window.clearTimeout(id);
  }, [active, filled]);

  return (
    <>
      <div className="gg-court" role="img" aria-label={copy.courtAlt}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="gg-court__floor" src="/images/arena/draft-court.jpg" alt="" draggable={false} />
        {SEATS.map((seat, i) => (
          <span key={seat.pos} className={`gg-seat gg-seat--${seat.pos.toLowerCase()}`}>
            <ArenaJersey
              position={seat.pos}
              playerName={i < filled ? seat.pos : null}
              colors={seat.colors}
              landing={!still && i < filled}
            />
          </span>
        ))}
      </div>

      <h2 className="gg-hero">
        {copy.headline[0]}
        <br />
        {copy.headline[1]} <span className="gg-money">{copy.goal}</span>
      </h2>
      <p className="gg-text gg-play__lead">{copy.lead}</p>

      <ol className="gg-steps">
        {copy.steps.map((line, i) => (
          <li key={line}>
            <span aria-hidden>{`0${i + 1}`}</span>
            {line}
          </li>
        ))}
      </ol>
      <p className="gg-text gg-play__tip">{copy.tip}</p>

      <p className="gg-text gg-play__win">
        <strong>{copy.win.name}</strong>
        {copy.win.line}
      </p>

      <div className="gg-wall">
        <WallOfFameGlyph className="gg-wall__glyph" />
        <div>
          <p>{copy.wall}</p>
          <GuideLink onClick={onOpenBank}>{copy.bankLink}</GuideLink>
        </div>
      </div>
      {copy.rules.map((rule) => (
        <section key={rule.title} className="gg-sec">
          <header className="gg-sec__head">
            <h3>{rule.title}</h3>
          </header>
          {rule.lines.map((line) => (
            <p key={line} className="gg-text">{line}</p>
          ))}
        </section>
      ))}
    </>
  );
}
