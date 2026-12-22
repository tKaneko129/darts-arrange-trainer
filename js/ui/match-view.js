// 実践モードの評価画面の組み立て。
import { FLIGHTS, buildMatchComments, pct } from '../engine/index.js';
import { actionBar, metric } from './screens.js';
import { el, resultText, shortName } from './state.js';

const ROLES = { plan: '最初の計画', keep: '狙いどおりの続き', switch: '外した後の切り替え' };
const SCENES = {
  setup: '上がれないので、残す点数を決める場面',
  attack: '上がりにいく場面',
  leave: '良い数字を残す場面',
};
const points = (value) => `${Math.round(value * 100)}点`;

function throwItem(step, index, rules) {
  const name = (seg) => shortName(seg, rules);
  const after = step.status === 'finish' ? '上がり' : step.status === 'bust' ? 'バースト' : step.after;
  return el('li', { class: 'throw' },
    el('div', { class: 'throw-head' },
      el('span', {}, `${index + 1}投目 狙い ${name(step.aim)} → 着弾 ${name(step.hit)} (${step.before} → ${after})`),
      el('span', {}, points(step.choice))),
    el('p', { class: 'situation' },
      [ROLES[step.role] + (step.weight > 1 ? `(重み${step.weight}倍)` : ''), step.situation && SCENES[step.situation.side]].filter(Boolean).join('・')),
    el('p', { class: 'best-targets' },
      `この場面で良い的: ${step.best.map((item) => `${name(item.seg)} ${points(item.choice)}`).join('・')}`));
}

/**
 * 実践の評価の詳細。出題直後と履歴の両方で使う。
 * @param {object} options.evaluation judgeTurn の結果
 * @param {{label:string, onClick:()=>void}[]} options.actions 先頭が主ボタン
 */
export function renderMatchEvaluation(section, { evaluation, rules, flight, actions, context, saveFailed }) {
  const { score, percent, finished, bust, remaining, planChoice, keepChoice, switchChoice, finishChance, leaveChance, opponent, steps } = evaluation;
  const rank = evaluation.grade;
  const status = finished ? 'finish' : bust ? 'bust' : 'continue';
  section.classList.add('is-match');
  section.replaceChildren(...[
    actionBar(actions),
    el('p', { class: 'kicker' }, el('span', { class: 'mode-tag' }, '実践'),
      [context, `残り ${score}`, `相手 残り ${opponent.score}`].filter(Boolean).join('・')),
    saveFailed ? el('p', { class: 'save-failed', role: 'alert' }, '履歴を保存できませんでした') : null,
    el('h1', { id: 'eval-title', tabindex: '-1', class: 'verdict' },
      el('span', { class: 'percent' }, String(percent), el('small', {}, '%')),
      el('span', { class: 'rank' }, `${rank.rank} ${rank.label}`),
      el('span', { class: 'rank verdict-label' }, resultText({ status, remaining }))),
    el('p', { class: 'note' }, `${FLIGHTS[flight].label}フライト基準のモデル推定です。`),
    el('h2', {}, '計画と切り替え'),
    el('dl', { class: 'metrics' },
      metric('外した後の切り替え', switchChoice === null ? 'なし' : points(switchChoice)),
      metric('最初の計画', points(planChoice)),
      keepChoice === null ? null : metric('狙いどおりの続き', points(keepChoice))),
    el('p', { class: 'note' }, '上がれたかどうかと着弾の運は、%に入りません。'),
    el('ul', { class: 'plain comments', 'aria-label': '解説' },
      ...buildMatchComments(evaluation).map((text) => el('li', {}, text))),
    el('h2', {}, '戦況'),
    el('dl', { class: 'metrics' },
      metric('このターンで上がれた確率', pct(finishChance)),
      leaveChance === null ? null : metric('残った点数で次に上がる確率', pct(leaveChance)),
      metric('相手が次に上がる確率', opponent.chance > 0 ? pct(opponent.chance) : opponent.label)),
    el('h2', {}, '1投ごと'),
    el('ol', { class: 'plain' }, ...steps.map((step, i) => throwItem(step, i, rules))),
  ].filter(Boolean));
}
