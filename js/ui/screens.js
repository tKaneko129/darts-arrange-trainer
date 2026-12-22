// 評価画面と結果画面の組み立て。
import { SKILLS, buildComments, grade } from '../engine/index.js';
import { createSpreadBoard } from './board-view.js';
import { el, pct, routeText, shortName } from './state.js';

function missText(miss, rules) {
  const name = shortName(miss.seg, rules);
  let after;
  if (miss.status === 'finish') after = '上がり';
  else if (miss.status === 'bust') after = 'バースト';
  else after = `残り${miss.remaining}・${miss.canFinish ? 'まだ上がれる' : 'このターンは上がれない'}`;
  return `外れて ${name} (${pct(miss.prob)}) → ${after}`;
}

const metric = (label, value) => el('div', {}, el('dt', {}, label), el('dd', {}, pct(value)));

function bestList(best, rules) {
  return el('ol', { class: 'plain best' }, ...best.map((item) =>
    el('li', {}, el('span', {}, routeText(item.route, rules)), el('span', {}, `${item.percent}%`))));
}

function spreadSection(title, route, rules, skill) {
  const { sigma } = SKILLS[skill];
  return [
    el('h2', {}, title),
    createSpreadBoard(route, rules, sigma, `実寸比の盤に示した狙う位置: ${routeText(route, rules)}`),
    el('p', { class: 'caption' }, `実寸比の盤。円の中心が狙う位置、番号は投げる順、円の半径は想定のばらつき ${sigma}mm(円内に入るのは約4割)。`),
  ];
}

export function renderEvaluation(section, { record, best, rules, skill, isLast, onNext, onQuit }) {
  const { evaluation, pass, hint, score } = record;
  const kicker = `残り ${score}${hint ? '・ヒントあり' : ''}`;
  const parts = [el('p', { class: 'kicker' }, kicker)];

  if (pass) {
    parts.push(
      el('h1', { id: 'eval-title', tabindex: '-1' }, 'パス'),
      el('p', { class: 'note' }, 'この問題は平均に含めません。'),
      el('h2', {}, 'おすすめルート'),
      bestList(best, rules),
      el('p', { class: 'note' }, `想定レベル ${SKILLS[skill].label} でのモデル推定です。`),
      ...(best.length ? spreadSection('1番のおすすめの狙い', best[0].route, rules, skill) : []),
    );
  } else {
    const { percent, finishProb, straightProb, followRate, steps, route } = evaluation;
    const rank = evaluation.grade;
    parts.push(
      el('h1', { id: 'eval-title', tabindex: '-1', class: 'verdict' },
        el('span', { class: 'percent' }, String(percent), el('small', {}, '%')),
        el('span', { class: 'rank' }, `${rank.rank} ${rank.label}`)),
      el('p', { class: 'route-line' }, routeText(route, rules)),
      el('p', { class: 'note' }, `想定レベル ${SKILLS[skill].label}。最善ルートを100%としたモデル推定です。`),
      el('h2', {}, 'このルートの中身'),
      el('dl', { class: 'metrics' },
        metric('このターンで上がれる確率', finishProb),
        metric('ルートどおり全部入る確率', straightProb),
        followRate === null || followRate === undefined ? null : metric('外しても上がり目が残る割合', followRate)),
      el('ul', { class: 'plain comments', 'aria-label': '解説' },
        ...buildComments(evaluation).map((text) => el('li', {}, text))),
      el('h2', {}, '1投ごと'),
      el('ol', { class: 'plain' }, ...steps.map((step, i) =>
        el('li', { class: 'throw' },
          el('div', { class: 'throw-head' },
            el('span', {}, `${i + 1}投目 ${shortName(step.seg, rules)} (${step.before} → ${step.after})`),
            el('span', {}, `命中 ${pct(step.hitProb)}`)),
          el('ul', {}, ...step.misses.slice(0, 3).map((miss) => el('li', {}, missText(miss, rules))))))),
      el('h2', {}, 'おすすめルート'),
      bestList(best, rules),
      ...spreadSection('あなたの狙い', route, rules, skill),
    );
  }

  parts.push(el('div', { class: 'screen-actions' },
    el('button', { type: 'button', class: 'btn btn-primary', onclick: onNext }, isLast ? '結果を見る' : '次の問題'),
    el('button', { type: 'button', class: 'btn btn-quiet', onclick: onQuit }, 'やめて設定に戻る')));
  section.replaceChildren(...parts);
}

export const needsReview = (record) => record.pass || record.hint || record.percent < 80;

export function renderResult(section, { records, rules, skill, onReview, onBack }) {
  const scored = records.filter((r) => !r.pass);
  const average = scored.length ? Math.round(scored.reduce((sum, r) => sum + r.percent, 0) / scored.length) : null;
  const review = records.filter(needsReview);
  const passed = records.length - scored.length;

  section.replaceChildren(
    el('p', { class: 'kicker' }, `${records.length}問・想定レベル ${SKILLS[skill].label}`),
    el('h1', { id: 'result-title', tabindex: '-1', class: 'verdict' },
      el('span', { class: 'rank verdict-label' }, '平均評価'),
      average === null
        ? el('span', { class: 'rank' }, 'なし(すべてパス)')
        : el('span', { class: 'percent' }, String(average), el('small', {}, '%')),
      average === null ? null : el('span', { class: 'rank' }, `${grade(average).rank} ${grade(average).label}`)),
    passed ? el('p', { class: 'note' }, `パス ${passed}問は平均から除いています。`) : '',
    el('h2', {}, '問題ごと'),
    el('ol', { class: 'plain' }, ...records.map((r) => {
      const flags = [r.hint && 'ヒントあり', r.pass && 'おすすめルートを表示'].filter(Boolean).join('・');
      return el('li', { class: 'record' },
        el('span', { class: 'record-score' }, String(r.score)),
        el('span', {}, routeText(r.route, rules)),
        el('span', { class: 'record-percent' }, r.pass ? 'パス' : `${r.percent}%`),
        flags ? el('span', { class: 'record-flags' }, flags) : null);
    })),
    el('div', { class: 'screen-actions' },
      review.length
        ? el('button', { type: 'button', class: 'btn btn-primary', onclick: () => onReview(review) }, `復習する (${review.length}問)`)
        : el('p', { class: 'note' }, '復習が必要な問題はありません。'),
      el('button', { type: 'button', class: 'btn', onclick: onBack }, '設定に戻る')),
  );
}
