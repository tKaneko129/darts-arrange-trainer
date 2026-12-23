import { test, assert, equal, close } from './harness.js';
import {
  FLIGHTS, applyDart, buildBestReasons, buildComments, buildHitTable, createEvaluator, listTargets, routeAxes, validateRoute,
} from '../js/engine/index.js';

const setup = (out, bull, level) => {
  const rules = { out, bull };
  const table = buildHitTable(rules, FLIGHTS[level]);
  return { rules, table, ev: createEvaluator(rules, table) };
};

// 定義どおりの素朴な計算
function reference({ rules, table, ev }) {
  const next = (r) => ev.finishChance(r);
  const memo = new Map();
  // 上がり = 1、上がれずに終わったら 0.25 * 次のラウンドで上がる確率
  const future = (start) => {
    if (memo.has(start)) return memo.get(start);
    const seen = new Map();
    const v = (k, r) => {
      if (k === 0) return 0.25 * next(r);
      const key = r * 4 + k;
      if (!seen.has(key)) {
        seen.set(key, Math.max(...listTargets().map((aim) => Object.entries(table.rows[aim]).reduce((sum, [seg, p]) => {
          if (!p) return sum;
          const o = applyDart(r, seg, rules);
          return sum + p * (o.status === 'finish' ? 1 : o.status === 'bust' ? 0.25 * next(start) : v(k - 1, o.remaining));
        }, 0))));
      }
      return seen.get(key);
    };
    memo.set(start, v(3, start));
    return memo.get(start);
  };
  // 狙いを変えずに 3 投したときの平均
  const average = (score, route, valueOf) => {
    const go = (i, r) => (i === route.length ? valueOf(r)
      : Object.entries(table.rows[route[i]]).reduce((sum, [seg, p]) => {
        if (!p) return sum;
        const o = applyDart(r, seg, rules);
        return sum + p * (o.status === 'bust' ? valueOf(score) : go(i + 1, o.remaining));
      }, 0));
    return go(0, score);
  };
  return { next, future, average };
}

test('setup percent matches the definition', () => {
  const s = setup('double', 'separate', 'BB');
  const ref = reference(s);
  const j = (score, route) => {
    const planned = validateRoute(score, route, s.rules).remainings[2];
    return ref.average(score, route, ref.future) * ref.future(planned) ** 0.25;
  };
  for (const score of [181, 215]) {
    const [best] = s.ev.bestRoutes(score);
    for (const route of [['T20', 'T19', 'S7'], ['S20', 'DB', 'T18']]) {
      const e = s.ev.evaluate(score, route);
      equal(e.percent, Math.round((100 * j(score, route)) / j(score, best.route)));
      close(e.nextProb, ref.average(score, route, ref.next), 1e-9);
      close(e.missValue * (1 - e.straightProb) + e.straightProb * e.planValue, ref.average(score, route, ref.future), 1e-9);
    }
  }
});

test('setup best routes beat every other set of darts', () => {
  for (const [out, bull, level] of [['open', 'fat', 'C'], ['double', 'separate', 'SA'], ['master', 'fat', 'AA']]) {
    const { ev, rules } = setup(out, bull, level);
    const targets = ['T20', 'T19', 'S20', 'D16', 'DB'];
    for (const score of [181, 264, 360]) {
      const best = ev.bestRoutes(score);
      equal([best.length, best[0].percent], [3, 100]);
      for (const item of best) {
        assert(validateRoute(score, item.route, rules).ok);
        equal(ev.evaluate(score, item.route).percent, item.percent);
      }
      for (const a of targets) {
        for (const b of targets) {
          for (const c of targets) {
            const e = ev.evaluate(score, [a, b, c]);
            if (!e.ok) continue;
            assert(e.percent >= 0 && e.percent <= 100);
            // 投げる順は関係ない
            equal(ev.evaluate(score, [c, a, b]).percent, e.percent);
          }
        }
      }
      assert(ev.evaluate(score, ['S1', 'S1', 'S1']).percent < 40);
    }
  }
});

test('setup axes, comments, and reasons are complete', () => {
  const { ev } = setup('double', 'separate', 'BB');
  for (const score of [181, 240, 300, 360]) {
    const top = ev.bestRoutes(score).map((item) => ev.evaluate(score, item.route));
    assert(routeAxes(top[0], top[0]).every((a) => a.score === 1 || (a.id === 'leave' && a.score === null)));
    const poor = ev.evaluate(score, ['S1', 'D3', 'S5']);
    assert(routeAxes(poor, top[0]).every((a) => a.score === null || (a.score >= 0 && a.score <= 1)));
    const { summary, hardest } = buildComments(poor);
    assert(summary.length === 2 && hardest === 1);
    const texts = [...summary, ...buildBestReasons(top[0], top[1]), ...buildBestReasons(top[0], poor, { rivalIsUser: true })];
    assert(texts.every((text) => text && !/NaN|undefined|null|Infinity/.test(text)), texts.join(' / '));
  }
});
