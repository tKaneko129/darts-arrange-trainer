// 実践モードの評価画面の組み立て。
import { FLIGHTS, buildMatchComments, pct } from '../engine/index.js';
import { createRadar } from './radar-view.js';
import { actionBar, metric, verdict } from './screens.js';
import { el, resultText, shortName } from './state.js';

const SCENES = {
  setup: '上がれないので、残す点数を決める場面',
  attack: '上がりにいく場面',
  leave: '良い数字を残す場面',
};
// 段階の言葉のうち、ルートの評価向けのものを実践向けに言い換える
const LABELS = { A: '良い判断', D: '見直したい' };
const AXIS_NOTES = [
  ['戦況分析', '相手の残りに合わせて、上がりにいくか残すかを選べたか'],
  ['計画', '1投目が、残りの投と次のターンまで見通した的だったか'],
  ['狙い', '腕前に合う入りやすさで、外れても続けられる的だったか'],
  ['着弾後の判断', '2・3投目で、実際の残りに合わせて選び直せたか'],
  ['残し方', '上がれなかったときに、次のターンで上がりやすい数字になるか'],
];
const points = (value) => `${Math.round(value * 100)}点`;

function throwItem(step, index, rules) {
  const name = (seg) => shortName(seg, rules);
  const after = step.status === 'finish' ? '上がり' : step.status === 'bust' ? 'バースト' : step.after;
  return el('li', { class: 'throw' },
    el('div', { class: 'throw-head' },
      el('span', {}, `${index + 1}投目 狙い ${name(step.aim)} → 着弾 ${name(step.hit)} (${step.before} → ${after})`),
      el('span', {}, points(step.choice))),
    step.situation ? el('p', { class: 'situation' }, SCENES[step.situation.side]) : null,
    el('p', { class: 'best-targets' },
      `この場面で良い的: ${step.best.map((item) => `${name(item.seg)} ${points(item.choice)}`).join('・')}`));
}

/**
 * 実践の評価の詳細。出題直後と履歴の両方で使う。
 * @param {object} options.evaluation judgeTurn の結果
 * @param {number} [options.currentPercent] 今の計算での %。保存時と違えば断りを出す
 * @param {{label:string, onClick:()=>void}[]} options.actions 先頭が主ボタン
 */
export function renderMatchEvaluation(section, { evaluation, currentPercent = evaluation.percent, rules, flight, actions, context, saveFailed }) {
  const { score, percent, finished, bust, remaining, finishChance, leaveChance, opponent, steps } = evaluation;
  const rank = evaluation.grade;
  const status = finished ? 'finish' : bust ? 'bust' : 'continue';
  section.classList.add('is-match');
  section.replaceChildren(...[
    actionBar(actions),
    el('p', { class: 'kicker' }, el('span', { class: 'mode-tag' }, '実践'),
      [context, `残り ${score}`, `相手 残り ${opponent.score}`].filter(Boolean).join('・')),
    saveFailed ? el('p', { class: 'save-failed', role: 'alert' }, '履歴を保存できませんでした') : null,
    verdict(rank.rank, LABELS[rank.rank] ?? rank.label, percent, resultText({ status, remaining })),
    el('p', { class: 'note' }, `${FLIGHTS[flight].label}フライト基準のモデル推定です。`),
    currentPercent === percent ? null
      : el('p', { class: 'note' }, `保存した後に計算方法が変わりました。今の計算では${currentPercent}%です。以下は今の計算の値です。`),
    el('h2', {}, 'アレンジの5軸'),
    createRadar(evaluation.axes),
    steps.length > 1 ? null : el('p', { class: 'note' }, '1投で終わったので、着弾後の判断は採点しません。'),
    el('details', { class: 'help axis-help' },
      el('summary', {}, '5軸の見方'),
      el('dl', {}, ...AXIS_NOTES.flatMap(([label, text]) => [el('dt', {}, label), el('dd', {}, text)])),
      el('p', {}, 'その場面で最善の的を100点とした比で、%は5軸の平均です。')),
    el('ul', { class: 'plain comments', 'aria-label': '解説' },
      ...buildMatchComments(evaluation).map((text) => el('li', {}, text))),
    el('h2', {}, '戦況'),
    el('dl', { class: 'metrics' },
      metric('このターンで上がる見込み(投げる前)', pct(finishChance)),
      leaveChance === null ? null : metric('残った点数で次に上がる確率', pct(leaveChance)),
      metric('相手が次に上がる確率', opponent.chance > 0 ? pct(opponent.chance) : opponent.label)),
    el('h2', {}, '1投ごと'),
    el('ol', { class: 'plain' }, ...steps.map((step, i) => throwItem(step, i, rules))),
  ].filter(Boolean));
}
