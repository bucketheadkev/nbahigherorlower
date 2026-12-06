import type { PlayerTier } from '@/lib/tradeup/tiers';
import type { Locale } from './messages';

export type GuideId = 'how-to-play' | 'how-values-work';

export type GuideIcon =
  | 'spin'
  | 'pick'
  | 'place'
  | 'move'
  | 'value'
  | 'rollover'
  | 'bonus'
  | 'achievement'
  | 'franchise'
  | 'leaderboard'
  | 'wall';

export type GuideRow = { icon: GuideIcon; title: string; line: string };

/** Worked examples drawn from real cards and the game's own pricing. */
export type GuideExample = 'versions' | 'rollover';

export type GuideSection =
  | { kind: 'steps'; label: string; items: GuideRow[] }
  | { kind: 'list'; label: string; items: GuideRow[] }
  | { kind: 'example'; label: string; title: string; line: string; example: GuideExample }
  | { kind: 'modes'; label: string; items: { mark: string; title: string; line: string }[] }
  | { kind: 'tiers'; label: string; note: string; blurbs: Record<PlayerTier, string> };

export type GuidePageContent = {
  kicker: string;
  title: string;
  tagline: string;
  sections: GuideSection[];
};

const HOW_TO_PLAY_EN: GuidePageContent = {
  kicker: 'GUIDE',
  title: 'How to Play',
  tagline: 'Draft five. Hit $1B.',
  sections: [
    {
      kind: 'steps',
      label: 'Draft',
      items: [
        { icon: 'spin', title: 'Spin', line: 'Land a team and era.' },
        { icon: 'pick', title: 'Pick', line: 'Take one player from that board.' },
        { icon: 'place', title: 'Seat', line: 'Put them on an open jersey they can play.' },
        { icon: 'value', title: 'Fill five', line: 'Your team value is the sum.' },
      ],
    },
    {
      kind: 'list',
      label: 'Climb',
      items: [
        { icon: 'rollover', title: 'Hit $1B', line: 'Anything over $1B goes to your Bank.' },
        { icon: 'bonus', title: 'Trivia', line: 'After a win, answer for more Bank.' },
        { icon: 'leaderboard', title: 'Boards', line: 'Rank by wins or Bank.' },
        { icon: 'wall', title: 'Wall of Fame', line: 'Bank $1B total to earn a spot.' },
      ],
    },
    {
      kind: 'modes',
      label: 'Modes',
      items: [
        { mark: '$1B', title: 'Classic', line: 'Solo draft to $1B.' },
        { mark: '1V1', title: 'Head to Head', line: 'Higher total wins.' },
      ],
    },
  ],
};

const HOW_VALUES_EN: GuidePageContent = {
  kicker: 'VALUES',
  title: 'How Values Work',
  tagline: 'Price follows that player, that team, that era.',
  sections: [
    {
      kind: 'example',
      label: 'Team + era',
      title: 'Same player. Different price.',
      line: '',
      example: 'versions',
    },
    {
      kind: 'example',
      label: 'Bank',
      title: 'Clear $1B to win.',
      line: 'Extra cash rolls into your Bank.',
      example: 'rollover',
    },
    {
      kind: 'tiers',
      label: 'Tiers',
      note: 'Low → high',
      blurbs: {
        F: '',
        D: '',
        C: '',
        B: '',
        A: '',
        S: '',
        GOAT: '',
      },
    },
  ],
};

const HOW_TO_PLAY_ES: GuidePageContent = {
  kicker: 'GUÍA',
  title: 'Cómo jugar',
  tagline: 'Draftea cinco. Llega a $1B.',
  sections: [
    {
      kind: 'steps',
      label: 'Draft',
      items: [
        { icon: 'spin', title: 'Gira', line: 'Cae un equipo y una era.' },
        { icon: 'pick', title: 'Elige', line: 'Toma un jugador de ese tablero.' },
        { icon: 'place', title: 'Siéntalo', line: 'En una camiseta libre que pueda jugar.' },
        { icon: 'value', title: 'Llena cinco', line: 'El valor del equipo es la suma.' },
      ],
    },
    {
      kind: 'list',
      label: 'Sube',
      items: [
        { icon: 'rollover', title: 'Llega a $1B', line: 'Lo que pase de $1B va a tu Banco.' },
        { icon: 'bonus', title: 'Trivia', line: 'Tras ganar, responde por más Banco.' },
        { icon: 'leaderboard', title: 'Tablas', line: 'Ordena por victorias o Banco.' },
        { icon: 'wall', title: 'Muro de la Fama', line: 'Junta $1B en Banco para entrar.' },
      ],
    },
    {
      kind: 'modes',
      label: 'Modos',
      items: [
        { mark: '$1B', title: 'Clásico', line: 'Draft en solitario a $1B.' },
        { mark: '1V1', title: 'Cara a cara', line: 'Gana el total más alto.' },
      ],
    },
  ],
};

const HOW_VALUES_ES: GuidePageContent = {
  kicker: 'VALORES',
  title: 'Cómo funcionan los valores',
  tagline: 'El precio sigue a ese jugador, equipo y era.',
  sections: [
    {
      kind: 'example',
      label: 'Equipo + era',
      title: 'Mismo jugador. Distinto precio.',
      line: '',
      example: 'versions',
    },
    {
      kind: 'example',
      label: 'Banco',
      title: 'Supera $1B para ganar.',
      line: 'El resto pasa a tu Banco.',
      example: 'rollover',
    },
    {
      kind: 'tiers',
      label: 'Tiers',
      note: 'Menor → mayor',
      blurbs: {
        F: '',
        D: '',
        C: '',
        B: '',
        A: '',
        S: '',
        GOAT: '',
      },
    },
  ],
};

const GUIDES: Record<Locale, Record<GuideId, GuidePageContent>> = {
  en: {
    'how-to-play': HOW_TO_PLAY_EN,
    'how-values-work': HOW_VALUES_EN,
  },
  es: {
    'how-to-play': HOW_TO_PLAY_ES,
    'how-values-work': HOW_VALUES_ES,
  },
};

export function getGuideContent(locale: Locale, id: GuideId): GuidePageContent {
  return GUIDES[locale][id] ?? GUIDES.en[id];
}

export const GUIDE_NAV: Record<
  Locale,
  {
    howToPlay: string;
    howValues: string;
    replayIntro: string;
    back: string;
    guidesLabel: string;
    teamValue: string;
    goal: string;
    toBank: string;
  }
> = {
  en: {
    howToPlay: 'How to Play',
    howValues: 'How Values Work',
    replayIntro: 'Replay Intro',
    back: 'Back',
    guidesLabel: 'Guides',
    teamValue: 'Team',
    goal: 'Goal',
    toBank: 'Bank',
  },
  es: {
    howToPlay: 'Cómo jugar',
    howValues: 'Cómo funcionan los valores',
    replayIntro: 'Ver la intro',
    back: 'Atrás',
    guidesLabel: 'Guías',
    teamValue: 'Equipo',
    goal: 'Meta',
    toBank: 'Banco',
  },
};
