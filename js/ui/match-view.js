// 実践モードの評価画面の組み立て。
import { FLIGHTS, buildMatchComments, isSetupScore, pct } from '../engine/index.js';
import { axisSection } from './radar-view.js';
import { actionBar, metric, verdict } from './screens.js';
import { el, resultText, shortName } from './state.js';

const SCENES = {
  setup: '上がれないので、残す点数を決める場面',
  attack: '上がりにいく場面',
  leave: '良い数字を残す場面',
};
// 段階の言葉のうち、ルートの評価向けのものを実践向けに言い換える
const LABELS = { A: '良い判断', D: '見直したい' };
const AXIS_NOTES = {
  situation: '相手の残りに合わせて、上がりにいくか残すかを選べたか',
  plan: '1投目が、残りの投と次のラウンドまで見通した的だったか',
  aim: '腕前に合う入りやすさで、外れても続けられる的だったか',
  adjust: '2・3投目で、実際の残りに合わせて選び直せたか',
  leave: '上がれなかったときに、次のラウンドで上がりやすい数字になるか',
};
const points = (value) => `${Math.round(value * 100)}点`;

// 1 投の狙い・着弾・残りと、その判断の解説
function throwItem(step, index, comment, rules, score) {
  const name = (seg) => shortName(seg, rules);
  const after = step.status === 'finish' ? '上がり' : step.status === 'bust' ? 'バースト' : `残り${step.after}`;
  const scene = step.best[0].bust ? `わざとバーストして、残り${score}に戻す場面` : SCENES[step.situation?.side];
  return el('li', { class: 'throw' },
    el('div', { class: 'throw-head' },
      el('span', {}, `${index + 1}投目 ${name(step.aim)}狙い`),
      el('span', {}, points(step.choice))),
    el('p', { class: 'throw-move' },
      `${step.onTarget ? '狙いどおり' : `${name(step.hit)}に外れて`}、残り${step.before} → ${after}`),
    scene ? el('p', { class: 'situation' }, scene) : null,
    el('p', { class: 'throw-text' }, comment));
}

// 選んだ的と、その場面で価値の高い的の上位。選んだ的は色を変える
function sceneItem(step, index, rules) {
  return el('li', { class: 'scene' },
    el('p', { class: 'scene-head' },
      el('span', {}, `${index + 1}投目 残り${step.before}`),
      el('span', {}, 'あなたの狙い ', el('b', {}, shortName(step.aim, rules)), ` ${points(step.choice)}`)),
    el('ol', {}, ...step.best.map(({ seg, choice, bust }) => {
      const mine = shortName(seg, rules) === shortName(step.aim, rules)
        || (bust && step.bustAim && points(choice) === points(step.choice));
      return el('li', { class: mine ? 'is-mine' : '' },
        el('b', {}, bust ? 'バースト' : shortName(seg, rules)), el('span', {}, points(choice)),
        mine ? el('span', { role: 'img', 'aria-label': '選んだ的' }, '✓') : null,
        bust ? el('span', { class: 'scene-bust' }, `${shortName(seg, rules)}などを狙う`) : null);
    })));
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
  const comments = buildMatchComments(evaluation);
  section.classList.add('is-match');
  section.replaceChildren(...[
    el('p', { class: 'kicker' }, el('span', { class: 'mode-tag' }, '実践'),
      [context, `残り ${score}`, `相手 残り ${opponent.score}`].filter(Boolean).join('・')),
    saveFailed ? el('p', { class: 'save-failed', role: 'alert' }, '履歴を保存できませんでした') : null,
    verdict(rank.rank, LABELS[rank.rank] ?? rank.label, percent, resultText({ status, remaining })),
    el('p', { class: 'note' }, `${FLIGHTS[flight].label}フライト基準のモデル推定です。`),
    currentPercent === percent ? null
      : el('p', { class: 'note' }, `保存した後に計算方法が変わりました。今の計算では${currentPercent}%です。以下は今の計算の値です。`),
    el('p', { class: 'summary' }, comments.summary),
    ...axisSection(evaluation.axes, AXIS_NOTES, 'その場面で最善の的を100点とした比で、%は5軸の平均です。'),
    steps.length > 1 ? null : el('p', { class: 'note' }, '1投で終わったので、着弾後の判断は採点しません。'),
    el('h2', {}, '1投ごとの詳細'),
    el('ol', { class: 'plain' }, ...steps.map((step, i) => throwItem(step, i, comments.throws[i], rules, score))),
    el('h2', {}, '戦況'),
    el('dl', { class: 'metrics' },
      metric('相手の残り点数', String(opponent.score)),
      metric('相手が次に上がる確率', opponent.chance > 0 ? pct(opponent.chance) : opponent.label),
      metric('このラウンドで上がる見込み(投げる前)', isSetupScore(score) ? '上がれない' : pct(finishChance)),
      leaveChance === null ? null : metric('残った点数で次に上がる確率', leaveChance > 0 ? pct(leaveChance) : '上がれない')),
    el('h2', {}, '場面ごとの良い狙い'),
    el('ol', { class: 'plain' }, ...steps.map((step, i) => sceneItem(step, i, rules))),
    actionBar(actions),
  ].filter(Boolean));
}
