import { test, assert, equal, close, seeded } from './harness.js';
import {
  FLIGHTS, applyDart, buildHitTable, buildMatchComments, createEvaluator, createOpponent, describeOpponent,
  judgeTurn, listTargets, throwDart,
} from '../js/engine/index.js';

const cache = new Map();
function setup(out, bull, flight) {
  const key = `${out}|${bull}|${flight}`;
  if (!cache.has(key)) {
    const rules = { out, bull };
    const table = buildHitTable(rules, FLIGHTS[flight]);
    cache.set(key, { rules, table, ev: createEvaluator(rules, table) });
  }
  return cache.get(key);
}
const T = (...pairs) => pairs.map(([aim, hit = aim]) => ({ aim, hit }));

test('throwDart follows the hit table', () => {
  const { table } = setup('double', 'separate', 'BB');
  const rng = seeded(11);
  const n = 40000;
  const count = {};
  for (let i = 0; i < n; i++) {
    const seg = throwDart(table, 'D20', rng);
    count[seg] = (count[seg] ?? 0) + 1;
  }
  for (const [seg, p] of Object.entries(table.rows.D20)) close((count[seg] ?? 0) / n, p, 0.012, seg);
  assert(table.rows.D20[throwDart(table, 'D20', () => 0)] > 0);
  assert(table.rows.D20[throwDart(table, 'D20', () => 1 - 1e-17)] > 0);
});

test('opponents cover every band and only finishable low scores', () => {
  const { ev } = setup('double', 'separate', 'BB');
  const rng = seeded(5);
  const bands = [0, 0, 0];
  for (let i = 0; i < 900; i++) {
    const score = createOpponent(ev, rng);
    assert(Number.isInteger(score) && score >= 2 && score <= 260);
    if (score <= 180) assert(ev.canFinish(score), String(score));
    bands[score <= 60 ? 0 : score <= 180 ? 1 : 2]++;
  }
  assert(bands.every((b) => b > 230), bands.join());
});

test('opponent labels follow the chance', () => {
  const { ev } = setup('double', 'separate', 'BB');
  equal(describeOpponent(ev, 200), { score: 200, chance: 0, label: '上がれない' });
  equal(describeOpponent(ev, 169).label, '上がれない');
  equal(describeOpponent(ev, 170).label, 'ほぼ上がれない');
  equal(describeOpponent(setup('open', 'fat', 'BB').ev, 20).label, '上がりやすい');
});

// 本体とは別に、定義どおりに価値を計算する
function reference({ rules, table }) {
  const targets = listTargets();
  const build = (end, bust) => {
    const memo = new Map();
    const q = (k, r, t) => Object.entries(table.rows[t]).reduce((sum, [seg, p]) => {
      const o = applyDart(r, seg, rules);
      return sum + p * (o.status === 'finish' ? 1 : o.status === 'bust' ? bust : v(k - 1, o.remaining));
    }, 0);
    const v = (k, r) => {
      if (k === 0) return end(r);
      const key = r * 4 + k;
      if (!memo.has(key)) memo.set(key, Math.max(...targets.map((t) => q(k, r, t))));
      return memo.get(key);
    };
    return { q, v };
  };
  const finish = build(() => 0, 0);
  const next = (r) => (r > 180 ? 0 : finish.v(3, r));
  return {
    next,
    choice(start, opponent, k, r, t) {
      const w = 0.85 * (1 - next(opponent));
      const { q, v } = build((x) => w * next(x), w * next(start));
      return (q(k, r, t) / v(k, r)) ** 4;
    },
  };
}

test('judgeTurn matches the definition', () => {
  const s = setup('double', 'separate', 'BB');
  const ref = reference(s);
  const e = judgeTurn(s.ev, s.rules, { score: 32, opponent: 40, throws: T(['S16', 'S8'], ['D12', 'MISS'], ['S4', 'S4']) });
  assert(e.ok && !e.finished && !e.bust);
  equal(e.steps.map((x) => [x.before, x.after]), [[32, 24], [24, 24], [24, 20]]);
  [[3, 32, 'S16'], [2, 24, 'D12'], [1, 24, 'S4']].forEach(([k, r, t], i) => {
    close(e.steps[i].choice, ref.choice(32, 40, k, r, t), 1e-9, t);
  });
  const [a, b, c] = e.steps.map((x) => x.choice);
  close(e.leaveChance, ref.next(20), 1e-9);
  close(e.opponent.chance, ref.next(40), 1e-9);
  const axes = Object.fromEntries(e.axes.map((x) => [x.id, x.score]));
  equal(Object.keys(axes), ['situation', 'plan', 'aim', 'adjust', 'leave']);
  close(axes.plan, a, 1e-12);
  close(axes.adjust, (b + c) / 2, 1e-12);
  assert(Object.values(axes).every((x) => x >= 0 && x <= 1));
  equal(e.percent, Math.round(20 * Object.values(axes).reduce((sum, x) => sum + x, 0)));
});

test('best choices score 100 whatever the darts do', () => {
  for (const [out, bull, flight] of [['open', 'fat', 'BB'], ['double', 'separate', 'C'], ['master', 'fat', 'AA']]) {
    const s = setup(out, bull, flight);
    const rng = seeded(3);
    for (let game = 0; game < 25; game++) {
      const opponent = createOpponent(s.ev, rng);
      let score = 0;
      while (!s.ev.canFinish(score)) score = 2 + Math.floor(rng() * 160);
      const throws = [];
      let remaining = score;
      let status = 'continue';
      while (status === 'continue' && throws.length < 3) {
        const [best] = s.ev.choices(3 - throws.length, remaining, { start: score, opponentChance: 1 - 0.85 * (1 - s.ev.finishChance(opponent)) });
        const hit = throwDart(s.table, best.seg, rng);
        throws.push({ aim: best.seg, hit });
        ({ status, remaining } = applyDart(remaining, hit, s.rules));
      }
      const e = judgeTurn(s.ev, s.rules, { score, opponent, throws });
      equal(e.percent, 100);
      equal(e.axes.map((x) => x.score), e.axes.map((x) => (x.id === 'adjust' && throws.length === 1 ? null : 1)));
      if (status === 'finish') equal([e.finished, e.remaining, e.leaveChance], [true, 0, null]);
      if (status === 'bust') equal([e.bust, e.remaining], [true, score]);
      const comments = buildMatchComments(e);
      const texts = [comments.summary, ...comments.throws];
      assert(texts.length === 1 + throws.length && texts.every((c) => c && !/NaN|undefined|null/.test(c)), texts.join(' / '));
    }
  }
});

test('the opponent changes the best target', () => {
  // 残り 50・1 投。相手が上がれないなら残し目、上がりそうなら DB
  const { ev } = setup('double', 'separate', 'SA');
  const best = (opponentChance) => ev.choices(1, 50, { start: 90, opponentChance })[0].seg;
  assert(best(0) !== 'DB');
  equal(best(0.5), 'DB');
});

test('a makeable finish beats waiting even when the opponent cannot finish', () => {
  // 57 で T19 に入れば上がり。S7 で 50 を残す方を上にしない
  for (const flight of ['BB', 'AA', 'SA']) {
    const { ev, rules } = setup('master', 'fat', flight);
    for (const [score, hits, finish] of [[157, ['DB', 'DB'], 'T19'], [151, ['DB', 'DB'], 'T17']]) {
      const e = judgeTurn(ev, rules, { score, opponent: 214, throws: T(...hits.map((s) => [s]), [finish]) });
      equal([e.steps[2].best[0].seg, e.steps[2].choice], [finish, 1], `${flight} ${score}`);
      equal(buildMatchComments(e).throws[2], '良い判断でした。');
    }
  }
});

test('leaving is explained with this turn and the next together', () => {
  const { ev, rules } = setup('double', 'separate', 'SA');
  const e = judgeTurn(ev, rules, { score: 90, opponent: 250, throws: T(['S20'], ['S20'], ['T20', 'S10']) });
  const [step, text] = [e.steps[2], buildMatchComments(e).throws[2]];
  equal(step.situation.side, 'leave');
  assert(text.includes('このラウンドか次のラウンドで上がれる見込み') || text.includes('良い数字') || text.includes('上がりやすい数字'), text);
});

test('busting on purpose is explained and listed once', () => {
  const { ev, rules } = setup('master', 'fat', 'AA');
  const last = (aim) => {
    const e = judgeTurn(ev, rules, { score: 12, opponent: 201, throws: T(['D6', 'MISS'], ['D6', 'S7'], [aim]) });
    return { step: e.steps[2], text: buildMatchComments(e).throws[2] };
  };
  const bust = last('T8');
  equal(bust.step.best.map((b) => b.bust), [true, false, false]);
  equal([bust.step.bustAim, bust.step.status], [true, 'bust']);
  assert(bust.text.startsWith('良い判断でした。わざとバーストして残り12に戻すのが最善'), bust.text);
  const poor = last('S2');
  equal(poor.step.bustAim, false);
  assert(poor.text.startsWith('S2より、わざとバーストして残り12に戻す方が良い判断でした。'), poor.text);
  // 上がりを狙える残り 3 では、バースト狙いは最善にならない
  const e = judgeTurn(ev, rules, { score: 6, opponent: 201, throws: T(['D3', 'MISS'], ['D3', 'S3'], ['T1', 'S1']) });
  equal([e.steps[2].best[0].seg, e.steps[2].choice], ['T1', 1]);
  equal(e.steps[2].best.filter((b) => b.bust).length, 1);
});

test('situation tells whether to attack or to leave', () => {
  const { ev, rules } = setup('double', 'separate', 'SA');
  // 90 -> 70 -> 50、最後の 1 投
  const last = (opponent, aim) => {
    const e = judgeTurn(ev, rules, { score: 90, opponent, throws: T(['S20'], ['S20'], [aim, 'S10']) });
    return { step: e.steps[2], text: buildMatchComments(e).throws[2] };
  };
  const calm = last(250, 'DB');
  equal([calm.step.situation.side, calm.step.situation.attack], ['leave', 'DB']);
  assert(calm.step.choice < 1 && calm.text.includes('良い判断でした') && !calm.text.includes('このラウンドで上がれる確率は'), calm.text);
  const pressed = last(40, 'DB');
  equal([pressed.step.situation.side, pressed.step.choice], ['attack', 1]);
  // 同じ的でも、相手しだいで点数が変わる
  assert(last(40, calm.step.best[0].seg).step.choice < 0.9);
  // 1 投で上がれる 40 では、どちらの戦況でも D20
  equal(judgeTurn(ev, rules, { score: 40, opponent: 250, throws: T(['D20']) }).steps[0].situation, null);
});

test('each axis reacts to its own mistake', () => {
  const { ev, rules } = setup('double', 'separate', 'SA');
  const axesOf = (score, opponent, throws) => {
    const e = judgeTurn(ev, rules, { score, opponent, throws });
    return Object.fromEntries(e.axes.map((x) => [x.id, x.score]));
  };
  // 残り 40 で T20 は、入るとバーストする的。S20 に外れても続けられるので、狙いが一番下がる
  const reckless = axesOf(40, 250, T(['T20']));
  assert(reckless.aim < 0.7 && reckless.adjust === null
    && ['situation', 'plan', 'leave'].every((id) => reckless[id] > reckless.aim), JSON.stringify(reckless));
  // 最後の 1 投だけが違うとき、計画は変わらない
  const last = (opponent, aim) => axesOf(90, opponent, T(['S20'], ['S20'], [aim, 'S10']));
  const [attack, keep] = [last(250, 'DB'), last(250, 'S10')];
  equal(attack.plan, keep.plan);
  assert(attack.leave < keep.leave && attack.adjust < keep.adjust, JSON.stringify([attack, keep]));
  // 相手が上がりそうなら、上がりにいかないと戦況分析が下がる
  assert(last(40, 'S10').situation < last(40, 'DB').situation);
});

test('the leave probability matches its definition', () => {
  const s = setup('double', 'separate', 'BB');
  const ref = reference(s);
  // 最後の 1 投: 上がれなかった着弾だけで、次に上がる確率を平均する
  const { leave, finish, hit, hitValue, missValue, value } = s.ev.choices(1, 40, { start: 60, opponentChance: 0.3 }).find((c) => c.seg === 'D20');
  let next = 0;
  let finished = 0;
  for (const [seg, p] of Object.entries(s.table.rows.D20)) {
    const o = applyDart(40, seg, s.rules);
    if (o.status === 'finish') finished += p;
    else next += p * ref.next(o.status === 'bust' ? 60 : o.remaining);
  }
  close(finish, finished, 1e-9);
  close(leave, next / (1 - finished), 1e-9);
  close(hit * hitValue + (1 - hit) * missValue, value, 1e-9);
});

test('only the aims count, not where the last dart lands', () => {
  const { ev, rules } = setup('double', 'separate', 'BB');
  const turn = (hit) => judgeTurn(ev, rules, { score: 60, opponent: 45, throws: T(['S20', 'S5'], ['S15'], ['D20', hit]) });
  const [finish, miss, bust] = [turn('D20'), turn('MISS'), turn('T20')];
  equal([finish.finished, miss.finished, bust.bust], [true, false, true]);
  equal([miss.percent, bust.percent], [finish.percent, finish.percent]);
  equal(finish.steps.map((s) => s.onTarget), [false, true, true]);
});

test('a turn that can no longer finish is judged by what it leaves', () => {
  const s = setup('double', 'separate', 'BB');
  const ref = reference(s);
  // 120 で 1 投目が S1。残り 119 は 2 投で上がれない
  const play = (second, third) => judgeTurn(s.ev, s.rules, {
    score: 120, opponent: 60, throws: T(['T20', 'S1'], [second, 'S20'], [third, 'S19']),
  });
  const probe = play('T20', 'S19');
  const plan = play(probe.steps[1].best[0].seg, probe.steps[2].best[0].seg);
  equal(plan.steps.slice(1).map((x) => [x.situation.side, x.choice]), [['setup', 1], ['setup', 1]]);
  const poor = play('S1', 'S2');
  assert(poor.percent < plan.percent);
  // 最後の 1 投の見込みは、着弾ごとの「次に上がる確率」の平均
  const expected = Object.entries(s.table.rows.S2).reduce((sum, [seg, p]) => sum + p * ref.next(applyDart(99, seg, s.rules).remaining), 0);
  close(poor.steps[2].nextChance, expected, 1e-9);
  assert(buildMatchComments(poor).throws[2].includes('次のラウンドで上がれる見込み'));
  assert(buildMatchComments(poor).summary.includes('良い判断は'));
});

test('a score that cannot finish is judged by the numbers left for later rounds', () => {
  for (const [out, bull, flight] of [['open', 'fat', 'BB'], ['double', 'separate', 'SA']]) {
    const s = setup(out, bull, flight);
    for (const score of [181, 230, 301, 360]) {
      const play = (pick, opponent) => {
        const throws = [];
        let remaining = score;
        for (let k = 3; k > 0; k--) {
          const list = s.ev.choices(k, remaining, { start: score, opponentChance: 1 - 0.85 * (1 - s.ev.finishChance(opponent)) });
          assert(list.every((c) => c.finish === 0 && c.finishProb === 0 && c.value >= 0));
          const aim = pick(list);
          throws.push({ aim, hit: 'S20' });
          remaining -= 20;
        }
        return judgeTurn(s.ev, s.rules, { score, opponent, throws });
      };
      const best = play((list) => list[0].seg, 40);
      equal(best.percent, 100, `${out} ${score}`);
      equal(best.steps.map((x) => x.situation.side), ['setup', 'setup', 'setup']);
      equal([best.finishChance, best.finished, best.remaining], [0, false, score - 60]);
      // 上がれないので、相手の残りで点は変わらない
      const poor = play(() => 'S1', 40);
      assert(poor.percent < 30, `${out} ${score} ${poor.percent}`);
      equal(play(() => 'S1', 250).percent, poor.percent);
    }
  }
});

test('both bulls count as one aim with a fat bull', () => {
  const { ev, rules } = setup('open', 'fat', 'BB');
  const turn = (aim, hit) => judgeTurn(ev, rules, { score: 50, opponent: 200, throws: T([aim, hit]) });
  const a = turn('DB', 'SB');
  const b = turn('SB', 'DB');
  equal([a.percent, a.steps[0].onTarget, a.finished], [100, true, true]);
  close(a.steps[0].hitProb, FLIGHTS.BB.bullRate, 1e-3);
  equal([b.percent, b.steps[0].hitProb], [a.percent, a.steps[0].hitProb]);
});

test('judgeTurn rejects turns that are not complete', () => {
  const { ev, rules } = setup('open', 'fat', 'BB');
  const reason = (score, throws) => judgeTurn(ev, rules, { score, opponent: 60, throws }).reason;
  equal(reason(60, []), 'incomplete');
  equal(reason(60, T(['S20'])), 'incomplete');
  equal(reason(20, T(['S20'], ['S1'])), 'too_many');
  equal(reason(100, T(['S1'], ['S1'], ['S1'], ['S1'])), 'too_many');
  equal(reason(20, T(['S21'])), 'unknown');
  equal(reason(20, T(['MISS'])), 'unknown');
  equal(reason(20, T(['S20', 'X'])), 'unknown');
});
