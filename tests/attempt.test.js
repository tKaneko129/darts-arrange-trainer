import { test, equal } from './harness.js';
import { analyzeAttempt } from '../js/ui/attempt.js';

const labels = { segName: (seg) => seg, outName: 'ダブルアウト' };
const analyze = (score, route) =>
  analyzeAttempt(score, route, { out: 'double', bull: 'separate' }, 3, labels);
const statuses = (result) => result.rows.map((row) => row.status);

test('attempt: bust below zero leaves the rest unthrown', () => {
  const result = analyze(61, ['S20', 'T20', 'D1']);
  equal(result.reason, '2投目のT20はバースト: 残り41を超えます。');
  equal(statuses(result), ['continue', 'bust', 'unthrown']);
  equal(result.rows[0], { seg: 'S20', status: 'continue', before: 61, after: 41 });
  equal(result.rows[2], { seg: 'D1', status: 'unthrown' });
});

test('attempt: bust on a wrong finishing target', () => {
  equal(analyze(20, ['S20']).reason, '1投目のS20はバースト: ダブルアウトではこの的で上がれません。');
});

test('attempt: bust on remaining 1 in double out', () => {
  equal(analyze(21, ['S20']).reason, '1投目のS20はバースト: 残り1になり上がれません。');
});

test('attempt: incomplete counts the darts entered', () => {
  equal(analyze(61, ['S20', 'S1']).reason, '2投で残り40点。上がれていません。');
  equal(analyze(100, ['S20', 'S20', 'S20']).reason, '3投で残り40点。上がれていません。');
});

test('attempt: darts after finishing are extra', () => {
  const result = analyze(32, ['D16', 'S1', 'S1']);
  equal(result.ok, false);
  equal(result.reason, '1投目で上がった後に、余分な投があります。');
  equal(statuses(result), ['finish', 'extra', 'extra']);
});

test('attempt: a finishing route has no reason', () => {
  const result = analyze(40, ['D20']);
  equal([result.ok, result.reason], [true, null]);
});
