import { test, assert } from './harness.js';
import { SKILLS, buildHitTable, createEvaluator } from '../js/engine/index.js';

const log = typeof globalThis.print === 'function' ? globalThis.print : (s) => console.log(s);

test('timing: first table + evaluate is quick', () => {
  const rules = { out: 'double', bull: 'separate' };
  const t0 = Date.now();
  const table = buildHitTable(rules, SKILLS.intermediate);
  const t1 = Date.now();
  const evaluator = createEvaluator(rules, table);
  evaluator.evaluate(170, ['T20', 'T20', 'DB']);
  const t2 = Date.now();
  evaluator.bestRoutes(121);
  const t3 = Date.now();
  log(`timing: table ${t1 - t0} ms, first evaluate(170) ${t2 - t1} ms, next bestRoutes(121) ${t3 - t2} ms`);
  // CI の揺らぎを考慮して目標 (150 ms) より緩くする
  assert(t2 - t0 < 1000, `too slow: ${t2 - t0} ms`);
});
