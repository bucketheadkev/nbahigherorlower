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
    rules: { title: string; lines: string[] }[];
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
    rules: [
      { title: 'Coins', lines: ['Classic runs, daily rewards, level rewards, Bank milestones, Franchise and Rivals can pay coins.', 'Buy coins in the Shop. Spend coins on Franchise entry, perks and paid rerolls.'] },
      { title: 'XP', lines: ['Finishing modes earns XP and raises your level.', 'A private 1v1 or Friends Trivia win pays 2× XP. 1B Run Pro doubles XP.'] },
      { title: 'Classic', lines: ['A finished Classic run pays 5 coins.', 'Reach $1 billion and the extra Team Value goes to your Bank.'] },
      { title: 'Franchise', lines: ['Each new Franchise costs 25 coins, including Build Another. Resuming an open Franchise does not charge again.', 'Miss the playoffs pays no coins. A play-in exit pays 5, first round 10, second round 15, conference finals 25, a Finals loss 50, and a championship 100.'] },
      { title: '1v1 and Trivia', lines: ['Public 1v1 uses an entry fee. Private 1v1 with Friends and Friends Trivia do not.', 'Trivia clears pay Bank Money. Question of the Day pays coins.'] },
      { title: 'Rivals', lines: ['Rivals resets every day at 2 AM Pacific for everyone.', '1st pays $8M–$100M and 500 XP. 2nd pays $4M–$100M and 375 XP. 3rd pays $1M–$100M and 250 XP. 4th–10th pay $250K–$750K and 125 XP.', '1st, 2nd, and 3rd can also win 1,000 coins, 500 coins, or the Black & Gold avatar. The avatar chances are 0.08%, 0.05%, and 0.03%.', 'Unclaimed rewards stay after the reset.'] },
      { title: 'Bounty', lines: ['1B Run Pro members can submit a verified Classic $1 billion run that used no perks.', 'Challengers play without perks and get three attempts.', 'A featured lineup stays up for 24 hours from the moment it is featured.'] },
      { title: 'Pro, perks and rerolls', lines: ['Pro includes no forced ads, 100 daily coins, stronger votes, player requests, 2× XP and Bounty featuring.', 'Perks and paid rerolls change a Classic draft. They cannot be used on a Bounty submission or challenge.'] },
      { title: 'Wall of Fame', lines: ['Reach $1 billion in Bank Money to join the Wall of Fame.'] },
    ],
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
      { name: 'Trivia', line: 'Clear a Trivia run for Bank Money.' },
      { name: '1v1', line: 'Win Bank Money from eligible matches.' },
      { name: 'Daily Challenges', line: 'Complete daily objectives.' },
      { name: 'Level Rewards', line: 'Coins at levels 3, 7, 10, 20, 25, 35, 40 and 50. Bank Money at levels 5, 15, 30 and 45.' },
      { name: 'Daily Shot', line: 'Sink your daily shot.' },
      { name: 'Bonus Shot', line: 'Win a Classic $1B run and make your bonus shot for up to $10M.' },
      { name: 'Franchise', line: 'Reach the later playoff rounds.' },
      { name: 'Rivals', line: 'Finish in the paid places of the daily race.' },
      { name: 'Bounty', line: 'Beat a featured lineup, or keep yours unbeaten for 24 hours.' },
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
    rules: [
      { title: 'Monedas', lines: ['Las partidas Classic, las recompensas diarias, los niveles, el Banco, Franchise y Rivals pueden pagar monedas.', 'Compra monedas en la Tienda. Gástalas en Franchise, ventajas y giros extra.'] },
      { title: 'XP', lines: ['Terminar modos da XP y sube tu nivel.', 'Ganar un 1v1 privado o Trivia con amigos da 2× XP. Pro duplica el XP.'] },
      { title: 'Classic', lines: ['Una partida Classic terminada paga 5 monedas.', 'Si llegas a $1 billion, el valor extra va a tu Banco.'] },
      { title: 'Franchise', lines: ['Cada Franchise nueva cuesta 25 monedas, también al construir otra. Reanudar una abierta no cobra otra vez.', 'No llegar a playoffs no paga monedas. Salir en el play-in paga 5, primera ronda 10, segunda 15, finales de conferencia 25, perder las Finales 50 y el campeonato 100.'] },
      { title: '1v1 y Trivia', lines: ['El 1v1 público usa una entrada. El 1v1 privado y Trivia con amigos no.', 'Trivia paga dinero del Banco. La pregunta del día paga monedas.'] },
      { title: 'Rivals', lines: ['Rivals se reinicia cada día a las 2 AM hora del Pacífico para todos.', 'El 1.º gana $8M–$100M y 500 XP. El 2.º $4M–$100M y 375 XP. El 3.º $1M–$100M y 250 XP. Del 4.º al 10.º $250K–$750K y 125 XP.', 'El 1.º, 2.º y 3.º también pueden ganar 1,000 monedas, 500 monedas o el avatar Black & Gold. Las chances del avatar son 0,08 %, 0,05 % y 0,03 %.', 'Las recompensas sin reclamar se quedan después del reinicio.'] },
      { title: 'Bounty', lines: ['Los miembros Pro pueden enviar una partida Classic verificada de $1 billion sin ventajas.', 'Los retadores juegan sin ventajas y tienen tres intentos.', 'Un equipo destacado dura 24 horas desde que queda destacado.'] },
      { title: 'Pro, ventajas y giros', lines: ['Pro incluye sin anuncios forzados, 100 monedas diarias, más votos, solicitudes, 2× XP y destacar en Bounty.', 'Las ventajas y los giros de pago cambian un draft Classic. No se pueden usar al enviar o retar en Bounty.'] },
      { title: 'Muro de la Fama', lines: ['Llega a $1 billion en tu Banco para entrar al Muro de la Fama.'] },
    ],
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
      { name: 'Trivia', line: 'Termina una partida de Trivia y gana dinero del Banco.' },
      { name: '1v1', line: 'Gana dinero del Banco en partidas elegibles.' },
      { name: 'Retos diarios', line: 'Completa los objetivos del día.' },
      { name: 'Premios de nivel', line: 'Monedas en los niveles 3, 7, 10, 20, 25, 35, 40 y 50. Dinero del Banco en los niveles 5, 15, 30 y 45.' },
      { name: 'Tiro diario', line: 'Encesta tu tiro del día.' },
      { name: 'Tiro extra', line: 'Gana una partida Classic de $1B y encesta tu tiro extra por hasta $10M.' },
      { name: 'Franchise', line: 'Llega a las rondas finales de los playoffs.' },
      { name: 'Rivals', line: 'Termina en los puestos premiados de la carrera diaria.' },
      { name: 'Bounty', line: 'Supera un equipo destacado, o mantén el tuyo invicto 24 horas.' },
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
