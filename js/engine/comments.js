/** 評価結果の数値だけから短い解説を作る。 */
import { leaveLabel } from './evaluate.js';

const LEAVE_PHRASES = {
  良い: '次のターンで上がりやすい、良い残りです。',
  普通: '次のターンの上がりやすさは普通です。',
  悪い: '次のターンで上がりにくい、悪い残りです。',
};

const percentText = (p) => {
  const value = p * 100;
  if (value > 0 && value < 1) return '1%未満';
  return `${Math.round(value)}%`;
};

/**
 * @param {object} evaluation createEvaluator().evaluate() の結果
 * @returns {string[]} 1〜4 件。ok でなければ空配列
 */
export function buildComments(evaluation) {
  if (!evaluation || !evaluation.ok) return [];
  const { steps, darts, percent, best, route, finishProb } = evaluation;
  const name = (seg) => {
    if (seg === 'MISS') return '盤外';
    if (evaluation.bullAsOne && (seg === 'DB' || seg === 'SB')) return 'BULL';
    return seg;
  };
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
    if (miss) {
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
    if (miss) {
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
