import { test, assert, equal, close } from './harness.js';
import { SKILLS, buildHitTable, createEvaluator, validateRoute, buildComments, grade, listTargets, scoreOf, canFinishWith, applyDart } from '../js/engine/index.js';

const cache = new Map();
function evaluatorFor(out, bull, level = 'intermediate') {
  const key = `${out}:${bull}:${level}`;
  if (!cache.has(key)) {
    const rules = { out, bull };
    cache.set(key, { rules, ev: createEvaluator(rules, buildHitTable(rules, SKILLS[level])) });
  }
  return cache.get(key);
}

test('unfinishable double-out scores with separate bull', () => {
  const { ev } = evaluatorFor('double', 'separate');
  const impossible = [];
  for (let s = 2; s <= 170; s++) if (!ev.canFinish(s)) impossible.push(s);
  equal(impossible, [159, 162, 163, 165, 166, 168, 169]);
  equal(ev.bestRoutes(169), []);
  assert(!ev.canFinish(1));
  assert(!ev.canFinish(171));
  assert(!ev.canFinish(3, 0));
});

test('evaluate rejects invalid routes', () => {
  const { ev } = evaluatorFor('double', 'fat');
  equal(ev.evaluate(40, ['T20']), { ok: false, reason: 'bust' });
  equal(ev.evaluate(100, ['T20']), { ok: false, reason: 'incomplete' });
  equal(buildComments(ev.evaluate(100, ['T20'])), []);
});

test('grades', () => {
  equal([100, 90, 89, 80, 79, 60, 59, 40, 39, 0].map((p) => grade(p).rank),
    ['S', 'S', 'A', 'A', 'B', 'B', 'C', 'C', 'D', 'D']);
});

test('best route is 100 and all values are in range', () => {
  for (const out of ['open', 'master', 'double']) {
    for (const bull of ['fat', 'separate']) {
      const { rules, ev } = evaluatorFor(out, bull);
      for (const score of [2, 3, 32, 50, 61, 100, 120, 158, 170, 180]) {
        const best = ev.bestRoutes(score, { limit: 5 });
        assert(best.length > 0 || !ev.canFinish(score));
        best.forEach((b, i) => {
          assert(validateRoute(score, b.route, rules).ok, `${out} ${bull} ${b.route}`);
          assert(b.percent >= 0 && b.percent <= 100);
          assert(b.finishProb >= 0 && b.finishProb <= 1);
          if (i > 0) assert(b.percent <= best[i - 1].percent);
          const e = ev.evaluate(score, b.route);
          assert(e.percent === b.percent, `${score} ${b.route} ${e.percent} ${b.percent}`);
          close(e.finishProb, b.finishProb, 1e-12);
          assert(e.straightProb <= e.finishProb + 1e-12);
          assert(e.followRate === null || (e.followRate >= 0 && e.followRate <= 1));
          assert(e.steps.every((s) => s.misses.length === 3));
          const c = buildComments(e);
          assert(c.length >= 1 && c.length <= 3);
        });
        if (best.length > 0) equal(best[0].percent, 100);
      }
    }
  }
});

test('search covers every route (brute force, 2 darts)', () => {
  for (const [out, bull] of [['open', 'fat'], ['double', 'fat'], ['master', 'separate']]) {
    const { rules, ev } = evaluatorFor(out, bull);
    for (const score of [25, 40, 50, 70, 100]) {
      const top = ev.bestRoutes(score, { darts: 2, limit: 1 })[0];
      if (!top) continue;
      const routes = [];
      for (const a of listTargets()) {
        const rest = score - scoreOf(a, rules);
        if (rest === 0 && canFinishWith(a, rules)) routes.push([a]);
        if (rest > 0) for (const b of listTargets()) routes.push([a, b]);
      }
      for (const route of routes) {
        const e = ev.evaluate(score, route, { darts: 2 });
        if (e.ok) assert(e.percent <= 100 && e.best.percent === 100, `${score} ${route}`);
      }
      const values = routes.filter((r) => validateRoute(score, r, rules, 2).ok)
        .map((r) => ev.evaluate(score, r, { darts: 2 }).percent);
      equal(Math.max(...values), 100, `${out} ${score}`);
    }
  }
});

// doc/evaluation.md 2-3 節を素直に書き直した参照実装
function reference(rules, score) {
  const { rows } = buildHitTable(rules, SKILLS.intermediate);
  const targets = listTargets(rules);
  const segs = [...targets, 'MISS'];
  const same = (r, t, s) => s === t || (rules.bull === 'fat' && ['SB', 'DB'].includes(t) && ['SB', 'DB'].includes(s)
    && applyDart(r, s, rules).status === applyDart(r, t, rules).status);
  const expect = (t, r, next, bust) => segs.reduce((sum, s) => {
    const o = applyDart(r, s, rules);
    return sum + rows[t][s] * (o.status === 'finish' ? 1 : o.status === 'bust' ? bust : next(o.remaining));
  }, 0);
  const memoise = (end, bust) => {
    const memo = new Map();
    const value = (k, r) => {
      if (k === 0) return end(r);
      const key = `${k}:${r}`;
      if (!memo.has(key)) memo.set(key, Math.max(...targets.map((t) => expect(t, r, (n) => value(k - 1, n), bust))));
      return memo.get(key);
    };
    return value;
  };
  const v = memoise(() => 0, 0);
  const leave = (r) => (r > 180 ? 0 : 0.25 * v(3, r));
  const w = memoise(leave, leave(score));
  const cache = new Map();
  const part = (k, r, t) => {
    const key = `${k}:${r}:${t}`;
    if (!cache.has(key)) {
      let hit = 0;
      let miss = 0;
      for (const s of segs) {
        if (same(r, t, s)) { hit += rows[t][s]; continue; }
        const o = applyDart(r, s, rules);
        miss += rows[t][s] * (o.status === 'finish' ? 1 : o.status === 'bust' ? leave(score) : w(k - 1, o.remaining));
      }
      cache.set(key, { hit, miss });
    }
    return cache.get(key);
  };
  const routes = [];
  const visit = (k, r, route, base, reach) => {
    for (const t of targets) {
      if (t === 'SB' && rules.bull === 'fat') continue;
      const o = applyDart(r, t, rules);
      if (o.status === 'bust' || (o.status === 'continue' && k === 1)) continue;
      const { hit, miss } = part(k, r, t);
      const u = base + reach * miss;
      const p = reach * hit;
      if (o.status === 'finish') routes.push({ route: [...route, t], j: (u + p) * p ** 0.2 });
      else visit(k - 1, o.remaining, [...route, t], u, p);
    }
  };
  visit(3, score, [], 0, 1);
  return routes.sort((a, b) => b.j - a.j);
}

test('percent equals a brute-force J ratio and best is exact', () => {
  for (const [out, bull] of [['open', 'fat'], ['double', 'separate']]) {
    const { rules, ev } = evaluatorFor(out, bull);
    for (const score of [32, 40, 60, 100]) {
      const all = reference(rules, score);
      const max = all[0].j;
      const best = ev.bestRoutes(score, { limit: 5 });
      best.forEach((b, i) => close(b.percent, Math.round((100 * all[i].j) / max), 0, `${out} ${score} #${i}`));
      close(ev.evaluate(score, best[0].route).percent, 100, 0);
      const step = Math.max(1, Math.floor(all.length / 200));
      for (let i = 0; i < all.length; i += step) {
        equal(ev.evaluate(score, all[i].route).percent, Math.round((100 * all[i].j) / max), `${out} ${score} ${all[i].route}`);
      }
    }
  }
});

test('percent discriminates between good and poor routes', () => {
  const open = evaluatorFor('open', 'fat');
  const p = (ev, score, route) => ev.evaluate(score, route).percent;
  const detour = p(open.ev, 40, ['S20', 'T1', 'S17']);
  assert(detour < 65, `S20-T1-S17 ${detour}`);
  const simple = p(open.ev, 40, ['S20', 'S20']);
  assert(simple >= 90, `S20-S20 ${simple}`);
  const worst = Math.min(...reference(open.rules, 40).map((r) => p(open.ev, 40, r.route)));
  assert(worst < 40, `worst ${worst}`);
  const { ev } = evaluatorFor('double', 'separate');
  for (const [score, route] of [[100, ['T20', 'D20']], [40, ['D20']], [81, ['T19', 'D12']], [60, ['S20', 'D20']]]) {
    const value = p(ev, score, route);
    assert(value >= 90, `${score} ${route} ${value}`);
  }
});

test('sensible ordering: one bull beats three singles at 50', () => {
  const { ev } = evaluatorFor('open', 'fat');
  const direct = ev.evaluate(50, ['DB']);
  const slow = ev.evaluate(50, ['S20', 'S20', 'S10']);
  assert(direct.percent > slow.percent, `${direct.percent} vs ${slow.percent}`);
  assert(direct.finishProb > slow.finishProb);
});

test('fat bull treats SB and DB as the same hit except on a double-out finish', () => {
  const open = evaluatorFor('open', 'fat').ev;
  assert(open.bestRoutes(100, { limit: 10 }).every((b) => !b.route.includes('SB')));
  equal(open.evaluate(50, ['SB']).percent, open.evaluate(50, ['DB']).percent);
  const double = evaluatorFor('double', 'fat').ev;
  const setup = double.evaluate(90, ['SB', 'D20']);
  const same = double.evaluate(90, ['DB', 'D20']);
  close(setup.straightProb, same.straightProb, 1e-12);
  assert(setup.steps[0].misses.every((m) => m.seg !== 'SB' && m.seg !== 'DB'));
  const finish = double.evaluate(50, ['DB']);
  const sb = finish.steps[0].misses.find((m) => m.seg === 'SB');
  assert(!sb || sb.status === 'bust');
  assert(finish.steps[0].hitProb < setup.steps[0].hitProb);
});

test('followRate is null with a single dart', () => {
  const { ev } = evaluatorFor('double', 'separate');
  equal(ev.evaluate(40, ['D20'], { darts: 1 }).followRate, null);
  assert(ev.evaluate(40, ['D20']).followRate > 0);
});
