/**
 * The CPU rivals public 1v1 is played against at launch: their names and the ball each one plays
 * with. They are always labelled CPU. No player is ever drawn as a person. A rival is identified by
 * name alone, so the same name gives the same ball in matchmaking, the evaluation and a reconnect.
 */

export const RIVAL_BALLS = [1, 2, 3, 4, 5, 6] as const;

/** Written by hand, not generated: mixed styles so no two in a row feel like a formula. */
const NAMES = [
  'treyBuckets', 'JWill23', 'PhillyHoops', 'Kdot11', 'mikeyG', 'FadeawayDrew', 'DimeTime8', 'AntFromDallas',
  'jordan_24', 'WestCoastKev', 'big_marc', 'NoLookNate', 'Dre2x', 'tysonFromBK', 'SlimReaper0', 'coachsson5',
  'HoopsWithEli', 'Rell', 'jayy.buckets', 'CamFromTheBay', 'oakland_ty', 'Quis30', 'LeftyLou', 'zay3',
  'PullUpPat', 'MarcusB', 'dontguardDee', 'ChiTownRico', 'BeanTownBrody', 'kobi_w', 'TJ_Handles', 'stepbackStef',
  'Deuce22', 'malikk', 'RimRattlerRay', 'juice_box9', 'SouthsideSeb', 'AyeItsTone', 'cornerthreecole', 'D-Rich',
  'nick at night', 'HarlemHank', 'BankShotBen', 'lil_theo', 'VegasVic', 'Jmoney_15', 'theRealOmar', 'and1andre',
  'KG from Tulsa', 'splashbroBo', 'Trell55', 'midrangemal', 'Hollywood Haz', 'nolimitNico', 'ATLzay', 'bryce.w',
  'Pops1974', 'SwishSwanson', 'dunkinDante', 'PortlandPete', 'CJ4Three', 'ogDarnell', 'MiamiMilo', 'jaybird33',
  'smooth_rod', 'EuroStepEmil', 'kev in the paint', 'SacTownSam', 'BuckeyeBry', 'tre_deuce', 'AirAlvin', 'hesiHugo',
  'Motown Mike', 'nashty13', 'bigfella_lou', 'DrewSki', 'LoudCityLeo', 'glassEater44', 'omw2buckets', 'RizFromQueens',
  'PG_Pierre', 'JT the third', 'backdoorBilly', 'mr.fundamentals', 'UtahJay', 'HotHandHector', 'dmv_deon', 'SkyHookSal',
  'Tay-Tay', 'coldKeith', 'Cleveland Cal', 'freakfan_no1', 'WindmillWes', 'zoneBuster', 'ray_ray20', 'Houston Hakim',
  'pickandpopPaul', 'BuzzerBeaterBo', 'ezMoneyEzra', 'ty_lewis', 'shotclockShawn', 'IndyIke', 'denver.dom', 'fingerRollFinn',
  'KP_12', 'slowmoJoe', 'PhxHeatwave', 'theMailman_Jr', 'DoubleDribbleDan', 'Rook1e', 'corey from cbus', 'JamaicaAveJ',
  'BlockedByBlake', 'triplethreat_tj', 'MemphisMook', 'nate_the_late', 'GlassJoe', 'OrlandoOtis', 'kicks_n_dimes', 'Bshaw8',
  'hoopdreams97', 'DaveFromTheY', 'NewarkNas', 'ankleinsurance', 'big shot Rob B', 'Stretch5', 'jalenxo', 'CharlotteChaz',
  'tipoffTim', 'blacktop_king', 'benchmobBen', 'E-Block', 'okc_otto', 'HeadbandHarris', 'garbage time Gus', 'noahfence',
  'ShamGodSid', 'milwaukee_moe', 'crossoverKris', 'RunItBackRome', 'lockdownLarry', 'Bodega Buckets', 'tony.threes', 'coachKrunch',
  'SanAntonioSi', 'wetlikewater', 'DetroitDez', 'jab step jon', '2wayTrey', 'LamontQ', 'nugget_nate', 'baselineBenny',
  'ToddFromAccounting', 'HammerTimeHal', 'fullcourtFelix', 'Prez7', 'sunsetparkSean', 'AceOnTheWing', 'mookie_v', 'justonemoregame',
  'queencityQ', 'tayBuckets', 'JazzyJ', 'NiaFromNewark', 'BriForThree', 'coachsdaughter', 'KiKi_handles', 'SkyBri12',
  'simoneSays', 'DeeDimes', 'LexInTheLane', 'aaliyah.g', 'Reese33', 'nolookNaomi', 'CandaceFromCompton', 'MiaMidrange',
] as const;

const ALL: readonly string[] = NAMES;

const RECENT_KEY = 'h2h:quick:recent-rivals:v1';
const RECENT_MAX = 48;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function rivalBall(name: string): string {
  return `/images/h2h/ball-${RIVAL_BALLS[hash(name) % RIVAL_BALLS.length]!}.webp`;
}

/** The same colours on a competitor crest, for the matchup screens. `tint` is that crest's light. */
const CREST_TINT: Record<(typeof RIVAL_BALLS)[number], string> = {
  1: '122, 152, 214',
  2: '255, 58, 86',
  3: '26, 214, 128',
  4: '152, 92, 255',
  5: '206, 220, 244',
  6: '255, 122, 48',
};

export function rivalCrest(name: string): { src: string; tint: string } {
  const n = RIVAL_BALLS[hash(name) % RIVAL_BALLS.length]!;
  return { src: `/images/h2h/crest-${n}.webp`, tint: CREST_TINT[n] };
}

export const PLAYER_CREST = { src: '/images/h2h/crest-me.webp', tint: '64, 132, 255' } as const;
/** Nobody in it yet. */
export const OPEN_CREST = '/images/h2h/crest-open.webp';

/** The letter or two on the face of a crest: DimeTime8 → DT, swang → S. */
export function monogram(name: string): string {
  const words = name.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const [a = '?', b] = words;
  return (a[0]! + (b && /[A-Za-z0-9]/.test(b[0]!) ? b[0]! : '')).toUpperCase();
}

/** You are always the cobalt ball. A real opponent is the orange one. */
export const PLAYER_BALL = '/images/h2h/ball-me.webp';
export const CHALLENGER_BALL = '/images/h2h/ball-challenger.webp';

function readRecent(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((n): n is string => typeof n === 'string') : [];
  } catch {
    return [];
  }
}

/** A rival you haven't just played, whose ball isn't the last one you saw. */
export function pickRivalName(avoid?: string | null): string {
  const recent = readRecent();
  const seen = new Set(recent.map((n) => n.toLowerCase()));
  if (avoid) seen.add(avoid.trim().toLowerCase());
  const lastBall = recent.length ? rivalBall(recent[recent.length - 1]!) : null;
  const fresh = ALL.filter((n) => !seen.has(n.toLowerCase()));
  const pool = fresh.filter((n) => rivalBall(n) !== lastBall);
  const from = pool.length ? pool : fresh.length ? fresh : ALL;
  return from[Math.floor(Math.random() * from.length)]!;
}

/** Called once a match is really on, so a cancelled search doesn't burn a name. */
export function rememberRival(name: string): void {
  if (typeof window === 'undefined') return;
  try {
    const next = [...readRecent().filter((n) => n !== name), name].slice(-RECENT_MAX);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}
