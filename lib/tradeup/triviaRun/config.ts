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

/** Internal ladder only — the climb meter, not the cash prize. */
export const TRIVIA_RUN_STEP_VALUE = 100_000_000;
export const TRIVIA_RUN_GOAL = 1_000_000_000;
export const TRIVIA_RUN_STEPS = 10;

/** Every full clear pays Bank money and XP in full, up to the daily start cap. */
export const TRIVIA_RUN_REWARD_BANK: Record<TriviaRunDifficulty, number> = {
  rookie: 250_000,
  all_star: 500_000,
  hall_of_fame: 1_000_000,
};

/** @deprecated Trivia clears now pay Bank money. Kept so older imports still resolve. */
export const TRIVIA_RUN_REWARD_COINS: Record<TriviaRunDifficulty, number> = {
  rookie: 300,
  all_star: 750,
  hall_of_fame: 1500,
};

export function formatTriviaBankPrize(amount: number): string {
  if (amount >= 1_000_000 && amount % 1_000_000 === 0) return `$${amount / 1_000_000}M`;
  if (amount >= 1_000 && amount < 1_000_000 && amount % 1_000 === 0) return `$${amount / 1_000}K`;
  return `$${Math.max(0, Math.round(amount)).toLocaleString('en-US')}`;
}

export const TRIVIA_RUN_REWARD_XP: Record<TriviaRunDifficulty, number> = {
  rookie: 100,
  all_star: 150,
  hall_of_fame: 200,
};

export const TRIVIA_RUN_TIMER_SECONDS: Record<TriviaRunDifficulty, number> = {
  rookie: 20,
  all_star: 20,
  hall_of_fame: 25,
};

export const TRIVIA_RUN_CONTINUE_COST = 100;
export const TRIVIA_RUN_CONTINUES_MAX = 2;

/** Day 1–7 login streak coins (server game_feature_config.daily.login_coins is authoritative). */
export const DAILY_LOGIN_COINS = [25, 50, 75, 100, 150, 300, 500] as const;
export const DAILY_LOGIN_XP = [10, 12, 15, 18, 22, 28, 50] as const;

/** Question of the day (server game_feature_config.daily.daily_trivia_coins is authoritative). */
export const DAILY_QUESTION_COINS = 50;

export const DAILY_CHALLENGE_COPY: Record<'classic' | 'trivia_clear' | 'trivia_correct', { title: string; detail: string }> = {
  classic: { title: 'Classic run', detail: 'Complete one verified Classic Run today' },
  trivia_clear: { title: 'Trivia win', detail: 'Finish a full 10-rung Trivia Run on any difficulty' },
  trivia_correct: { title: '5 right answers', detail: 'Answer 5 Trivia Run questions correctly today' },
};

/** Guest / display fallback for the three daily plays bundle (matches server defaults). */
export const DAILY_CHALLENGE_REWARDS = {
  classic: { goal: 1, coins: 75, xp: 25 },
  trivia_clear: { goal: 1, coins: 75, xp: 25 },
  trivia_correct: { goal: 5, coins: 50, xp: 20 },
} as const;

export function formatLadder(amount: number): string {
  if (amount >= 1_000_000_000) return '$1B';
  if (amount <= 0) return '$0';
  return `$${Math.round(amount / 1_000_000)}M`;
}
