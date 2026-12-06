/**
 * Local trivia shuffle must keep correctIndex on the same answer text.
 * Run: node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/check-trivia-shuffle.ts
 */
import { TRIVIA_QUESTIONS } from '../lib/tradeup/trivia/questions';
import { shuffleTriviaChoices } from '../lib/tradeup/trivia/shuffle';

let failed = 0;
for (const q of TRIVIA_QUESTIONS) {
  const answer = q.choices[q.correctIndex];
  for (let i = 0; i < 40; i += 1) {
    const shuffled = shuffleTriviaChoices(q);
    if (shuffled.choices[shuffled.correctIndex] !== answer) {
      console.error('mismatch', q.id, answer, shuffled.choices, shuffled.correctIndex);
      failed += 1;
      break;
    }
    if (new Set(shuffled.choices).size !== 4) {
      console.error('duplicate choices', q.id, shuffled.choices);
      failed += 1;
      break;
    }
  }
}

if (failed) {
  console.error(`check-trivia-shuffle: ${failed} failures`);
  process.exit(1);
}
console.log(`check-trivia-shuffle: ok (${TRIVIA_QUESTIONS.length} questions)`);
