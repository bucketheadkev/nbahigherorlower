/**
 * Structural audit of local Classic trivia questions (not factual verification).
 * node --experimental-strip-types --import ./scripts/ts-ext-loader.mjs scripts/_audit-trivia-question-structure.mjs
 */
import { TRIVIA_QUESTIONS } from '../lib/tradeup/trivia/questions.ts';

const byDiff = { easy: 0, medium: 0, hard: 0 };
const issues = [];
const ids = new Set();

for (const q of TRIVIA_QUESTIONS) {
  byDiff[q.difficulty] = (byDiff[q.difficulty] || 0) + 1;
  if (ids.has(q.id)) issues.push({ id: q.id, kind: 'duplicate_id' });
  ids.add(q.id);
  if (!Array.isArray(q.choices) || q.choices.length !== 4) {
    issues.push({ id: q.id, kind: 'choice_count', n: q.choices?.length });
  }
  if (!(q.correctIndex >= 0 && q.correctIndex < (q.choices?.length ?? 0))) {
    issues.push({ id: q.id, kind: 'correctIndex_oob', correctIndex: q.correctIndex });
  }
  const norm = (q.choices || []).map((c) => String(c).trim().toLowerCase());
  if (new Set(norm).size !== norm.length) issues.push({ id: q.id, kind: 'duplicate_options', choices: q.choices });
  if (!String(q.prompt || '').trim()) issues.push({ id: q.id, kind: 'empty_prompt' });
}

console.log(
  JSON.stringify(
    {
      count: TRIVIA_QUESTIONS.length,
      byDiff,
      issueCount: issues.length,
      issues: issues.slice(0, 50),
    },
    null,
    2,
  ),
);
