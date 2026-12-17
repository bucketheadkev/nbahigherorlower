/** Exact Wall of Fame silhouette used by the hub bottom navigation. */
export function WallOfFameGlyph({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" width="22" height="22" fill="none" aria-hidden>
      <rect x="4.2" y="3.8" width="15.6" height="16.4" rx="2.6" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M12 6.9l1.2 2.45 2.7.39-1.95 1.9.46 2.69L12 13.06l-2.41 1.27.46-2.69-1.95-1.9 2.7-.39L12 6.9Z"
        fill="currentColor"
      />
      <path d="M8.2 17.2h7.6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}
