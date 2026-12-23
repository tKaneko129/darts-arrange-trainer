import { test, assert, equal, close, seeded } from './harness.js';
import { FLIGHTS, buildHitTable, createEvaluator, validateRoute, buildComments, buildBestReasons, weakThrows, pct, leavePoints, grade, leaveLabel, listTargets, scoreOf, canFinishWith, applyDart, aimPoint, segmentAt, routeAxes } from '../js/engine/index.js';

const cache = new Map();
function evaluatorFor(out, bull, level = 'BB') {
  const key = `${out}:${bull}:${level}`;
  if (!cache.has(key)) {
    const rules = { out, bull };
    cache.set(key, { rules, ev: createEvaluator(rules, buildHitTable(rules, FLIGHTS[level])) });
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
  equal(buildComments(ev.evaluate(100, ['T20'])), { summary: [], hardest: null, throws: [] });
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
          // 中心狙いはまとめた 20 個と SB だけ、それ以外は同率を含めて 3 件以上
          assert(e.steps.every((s) => (s.misses.some((m) => m.group)
            ? s.misses.length <= 2 : s.misses.length >= 3)));
          const c = buildComments(e);
          assert(c.summary.length === (e.percent < 80 ? 2 : 1) && c.throws.length === e.steps.length && (c.hardest === null || e.steps.every((s) => s.hitProb >= e.steps[c.hardest].hitProb)));
          assert(e.leaveScore >= 0 && e.leaveScore <= 1);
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

// doc/evaluation.md 2-4 節を素直に書き直した参照実装
const referenceCache = new Map();
function reference(rules, score) {
  const cacheKey = `${rules.out}:${rules.bull}:${score}`;
  if (!referenceCache.has(cacheKey)) referenceCache.set(cacheKey, computeReference(rules, score));
  return referenceCache.get(cacheKey);
}

function computeReference(rules, score) {
  const { rows } = buildHitTable(rules, FLIGHTS.BB);
  const targets = listTargets(rules);
  const segs = [...targets, 'MISS'];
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
  const leave = (r) => (r > 180 ? 0 : 0.6 * v(3, r));
  const w = memoise(leave, leave(score));
  const turn = (r) => (r > 180 ? 0 : v(3, r));
  const top = Math.max(...Array.from({ length: 180 }, (_, i) => turn(i + 1)));
  const quality = (r) => turn(r) / top;
  // W の方針。同値は先の的 (fat の SB は候補外)
  const choices = targets.filter((t) => !(rules.bull === 'fat' && t === 'SB'));
  const policy = new Map();
  const choose = (k, r) => {
    const key = `${k}:${r}`;
    if (!policy.has(key)) {
      let best = -1;
      let pick = null;
      for (const t of choices) {
        const value = expect(t, r, (n) => w(k - 1, n), leave(score));
        if (value > best) { best = value; pick = t; }
      }
      policy.set(key, pick);
    }
    return policy.get(key);
  };
  const ends = new Map();
  // 上がれずに終わる確率と N の加重和
  const unfinished = (k, r, t) => {
    const key = `${k}:${r}:${t}`;
    if (!ends.has(key)) {
      let p = 0;
      let q = 0;
      for (const s of segs) {
        const o = applyDart(r, s, rules);
        if (o.status === 'finish') continue;
        const [a, b] = o.status === 'bust' ? [1, quality(score)]
          : k === 1 ? [1, quality(o.remaining)] : unfinished(k - 1, o.remaining, choose(k - 1, o.remaining));
        p += rows[t][s] * a;
        q += rows[t][s] * b;
      }
      ends.set(key, [p, q]);
    }
    return ends.get(key);
  };
  const routes = [];
  const points = new Map();
  const point = (k, r, t) => {
    const key = `${k}:${r}:${t}`;
    if (!points.has(key)) points.set(key, (expect(t, r, (n) => w(k - 1, n), leave(score)) / w(k, r)) ** 4);
    return points.get(key);
  };
  const visit = (k, r, route, j) => {
    for (const t of targets) {
      if (t === 'SB' && rules.bull === 'fat') continue;
      const o = applyDart(r, t, rules);
      if (o.status === 'bust' || (o.status === 'continue' && k === 1)) continue;
      const next = j * point(k, r, t);
      if (o.status === 'finish') {
        const [a, b] = unfinished(k, r, t);
        routes.push({ route: [...route, t], leave: b / a, j: next });
      } else visit(k - 1, o.remaining, [...route, t], next);
    }
  };
  visit(3, score, [], 1);
  return { routes: routes.sort((a, b) => b.j - a.j), quality };
}

test('percent equals a brute-force J ratio and best is exact', () => {
  for (const [out, bull] of [['open', 'fat'], ['double', 'separate'], ['master', 'fat']]) {
    const { rules, ev } = evaluatorFor(out, bull);
    for (const score of [32, 40, 61, 100]) {
      const { routes: all, quality } = reference(rules, score);
      const max = all[0].j;
      const best = ev.bestRoutes(score, { limit: 5 });
      best.forEach((b, i) => close(b.percent, Math.round((100 * all[i].j) / max), 0, `${out} ${score} #${i}`));
      close(ev.evaluate(score, best[0].route).percent, 100, 0);
      const step = Math.max(1, Math.floor(all.length / 200));
      for (let i = 0; i < all.length; i += step) {
        const e = ev.evaluate(score, all[i].route);
        equal(e.percent, Math.round((100 * all[i].j) / max), `${out} ${score} ${all[i].route}`);
        close(e.leaveScore, all[i].leave, 1e-9, `leaveScore ${out} ${score} ${all[i].route}`);
        e.steps.forEach((step, index) => {
          const left = 3 - index - 1;
          for (const miss of step.misses) {
            if (miss.group) equal(miss.leaveCounts !== null, left === 0);
            else if (miss.status === 'bust') close(miss.leaveScore, quality(score), 1e-9);
            else if (miss.status === 'continue' && left === 0) close(miss.leaveScore, quality(miss.remaining), 1e-9);
            else equal(miss.leaveScore, null);
          }
        });
      }
    }
  }
});

test('percent discriminates between good and poor routes', () => {
  const open = evaluatorFor('open', 'fat');
  const p = (ev, score, route) => ev.evaluate(score, route).percent;
  const detour = p(open.ev, 40, ['S20', 'T1', 'S17']);
  assert(detour < 80, `S20-T1-S17 ${detour}`);
  const simple = p(open.ev, 40, ['S20', 'S20']);
  assert(simple >= 90, `S20-S20 ${simple}`);
  const worst = Math.min(...reference(open.rules, 40).routes.map((r) => p(open.ev, 40, r.route)));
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

test('leaveScore matches a seeded Monte Carlo of the last dart', () => {
  const { rules, ev } = evaluatorFor('double', 'separate');
  const { quality } = reference(rules, 81);
  const route = ['S19', 'S12', 'DB']; // 81 -> 62 -> 50
  const rng = seeded(7);
  const aim = aimPoint('DB', rules);
  let sum = 0;
  let count = 0;
  while (count < 200000) {
    const radius = FLIGHTS.BB.sigma * Math.sqrt(-2 * Math.log(1 - rng()));
    const angle = 2 * Math.PI * rng();
    const o = applyDart(50, segmentAt(aim.x + radius * Math.cos(angle), aim.y + radius * Math.sin(angle)), rules);
    if (o.status === 'finish') continue;
    sum += quality(o.status === 'bust' ? 81 : o.remaining);
    count++;
  }
  close(ev.evaluate(81, route).leaveScore, sum / count, 0.005);
});

test('number quality favours the usual doubles', () => {
  const { quality } = reference(evaluatorFor('double', 'separate').rules, 40);
  const worstGood = Math.min(...[32, 40, 24, 16].map(quality));
  assert(worstGood >= 0.9, `good ${worstGood}`);
  assert(worstGood > Math.max(...[31, 33, 39].map(quality)));
});

// 狙いがトリプルでも、シングルに入って続けられるなら高く評価する
test('a triple that still connects from the single is not punished', () => {
  const { ev } = evaluatorFor('master', 'fat');
  const p = (score, route) => ev.evaluate(score, route).percent;
  for (const [score, route] of [[89, ['T19', 'D16']], [73, ['T19', 'D8']], [96, ['T20', 'D18']], [94, ['T18', 'D20']],
    [89, ['S19', 'S20', 'DB']], [64, ['S14', 'DB']], [67, ['S17', 'DB']]]) {
    assert(p(score, route) >= 90, `${score} ${route} ${p(score, route)}`);
  }
  // T20 だと 1 本で上がれない 29 が残る
  assert(p(89, ['T20', 'S9', 'D10']) < 75);
  // オープンアウトの 61 は、外れても続けやすいブルから
  const open = evaluatorFor('open', 'fat').ev;
  assert(open.evaluate(61, ['DB', 'S11']).percent > open.evaluate(61, ['S11', 'DB']).percent);
});

test('practice uses the same judgement as a match', () => {
  for (const [out, bull, score, route] of [['master', 'fat', 90, ['T20', 'D15']], ['double', 'separate', 121, ['T20', 'S11', 'DB']], ['open', 'fat', 50, ['SB']]]) {
    const { rules, ev } = evaluatorFor(out, bull);
    let left = 3;
    for (const step of ev.evaluate(score, route).steps) {
      const list = ev.choices(left--, step.before, { start: score, opponentChance: 0.4 });
      const mine = list.find((c) => c.seg === (bull === 'fat' && step.seg === 'SB' ? 'DB' : step.seg));
      close(step.choice, (mine.value / list[0].value) ** 4, 1e-12, `${score} ${step.seg}`);
      close(mine.value, step.finish + 0.6 * step.next, 1e-9);
      assert(!step.better || step.better.choice > step.choice);
      for (const b of step.branches) {
        const o = applyDart(step.before, b.seg, rules);
        equal([b.status, b.remaining], [o.status, o.remaining]);
        equal(b.next !== null, o.status === 'continue' && left > 0);
        equal(b.leaveScore !== null, o.status === 'continue' && left === 0);
        if (b.next) equal(b.next, ev.choices(left, b.remaining, { start: score, opponentChance: 0.4 })[0].seg);
      }
    }
  }
});

test('branches list the single and the triple of the aimed number', () => {
  const { ev } = evaluatorFor('master', 'fat');
  const [step] = ev.evaluate(89, ['T19', 'D16']).steps;
  equal(step.branches.map((b) => [b.seg, b.remaining, b.next, b.canFinish]), [['T19', 32, 'D16', true], ['S19', 70, 'S20', true]]);
  equal(ev.evaluate(40, ['D20']).steps[0].branches.map((b) => [b.seg, b.status]), [['D20', 'finish'], ['S20', 'continue']]);
});

test('route axes compare with the best route', () => {
  const { ev } = evaluatorFor('double', 'separate');
  const axes = (score, route) => Object.fromEntries(
    routeAxes(ev.evaluate(score, route), ev.evaluate(score, ev.bestRoutes(score)[0].route)).map((x) => [x.id, x.score]));
  assert(Object.values(axes(61, ev.bestRoutes(61)[0].route)).every((v) => v === 1));
  // 続けやすいトリプルでは「狙い」が下がらず、遠回りでは下がる
  assert(axes(81, ['T19', 'D12']).aim > 0.9);
  assert(axes(61, ['D4', 'T1', 'DB']).aim < 0.6, JSON.stringify(axes(61, ['D4', 'T1', 'DB'])));
  // どの点数・ルートでも 0〜1 か、比べられない null
  for (const [score, route] of [[40, ['D20']], [2, ['D1']], [50, ['DB']], [61, ['D4', 'T1', 'DB']], [170, ['T20', 'T20', 'DB']]]) {
    for (const [id, value] of Object.entries(axes(score, route))) assert(value === null || (value >= 0 && value <= 1), `${score} ${id} ${value}`);
  }
});

test('leave labels', () => {
  equal([1, 0.8, 0.79, 0.6, 0.59, 0].map(leaveLabel), ['良い', '良い', '普通', '普通', '悪い', '悪い']);
});

// 理由の文の形と、並べた数値の大小が「勝ち・負け」と合うことを調べる
function checkReasons(ev, best, rival, where) {
  const comments = buildComments(best).summary;
  assert(comments.length >= 1 && comments.every((c) => c && !/NaN|undefined|null/.test(c)), `${where}: ${comments}`);
  for (const { seg, misses } of best.steps) {
    if (seg !== 'DB' && !(seg === 'SB' && best.bullAsOne)) continue;
    assert(misses[0] && misses.every((m) => !/^S\d/.test(m.seg)), `${where}: ${JSON.stringify(misses)}`);
  }
  const reasons = buildBestReasons(best, rival, { rivalIsUser: false });
  const message = `${where}: ${reasons.join(' / ')}`;
  assert(reasons.length >= 1 && reasons.length <= 4, message);
  assert(reasons.every((r) => r && !/NaN|undefined|null|Infinity/.test(r)), message);
  if (!rival) return;
  const weak = weakThrows(rival);
  assert(weak.every(({ step, loss }) => loss > 0 && step.better.choice > step.choice), message);
}

// 全点数の走査は重いので、BB では 100% の確認と理由の確認で評価器を共有する
test('best route is 100 and reasons hold for every finishable score and rule', () => {
  for (const level of ['C', 'BB', 'SA']) {
    for (const out of ['open', 'master', 'double']) {
      for (const bull of ['fat', 'separate']) {
        // 他のテストのメモを持ち越さず、終わったら解放する
        const rules = { out, bull };
        const ev = createEvaluator(rules, buildHitTable(rules, FLIGHTS[level]));
        for (let darts = level === 'BB' ? 1 : 3; darts <= 3; darts++) {
          for (let score = 2; score <= 180; score++) {
            if (!ev.canFinish(score, darts)) continue;
            const top = ev.bestRoutes(score, { darts, limit: darts === 3 ? 2 : 1 });
            const [best, rival] = top.map((item) => ev.evaluate(score, item.route, { darts }));
            const where = `${level} ${out} ${bull} ${score}/${darts}`;
            assert(top[0].percent === 100 && best.percent === 100 && best.leaveScore > 0 && best.leaveScore <= 1,
              `${where} ${top[0].percent} ${best.percent} ${best.leaveScore}`);
            if (darts === 3) checkReasons(ev, best, rival ?? null, where);
          }
        }
      }
    }
  }
});

test('weak throws add up to the gap between routes', () => {
  for (const [out, bull] of [['open', 'fat'], ['double', 'separate'], ['master', 'fat']]) {
    const { rules, ev } = evaluatorFor(out, bull);
    for (const score of [32, 40, 61, 100]) {
      const { routes } = reference(rules, score);
      const step = Math.max(1, Math.floor(routes.length / 50));
      for (let i = 0; i < routes.length; i += step) {
        const { steps } = ev.evaluate(score, routes[i].route);
        close(steps.reduce((j, s) => j * s.choice, 1), routes[i].j, 1e-12);
      }
    }
  }
});

test('best reasons for the only route', () => {
  const { ev } = evaluatorFor('double', 'separate');
  equal(ev.bestRoutes(170).length, 1);
  equal(buildBestReasons(ev.evaluate(170, ['T20', 'T20', 'DB']), null),
    ['この点数で上がれるルートは T20→T20→DB だけです。']);
});

test('best reasons call another 100% route practically equal', () => {
  const { ev } = evaluatorFor('double', 'separate');
  const best = ev.evaluate(40, ['D20']);
  const text = buildBestReasons(best, { ...best, route: ['S20', 'D10'] }, { rivalIsUser: true });
  assert(text[0].includes('互角'), text[0]);
  assert(text.every((t) => !t.includes('上回')), text.join(' / '));
});

test('best reasons say when the stored percent is outdated', () => {
  const { ev } = evaluatorFor('double', 'separate');
  const best = ev.evaluate(52, ev.bestRoutes(52)[0].route);
  const user = ev.evaluate(52, ['S16', 'D18']);
  const options = { rivalIsUser: true, storedPercent: user.percent };
  assert(!buildBestReasons(best, user, options)[0].includes('今の計算'));
  const old = buildBestReasons(best, user, { ...options, storedPercent: user.percent - 1 })[0];
  assert(old.includes(`今の計算では${user.percent}%`), old);
  const own = buildBestReasons(best, user, { rivalIsUser: false, storedPercent: 90 })[0];
  assert(own.startsWith('今の計算では'), own);
});

test('reasons name the weak throw and show numbers in the right order', () => {
  const { ev } = evaluatorFor('master', 'fat');
  const best = ev.evaluate(92, ev.bestRoutes(92)[0].route);
  const user = ev.evaluate(92, ['DB', 'S10', 'D16']);
  equal(weakThrows(user)[0].index, 1);
  const { step } = weakThrows(user)[0];
  assert(step.better.finish > step.finish);
  const reasons = buildBestReasons(best, user, { rivalIsUser: true });
  assert(reasons.some((t) => t.includes('2投目(残り42)') && t.includes(`${step.better.seg}が${pct(step.better.finish)}`)), reasons.join(' / '));
  assert(buildComments(user).throws[1].startsWith('S10より'));
});

test('shared number formats', () => {
  equal([0.0005, 0.052, 0.114].map(pct), ['0.1%未満', '5.2%', '11%']);
  equal(leavePoints(0.939), '93点');
});

// 全部の的を 1 つのばらつきで計算する評価器。フライトの設定を変えても期待値が動かない
const singleSpread = (out, bull, flight = 'BB') => {
  const rules = { out, bull };
  return createEvaluator(rules, buildHitTable(rules, { sigma: FLIGHTS[flight].sigma }));
};

const groupOf = (step) => step.misses.find((m) => m.group === 'singles');
const singles = Array.from({ length: 20 }, (_, i) => `S${i + 1}`);

test('a bull miss groups the twenty singles into one entry', () => {
  const { rules, ev } = evaluatorFor('open', 'fat');
  const { rows } = buildHitTable(rules, FLIGHTS.BB);
  const e = ev.evaluate(61, ['DB', 'S11']);
  const group = groupOf(e.steps[0]);
  close(group.prob, rows.DB.S7, 1e-12);
  close(group.totalProb, 20 * group.prob, 1e-12);
  equal([group.minRemaining, group.maxRemaining, group.leaveCounts], [41, 60, null]);
  equal(group.finishable, singles.filter((s) => ev.canFinish(61 - scoreOf(s, rules), 2)).length);
});

test('a last dart bull miss counts the numbers left by quality', () => {
  for (const [out, bull, route] of [['double', 'separate', ['S20', 'S11', 'DB']], ['master', 'fat', ['S11', 'S20', 'DB']]]) {
    const { rules, ev } = evaluatorFor(out, bull);
    const { quality } = reference(rules, 81);
    const e = ev.evaluate(81, route);
    const expected = { good: 0, normal: 0, bad: 0 };
    const keys = { 良い: 'good', 普通: 'normal', 悪い: 'bad' };
    for (let n = 1; n <= 20; n++) expected[keys[leaveLabel(quality(50 - n))]]++;
    const group = groupOf(e.steps[2]);
    equal(group.leaveCounts, expected);
    equal([group.minRemaining, group.maxRemaining, group.finishable], [30, 49, 0]);
  }
});

test('misses tied with the third are all listed', () => {
  const { ev } = evaluatorFor('double', 'separate');
  for (const route of [['D20'], ['S20', 'D10']]) {
    const names = ev.evaluate(40, route).steps[0].misses.map((m) => m.seg);
    assert(names.includes('S1') && names.includes('S5'), `${route} ${names}`);
  }
});

// 計算値の固定。表示の変更で評価が動かないことを確かめる
test('percent and leaveScore stay fixed', () => {
  for (const [out, bull, score, route, percent, leave] of [
    ['open', 'fat', 61, ['DB', 'S11'], 99, 0.501521346815337],
    ['double', 'separate', 81, ['S20', 'S11', 'DB'], 50, 0.6960396280092113],
    ['master', 'fat', 81, ['S11', 'S20', 'DB'], 100, 0.6502176250440406],
    ['double', 'separate', 40, ['D20'], 100, 0.8572117671920606],
  ]) {
    const e = singleSpread(out, bull).evaluate(score, route);
    equal(e.percent, percent, `${score} ${route}`);
    close(e.leaveScore, leave, 1e-9, `${score} ${route}`);
  }
});

test('centre aims list only the group and SB', () => {
  for (const [out, bull, score, route] of [['open', 'fat', 61, ['DB', 'S11']], ['double', 'separate', 81, ['S20', 'S11', 'DB']],
    ['double', 'fat', 81, ['S20', 'S11', 'DB']]]) {
    const { misses } = evaluatorFor(out, bull).ev.evaluate(score, route).steps.find((s) => s.seg === 'DB');
    assert(misses.length <= 2 && misses.every((m) => m.group === 'singles' || m.seg === 'SB'), JSON.stringify(misses));
  }
});
