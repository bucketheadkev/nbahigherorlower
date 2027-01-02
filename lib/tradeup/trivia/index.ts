import {
  TRIVIA_QUESTIONS,
  type TriviaDifficulty,
  type TriviaQuestion,
} from './questions';
import { shuffleTriviaChoices } from './shuffle';

export type { TriviaDifficulty, TriviaQuestion };
export { TRIVIA_QUESTIONS } from './questions';
export { shuffleTriviaChoices } from './shuffle';

/** Cash bonus for a correct easy answer (in-game Cash, not real money). */
export const TRIVIA_BONUS_EASY = 1_000_000;
/** Cash bonus for a correct medium answer. */
export const TRIVIA_BONUS_MEDIUM = 5_000_000;
/** Cash bonus for a correct hard answer. Classic $1B bonus shots use half-court prizes instead. */
export const TRIVIA_BONUS_HARD = 10_000_000;

export const TRIVIA_BONUS_BY_DIFFICULTY: Record<TriviaDifficulty, number> = {
  easy: TRIVIA_BONUS_EASY,
  medium: TRIVIA_BONUS_MEDIUM,
  hard: TRIVIA_BONUS_HARD,
};

/** Seconds to answer before the question times out. */
export const TIMER_SECONDS = 15;

/** Pick a random unused question for the given difficulty, or null if none remain. */
export function pickTriviaQuestion(
  difficulty: TriviaDifficulty,
  excludeIds: string[],
): TriviaQuestion | null {
  const excluded = new Set(excludeIds);
  const pool = TRIVIA_QUESTIONS.filter((q) => q.difficulty === difficulty && !excluded.has(q.id));
  if (pool.length === 0) return null;
  const index = Math.floor(Math.random() * pool.length);
  const picked = pool[index];
  if (!picked) return null;
  // Shuffle locally so the correct index always matches the shown choices.
  return shuffleTriviaChoices(picked);
}

export function triviaBonusFor(difficulty: TriviaDifficulty): number {
  return TRIVIA_BONUS_BY_DIFFICULTY[difficulty];
}

export {
  decideTriviaGate,
  isTriviaEligibleFromSettledTotal,
  lockSettledTriviaTotal,
  type TriviaEligibility,
  type TriviaGateDecision,
} from './triviaGate';
