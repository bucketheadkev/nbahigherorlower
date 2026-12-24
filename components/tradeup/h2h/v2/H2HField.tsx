'use client';

import { useState } from 'react';

const DRIFT_S = 26;

/**
 * The room public 1v1 happens in: Home's navy with its own light. The lobby, the search and the
 * versus all stand on this one background, and its drift runs on page time, so moving between them
 * never shows a cut. `still` drops the moving light for copies that sit on top of the live one.
 */
export function H2HField({ still = false }: { still?: boolean }) {
  const [delay] = useState(() => (typeof performance === 'undefined' ? 0 : -((performance.now() / 1000) % (DRIFT_S * 2))));
  return (
    <span className="vx-field" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="vx-field__plate" src="/images/h2h/lobby-plate.webp" alt="" width={720} height={1280} draggable={false} />
      {still ? null : (
        <>
          <i className="vx-field__drift is-a" style={{ animationDuration: `${DRIFT_S}s`, animationDelay: `${delay}s` }} />
          <i className="vx-field__drift is-b" style={{ animationDuration: `${DRIFT_S}s`, animationDelay: `${delay}s` }} />
        </>
      )}
    </span>
  );
}

/** A competitor's crest: one plate per colour, their letters on the face. Width comes from `--c`. */
export function H2HCrest({ src, letters, className = '' }: { src: string; letters: string; className?: string }) {
  return (
    <span className={`vx-crest${letters.length > 1 ? ' is-two' : ''}${className ? ` ${className}` : ''}`} aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" width={620} height={640} draggable={false} />
      <b>{letters}</b>
    </span>
  );
}
