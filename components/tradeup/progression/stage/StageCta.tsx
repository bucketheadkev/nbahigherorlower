'use client';

import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface StageCtaProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone: 'play' | 'modes';
  children: ReactNode;
}

/** Home's PLAY / MODES button, for the recap, reward and level-up stages. */
export function StageCta({ tone, children, className = '', ...rest }: StageCtaProps) {
  return (
    <button type="button" className={`rh9-cta rh9-cta--${tone} stg-cta ${className}`.trim()} {...rest}>
      <span className="rh9-cta__live">
        <span className="rh9-cta__body" aria-hidden />
        <span className="rh9-cta__label">{children}</span>
      </span>
    </button>
  );
}
