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

// これ以上なら、最善に近い判断とみなす
const GOOD_CHOICE = 0.9;
// これより小さい差 (対数) は理由にしない
const MIN_LOSS = 0.01;

/**
 * もっと良い的があった投を、差の大きい順に返す。
 * @param {object} evaluation Evaluation(上がれない点数では使わない)
 * @returns {{index:number, step:object, loss:number}[]} loss は判断の点の比の対数
 */
export function weakThrows(evaluation) {
  return evaluation.steps
    .map((step, index) => ({ index, step, loss: step.better ? Math.log(step.better.choice / step.choice) : 0 }))
    .filter(({ loss }) => loss >= MIN_LOSS)
    .sort((a, b) => b.loss - a.loss);
}

// 良い的との差を、上がりやすさの数字で示す。価値の差を多く占める方を選ぶ
function compareTargets({ seg, finish, next, better }, name) {
  const now = better.finish - finish;
  const later = better.next - next;
  const pairs = [['このラウンドで上がれる確率', 'finish', now], ['次のラウンドで上がれる見込み', 'next', later]]
    .sort((a, b) => b[2] - a[2]);
  const found = pairs.find(([, key, gap]) => gap > 0 && pct(better[key]) !== pct({ finish, next }[key]));
  const lead = `${name(seg)}より${name(better.seg)}が良い狙いです`;
  if (!found) return `${lead}(差はわずか)。`;
  const [label, key] = found;
  return `${lead}(${label}は${name(better.seg)}が${pct(better[key])}、${name(seg)}が${pct({ finish, next }[key])})。`;
}

/**
 * 練習のルートの総評。外れ方は 1 投ごとの一覧で示すので、ここでは繰り返さない。
 * @param {object} evaluation createEvaluator().evaluate() の結果
 * @returns {{summary:string[], hardest:number|null, throws:(string|null)[]}}
 *   hardest は一番難しい投の番号(0 から)。差がなければ null。throws は投ごとの判断の文。最善に近い投は null
 */
export function buildComments(evaluation) {
  if (!evaluation || !evaluation.ok) return { summary: [], hardest: null, throws: [] };
  const { setup, steps, percent, best, route, finishProb } = evaluation;
  const name = (seg) => segName(seg, evaluation.bullAsOne);
  const probs = steps.map((step) => step.hitProb);
  const low = Math.min(...probs);
  const hardest = Math.max(...probs) - low > 0.005 ? probs.indexOf(low) : null;

  const summary = setup ? [plannedText(evaluation)] : [];
  if (percent < 80 && best.route.join() !== route.join()) {
    const recommended = best.route.map(name).join('→');
    if (setup) summary.push(`おすすめは${recommended}で、狙いどおりなら残り${best.planned}です。`);
    else {
      const [worst] = weakThrows(evaluation);
      summary.push(`おすすめは${recommended}です。${worst && worst.loss >= -Math.log(GOOD_CHOICE) && steps.length > 1 ? `差が一番大きいのは${worst.index + 1}投目です。` : ''}`);
    }
  }
  if (!setup) summary.push(`このラウンドで上がれる確率は${pct(finishProb)}です。`);
  const throws = steps.map((step) => (!setup && step.better && step.choice < GOOD_CHOICE * step.better.choice
    ? compareTargets(step, name) : null));
  return { summary, hardest, throws };
}

// 上がれない点数から、狙いどおりに残る数字の説明
function plannedText({ planned, planChance }) {
  if (planned > 180) return `狙いどおりなら残り${planned}。次のラウンドでもまだ上がれない点数です。`;
  if (planChance <= 0) return `狙いどおりなら残り${planned}。3投では上がれない数字です。`;
  return `狙いどおりなら残り${planned}。次のラウンドで上がれる確率は${pct(planChance)}です。`;
}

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

  const reasons = [lead, branchText(best)];
  const weak = weakThrows(rival).slice(0, 2);
  const rivalName = (seg) => segName(seg, rival.bullAsOne);
  for (const { index, step } of weak) reasons.push(`${other} は、${index + 1}投目(残り${step.before})で${compareTargets(step, rivalName)}`);
  if (!weak.length) reasons.push('どの投の狙いにも、ほとんど差がありません。');
  return reasons.filter(Boolean);
}

// 1 投目がシングルでもトリプルでも上がり目が残るなら、その続け方を示す
function branchText({ steps, bullAsOne }) {
  const [{ seg, branches }] = steps;
  if (!/^[ST]\d/.test(seg) || !branches.every((b) => b.status === 'continue' && b.canFinish)) return null;
  const text = (b) => `残り${b.remaining}(次は${segName(b.next, bullAsOne)})`;
  const ring = (b) => (b.seg[0] === 'T' ? 'トリプル' : 'シングル');
  const [aimed, other] = branches; // 狙った的が先
  return `1投目の${seg}は、${ring(aimed)}なら${text(aimed)}、${ring(other)}でも${text(other)}と続けられます。`;
}
