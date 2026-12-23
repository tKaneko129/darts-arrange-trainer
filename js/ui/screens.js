// 評価画面と履歴画面の組み立て。
import { FLIGHTS, buildBestReasons, buildComments, grade, isSetupScore, leaveLabel, leavePoints, pct, routeAxes, sigmaOf } from '../engine/index.js';
import { analyzeAttempt } from './attempt.js';
import { createSpreadBoard } from './board-view.js';
import { replayTurn, summarize } from './history.js';
import { axisSection } from './radar-view.js';
import { OUT_LABELS, el, outShort, resultText, routeText, shortName } from './state.js';

const AXIS_NOTES = {
  plan: 'このラウンドで上がれる確率。外れた後の立て直しも含む',
  aim: '1投ごとに、入りやすさと、入った後・外れた後の続けやすさ',
  finish: '最後に狙う上がりの的の入りやすさ',
  cover: '途中で外れても、このラウンドで上がれる形が残るか',
  leave: '上がれなかったときに、次のラウンドが楽な数字が残るか',
};

// 上がれない点数(181〜360)のとき
const SETUP_NOTES = {
  plan: '狙いどおりなら、次のラウンド以降に上がりやすい数字が残るか',
  aim: '3投とも狙いどおりに入る確率。難しい的を重ねていないか',
  gain: '外れも含めて、平均で何点減らせるか',
  cover: '1投でも外れたときに、上がりやすい数字が残るか',
  leave: '外れも含めて、次のラウンドで上がれる見込み',
};

const leaveText = (value) => `${leaveLabel(value)} ${leavePoints(value)}`;

// 中心狙いの S1〜S20 をまとめた外れ方
function groupText(miss, setup) {
  const { leaveCounts, finishable, minRemaining, maxRemaining } = miss;
  let after;
  if (setup) after = '';
  else if (leaveCounts) {
    after = [['良い', 'good'], ['普通', 'normal'], ['悪い', 'bad']]
      .filter(([, key]) => leaveCounts[key] > 0)
      // \u2060: 「普通8」のようなまとまりの途中で改行させない
      .map(([label, key]) => `・${[...`${label}${leaveCounts[key]}`].join('\u2060')}`)
      .join('');
  } else if (finishable === 20) after = '・どれでもまだ上がれる';
  else if (finishable === 0) after = '・このラウンドは上がれない';
  else after = `・20個中${finishable}個でまだ上がれる`;
  return `外れて S1〜S20 (各${pct(miss.prob)}) → 残り${minRemaining}〜${maxRemaining}${after}`;
}

// ラウンドが終わったときの残りと、その良さ
function leftText(remaining, leaveScore) {
  const label = leaveLabel(leaveScore);
  return `残り${remaining}・${label === '普通' ? '普通の' : label}残り`;
}

function missText(miss, rules, score) {
  const setup = isSetupScore(score);
  if (miss.group) return groupText(miss, setup);
  const name = shortName(miss.seg, rules);
  let after;
  if (miss.status === 'finish') after = '上がり';
  else if (miss.status === 'bust') after = `バースト (${score}に戻る)`;
  else if (setup) after = `残り${miss.remaining}`;
  else if (typeof miss.leaveScore === 'number') after = leftText(miss.remaining, miss.leaveScore);
  else after = `残り${miss.remaining}・${miss.canFinish ? 'まだ上がれる' : 'このラウンドは上がれない'}`;
  return `外れて ${name} (${pct(miss.prob)}) → ${after}`;
}

const RING_NAMES = { S: 'シングル', D: 'ダブル', T: 'トリプル' };

/** 狙った数字のどこに入ったかで、次に何を狙うか */
function branchText(branch, rules, score) {
  const { seg, prob, status, remaining, next, canFinish, leaveScore } = branch;
  const where = seg === 'SB' || seg === 'DB' ? shortName(seg, rules) : RING_NAMES[seg[0]];
  let after;
  if (status === 'finish') after = '上がり';
  else if (status === 'bust') after = `バースト (${score}に戻る)`;
  else if (next) after = `残り${remaining} → 次は${shortName(next, rules)}${canFinish ? '' : '・このラウンドは上がれない'}`;
  else after = leftText(remaining, leaveScore);
  return `${where}なら (${pct(prob)}) ${after}`;
}

export const metric = (label, text) => el('div', {}, el('dt', {}, label), el('dd', {}, text));

/** 評価の見出し。段階を大きく、% を小さく出す。sub は 2 行目の補足 */
export const verdict = (rank, label, percent, sub) =>
  el('h1', { id: 'eval-title', tabindex: '-1', class: 'verdict' },
    el('span', { class: 'rank' }, rank),
    el('span', { class: 'verdict-side' },
      el('span', { class: 'verdict-label' }, label),
      el('span', { class: 'percent' }, `${percent}%`),
      sub ? el('span', { class: 'verdict-sub' }, sub) : null));

// 下端に残す操作。先頭が主ボタン
export const actionBar = (actions) => el('div', { class: 'eval-actions' }, ...actions.map(({ label, onClick }, i) =>
  el('button', { type: 'button', class: i ? 'btn' : 'btn btn-primary', onclick: onClick }, label)));

function bestList(best, rules) {
  return el('ol', { class: 'plain best' }, ...best.map((item) =>
    el('li', {}, el('span', {}, routeText(item.route, rules)), el('span', {}, `${item.percent}%`))));
}

/** おすすめの 1 番が 100% になる理由 */
function reasonSection(comparison, rules) {
  if (!comparison) return [];
  const { best, rival, rivalIsUser, storedPercent } = comparison;
  const title = best.route.map((seg) => shortName(seg, rules)).join('→');
  return [
    el('h3', { class: 'reason-title' }, `${title} が${best.percent}%の理由`),
    el('ul', { class: 'plain comments' },
      ...buildBestReasons(best, rival, { rivalIsUser, storedPercent }).map((text) => el('li', {}, text))),
    el('p', { class: 'caption' }, `100%は全ルートの中で一番という意味で、上がれる確率ではありません。${best.setup ? '投げる順は%に影響しません。' : ''}`),
  ];
}

function spreadSection(title, route, rules, flight) {
  const spread = (seg) => sigmaOf(FLIGHTS[flight], seg);
  const sizes = [['BULL', 'DB'], ['ほかの的', 'T20']]
    .filter(([, sample]) => route.some((seg) => spread(seg) === spread(sample)))
    .map(([label, sample]) => `${label} ${spread(sample).toFixed(1)}mm`).join('、');
  return [
    el('h2', {}, title),
    createSpreadBoard(route, rules, spread, `実寸比の盤に示した狙う位置: ${routeText(route, rules)}`),
    el('p', { class: 'caption' }, `実寸比の盤。円の中心が狙う位置、番号は投げる順、円の半径は想定のばらつき(${sizes}。円内に入るのは約4割)。`),
  ];
}

// 1 番のおすすめと、その理由、狙う位置。失敗と、過去の履歴のパスで使う
function bestOnlySections(best, comparison, rules, flight) {
  return [
    el('h2', {}, 'おすすめルート'),
    bestList(best, rules),
    ...reasonSection(comparison, rules),
    el('p', { class: 'note' }, `${FLIGHTS[flight].label}フライト基準のモデル推定です。`),
    ...(best.length ? spreadSection('1番のおすすめの狙い', best[0].route, rules, flight) : []),
  ];
}

// バーストは計算の欄に出す
const ROW_MARKS = { finish: '上がり', extra: '余分な投', unthrown: '投げていません' };

// 上がりになっていないルート。評価の代わりに理由と 1 投ごとの計算を出す
function failureSections({ score, darts, route }, rules) {
  const { reason, rows } = analyzeAttempt(score, route, rules, darts, {
    segName: (seg) => shortName(seg, rules), outName: OUT_LABELS[rules.out],
  });
  const calculation = ({ status, before, after }) => {
    if (before === undefined) return '';
    return ` (${before} → ${status === 'bust' ? 'バースト' : after})`;
  };
  return [
    verdict(grade(0).rank, '失敗', 0),
    el('p', { class: 'route-line' }, routeText(route, rules)),
    el('p', { class: 'fail-reason' }, reason),
    el('h2', {}, '1投ごと'),
    el('ol', { class: 'plain' }, ...rows.map((row, i) =>
      el('li', { class: 'throw' },
        el('div', { class: 'throw-head' },
          el('span', {}, `${i + 1}投目 ${shortName(row.seg, rules)}${calculation(row)}`),
          ROW_MARKS[row.status] ? el('span', { class: 'throw-mark' }, ROW_MARKS[row.status]) : null)))),
  ];
}

const routeMetrics = ({ finishProb, straightProb, followRate, leaveScore }) => [
  metric('このラウンドで上がれる確率', pct(finishProb)),
  metric('ルートどおり全部入る確率', pct(straightProb)),
  followRate === null ? null : metric('外しても上がり目が残る割合', pct(followRate)),
  metric('上がれなかったときの残り数字', leaveText(leaveScore)),
];

const setupMetrics = ({ planned, planChance, straightProb, averageGain, nextProb, score }) => [
  metric('狙いどおりなら残る点数', String(planned)),
  metric('その点数から次に上がれる確率', planChance > 0 ? pct(planChance) : '上がれない'),
  metric('3投とも狙いどおりに入る確率', pct(straightProb)),
  metric('外れも含めた平均の残り', `約${Math.round(score - averageGain)}`),
  metric('外れも含めて次に上がれる見込み', pct(nextProb)),
];

/**
 * 練習の評価の詳細。出題直後と履歴の両方で使う。
 * @param {object} options.record 表示する回答。pass でなく evaluation が null なら失敗の表示
 * @param {{label:string, onClick:()=>void}[]} options.actions 先頭が主ボタン
 * @param {object|null} options.comparison 1 番のルートと比較相手の評価
 */
export function renderEvaluation(section, { record, best, comparison, rules, flight, actions, context, saveFailed }) {
  const { evaluation, pass, hint, score } = record;
  const kicker = [context, `残り ${score}`, hint && 'ヒントあり'].filter(Boolean).join('・');
  const parts = [
    el('p', { class: 'kicker' }, el('span', { class: 'mode-tag' }, MODE_LABELS.practice), kicker),
  ];
  if (saveFailed) parts.push(el('p', { class: 'save-failed', role: 'alert' }, '履歴を保存できませんでした'));

  if (pass) {
    parts.push(
      el('h1', { id: 'eval-title', tabindex: '-1' }, 'パス'),
      el('p', { class: 'note' }, 'この問題は平均に含めません。'),
      ...bestOnlySections(best, comparison, rules, flight),
    );
  } else if (!evaluation) {
    parts.push(...failureSections(record, rules), ...bestOnlySections(best, comparison, rules, flight));
  } else {
    const { percent, setup, steps, route } = evaluation;
    const comments = buildComments(evaluation);
    const rank = evaluation.grade;
    parts.push(
      verdict(rank.rank, rank.label, percent),
      el('p', { class: 'route-line' }, routeText(route, rules)),
      el('p', { class: 'note' }, `${FLIGHTS[flight].label}フライト基準。最善ルートを100%としたモデル推定です。`),
      ...comments.summary.map((text) => el('p', { class: 'summary' }, text)),
      ...axisSection(routeAxes(evaluation, comparison.best), setup ? SETUP_NOTES : AXIS_NOTES,
        `1番のおすすめを100点とした比です(上回っても100点)。%は${setup ? '総合の式で' : '1投ごとの判断の点を掛け合わせて'}計算するので、5軸の平均とは一致しません。`),
      el('h2', {}, '1投ごとの詳細'),
      el('ol', { class: 'plain' }, ...steps.map((step, i) =>
        el('li', { class: 'throw' },
          el('div', { class: 'throw-head' },
            el('span', {}, `${i + 1}投目 ${shortName(step.seg, rules)} (${step.before} → ${step.after})`),
            el('span', {}, setup ? `命中 ${pct(step.hitProb)}` : `判断 ${Math.round(step.choice * 100)}点・命中 ${pct(step.hitProb)}`)),
          i === comments.hardest ? el('p', { class: 'situation' }, 'このルートで一番難しい投') : null,
          comments.throws[i] ? el('p', { class: 'throw-text' }, comments.throws[i]) : null,
          step.branches ? el('ul', { class: 'branches' }, ...step.branches.map((branch) => el('li', {}, branchText(branch, rules, score)))) : null,
          el('ul', {}, ...step.misses.filter((miss) => miss.group || !step.branches?.some((b) => b.seg === miss.seg))
            .map((miss) => el('li', {}, missText(miss, rules, score))))))),
      setup ? null : el('p', { class: 'caption' }, '判断は、その残りで一番良い狙いを100点とした点数です。「次は」は、選んだルートと違っても一番良い狙いを示します。'),
      el('h2', {}, 'このルートの中身'),
      el('dl', { class: 'metrics' }, ...(setup ? setupMetrics(evaluation) : routeMetrics(evaluation))),
      el('h2', {}, 'おすすめルート'),
      bestList(best, rules),
      ...reasonSection(comparison, rules),
      ...spreadSection('あなたの狙い', route, rules, flight),
    );
  }

  section.classList.remove('is-match');
  section.replaceChildren(...parts.filter(Boolean), actionBar(actions));
}

/* ---- 履歴 ---- */

const pad = (n) => String(n).padStart(2, '0');
const dayLabel = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日(${'日月火水木金土'[d.getDay()]})`;
export const timeLabel = (t) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad(d.getMinutes())}`;
};

const MODE_LABELS = { practice: '練習', match: '実践' };

function recordRow(record, onOpen) {
  const rules = { out: record.out, bull: record.bull };
  const level = `${FLIGHTS[record.flight].label}フライト`;
  const bull = record.bull === 'fat' ? '50/50' : '25/50';
  const match = record.mode === 'match';
  const flag = record.pass && record.hint ? 'パス・ヒント' : record.pass ? 'パス' : record.hint ? 'ヒント' : null;
  // 実践は着弾したところを並べる
  const route = record.pass ? null : routeText(match ? record.throws.map((t) => t.hit) : record.route, rules);
  const result = match ? resultText(replayTurn(record.score, record.throws, rules)) : null;
  const d = new Date(record.t);
  const name = [
    MODE_LABELS[record.mode],
    `残り${record.score}`,
    record.pass ? 'パス' : `${match ? '着弾' : 'ルート'} ${route}`,
    result && `結果 ${result}`,
    record.pass ? null : `評価 ${record.percent}%`,
    record.hint ? 'ヒントあり' : null,
    `${OUT_LABELS[record.out]}、ブル${bull}、${level}`,
    `${d.getHours()}時${d.getMinutes()}分`,
  ].filter(Boolean).join('、');
  return el('li', {},
    el('button', { type: 'button', class: `record is-${record.mode}`, 'aria-label': `${name}。詳細を表示`, onclick: () => onOpen(record) },
      el('span', { class: 'record-score' }, String(record.score)),
      el('span', { class: 'record-route' }, route ?? '−'),
      el('span', { class: 'record-percent' }, record.pass ? '−' : `${record.percent}%`),
      el('span', { class: 'record-meta' },
        el('span', { class: 'mode-tag' }, MODE_LABELS[record.mode]),
        [result, outShort(record.out), bull, level].filter(Boolean).join('・'),
        flag ? el('span', { class: 'record-flags' }, flag) : null)));
}

// モードごとの集計。記録がなければ出さない
function statsSection(mode, records) {
  const summary = summarize(records.filter((r) => r.mode === mode));
  if (!summary.total) return [];
  const stat = (label, value) => el('div', {}, el('dt', {}, label), el('dd', {}, value));
  const percent = (value) => (value === null ? '−' : `${value}%`);
  return [
    el('h2', { class: `mode-title is-${mode}` }, MODE_LABELS[mode]),
    el('dl', { class: 'stats' },
      stat('回答数', String(summary.total)),
      stat('全体の平均', percent(summary.average)),
      stat('直近20問の平均', percent(summary.recentAverage))),
    summary.total > summary.scored ? el('p', { class: 'note' }, '平均はパスを除きます。') : null,
  ].filter(Boolean);
}

function clearControl(total, onClear) {
  const box = el('div', { class: 'danger-zone' });
  const ask = el('button', { type: 'button', class: 'btn btn-quiet' }, '履歴をすべて消す');
  ask.addEventListener('click', () => {
    const cancel = el('button', { type: 'button', class: 'btn' }, 'やめる');
    cancel.addEventListener('click', () => { box.replaceChildren(ask); ask.focus(); });
    const message = el('p', { class: 'message', role: 'status' });
    box.replaceChildren(
      el('p', { class: 'note' }, `${total}件の履歴をすべて消します。元に戻せません。`),
      el('div', { class: 'confirm-actions' }, cancel,
        el('button', {
          type: 'button', class: 'btn btn-danger',
          onclick: () => { if (!onClear()) message.textContent = '消せませんでした。'; },
        }, '消す')),
      message);
    cancel.focus();
  });
  box.append(ask);
  return box;
}

/**
 * @param {object[]} options.records 古い順
 * @param {number} options.shown 一覧に出す件数
 */
export function renderHistory(section, { records, reviewCount, shown, onOpen, onMore, onReview, onHome, onClear }) {
  const head = el('div', { class: 'history-head' },
    el('h1', { id: 'history-title', tabindex: '-1' }, '履歴'),
    el('button', { type: 'button', class: 'btn btn-quiet', onclick: onHome }, 'ホームに戻る'));
  const storageNote = el('p', { class: 'note' }, '履歴はこのブラウザにだけ保存されます。端末間の同期はなく、サイトデータを消すと履歴も消えます。');

  if (!records.length) {
    section.replaceChildren(head,
      el('p', {}, 'まだ履歴がありません。'),
      storageNote,
      el('div', { class: 'screen-actions' },
        el('button', { type: 'button', class: 'btn btn-primary', onclick: onHome }, '練習を始めに行く')));
    return;
  }

  const list = [];
  let day = null;
  let group = null;
  for (const record of records.slice(-shown).reverse()) {
    const label = dayLabel(new Date(record.t));
    if (label !== day) {
      day = label;
      group = el('ol', { class: 'plain' });
      list.push(el('h2', {}, label), group);
    }
    group.append(recordRow(record, onOpen));
  }

  section.replaceChildren(
    head,
    ...statsSection('practice', records),
    ...statsSection('match', records),
    el('div', { class: 'screen-actions' },
      reviewCount
        ? el('button', { type: 'button', class: 'btn btn-primary', onclick: onReview }, `復習する (${reviewCount}問)`)
        : el('p', { class: 'note' }, '復習が必要な問題はありません。')),
    ...list,
    records.length > shown
      ? el('button', { type: 'button', class: 'btn btn-block more', onclick: onMore }, `もっと見る (残り${records.length - shown}件)`)
      : '',
    el('div', { class: 'screen-actions' }, storageNote),
    clearControl(records.length, onClear),
  );
}
