/** 評価結果の数値だけから短い解説を作る。 */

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

/**
 * 練習のルートの総評。外れ方は 1 投ごとの一覧で示すので、ここでは繰り返さない。
 * @param {object} evaluation createEvaluator().evaluate() の結果
 * @returns {{summary:string[], hardest:number|null}} hardest は一番難しい投の番号(0 から)。差がなければ null
 */
export function buildComments(evaluation) {
  if (!evaluation || !evaluation.ok) return { summary: [], hardest: null };
  const { setup, steps, percent, best, route, finishProb } = evaluation;
  const name = (seg) => segName(seg, evaluation.bullAsOne);
  const probs = steps.map((step) => step.hitProb);
  const low = Math.min(...probs);
  const hardest = Math.max(...probs) - low > 0.005 ? probs.indexOf(low) : null;

  const summary = setup ? [plannedText(evaluation)] : [];
  if (percent < 80 && best.route.join() !== route.join()) {
    const recommended = best.route.map(name).join('→');
    if (setup) summary.push(`おすすめは${recommended}で、狙いどおりなら残り${best.planned}です。`);
    // 評価は狙いやすさも含むので、おすすめの上がれる確率が高いとは限らない
    else summary.push(best.finishProb > finishProb
      ? `おすすめの${recommended}は、このラウンドで上がれる確率が${percentText(best.finishProb)}です(このルートは${percentText(finishProb)})。`
      : `おすすめは${recommended}です。このルートを全投狙いどおりに当てる確率は${percentText(evaluation.straightProb)}です。`);
  } else if (!setup) summary.push(`このラウンドで上がれる確率は${percentText(finishProb)}です。`);
  return { summary, hardest };
}

// 上がれない点数から、狙いどおりに残る数字の説明
function plannedText({ planned, planChance }) {
  if (planned > 180) return `狙いどおりなら残り${planned}。次のラウンドでもまだ上がれない点数です。`;
  if (planChance <= 0) return `狙いどおりなら残り${planned}。3投では上がれない数字です。`;
  return `狙いどおりなら残り${planned}。次のラウンドで上がれる確率は${pct(planChance)}です。`;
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
    // U は次のラウンドの価値も含むので、finishProb の大小と逆になることがある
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

const TURN_VALUE = '外れた後の立て直しや次のラウンドまで含めた上がりやすさ';

const slightly = (i) => (i.bestText === null && !i.times ? 'わずかに' : '');
const figures = (i, rival) => {
  if (i.times) return `(${rival} の${i.times})`;
  return i.bestText === null ? '' : `(${i.bestText}、${rival} は${i.rivalText})`;
};

const WIN = {
  value: (i, rival, p) => (i.bestText === null && !i.times
    ? `${TURN_VALUE}で上回るの${p}強みです。`
    : `このラウンドで上がれる確率が高いの${p}強みです${figures(i, rival)}。`),
  straight: (i, rival, p) => `ルートどおりに入る確率が${slightly(i)}高いの${p}強みです${figures(i, rival)}。`,
  leave: (i, rival, p) => `上がれなかったときの残り数字が${slightly(i)}良いの${p}強みです${figures(i, rival)}。`,
};

const LOSS = {
  value: (i, rival) => (i.bestText === null
    ? `${TURN_VALUE}は ${rival} の方が上ですが`
    : `このラウンドで上がれる確率は ${rival} の方が高いですが(${i.rivalText}と${i.bestText})`),
  straight: (i, rival) => `ルートどおりに入る確率は ${rival} の方が高いですが(${i.rivalText}と${i.bestText})`,
  leave: (i, rival) => `上がれなかったときの残り数字は ${rival} の方が良いですが(${i.rivalText}と${i.bestText})`,
};

const pointsText = (value) => `${value.toFixed(1)}点`;
const SETUP_FACTORS = [
  { key: 'nextProb', label: '次のラウンドで上がれる見込み', format: pct },
  { key: 'averageGain', label: '外れも含めて平均で減らせる点数', format: pointsText },
  { key: 'straightProb', label: '3投とも狙いどおりに入る確率', format: pct },
];

// 上がれない点数で、1 番の 3 投が比較相手に勝つところと負けるところ
function setupReasons(best, rival, other) {
  const items = SETUP_FACTORS
    .map(({ key, label, format }) => ({ label, gap: Math.log((best[key] + 1e-9) / (rival[key] + 1e-9)), bestText: format(best[key]), rivalText: format(rival[key]) }))
    .filter((item) => item.bestText !== item.rivalText)
    .sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap));
  const wins = items.filter((item) => item.gap > 0).slice(0, 2)
    .map(({ label, bestText, rivalText }) => `${label}が高めです(${bestText}、${other} は${rivalText})。`);
  const loss = items.find((item) => item.gap < 0);
  const left = `狙いどおりなら残り${best.planned}です(${other} は残り${rival.planned})。`;
  return [left, ...wins, loss ? `${loss.label}は ${other} の方が高めです(${loss.rivalText}と${loss.bestText})。` : null].filter(Boolean);
}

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

  if (best.setup) return [lead, ...setupReasons(best, rival, other)];

  const { wins, loss } = explainBest(best, rival);
  const reasons = [lead, ...wins.map((item, i) => WIN[item.factor](item, other, i ? 'も' : 'が'))];
  if (loss) {
    reasons.push(`${LOSS[loss.factor](loss, other)}、総合では${tie ? 'ほぼ互角です' : ` ${top} が上回ります`}。`);
  }
  if (reasons.length === 1) reasons.push('表示できる範囲では、内訳の各要素にほとんど差がありません。');
  return reasons;
}
