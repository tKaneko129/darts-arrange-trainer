import { test, assert, equal, seeded } from './harness.js';
import { RANGES, createQuiz, buildHitTable, createEvaluator, FLIGHTS } from '../js/engine/index.js';

const rules = { out: 'double', bull: 'separate' };
let ev;
const evaluator = () => ev || (ev = createEvaluator(rules, buildHitTable(rules, FLIGHTS.BB)));

test('quiz stays in range, finishable, without repeats', () => {
  for (const range of RANGES) {
    const quiz = createQuiz({ evaluator: evaluator(), range: range.id, count: 20, rng: seeded(7) });
    equal(quiz.length, 20);
    for (const q of quiz) {
      assert(q.score >= range.min && q.score <= range.max && q.darts === 3);
      assert(evaluator().canFinish(q.score));
    }
    equal(new Set(quiz.map((q) => q.score)).size, 20);
  }
});

test('every range asks only scores that can finish', () => {
  equal(RANGES.map((r) => r.id), ['2-40', '41-80', '81-120', '121-180', 'all']);
  const scores = createQuiz({ evaluator: evaluator(), range: 'all', rng: seeded(1) }).map((q) => q.score);
  equal(scores.sort((a, b) => a - b), Array.from({ length: 400 }, (_, i) => i + 2).filter((s) => evaluator().canFinish(s)));
});

test('quiz repeats only after the pool is used up', () => {
  const quiz = createQuiz({ evaluator: evaluator(), range: { min: 2, max: 10 }, count: 20, darts: 1, rng: seeded(3) });
  equal(quiz.length, 20);
  const pool = 5; // 2, 4, 6, 8, 10
  equal(new Set(quiz.slice(0, pool).map((q) => q.score)).size, pool);
  equal(new Set(quiz.slice(pool, pool * 2).map((q) => q.score)).size, pool);
  assert(quiz.every((q, i) => i === 0 || q.score !== quiz[i - 1].score));
});

test('quiz is deterministic for a seed and empty for an empty pool', () => {
  const make = () => createQuiz({ evaluator: evaluator(), range: '41-80', count: 10, rng: seeded(42) });
  equal(make(), make());
  equal(createQuiz({ evaluator: evaluator(), range: { min: 171, max: 180 }, count: 5 }), []);
});

test('quiz without a count is one full round of the pool', () => {
  const quiz = createQuiz({ evaluator: evaluator(), range: { min: 2, max: 10 }, darts: 1, rng: seeded(5) });
  equal(quiz.map((q) => q.score).sort((a, b) => a - b), [2, 4, 6, 8, 10]);
  equal(createQuiz({ evaluator: evaluator(), range: { min: 171, max: 180 } }), []);
});

test('quiz does not start with the avoided score unless it is the only one', () => {
  for (let seed = 0; seed < 200; seed++) {
    const quiz = createQuiz({ evaluator: evaluator(), range: { min: 2, max: 10 }, darts: 1, rng: seeded(seed), avoid: 6 });
    assert(quiz[0].score !== 6);
    equal(quiz.length, 5);
  }
  equal(createQuiz({ evaluator: evaluator(), range: { min: 2, max: 2 }, darts: 1, avoid: 2 }), [{ score: 2, darts: 1 }]);
});
