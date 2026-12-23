/** 実践モード: 着弾の抽選、相手の残り点数、1 ラウンドの評価。式は doc/evaluation.md の 7 章。 */
import { aimPointOf, choicePoint, grade, ratio, softenOf } from './evaluate.js';
import { applyDart, listTargets } from './rules.js';
import { pct } from './comments.js';

const DARTS = 3;
// 次のラウンドへ先送りする損。相手が上がれなくても、今上がることを次に上がることより重く見る
const WAIT_COST = 0.15;
const BEST_COUNT = 3;
// 相手しだいで正解が変わるとみなす、2 つの的の点数差
const SITUATION_GAP = 0.05;
const GOOD_CHOICE = 0.9;
// わざとバーストする狙いとみなす、バーストする確率の下限と、上がる確率の上限
const BUST_AIM = { bust: 0.5, finish: 0.1 };
const OPPONENT_BANDS = [[2, 60], [61, 180], [181, 260]];
const TARGETS = listTargets();
const LEVELS = [[0.05, 'ほぼ上がれない'], [0.2, '難しい'], [0.5, '上がりもある'], [Infinity, '上がりやすい']];

/**
 * 狙いから着弾を抽選する。
 * @param {{rows:Object<string,Object<string,number>>}} hitTable
 * @param {string} aim
 * @param {() => number} [rng] [0,1) の乱数
 */
export function throwDart(hitTable, aim, rng = Math.random) {
  let rest = rng();
  let last = 'MISS';
  for (const [seg, prob] of Object.entries(hitTable.rows[aim])) {
    if (prob <= 0) continue;
    last = seg;
    rest -= prob;
    if (rest < 0) return seg;
  }
  return last; // 丸め誤差で使い切れなかったとき
}

/** 相手の残り点数。上がれる帯では、上がれる点数だけから選ぶ */
export function createOpponent(evaluator, rng = Math.random) {
  const [min, max] = OPPONENT_BANDS[Math.floor(rng() * OPPONENT_BANDS.length)];
  const pool = [];
  for (let score = min; score <= max; score++) {
    if (score > 180 || evaluator.canFinish(score)) pool.push(score);
  }
  return pool[Math.floor(rng() * pool.length)];
}

export function describeOpponent(evaluator, score) {
  const chance = evaluator.finishChance(score);
  const label = evaluator.canFinish(score) ? LEVELS.find(([below]) => chance < below)[1] : '上がれない';
  return { score, chance, label };
}

// 的を比べる条件。chance は相手が次に上がる確率
const conditions = (start, chance) => ({ start, opponentChance: 1 - (1 - chance) * (1 - WAIT_COST) });

/**
 * その投に求められる判断。
 * side: 'setup' このラウンドではもう上がれず、残す点数だけを考える / 'attack' 上がりにいく /
 * 'leave' 上がりより残す点数を優先。どちらを選んでも大差ない投は null
 * attack: このラウンドで上がる確率が最大の的、leave: 相手が絶対に上がれないと仮定したときに最善の的
 */
function situationOf(evaluator, darts, remaining, start, list) {
  const calm = evaluator.choices(darts, remaining, conditions(start, 0));
  const leave = calm[0];
  const attack = calm.reduce((a, b) => (b.finishProb > a.finishProb ? b : a));
  if (attack.finishProb <= 0) return { side: 'setup', attack: null, leave: leave.seg };
  if (choicePoint(attack.value, leave.value) > 1 - SITUATION_GAP
    || choicePoint(leave.finishProb, attack.finishProb) > 1 - SITUATION_GAP) return null;
  const now = (seg) => list.find((item) => item.seg === seg).value;
  return { side: now(attack.seg) >= now(leave.seg) ? 'attack' : 'leave', attack: attack.seg, leave: leave.seg };
}

// 5 軸。どの投も最善なら全部 1 になるよう、その場の最善の的との比で見る。並びは画面の五角形の順
const AXES = [['situation', '戦況分析'], ['plan', '計画'], ['aim', '狙い'], ['adjust', '着弾後の判断'], ['leave', '残し方']];
const mean = (list) => (list.length ? list.reduce((sum, v) => sum + v, 0) / list.length : null);

/** 1 投ごとに見る 3 軸(戦況分析・狙い・残し方)。mine と best は choices の要素 */
function aspectsOf(mine, best, choice, opponentChance) {
  const soften = softenOf(choice);
  const leave = ratio(mine.leave, best.leave, 4);
  // 相手が上がりそうなほど、残し方より上がることを重く見る。もう上がれなければ残し方だけ
  const weight = 1 - opponentChance;
  const situation = best.finish > 1e-6 ? (ratio(mine.finish, best.finish, 1) + weight * leave) / (1 + weight) : leave;
  return { situation: situation ** soften, aim: aimPointOf(mine, best, choice), leave: leave ** soften };
}

/** わざとバーストしてラウンド開始時の点数に戻す狙いか */
function isBustAim(evaluator, rules, remaining, { seg, finishProb }) {
  const busts = (landed) => applyDart(remaining, landed, rules).status === 'bust';
  return finishProb < BUST_AIM.finish && busts(seg) && evaluator.hitProb(seg, busts) >= BUST_AIM.bust;
}

/** 良い的の上位。バースト狙いはどの的でも結果がほぼ同じなので、一番良い 1 つにまとめる */
function bestOf(list, bustAim) {
  const best = [];
  for (const item of list) {
    const bust = bustAim(item);
    if (!bust || !best.some((b) => b.bust)) best.push({ item, bust });
    if (best.length === BEST_COUNT) break;
  }
  return best;
}

const isBull = (seg) => seg === 'SB' || seg === 'DB';

/**
 * 1 ラウンドを評価する。
 * @param {object} evaluator createEvaluator の戻り値
 * @param {{score:number, opponent:number, throws:{aim:string, hit:string}[]}} turn
 */
export function judgeTurn(evaluator, rules, { score, opponent, throws }) {
  const fail = (reason) => ({ ok: false, reason });
  const rival = describeOpponent(evaluator, opponent);
  const fatBull = rules.bull === 'fat';
  const steps = [];
  let remaining = score;
  let status = 'continue';
  for (const { aim, hit } of throws) {
    if (status !== 'continue' || steps.length === DARTS) return fail('too_many');
    if (!TARGETS.includes(aim) || (hit !== 'MISS' && !TARGETS.includes(hit))) return fail('unknown');
    const list = evaluator.choices(DARTS - steps.length, remaining, conditions(score, rival.chance));
    const points = (value) => choicePoint(value, list[0].value);
    // 50/50 の SB は DB と同じ狙いなので、比較の一覧には DB だけがある
    const mine = list.find((item) => item.seg === (fatBull && aim === 'SB' ? 'DB' : aim));
    const wanted = applyDart(remaining, aim, rules);
    const result = applyDart(remaining, hit, rules);
    // 50/50 の SB と DB は、結果が同じなら狙いどおりとみなす
    const matches = (seg) => {
      if (seg === aim) return true;
      if (!fatBull || !isBull(aim) || !isBull(seg)) return false;
      const other = applyDart(remaining, seg, rules);
      return other.status === wanted.status && other.remaining === wanted.remaining;
    };
    const left = DARTS - steps.length;
    // このラウンドで上がれずに、次のラウンドで上がる見込み。以後の投で上がり方が変わるときは求めない
    const nextChance = ({ next }) => (left === 1 || list.every((item) => item.finishProb <= 0) ? next : null);
    const bustAim = (item) => isBustAim(evaluator, rules, remaining, item);
    steps.push({
      aim,
      hit,
      before: remaining,
      after: result.status === 'bust' ? score : result.remaining,
      status: result.status,
      onTarget: matches(hit),
      hitProb: evaluator.hitProb(aim, matches),
      choice: points(mine.value),
      aspects: aspectsOf(mine, list[0], points(mine.value), rival.chance),
      finishProb: mine.finishProb,
      nextChance: nextChance(mine),
      bustAim: bustAim(mine),
      situation: situationOf(evaluator, left, remaining, score, list),
      best: bestOf(list, bustAim).map(({ item, bust }) => ({
        seg: item.seg, choice: points(item.value), finishProb: item.finishProb, nextChance: nextChance(item), bust,
      })),
    });
    status = result.status;
    remaining = steps[steps.length - 1].after;
  }
  if (!steps.length || (status === 'continue' && steps.length < DARTS)) return fail('incomplete');

  const finished = status === 'finish';
  // % は 5 軸の平均。着弾の運、上がれたかどうか、残った点数は入れない
  const scores = {
    plan: steps[0].choice,
    adjust: mean(steps.slice(1).map((s) => s.choice)), // 1 投で終わったら null
  };
  for (const id of ['situation', 'aim', 'leave']) scores[id] = mean(steps.map((s) => s.aspects[id]));
  const axes = AXES.map(([id, label]) => ({ id, label, score: scores[id] }));
  const percent = Math.round(100 * mean(axes.map((a) => a.score).filter((score) => score !== null)));
  return {
    ok: true,
    reason: null,
    score,
    darts: DARTS,
    percent,
    grade: grade(percent),
    axes,
    finished,
    bust: status === 'bust',
    remaining,
    finishChance: evaluator.finishChance(score),
    leaveChance: finished ? null : evaluator.finishChance(remaining),
    opponent: rival,
    steps,
    bullAsOne: fatBull && rules.out !== 'double',
  };
}

// 選んだ的と最善の的の差を、確率で説明する
function reasonOf(step, best) {
  const side = step.situation?.side;
  const differs = (key) => step[key] !== null && best[key] > step[key] && pct(best[key]) !== pct(step[key]);
  const next = () => `次のラウンドで上がれる見込みは${pct(step.nextChance)}と${pct(best.nextChance)}です。`;
  // 上がれる的が混ざる投で次のラウンドだけを比べると、今上がれる分が抜けるので、合わせて比べる
  if (side === 'leave' && differs('nextChance')) {
    const both = (item) => pct(item.finishProb + item.nextChance);
    if (best.finishProb + best.nextChance > step.finishProb + step.nextChance && both(best) !== both(step)) {
      return `このラウンドか次のラウンドで上がれる見込みは${both(step)}と${both(best)}です。`;
    }
    return '次のラウンド以降に上がりやすい数字が残りやすくなります。';
  }
  if (side === 'setup' && differs('nextChance')) return next();
  if (side !== 'leave' && differs('finishProb')) return `このラウンドで上がれる確率は${pct(step.finishProb)}と${pct(best.finishProb)}です。`;
  return differs('nextChance') ? next() : '次のラウンド以降に上がりやすい数字が残りやすくなります。';
}

// わざとバーストするのが最善の投の解説。score はラウンド開始時の点数
function bustReason(step, score, name) {
  const [best] = step.best;
  const good = step.choice >= GOOD_CHOICE;
  if (step.bustAim && !good) return `${name(step.aim)}より${name(best.seg)}の方が、バーストして残り${score}に戻しやすい的です。`;
  const back = `わざとバーストして残り${score}に戻す`;
  // バーストさせない的と比べる。良い判断でなければ選んだ的、良い判断なら次点の的
  const other = good ? step.best.find((b) => !b.bust) : { ...step, seg: step.aim };
  const total = (item) => item.finishProb + item.nextChance;
  const known = other && best.nextChance !== null && total(best) > total(other) && pct(total(best)) !== pct(total(other));
  const when = known && Math.max(best.finishProb, other.finishProb) >= 0.001 ? 'このラウンドか次のラウンド' : '次のラウンド';
  const why = known
    ? `${when}で上がれる見込みは、バースト狙いが${pct(total(best))}、${name(other.seg)}狙いが${pct(total(other))}です。`
    : `残り${score}の方が、次のラウンドで上がりやすい数字です。`;
  if (!good) return `${name(step.aim)}より、${back}方が良い判断でした。${why}`;
  return `良い判断でした。${step.bustAim ? `${back}のが最善の場面です。` : `わずかな差で、${back}方が上です。`}${why}`;
}

/**
 * 実践の解説。summary は総評、throws は投ごとの判断の文。
 * @returns {{summary:string, throws:string[]}}
 */
export function buildMatchComments(evaluation) {
  const { score, steps, axes, bullAsOne } = evaluation;
  const name = (seg) => (bullAsOne && isBull(seg) ? 'BULL' : seg);
  const good = steps.filter((step) => step.choice >= GOOD_CHOICE).length;
  const throws = steps.map((step) => {
    if (step.best[0].bust) return bustReason(step, score, name);
    if (step.choice >= GOOD_CHOICE) return '良い判断でした。';
    const [best] = step.best;
    return `${name(step.aim)}より${name(best.seg)}が良い判断でした。${reasonOf(step, best)}`;
  });
  let summary;
  if (good === steps.length) summary = steps.length === 1 ? '良い判断でした。' : `${steps.length}投とも良い判断でした。`;
  else {
    const worst = steps.reduce((a, b) => (b.choice < a.choice ? b : a));
    const weak = axes.filter((a) => a.score !== null).reduce((a, b) => (b.score < a.score ? b : a));
    const where = steps.length === 1 ? '' : `${steps.length}投のうち良い判断は${good}投で、差が一番大きいのは${steps.indexOf(worst) + 1}投目です。`;
    summary = `${where}5軸では「${weak.label}」に伸びしろがあります。`;
  }
  return { summary, throws };
}
