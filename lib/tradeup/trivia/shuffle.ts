import type { TriviaQuestion } from './questions';

/** Fisher–Yates shuffle that keeps `correctIndex` pointed at the same answer text. */
export function shuffleTriviaChoices(question: TriviaQuestion): TriviaQuestion {
  const choices = [...question.choices] as [string, string, string, string];
  const order = [0, 1, 2, 3];
  for (let i = 3; i >= 1; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = order[i]!;
    order[i] = order[j]!;
    order[j] = tmp;
  }
  const shuffled = order.map((idx) => choices[idx]!) as [string, string, string, string];
  const correctIndex = order.indexOf(question.correctIndex) as 0 | 1 | 2 | 3;
  return { ...question, choices: shuffled, correctIndex };
}
