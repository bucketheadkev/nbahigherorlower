/** Client mirrors of server trivia-run / daily config (display defaults). */

export type TriviaRunDifficulty = 'rookie' | 'all_star' | 'hall_of_fame';

export const TRIVIA_RUN_DIFFICULTIES: TriviaRunDifficulty[] = [
  'rookie',
  'all_star',
  'hall_of_fame',
];

export const TRIVIA_RUN_LABELS: Record<TriviaRunDifficulty, string> = {
  rookie: 'Rookie',
  all_star: 'All-Star',
  hall_of_fame: 'Hall of Fame',
};

export const TRIVIA_RUN_BLURBS: Record<TriviaRunDifficulty, string> = {
  rookie: 'Warm-up heat. Build the ladder with sharper fundamentals.',
  all_star: 'Prime-time pace. Tougher reads, bigger payout.',
  hall_of_fame: 'Broadcast pressure. Only the sharpest finish $1B.',
};

/** Internal ladder only — never bank money. */
export const TRIVIA_RUN_STEP_VALUE = 100_000_000;
export const TRIVIA_RUN_GOAL = 1_000_000_000;
export const TRIVIA_RUN_STEPS = 10;

export const TRIVIA_RUN_REWARD_COINS: Record<TriviaRunDifficulty, number> = {
  rookie: 300,
  all_star: 750,
  hall_of_fame: 1500,
};

export const TRIVIA_RUN_REWARD_XP: Record<TriviaRunDifficulty, number> = {
  rookie: 40,
  all_star: 80,
  hall_of_fame: 140,
};

export const TRIVIA_RUN_CONTINUE_COST = 100;
export const TRIVIA_RUN_CONTINUES_MAX = 2;
export const TRIVIA_RUN_TIMER_SECONDS = 20;

export const DAILY_LOGIN_COINS = [25, 35, 50, 65, 80, 100, 200] as const;
export const DAILY_LOGIN_XP = [10, 12, 15, 18, 22, 28, 50] as const;
