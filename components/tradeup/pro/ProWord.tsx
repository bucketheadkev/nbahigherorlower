/** Upright block capitals, drawn rather than typed so they look the same on every phone. */
const LETTERS =
  'M0 0H40C58 0 68 12 68 33.5S58 67 40 67H25V100H0ZM25 21V46H35C41 46 43.5 42 43.5 33.5S41 21 35 21Z' +
  'M77 0H118C136 0 146 11.5 146 32C146 46 140.5 55.5 131 60L148 100H121L107.5 64H102V100H77ZM102 21V44H112C118 44 121 40.5 121 32.5S118 21 112 21Z' +
  'M190 -1.5C214 -1.5 226 14 226 50S214 101.5 190 101.5S154 86 154 50S166 -1.5 190 -1.5ZM190 20C182.5 20 180 27 180 50S182.5 80 190 80S200 73 200 50S197.5 20 190 20Z';

/** The gold PRO lettering on Home's button and beside the 1B RUN logo. */
export function ProWord({ id, className }: { /** Unique on the page: names the gradients. */ id: string; className?: string }) {
  return (
    <svg className={className} viewBox="-3 -4 232 116" role="img" aria-label="Pro" fillRule="evenodd" strokeLinejoin="round">
      <defs>
        <linearGradient id={`${id}f`} x1="0" y1="-1.5" x2="0" y2="101.5" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff3c2" />
          <stop offset="0.2" stopColor="#ffdc7a" />
          <stop offset="0.46" stopColor="#f3b02f" />
          <stop offset="0.54" stopColor="#c67f17" />
          <stop offset="0.72" stopColor="#eba931" />
          <stop offset="1" stopColor="#ffe08a" />
        </linearGradient>
        <linearGradient id={`${id}e`} x1="0" y1="-1.5" x2="0" y2="101.5" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fffdf0" />
          <stop offset="0.4" stopColor="#ffe59a" />
          <stop offset="0.6" stopColor="#a8640c" />
          <stop offset="1" stopColor="#ffeeb4" />
        </linearGradient>
      </defs>
      <path d={LETTERS} transform="translate(0 8)" fill="#4a2703" stroke="#4a2703" strokeWidth="5" />
      <path d={LETTERS} transform="translate(0 4)" fill="#8f5509" stroke="#8f5509" strokeWidth="4" />
      <path d={LETTERS} fill={`url(#${id}f)`} stroke={`url(#${id}e)`} strokeWidth="3" />
    </svg>
  );
}
