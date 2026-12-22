/** 評価結果の数値だけから短い解説を作る。 */
import { leaveLabel } from './evaluate.js';

const LEAVE_PHRASES = {
  良い: '次のターンで上がりやすい、良い残りです。',
  普通: '次のターンの上がりやすさは普通です。',
  悪い: '次のターンで上がりにくい、悪い残りです。',
};

/** 確率の表示。10% 未満は差が見えるよう小数 1 桁にする */
export function pct(probability) {
  const value = probability * 100;
  if (value > 0 && value < 0.1) return '0.1%未満';
  return value > 0 && value < 9.95 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;
}

/** 残り数字の良さは確率ではないので % ではなく点で示す */
export const leavePoints = (value) => `${Math.floor(value * 100 + 1e-9)}点`;

// 解説の中でのセグメントの表記
const segName = (seg, bullAsOne) => {
  if (seg === 'MISS') return '盤外';
  if (bullAsOne && (seg === 'DB' || seg === 'SB')) return 'BULL';
  return seg;
};

const percentText = (p) => {
  const value = p * 100;
  if (value > 0 && value < 1) return '1%未満';
  return `${Math.round(value)}%`;
};

// まとめた外れ方 (中心狙いの S1〜S20) の解説。1 つの数字を例に挙げない
function groupComment(throwNumber, step, miss, name) {
  // SB にも外れうるときは、散るのがシングルだけだと分かるように書く
  const where = step.misses.some((m) => m.seg === 'SB') ? 'がシングルに外れると' : 'が外れると';
  const head = `${throwNumber}投目の${name(step.seg)}${where}、1〜20に同じ確率で散ります。`;
  if (miss.leaveCounts) {
    const counts = [['良い', 'good'], ['普通', 'normal'], ['悪い', 'bad']]
      .filter(([, key]) => miss.leaveCounts[key] > 0)
      .map(([label, key]) => `${label}${miss.leaveCounts[key]}個`);
    return `${head}残り数字は${counts.join('、')}です。`;
  }
  if (miss.finishable === 20) return `${head}どれに入ってもまだ上がれます。`;
  if (miss.finishable === 0) return `${head}どれに入ってもこのターンでは上がれません。`;
  return `${head}このターンでまだ上がれるのは20個中${miss.finishable}個です。`;
}

/**
 * @param {object} evaluation createEvaluator().evaluate() の結果
 * @returns {string[]} 1〜4 件。ok でなければ空配列
 */
export function buildComments(evaluation) {
  if (!evaluation || !evaluation.ok) return [];
  const { steps, darts, percent, best, route, finishProb } = evaluation;
  const name = (seg) => segName(seg, evaluation.bullAsOne);
  const comments = [];

  let hard = 0;
  steps.forEach((step, i) => {
    if (step.hitProb < steps[hard].hitProb) hard = i;
  });
  const hardStep = steps[hard];
  comments.push(steps.length === 1
    ? `${name(hardStep.seg)}を1投で決めるルートで、命中率は${percentText(hardStep.hitProb)}です。`
    : `難所は${hard + 1}投目の${name(hardStep.seg)}で、命中率は${percentText(hardStep.hitProb)}です。`);

  // まだ手持ちがある投のうち、難しいものの代表的な外れ方を示す
  let index = -1;
  steps.forEach((step, i) => {
    if (i < darts - 1 && (index < 0 || step.hitProb < steps[index].hitProb)) index = i;
  });
  if (index >= 0) {
    const step = steps[index];
    const miss = step.misses.find((m) => m.seg !== 'MISS') || step.misses[0];
    if (miss?.group) comments.push(groupComment(index + 1, step, miss, name));
    else if (miss) {
      const head = `${index + 1}投目の${name(step.seg)}が${name(miss.seg)}に外れ`;
      if (miss.status === 'finish') comments.push(`${head}ても、そのまま上がりです。`);
      else if (miss.status === 'bust') comments.push(`${head}るとバーストします。`);
      else if (miss.canFinish) comments.push(`${head}ても、残り${miss.remaining}点でまだ上がれます。`);
      else comments.push(`${head}ると残り${miss.remaining}点になり、このターンでは上がれません。`);
    }
  }

  // 手持ちを使い切るルートは、最後の投が外れたときに次のターンへ残る数字を示す
  if (steps.length === darts) {
    const step = steps[darts - 1];
    const miss = step.misses.find((m) => m.seg !== 'MISS') || step.misses[0];
    if (miss?.group) comments.push(groupComment(darts, step, miss, name));
    else if (miss) {
      const head = `${darts}投目の${name(step.seg)}が${name(miss.seg)}に外れ`;
      if (miss.status === 'finish') comments.push(`${head}ても、そのまま上がりです。`);
      else if (miss.status === 'bust') comments.push(`${head}るとバーストして${evaluation.score}点に戻ります。`);
      else comments.push(`${head}ると残り${miss.remaining}点。${LEAVE_PHRASES[leaveLabel(miss.leaveScore)]}`);
    }
  }

  if (percent < 80 && best.route.join() !== route.join()) {
    const recommended = best.route.map(name).join('→');
    // 評価は狙いやすさも含むので、おすすめの上がれる確率が高いとは限らない
    comments.push(best.finishProb > finishProb
      ? `おすすめの${recommended}は、このターンで上がれる確率が${percentText(best.finishProb)}です(このルートは${percentText(finishProb)})。`
      : `おすすめは${recommended}です。このルートを全投狙いどおりに当てる確率は${percentText(evaluation.straightProb)}です。`);
  }
  return comments.slice(0, 4);
}

// これより小さい寄与 (対数の差) は理由にしない
const MIN_CONTRIBUTION = 0.01;

const FACTORS = [
  { factor: 'value', key: 'finishProb', format: pct },
  { factor: 'straight', key: 'straightProb', format: pct },
  { factor: 'leave', key: 'leaveScore', format: leavePoints },
];

/**
 * 1 番のルートと比較相手の差を要素ごとに分ける。buildBestReasons の元になる数値。
 * bestText / rivalText は文に添える数値。添えられないときは null。
 * times は、表示すると同じ値になるときに代わりに示す倍率 (1.1 倍未満は null)
 * @param {object} best Evaluation
 * @param {object} rival Evaluation
 * @returns {{wins:object[], loss:object|null}} 各要素は { factor, contribution, bestText, rivalText, times }
 */
export function explainBest(best, rival) {
  const items = [];
  const slight = []; // 表示では差が見えず、倍率でも示せない勝ち
  for (const { factor, key, format } of FACTORS) {
    const contribution = Math.log(best.factors[factor] / rival.factors[factor]);
    if (!(Math.abs(contribution) >= MIN_CONTRIBUTION)) continue;
    let bestText = format(best[key]);
    let rivalText = format(rival[key]);
    let times = null;
    // U は次のターンの価値も含むので、finishProb の大小と逆になることがある
    if (factor === 'value' && (best[key] - rival[key]) * contribution < 0) bestText = rivalText = null;
    else if (bestText === rivalText) {
      if (contribution < 0) continue;
      const ratio = best[key] / rival[key];
      bestText = rivalText = null;
      if (factor !== 'leave' && ratio >= 1.1) times = `約${ratio.toFixed(1)}倍`;
      else {
        slight.push({ factor, contribution, bestText, rivalText, times });
        continue;
      }
    }
    items.push({ factor, contribution, bestText, rivalText, times });
  }
  const bySize = (a, b) => Math.abs(b.contribution) - Math.abs(a.contribution);
  items.sort(bySize);
  const wins = items.filter((i) => i.contribution > 0).slice(0, 2);
  // 他に勝っている要素がないときだけ、数値を添えずに書く(総合の差の理由がなくならないように)
  if (!wins.length && slight.length) wins.push(slight.sort(bySize)[0]);
  return {
    wins,
    loss: items.find((i) => i.contribution < 0) || null,
  };
}

const TURN_VALUE = '外れた後の立て直しや次のターンまで含めた上がりやすさ';

const slightly = (i) => (i.bestText === null && !i.times ? 'わずかに' : '');
const figures = (i, rival) => {
  if (i.times) return `(${rival} の${i.times})`;
  return i.bestText === null ? '' : `(${i.bestText}、${rival} は${i.rivalText})`;
};

const WIN = {
  value: (i, rival, p) => (i.bestText === null && !i.times
    ? `${TURN_VALUE}で上回るの${p}強みです。`
    : `このターンで上がれる確率が高いの${p}強みです${figures(i, rival)}。`),
  straight: (i, rival, p) => `ルートどおりに入る確率が${slightly(i)}高いの${p}強みです${figures(i, rival)}。`,
  leave: (i, rival, p) => `上がれなかったときの残り数字が${slightly(i)}良いの${p}強みです${figures(i, rival)}。`,
};

const LOSS = {
  value: (i, rival) => (i.bestText === null
    ? `${TURN_VALUE}は ${rival} の方が上ですが`
    : `このターンで上がれる確率は ${rival} の方が高いですが(${i.rivalText}と${i.bestText})`),
  straight: (i, rival) => `ルートどおりに入る確率は ${rival} の方が高いですが(${i.rivalText}と${i.bestText})`,
  leave: (i, rival) => `上がれなかったときの残り数字は ${rival} の方が良いですが(${i.rivalText}と${i.bestText})`,
};

/**
 * 1 番のルートが 100% になる理由 (doc/evaluation.md 5 節)。
 * @param {object} best 1 番のルートの Evaluation
 * @param {object|null} rival 比較相手の Evaluation。他に成立するルートがなければ null
 * @param {object} [options.rivalIsUser] rival が入力したルートか
 * @param {number|null} [options.storedPercent] 履歴に保存された入力ルートの %。
 *   今の計算と違うときは「今の計算では」と断る
 * @returns {string[]} 1〜4 件。best が ok でなければ空配列
 */
export function buildBestReasons(best, rival, { rivalIsUser = false, storedPercent = null } = {}) {
  if (!best || !best.ok) return [];
  const name = (e) => e.route.map((seg) => segName(seg, e.bullAsOne)).join('→');
  const top = name(best);
  if (!rival || !rival.ok) return [`この点数で上がれるルートは ${top} だけです。`];

  const other = name(rival);
  const who = rivalIsUser ? 'あなたの' : '2番手の';
  const fresh = rivalIsUser ? rival.percent : best.percent;
  const outdated = storedPercent !== null && storedPercent !== fresh;
  const tie = rival.percent >= best.percent;
  const gap = best.percent - rival.percent;
  const percent = `${outdated && rivalIsUser ? '今の計算では' : ''}${rival.percent}%`;
  const head = `${outdated && !rivalIsUser ? '今の計算では、' : ''}${top} は、この点数で総合評価が一番高いルートです`;
  let lead;
  if (tie) lead = `${head}が、${who} ${other} も${percent}で、実質的には互角です。`;
  else if (gap <= 1) lead = `${head}。${who} ${other} は${percent}で、僅差です。`;
  else lead = `${head}。${who} ${other} は${percent}です。`;

  const { wins, loss } = explainBest(best, rival);
  const reasons = [lead, ...wins.map((item, i) => WIN[item.factor](item, other, i ? 'も' : 'が'))];
  if (loss) {
    reasons.push(`${LOSS[loss.factor](loss, other)}、総合では${tie ? 'ほぼ互角です' : ` ${top} が上回ります`}。`);
  }
  if (reasons.length === 1) reasons.push('表示できる範囲では、内訳の各要素にほとんど差がありません。');
  return reasons;
}
