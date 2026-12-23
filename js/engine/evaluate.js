/** ルートの価値計算と評価 %。仕様は doc/evaluation.md。 */
import { aimPoint } from './board.js';
import { applyDart, isSetupScore, listTargets, scoreOf, validateRoute } from './rules.js';
import { createSetupModel } from './setup.js';

const LEAVE_WEIGHT = 0.25;
// J = U * straightProb ^ ROUTE_WEIGHT * leaveScore ^ LEAVE_SCORE_WEIGHT
const ROUTE_WEIGHT = 0.2;
const LEAVE_SCORE_WEIGHT = 0.4;
const MAX_TURN_SCORE = 180;
const TURN_DARTS = 3;
// 各投に示す外れ方の数。これと同率とみなす確率差
const MISS_LIMIT = 3;
const TIE_EPSILON = 1e-6;

/**
 * 評価 % の段階。
 * @param {number} percent
 * @returns {{rank:'S'|'A'|'B'|'C'|'D', label:string}}
 */
export function grade(percent) {
  if (percent >= 90) return { rank: 'S', label: '文句なし' };
  if (percent >= 80) return { rank: 'A', label: '良いルート' };
  if (percent >= 60) return { rank: 'B', label: '悪くない' };
  if (percent >= 40) return { rank: 'C', label: '改善の余地あり' };
  return { rank: 'D', label: '遠回り' };
}

/**
 * 練習のルートの 5 軸。1 番のルートを 1 とした比で、1 で頭打ち。並びは画面の五角形の順。
 * @param {object} evaluation 見るルートの Evaluation
 * @param {object} best 1 番のルートの Evaluation
 * @returns {{id:string, label:string, score:number|null}[]} 比べられない軸は null
 */
export function routeAxes(evaluation, best) {
  const last = ({ steps }) => steps[steps.length - 1].hitProb;
  const axis = (id, label, mine, top, power = 1) => ({
    id,
    label,
    score: mine === null || top === null ? null : top > 0 ? Math.min(1, mine / top) ** power : 1,
  });
  if (evaluation.setup) {
    // 次のラウンドで上がれる見込みがほとんどない点数では、比べても意味がない
    const next = (e) => (best.nextProb >= 0.001 ? e.nextProb : null);
    return [
      axis('plan', '計画', evaluation.planValue, best.planValue),
      axis('aim', '狙い', evaluation.straightProb, best.straightProb, 0.5),
      axis('gain', '点の削り', evaluation.averageGain, best.averageGain),
      axis('cover', '外れへの備え', evaluation.missValue, best.missValue),
      axis('leave', '残し方', next(evaluation), next(best)),
    ];
  }
  return [
    axis('plan', '計画', evaluation.finishProb, best.finishProb),
    axis('aim', '狙い', evaluation.straightProb, best.straightProb, 0.5),
    axis('finish', '仕上げ', last(evaluation), last(best), 0.5),
    axis('cover', '外れへの備え', evaluation.followRate, best.followRate),
    axis('leave', '残し方', evaluation.leaveScore, best.leaveScore),
  ];
}

/**
 * 残り数字の良さ (0〜1) の表示上の区分。
 * @param {number} score
 * @returns {'良い'|'普通'|'悪い'}
 */
export function leaveLabel(score) {
  if (score >= 0.8) return '良い';
  if (score >= 0.6) return '普通';
  return '悪い';
}

/**
 * ルール・確率表ごとの評価器を作る。計算結果は内部でメモ化する。
 * @param {{out:string, bull:string}} rules
 * @param {{rows:Object<string,Object<string,number>>}} hitTable
 */
export function createEvaluator(rules, hitTable) {
  const targets = listTargets(rules);
  const segments = [...targets, 'MISS'];
  const segIndex = new Map(segments.map((seg, i) => [seg, i]));
  const rows = targets.map((target) => Float64Array.from(segments, (seg) => hitTable.rows[target][seg] || 0));
  const fatBull = rules.bull === 'fat';
  const isBull = (seg) => seg === 'SB' || seg === 'DB';
  // fat では SB は DB と同じ狙いになるので、候補に入れると同じルートが重複する
  const candidates = targets.map((_, i) => i).filter((i) => !(fatBull && targets[i] === 'SB'));

  const outcomeCache = [];
  function outcomesAt(remaining) {
    let list = outcomeCache[remaining];
    if (!list) list = outcomeCache[remaining] = segments.map((seg) => applyDart(remaining, seg, rules));
    return list;
  }

  // 狙いどおりとみなす着弾か。fat の SB/DB は結果が同じなら命中扱い
  function isHit(outcomes, t, s) {
    if (s === t) return true;
    if (!fatBull || !isBull(targets[t]) || !isBull(segments[s])) return false;
    return outcomes[s].status === outcomes[t].status && outcomes[s].remaining === outcomes[t].remaining;
  }

  const reachCache = new Map();
  function reachable(k, r) {
    if (k <= 0) return false;
    const key = r * 16 + k;
    let result = reachCache.get(key);
    if (result === undefined) {
      const outcomes = outcomesAt(r);
      result = outcomes.some((o) => o.status === 'finish')
        || (k > 1 && outcomes.some((o) => o.status === 'continue' && o.remaining < r && reachable(k - 1, o.remaining)));
      reachCache.set(key, result);
    }
    return result;
  }

  // 各着弾の後の価値。next(残り) は続行時の価値
  function valuesAfter(r, next, bustValue) {
    const outcomes = outcomesAt(r);
    const values = new Float64Array(segments.length);
    for (let s = 0; s < segments.length; s++) {
      const o = outcomes[s];
      values[s] = o.status === 'finish' ? 1 : o.status === 'bust' ? bustValue : next(o.remaining);
    }
    return values;
  }

  // 期待値が最大の的。同値なら候補の並びで先のもの
  function bestChoice(values) {
    let best = 0;
    let target = candidates[0];
    for (const t of candidates) {
      const row = rows[t];
      let sum = 0;
      for (let s = 0; s < values.length; s++) sum += row[s] * values[s];
      if (sum > best) {
        best = sum;
        target = t;
      }
    }
    return { value: best, target };
  }

  // 立て直しの価値を持つモデル。end(残り) はラウンド終了時、bust はバースト時の価値
  function createModel(end, bust) {
    const memo = new Map();
    const afterMemo = new Map();
    // k 本持って r のときの最善の的と、その期待値
    const choose = (k, r) => {
      const key = r * 16 + k;
      let result = memo.get(key);
      if (result === undefined) {
        result = bestChoice(after(k, r));
        memo.set(key, result);
      }
      return result;
    };
    const value = (k, r) => (k === 0 ? end(r) : choose(k, r).value);
    // k 本持って r に向かって投げた 1 投の、着弾ごとの価値
    const after = (k, r) => {
      const key = r * 16 + k;
      let values = afterMemo.get(key);
      if (!values) {
        values = valuesAfter(r, (next) => value(k - 1, next), bust);
        afterMemo.set(key, values);
      }
      return values;
    };
    return { after, choose };
  }

  // V: このラウンドで上がる確率だけを見るモデル。finishProb と残し目に使う
  const finishModel = createModel(() => 0, 0);
  const turnValue = (r) => (r > MAX_TURN_SCORE ? 0 : finishModel.choose(TURN_DARTS, r).value);
  const leaveValue = (r) => LEAVE_WEIGHT * turnValue(r);

  // 残り数字の良さ N(r)。一番良い残りを 1 とする
  let maxTurnValue = 0;
  function quality(r) {
    if (!maxTurnValue) {
      for (let n = 1; n <= MAX_TURN_SCORE; n++) maxTurnValue = Math.max(maxTurnValue, turnValue(n));
    }
    return turnValue(r) / maxTurnValue;
  }

  // W はバースト時の価値がラウンド開始点に依存するため s0 ごとに持つ
  const turnModels = new Map();
  function turnModel(s0) {
    let model = turnModels.get(s0);
    if (!model) {
      model = createModel(leaveValue, leaveValue(s0));
      model.leaveScore = createLeaveScore(model, s0);
      turnModels.set(s0, model);
    }
    return model;
  }

  // 残り r から先の上がりやすさ。次のラウンドで上がる確率に、その次のラウンドの分を LEAVE_WEIGHT で加える
  const futureValue = (r) => turnModel(r).choose(TURN_DARTS, r).value;

  // 上がれない点数で、残す数字を作る 3 投のモデル
  const setupModels = new Map();
  function setupModel(s0) {
    let model = setupModels.get(s0);
    if (!model) {
      model = createSetupModel({
        targets: candidates.map((t) => targets[t]),
        spread: (seg) => {
          const list = new Map();
          rows[segIndex.get(seg)].forEach((p, s) => {
            const points = scoreOf(segments[s], rules);
            if (p > 0) list.set(points, (list.get(points) ?? 0) + p);
          });
          return list;
        },
        future: futureValue,
        nextFinish: turnValue,
        after: (total) => (s0 - total < 1 || (s0 - total === 1 && rules.out !== 'open') ? s0 : s0 - total),
      });
      setupModels.set(s0, model);
    }
    return model;
  }

  // k 本持って r で t を狙い、以後は W の方針で投げたとき、上がれずにラウンドが終わる場合の残り数字の良さ
  function createLeaveScore(model, s0) {
    const memo = new Map();
    // p: 上がれずに終わる確率、q: そのときの N(残り) の確率加重和
    function unfinished(k, r, t) {
      const key = (r * 16 + k) * 64 + t;
      let result = memo.get(key);
      if (result) return result;
      const outcomes = outcomesAt(r);
      const row = rows[t];
      let p = 0;
      let q = 0;
      for (let s = 0; s < segments.length; s++) {
        const o = outcomes[s];
        if (o.status === 'finish') continue;
        if (o.status === 'bust' || k === 1) {
          p += row[s];
          q += row[s] * quality(o.status === 'bust' ? s0 : o.remaining);
        } else {
          const next = unfinished(k - 1, o.remaining, model.choose(k - 1, o.remaining).target);
          p += row[s] * next.p;
          q += row[s] * next.q;
        }
      }
      result = { p, q };
      memo.set(key, result);
      return result;
    }
    // t はルート最後の的。命中は上がりで集計から外れるので、外れた場合の条件付き平均になる
    return (k, r, t) => {
      const { p, q } = unfinished(k, r, t);
      return p > 0 ? q / p : quality(r);
    };
  }

  // 1 投分を「命中時の確率」と「外れた分の期待値」に分ける
  function split(model, k, r, t) {
    const outcomes = outcomesAt(r);
    const values = model.after(k, r);
    const row = rows[t];
    let hit = 0;
    let missValue = 0;
    for (let s = 0; s < segments.length; s++) {
      if (isHit(outcomes, t, s)) hit += row[s];
      else missValue += row[s] * values[s];
    }
    return { hit, missValue };
  }

  // ルートの U (期待値)、全投命中の確率、最後の投の状態
  function routeStats(model, score, route, darts) {
    let r = score;
    let reach = 1;
    let total = 0;
    let last = null;
    route.forEach((seg, i) => {
      const t = segIndex.get(seg);
      const { hit, missValue } = split(model, darts - i, r, t);
      total += reach * missValue;
      reach *= hit;
      last = [darts - i, r, t];
      r = outcomesAt(r)[t].remaining;
    });
    return { u: total + reach, straight: reach, last }; // 全投命中なら上がり
  }

  // J = value * straight * leave。評価の内訳 (factors) も同じ式から作る
  const factorsOf = (u, straight, leave) => (
    { value: u, straight: straight ** ROUTE_WEIGHT, leave: leave ** LEAVE_SCORE_WEIGHT });
  const scoreJ = (u, straight, leave) => {
    const f = factorsOf(u, straight, leave);
    return f.value * f.straight * f.leave;
  };

  // J は投ごとの値から単調に合成できないので、全ルートを列挙して上位を残す
  function topRoutes(score, darts, limit) {
    const model = turnModel(score);
    const splitMemo = new Map();
    const splitAt = (k, r, t) => {
      const key = (r * 16 + k) * 64 + t;
      let value = splitMemo.get(key);
      if (!value) splitMemo.set(key, (value = split(model, k, r, t)));
      return value;
    };
    const list = [];
    const route = [];
    // base: ここまでで外れた分の期待値、reach: ここまで全部命中する確率
    const visit = (k, r, base, reach) => {
      const outcomes = outcomesAt(r);
      for (const t of candidates) {
        const o = outcomes[t];
        const finishes = o.status === 'finish';
        if (!finishes && !(o.status === 'continue' && reachable(k - 1, o.remaining))) continue;
        const { hit, missValue } = splitAt(k, r, t);
        const total = base + reach * missValue;
        const straight = reach * hit;
        route.push(targets[t]);
        if (finishes) insert(list, scoreJ(total + straight, straight, model.leaveScore(k, r, t)), route, limit);
        else visit(k - 1, o.remaining, total, straight);
        route.pop();
      }
    };
    visit(darts, score, 0, 1);
    return list;
  }

  // 良い順。同値なら短いルートを先にする
  function insert(list, j, route, limit) {
    let i = list.length;
    while (i > 0) {
      const other = list[i - 1];
      const diff = j - other.j;
      if (diff > 1e-12 || (diff > -1e-12 && route.length < other.route.length)) i--;
      else break;
    }
    if (i >= limit) return;
    list.splice(i, 0, { j, route: route.slice() });
    if (list.length > limit) list.pop();
  }

  const bestCache = new Map();
  function ranked(score, darts, limit) {
    const key = `${score}:${darts}:${limit}`;
    let list = bestCache.get(key);
    if (!list) {
      if (isSetupScore(score, darts)) list = setupModel(score).rank(limit, (seg) => scoreOf(seg, rules));
      else list = reachable(darts, score) ? topRoutes(score, darts, limit) : [];
      bestCache.set(key, list);
    }
    return list;
  }

  const toPercent = (j, max) => (max > 0 ? Math.min(100, Math.round((100 * j) / max)) : 0);

  function summarize(score, darts, item, max) {
    const setup = isSetupScore(score, darts);
    return {
      route: item.route.slice(),
      percent: toPercent(item.j, max),
      // 上がれない点数では、狙いどおりに残る点数
      planned: setup ? item.route.reduce((r, seg) => r - scoreOf(seg, rules), score) : null,
      finishProb: setup ? 0 : clamp(routeStats(finishModel, score, item.route, darts).u),
    };
  }

  const clamp = (p) => Math.min(1, Math.max(0, p));

  // 中心狙いは 20 個のシングルに同じ確率で外れるので 1 件にまとめる
  function groupSingles(misses) {
    const singles = misses.filter((m) => m.seg[0] === 'S' && m.seg !== 'SB');
    const totalProb = singles.reduce((sum, m) => sum + m.prob, 0);
    const remainings = singles.map((m) => m.remaining);
    let leaveCounts = null;
    if (singles[0].leaveScore !== null) {
      leaveCounts = { good: 0, normal: 0, bad: 0 };
      const keys = { 良い: 'good', 普通: 'normal', 悪い: 'bad' };
      for (const m of singles) leaveCounts[keys[leaveLabel(m.leaveScore)]]++;
    }
    const group = {
      group: 'singles',
      prob: totalProb / singles.length,
      totalProb,
      minRemaining: Math.min(...remainings),
      maxRemaining: Math.max(...remainings),
      finishable: singles.filter((m) => m.canFinish).length,
      leaveCounts,
    };
    // トリプルなども 20 個が同率なので、一部だけを出さないよう省く。残すのは SB だけ
    return [group, ...misses.filter((m) => m.seg === 'SB')];
  }

  // 起こりやすい順に上位を残す。3 番目と同率のものは一部だけにしない
  function likelyMisses(misses, target) {
    const aim = aimPoint(target, rules);
    const centre = aim.x === 0 && aim.y === 0;
    const weight = (m) => m.totalProb ?? m.prob;
    const list = (centre ? groupSingles(misses) : misses).sort((a, b) => weight(b) - weight(a));
    let count = Math.min(MISS_LIMIT, list.length);
    if (!centre) {
      while (count < list.length && weight(list[MISS_LIMIT - 1]) - weight(list[count]) < TIE_EPSILON) count++;
    }
    return list.slice(0, count);
  }

  function canFinish(score, darts = 3) {
    return Number.isInteger(score) && score > 0 && score <= 60 * darts && reachable(darts, score);
  }

  function bestRoutes(score, { darts = 3, limit = 3 } = {}) {
    if (!(canFinish(score, darts) || (Number.isInteger(score) && isSetupScore(score, darts))) || limit < 1) return [];
    const list = ranked(score, darts, limit);
    return list.map((item) => summarize(score, darts, item, list[0].j));
  }

  // 狙いどおりに進めたときの各投と、外れ方
  function stepsOf(score, route, darts) {
    let r = score;
    let reach = 1;
    let missTotal = 0;
    let missFollow = 0;
    const steps = route.map((seg, i) => {
      const t = segIndex.get(seg);
      const outcomes = outcomesAt(r);
      const left = darts - i - 1;
      let hitProb = 0;
      const misses = [];
      for (let s = 0; s < segments.length; s++) {
        const prob = rows[t][s];
        if (isHit(outcomes, t, s)) {
          hitProb += prob;
          continue;
        }
        const o = outcomes[s];
        const possible = o.status === 'finish' || (o.status === 'continue' && reachable(left, o.remaining));
        if (left > 0) {
          missTotal += reach * prob;
          if (possible) missFollow += reach * prob;
        }
        // この外れでラウンドが終わるなら、次のラウンドに残る数字の良さを付ける
        const ends = o.status === 'bust' || (left === 0 && o.status === 'continue');
        misses.push({
          seg: segments[s], prob, status: o.status, remaining: o.remaining, canFinish: possible,
          leaveScore: ends ? clamp(quality(o.status === 'bust' ? score : o.remaining)) : null,
        });
      }
      const step = {
        seg, before: r, after: outcomes[t].remaining, hitProb: clamp(hitProb), misses: likelyMisses(misses, seg),
      };
      reach *= hitProb;
      r = step.after;
      return step;
    });
    return { steps, straightProb: clamp(reach), followRate: missTotal > 1e-12 ? clamp(missFollow / missTotal) : null };
  }

  function evaluateSetup(score, route, darts) {
    const top = ranked(score, darts, 1)[0];
    const { steps, straightProb } = stepsOf(score, route, darts);
    const planned = steps[steps.length - 1].after;
    // fat の SB は DB と同じ狙い
    const aims = route.map((seg) => (fatBull && seg === 'SB' ? 'DB' : seg));
    const { j, ...parts } = setupModel(score).measure(aims, planned, straightProb);
    const percent = toPercent(j, top.j);
    return {
      ok: true,
      reason: null,
      setup: true,
      score,
      route: route.slice(),
      darts,
      percent,
      grade: grade(percent),
      planned,
      straightProb,
      ...parts,
      steps,
      best: summarize(score, darts, top, top.j),
      bullAsOne: fatBull && rules.out !== 'double',
    };
  }

  function evaluate(score, route, { darts = 3 } = {}) {
    const check = validateRoute(score, route, rules, darts);
    if (!check.ok) return { ok: false, reason: check.reason };
    if (isSetupScore(score, darts)) return evaluateSetup(score, route, darts);

    const top = ranked(score, darts, 1)[0];
    const model = turnModel(score);
    const { u, straight, last } = routeStats(model, score, route, darts);
    const leaveScore = model.leaveScore(...last);
    // fat の SB を含むルートは候補外でも DB と同値なので、最大値は top で足りる
    const percent = toPercent(scoreJ(u, straight, leaveScore), top.j);
    return {
      ok: true,
      reason: null,
      score,
      route: route.slice(),
      darts,
      percent,
      grade: grade(percent),
      finishProb: clamp(routeStats(finishModel, score, route, darts).u),
      leaveScore: clamp(leaveScore),
      ...stepsOf(score, route, darts),
      best: summarize(score, darts, top, top.j),
      factors: factorsOf(u, straight, leaveScore),
      // 解説で DB を「BULL」と表記するかどうか (UI の表記と合わせる)
      bullAsOne: fatBull && rules.out !== 'double',
    };
  }

  const finishChance = (score, darts = 3) =>
    (score > MAX_TURN_SCORE ? 0 : clamp(finishModel.choose(darts, score).value));

  // 実践モードの価値。上がれずに終わったら、相手が次に上がらない確率 x 自分が次に上がる確率
  const matchModels = new Map();
  function matchModel(start, opponentChance) {
    const key = `${start}|${opponentChance}`;
    let model = matchModels.get(key);
    if (!model) {
      // 上がれない点数からは、次のラウンドでもまだ上がれないことがあるので、その先まで見る
      const worth = isSetupScore(start) ? futureValue : turnValue;
      const end = (r) => (1 - opponentChance) * worth(r);
      model = createModel(end, end(start));
      matchModels.set(key, model);
    }
    return model;
  }

  // 価値が最善の選び方を続けたときに、このラウンドで上がれず次のラウンドで上がる確率
  const nextCaches = new Map();
  function nextAfter(start, opponentChance, darts, remaining) {
    const model = matchModel(start, opponentChance);
    const key = `${start}|${opponentChance}`;
    if (!nextCaches.has(key)) nextCaches.set(key, new Map());
    const cache = nextCaches.get(key);
    const after = (k, r) => outcomesAt(r).map((o) => (o.status === 'finish' ? 0
      : o.status === 'bust' ? turnValue(start) : k === 1 ? turnValue(o.remaining) : next(k - 1, o.remaining)));
    const next = (k, r) => {
      const id = r * 16 + k;
      if (!cache.has(id)) {
        const row = rows[model.choose(k, r).target];
        cache.set(id, after(k, r).reduce((total, v, s) => total + row[s] * v, 0));
      }
      return cache.get(id);
    };
    return after(darts, remaining);
  }

  // 狙い aim で、accept が真になる的に入る確率
  const hitProb = (aim, accept) => clamp(rows[segIndex.get(aim)]
    .reduce((total, p, s) => total + (accept(segments[s]) ? p : 0), 0));

  function choices(darts, remaining, { start, opponentChance }) {
    const values = matchModel(start, opponentChance).after(darts, remaining);
    const finishes = finishModel.after(darts, remaining);
    const nexts = nextAfter(start, opponentChance, darts, remaining);
    const outcomes = outcomesAt(remaining);
    const far = isSetupScore(start);
    const sum = (row, list) => row.reduce((total, p, s) => total + p * list[s], 0);
    return candidates
      .map((t) => {
        const value = sum(rows[t], values);
        const next = sum(rows[t], nexts);
        const finish = far ? 0 : clamp(value - (1 - opponentChance) * next);
        const hit = rows[t].reduce((total, p, s) => total + (isHit(outcomes, t, s) ? p : 0), 0);
        const missed = rows[t].reduce((total, p, s) => total + (isHit(outcomes, t, s) ? 0 : p * values[s]), 0);
        return {
          seg: targets[t],
          value,
          finishProb: clamp(sum(rows[t], finishes)),
          finish,
          // 上がれなかったときの、残る数字の価値。上がれない点数から始めたときはその先まで見た価値、
          // それ以外は次のラウンドで上がれる確率。ほぼ必ず上がれるなら null
          leave: far ? clamp(value / (1 - opponentChance)) : finish < 0.98 ? clamp(next / (1 - finish)) : null,
          // 上がれずに、次のラウンドで上がる確率
          next: clamp(next),
          hit: clamp(hit),
          // 狙いどおりに入った後と、外れた後の価値
          hitValue: hit > 1e-9 ? clamp((value - missed) / hit) : 0,
          missValue: hit < 0.98 ? clamp(missed / (1 - hit)) : null,
        };
      })
      .sort((a, b) => b.value - a.value);
  }

  return { canFinish, bestRoutes, evaluate, finishChance, hitProb, choices };
}
