/** Client display defaults. The server config is authoritative for every value here. */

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

export const TRIVIA_RUN_TAGLINES: Record<TriviaRunDifficulty, string> = {
  rookie: 'Fundamentals under the lights',
  all_star: 'Prime-time pressure',
  hall_of_fame: 'Only historians survive',
};

export const TRIVIA_RUN_ART: Record<TriviaRunDifficulty, string> = {
  rookie: '/images/trivia/rookie.webp',
  all_star: '/images/trivia/all-star.webp',
  hall_of_fame: '/images/trivia/hall-of-fame.webp',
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

export const TRIVIA_RUN_TIMER_SECONDS: Record<TriviaRunDifficulty, number> = {
  rookie: 20,
  all_star: 20,
  hall_of_fame: 25,
};

export const TRIVIA_RUN_CONTINUE_COST = 100;
export const TRIVIA_RUN_CONTINUES_MAX = 2;

export const DAILY_LOGIN_COINS = [25, 35, 50, 65, 80, 100, 200] as const;
export const DAILY_LOGIN_XP = [10, 12, 15, 18, 22, 28, 50] as const;

export const DAILY_CHALLENGE_COPY: Record<'classic' | 'trivia_clear' | 'trivia_correct', { title: string; detail: string }> = {
  classic: { title: 'Finish a Classic Run', detail: 'Complete one verified Classic Run today' },
  trivia_clear: { title: 'Clear 1 Trivia Run', detail: 'Finish a full 10-rung Trivia Run on any difficulty' },
  trivia_correct: { title: 'Get 5 Trivia Answers Right', detail: 'Answer 5 Trivia Run questions correctly today' },
};

export function formatLadder(amount: number): string {
  if (amount >= 1_000_000_000) return '$1B';
  if (amount <= 0) return '$0';
  return `$${Math.round(amount / 1_000_000)}M`;
}
