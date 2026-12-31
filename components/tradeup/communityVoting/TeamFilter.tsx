'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { contrastOnPrimary, getTeamColors } from '@/lib/tradeup/teamColors';

function Caret() {
  return (
    <svg className="cv-select__caret" viewBox="0 0 12 8" aria-hidden>
      <path d="M1.5 1.75 6 6.25l4.5-4.5" />
    </svg>
  );
}

/** Game-styled team menu. Same control as Vote: team colors, not the iOS native select. */
export function TeamFilter({
  value,
  options,
  onChange,
  onToggle,
  emptyLabel = 'All teams',
  includeEmpty = true,
}: {
  value: string;
  options: Array<[string, string]>;
  onChange: (next: string) => void;
  onToggle: () => void;
  emptyLabel?: string;
  includeEmpty?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const label = value ? options.find(([id]) => id === value)?.[1] ?? value : emptyLabel;

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items: Array<[string, string]> = includeEmpty ? [['', emptyLabel], ...options] : options;

  return (
    <div
      className={`cv-select cv-select--menu${value ? ' is-set' : ''}${open ? ' is-open' : ''}`}
      ref={rootRef}
    >
      <button
        type="button"
        className="cv-select__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Team"
        onClick={() => {
          onToggle();
          setOpen((v) => !v);
        }}
      >
        <span className="cv-select__label">{label}</span>
        <Caret />
      </button>
      {open ? (
        <ul className="cv-select__menu" role="listbox" aria-label="Team">
          {items.map(([id, name]) => {
            const primary = id ? getTeamColors(id).primary : null;
            return (
              <li key={id || 'all'} role="option" aria-selected={value === id}>
                <button
                  type="button"
                  className={`cv-select__option${id ? ' has-team' : ''}${value === id ? ' is-selected' : ''}`}
                  style={
                    primary
                      ? ({
                          '--cv-team': primary,
                          '--cv-ink': contrastOnPrimary(primary),
                        } as CSSProperties)
                      : undefined
                  }
                  onClick={() => {
                    onChange(id);
                    setOpen(false);
                  }}
                >
                  {name}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
