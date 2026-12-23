import type { PlayerTier } from '@/lib/tradeup/tiers';
import type { Locale } from './messages';

export type GuideId = 'how-to-play' | 'bank-money' | 'player-values';

export const GUIDE_ORDER: GuideId[] = ['how-to-play', 'bank-money', 'player-values'];

/** Published tier ranges, highest first (in millions). Presentation only: pricing lives in billionDollar.ts. */
export const GUIDE_TIERS: { tier: PlayerTier; min: number; max: number }[] = [
  { tier: 'GOAT', min: 200, max: 225 },
  { tier: 'S', min: 166, max: 199 },
  { tier: 'A', min: 111, max: 165 },
  { tier: 'B', min: 65, max: 110 },
  { tier: 'C', min: 29, max: 64 },
  { tier: 'D', min: 13, max: 28 },
  { tier: 'F', min: 3, max: 12 },
];

type Term = { name: string; line: string };

export type GuideCopy = {
  title: string;
  back: string;
  tabs: Record<GuideId, string>;
  play: {
    courtAlt: string;
    headline: [string, string];
    goal: string;
    lead: string;
    steps: [string, string, string];
    tip: string;
    win: Term;
    wall: string;
    bankLink: string;
  };
  bank: {
    yours: string;
    progress: (pct: string) => string;
    goal: string;
    reached: string;
    lead: string;
    terms: [Term, Term];
    rolloverTitle: string;
    example: string;
    ledger: [string, string, string];
    earnTitle: string;
    ways: Term[];
    best: string;
  };
  values: {
    lead: string;
    sub: string;
    chartLabel: string;
    /** Text either side of the $200M figure. */
    insight: [string, string];
    voteTitle: string;
    voteLine: string;
    voteLink: string;
  };
};

const EN: GuideCopy = {
  title: 'Game Guide',
  back: 'Back',
  tabs: {
    'how-to-play': 'How to Play',
    'bank-money': 'Bank Money',
    'player-values': 'Player Values',
  },
  play: {
    courtAlt: 'A half-court with five jerseys: point guard, shooting guard, small forward, power forward and center.',
    headline: ['Draft 5.', 'Reach'],
    goal: '$1 Billion.',
    lead: 'Build a five-player lineup worth $1 billion or more using basketball legends from the 1960s through the 2020s.',
    steps: [
      'Spin for a random team and era.',
      'Draft an eligible player into your lineup.',
      'Fill all five positions to reveal your team’s total value.',
    ],
    tip: 'Use rerolls and perks to improve your chances.',
    win: {
      name: 'Winning a run',
      line: 'Reach $1 billion in Team Value to win. Every dollar above $1 billion goes directly into your Bank.',
    },
    wall: 'Build your Bank to $1 billion to earn your place on the Wall of Fame.',
    bankLink: 'How Bank Money works',
  },
  bank: {
    yours: 'Your Bank',
    progress: (pct) => `${pct} of the way`,
    goal: '$1 Billion',
    reached: 'You reached $1 billion',
    lead: 'Reach $1 billion in Bank Money to earn your place on the Wall of Fame.',
    terms: [
      { name: 'Team Value', line: 'The combined value of your five drafted players in a single run.' },
      { name: 'Bank Money', line: 'The money you build up across every run and activity.' },
    ],
    rolloverTitle: 'How rollover works',
    example: 'Example run',
    ledger: ['Team Value', 'Winning Goal', 'Added to Bank'],
    earnTitle: 'Ways to earn',
    ways: [
      { name: 'Team Rollover', line: 'Bank every dollar above $1 billion.' },
      { name: 'Trivia', line: 'Answer basketball questions correctly.' },
      { name: '1v1', line: 'Compete against opponents.' },
      { name: 'Daily Challenges', line: 'Complete daily objectives.' },
      { name: 'Level Rewards', line: 'Earn Bank Money at select levels.' },
      { name: 'Daily Shot', line: 'Sink your daily shot.' },
      { name: 'Bonus Shot', line: 'Win a run and make your bonus shot.' },
    ],
    best: 'Your Bank leaderboard ranking is based on your highest-ever balance. Spending money won’t lower your personal best.',
  },
  values: {
    lead: 'A player’s value reflects how well they performed for a specific team during a specific era.',
    sub: 'The same player can have different values depending on the team and era you draft them from.',
    chartLabel: 'Player tiers and their value ranges, highest to lowest',
    insight: ['You’ll need an average player value of', 'to build a $1 billion lineup.'],
    voteTitle: 'You help set the values',
    voteLine:
      'Every week, the community votes to increase or decrease player values. The majority vote determines which players receive adjustments.',
    voteLink: 'Community Vote',
  },
};

const ES: GuideCopy = {
  title: 'Guía del juego',
  back: 'Atrás',
  tabs: {
    'how-to-play': 'Cómo jugar',
    'bank-money': 'Tu Banco',
    'player-values': 'Valores',
  },
  play: {
    courtAlt: 'Media cancha con cinco camisetas: base, escolta, alero, ala-pívot y pívot.',
    headline: ['Elige 5.', 'Llega a'],
    goal: '$1 Billion.',
    lead: 'Arma un equipo de cinco jugadores que valga $1 billion o más con leyendas del baloncesto desde los años 60 hasta los 2020.',
    steps: [
      'Gira para obtener un equipo y una era al azar.',
      'Elige un jugador disponible para tu equipo.',
      'Llena las cinco posiciones para ver el valor total.',
    ],
    tip: 'Usa giros extra y ventajas para mejorar tus opciones.',
    win: {
      name: 'Cómo ganar',
      line: 'Llega a $1 billion en Valor del equipo para ganar. Cada dólar por encima de $1 billion va directo a tu Banco.',
    },
    wall: 'Lleva tu Banco a $1 billion para ganar tu lugar en el Muro de la Fama.',
    bankLink: 'Cómo funciona tu Banco',
  },
  bank: {
    yours: 'Tu Banco',
    progress: (pct) => `${pct} del camino`,
    goal: '$1 Billion',
    reached: 'Llegaste a $1 billion',
    lead: 'Llega a $1 billion en tu Banco para ganar tu lugar en el Muro de la Fama.',
    terms: [
      { name: 'Valor del equipo', line: 'El valor combinado de tus cinco jugadores en una sola partida.' },
      { name: 'Dinero del Banco', line: 'El dinero que acumulas en todas tus partidas y actividades.' },
    ],
    rolloverTitle: 'Cómo pasa el dinero a tu Banco',
    example: 'Ejemplo',
    ledger: ['Valor del equipo', 'Meta para ganar', 'Va a tu Banco'],
    earnTitle: 'Formas de ganar',
    ways: [
      { name: 'Excedente del equipo', line: 'Guarda cada dólar por encima de $1 billion.' },
      { name: 'Trivia', line: 'Responde bien preguntas de baloncesto.' },
      { name: '1v1', line: 'Compite contra rivales.' },
      { name: 'Retos diarios', line: 'Completa los objetivos del día.' },
      { name: 'Premios de nivel', line: 'Gana dinero en ciertos niveles.' },
      { name: 'Tiro diario', line: 'Encesta tu tiro del día.' },
      { name: 'Tiro extra', line: 'Gana una partida y encesta tu tiro extra.' },
    ],
    best: 'Tu puesto en la tabla del Banco se basa en tu saldo más alto. Gastar dinero no baja tu récord personal.',
  },
  values: {
    lead: 'El valor de un jugador refleja su rendimiento con un equipo específico en una era específica.',
    sub: 'El mismo jugador puede valer distinto según el equipo y la era de los que lo elijas.',
    chartLabel: 'Niveles de jugadores y sus rangos de valor, de mayor a menor',
    insight: ['Necesitas un valor promedio de', 'por jugador para armar un equipo de $1 billion.'],
    voteTitle: 'Tú ayudas a fijar los valores',
    voteLine:
      'Cada semana, la comunidad vota para subir o bajar el valor de los jugadores. La mayoría decide qué jugadores cambian.',
    voteLink: 'Voto de la comunidad',
  },
};

export const GUIDE_COPY: Record<Locale, GuideCopy> = { en: EN, es: ES };
