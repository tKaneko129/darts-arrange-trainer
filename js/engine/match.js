/** 実践モード: 着弾の抽選、相手の残り点数、1 ターンの評価。式は doc/evaluation.md の 7 章。 */
import { grade } from './evaluate.js';
import { applyDart, listTargets } from './rules.js';
import { pct } from './comments.js';

const DARTS = 3;
const CHOICE_POWER = 4;
// 外した後に狙いを決め直した投の重み。ほかの投は 1
const SWITCH_WEIGHT = 2;
const BEST_COUNT = 3;
// 相手しだいで正解が変わるとみなす、2 つの的の点数差
const SITUATION_GAP = 0.05;
const GOOD_CHOICE = 0.9;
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

const pointsOf = (value, max) => (max > 0 ? Math.min(1, (value / max) ** CHOICE_POWER) : 1);

/**
 * その投に求められる判断。
 * side: 'setup' このターンではもう上がれず、残す点数だけを考える / 'attack' 上がりにいく /
 * 'leave' 上がりより残す点数を優先。どちらを選んでも大差ない投は null
 * attack: このターンで上がる確率が最大の的、leave: 相手が絶対に上がれないと仮定したときに最善の的
 */
function situationOf(evaluator, darts, remaining, start, list) {
  const calm = evaluator.choices(darts, remaining, { start, opponentChance: 0 });
  const leave = calm[0];
  const attack = calm.reduce((a, b) => (b.finishProb > a.finishProb ? b : a));
  if (attack.finishProb <= 0) return { side: 'setup', attack: null, leave: leave.seg };
  if (pointsOf(attack.value, leave.value) > 1 - SITUATION_GAP
    || pointsOf(leave.finishProb, attack.finishProb) > 1 - SITUATION_GAP) return null;
  const now = (seg) => list.find((item) => item.seg === seg).value;
  return { side: now(attack.seg) >= now(leave.seg) ? 'attack' : 'leave', attack: attack.seg, leave: leave.seg };
}

const isBull = (seg) => seg === 'SB' || seg === 'DB';

/**
 * 1 ターンを評価する。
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
    const list = evaluator.choices(DARTS - steps.length, remaining, { start: score, opponentChance: rival.chance });
    const points = (value) => pointsOf(value, list[0].value);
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
    // このターンで上がれずに、次のターンで上がる見込み。以後の投で上がり方が変わるときは求めない
    const nextChance = ({ value, finishProb }) => (left === 1 || list.every((item) => item.finishProb <= 0)
      ? Math.max(0, value - finishProb) / (1 - rival.chance) : null);
    const previous = steps[steps.length - 1];
    const role = !previous ? 'plan' : previous.onTarget ? 'keep' : 'switch';
    steps.push({
      role,
      weight: role === 'switch' ? SWITCH_WEIGHT : 1,
      aim,
      hit,
      before: remaining,
      after: result.status === 'bust' ? score : result.remaining,
      status: result.status,
      onTarget: matches(hit),
      hitProb: evaluator.hitProb(aim, matches),
      choice: points(mine.value),
      finishProb: mine.finishProb,
      nextChance: nextChance(mine),
      situation: situationOf(evaluator, left, remaining, score, list),
      best: list.slice(0, BEST_COUNT).map((item) => ({
        seg: item.seg, choice: points(item.value), finishProb: item.finishProb, nextChance: nextChance(item),
      })),
    });
    status = result.status;
    remaining = steps[steps.length - 1].after;
  }
  if (!steps.length || (status === 'continue' && steps.length < DARTS)) return fail('incomplete');

  const finished = status === 'finish';
  // 着弾の運、上がれたかどうか、残った点数は % に入れない
  const average = (list) => (list.length
    ? list.reduce((sum, s) => sum + s.weight * s.choice, 0) / list.reduce((sum, s) => sum + s.weight, 0) : null);
  const byRole = (role) => average(steps.filter((s) => s.role === role));
  const percent = Math.round(100 * average(steps));
  return {
    ok: true,
    reason: null,
    score,
    darts: DARTS,
    percent,
    grade: grade(percent),
    finished,
    bust: status === 'bust',
    remaining,
    planChoice: byRole('plan'),
    keepChoice: byRole('keep'),
    switchChoice: byRole('switch'),
    finishChance: evaluator.finishChance(score),
    leaveChance: finished ? null : evaluator.finishChance(remaining),
    opponent: rival,
    steps,
    bullAsOne: fatBull && rules.out !== 'double',
  };
}

const SCENES = {
  setup: 'もう上がれないので、次に残す点数を決める場面です。',
  attack: 'この戦況では、残す点数より上がりにいく方を優先する場面です。',
  leave: 'この戦況では、上がりにいくより次に良い数字を残す場面です。',
};

// 選んだ的と最善の的の差を、確率で説明する
function reasonOf(step, best) {
  const side = step.situation?.side;
  const differs = (key) => step[key] !== null && best[key] > step[key] && pct(best[key]) !== pct(step[key]);
  const next = () => `次のターンで上がれる見込みは${pct(step.nextChance)}と${pct(best.nextChance)}です。`;
  if ((side === 'setup' || side === 'leave') && differs('nextChance')) return next();
  if (side !== 'leave' && differs('finishProb')) return `このターンで上がれる確率は${pct(step.finishProb)}と${pct(best.finishProb)}です。`;
  return differs('nextChance') ? next() : '上がれなかったときに良い数字が残りやすくなります。';
}

/** 実践の解説 2〜5 件。相手の状況、計画と切り替えの判断、残った点数 */
export function buildMatchComments(evaluation) {
  const { steps, opponent, finished, bust, remaining, leaveChance, bullAsOne } = evaluation;
  const name = (seg) => (seg === 'MISS' ? '盤外' : bullAsOne && isBull(seg) ? 'BULL' : seg);
  const comments = [opponent.chance > 0
    ? `相手は残り${opponent.score}で、次に上がる確率は${pct(opponent.chance)}です。`
    : `相手は残り${opponent.score}で、次は上がれません。`];

  steps.forEach((step, i) => {
    const good = step.choice >= GOOD_CHOICE;
    // 狙いどおりに進んだ後の投は、直す点があるときだけ
    if (step.role === 'keep' && good) return;
    const previous = steps[i - 1];
    const lead = step.role === 'switch'
      ? `${i}投目が${name(previous.hit)}に外れて残り${step.before}。`
      : '';
    const scene = step.situation ? SCENES[step.situation.side] : '';
    const [best] = step.best;
    const verdict = good
      ? `${i + 1}投目の${name(step.aim)}は良い判断でした。`
      : `${i + 1}投目は${name(step.aim)}より${name(best.seg)}が良い判断でした。${reasonOf(step, best)}`;
    comments.push(`${lead}${scene}${verdict}`);
  });

  if (!finished) comments.push(`${bust ? 'バーストして残りは' : '残った'}${remaining}${bust ? 'に戻りました。' : 'は、'}次のターンで上がれる確率が${pct(leaveChance)}の数字です。`);
  return comments;
}
