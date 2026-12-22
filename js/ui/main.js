// 画面の流れと出題中の操作。
import {
  RANGES, FLIGHTS, applyDart, buildHitTable, createEvaluator, createQuiz, grade, validateRoute,
} from '../engine/index.js';
import { bustText } from './attempt.js';
import { createBoard } from './board-view.js';
import { createKeypad } from './keypad-view.js';
import { appendHistory, clearHistory, loadHistory, reviewQueue, summarize } from './history.js';
import { renderEvaluation, renderHistory, timeLabel } from './screens.js';
import { OUT_LABELS, el, loadSettings, longName, outShort, saveSettings, shortName } from './state.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings();
const evaluators = new Map();
const PAGE = 50;    // 履歴の一覧に一度に足す件数
let session = null; // 練習または復習 1 回分
const historyView = { shown: PAGE, scrollY: 0 };
let loading = false; // 評価器の準備中は画面の操作を受け付けない
let turn = null;    // 出題中の 1 問
let board = null;
let keypad = null;
let ticket = 0;     // 中断された非同期処理を捨てるための番号

// 計算の前に一度描画させる
const nextPaint = () => new Promise((resolve) => {
  const timer = setTimeout(resolve, 100);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(timer); resolve(); }, 0));
});

function getEvaluator(rules, flight) {
  const key = `${rules.out}|${rules.bull}|${flight}`;
  if (!evaluators.has(key)) {
    evaluators.set(key, createEvaluator(rules, buildHitTable(rules, { sigma: FLIGHTS[flight].sigma })));
  }
  return evaluators.get(key);
}

const evaluatorKey = (rules, flight) => `${rules.out}|${rules.bull}|${flight}`;

// 評価器があればすぐに、なければ一度描画してから作って then を呼ぶ
async function withEvaluator(rules, flight, then) {
  if (!evaluators.has(evaluatorKey(rules, flight))) {
    const mine = ++ticket;
    loading = true;
    await nextPaint();
    if (mine !== ticket) return;
    loading = false;
  }
  try {
    then(getEvaluator(rules, flight));
  } catch (error) {
    console.error(error);
    goHome();
    $('setup-message').textContent = '表示できませんでした。ページを再読み込みしてください。';
  }
}

/**
 * 100% の理由で比べる 2 ルートを評価する。比較相手は入力したルート。
 * パスや、それが 1 番のルートと同じときは 2 番手。
 * storedPercent は入力ルートの保存時の %
 */
function compareBest(evaluator, { score, darts, rules, best, route, storedPercent }) {
  if (!best.length) return null;
  // fat の SB と DB は同じ狙いとみなす
  const key = (r) => r.map((seg) => (rules.bull === 'fat' && seg === 'SB' ? 'DB' : seg)).join();
  const rivalIsUser = route.length > 0 && key(route) !== key(best[0].route);
  const rival = rivalIsUser ? route : best[1]?.route;
  return {
    best: evaluator.evaluate(score, best[0].route, { darts }),
    rival: rival ? evaluator.evaluate(score, rival, { darts }) : null,
    rivalIsUser,
    storedPercent,
  };
}

function showScreen(name, focus = true) {
  for (const id of ['home', 'question', 'evaluation', 'history']) $(`screen-${id}`).hidden = id !== name;
  window.scrollTo(0, 0);
  if (focus) $(`screen-${name}`).querySelector('h1')?.focus({ preventScroll: true });
}

function refreshHome() {
  const { total, average } = summarize(loadHistory());
  $('history-summary').textContent = total
    ? `${total}問・平均 ${average === null ? 'なし' : `${average}%`}`
    : 'まだありません';
}

function goHome() {
  ticket++;
  loading = false;
  session = null;
  turn = null;
  refreshHome();
  showScreen('home');
}

/* ---- 設定 ---- */

function showFlightInfo() {
  const { rating: [min, max], statsFrom, bullRate } = FLIGHTS[settings.flight];
  const stats = statsFrom ? `${statsFrom}〜` : `${FLIGHTS.CC.statsFrom}未満`;
  $('flight-info').textContent = `レーティング ${min}〜${max}・01スタッツ ${stats}・ブル率 約${Math.round(bullRate * 100)}%`;
}

function initSetup() {
  const option = (name, value, label) =>
    el('label', {}, el('input', { type: 'radio', name, value }), el('span', {}, label));
  $('range-options').replaceChildren(...RANGES.map((r) => option('range', r.id, r.label)));
  $('flight-options').replaceChildren(...Object.entries(FLIGHTS).map(([id, s]) => option('flight', id, s.label)));

  const form = $('setup-form');
  for (const name of ['out', 'bull', 'rest', 'range', 'flight']) {
    for (const input of form.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === String(settings[name]);
      input.addEventListener('change', () => {
        settings[name] = input.value;
        saveSettings(settings);
        if (name === 'flight') showFlightInfo();
        $('setup-message').textContent = '';
      });
    }
  }
  showFlightInfo();
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    start();
  });
}

async function start() {
  const mine = ++ticket;
  loading = false;
  const button = $('start');
  button.disabled = true;
  button.textContent = '計算中…';
  try {
    await nextPaint();
    if (mine !== ticket) return;
    const rules = { out: settings.out, bull: settings.bull };
    const flight = settings.flight;
    const evaluator = getEvaluator(rules, flight);
    const range = RANGES.find((r) => r.id === settings.range);
    const questions = createQuiz({ evaluator, range, darts: 3 });
    if (!questions.length) {
      $('setup-message').textContent = 'この条件で出題できる点数がありません。出題範囲を変えてください。';
      return;
    }
    session = { mode: 'practice', rules, flight, range, questions, index: 0, answered: 0 };
    ask();
  } catch (error) {
    console.error(error);
    $('setup-message').textContent = '開始できませんでした。ページを再読み込みしてください。';
  } finally {
    button.disabled = false;
    button.textContent = '練習を始める';
  }
}

/** records を出題する。back は終わりに戻る先 */
function startReview(records, back) {
  if (loading || !records.length) return;
  session = { mode: 'review', questions: records, index: 0, answered: 0, back };
  ask();
}

/* ---- 出題 ---- */

function ask() {
  const question = session.questions[session.index];
  // 復習は回答時のルールとフライトで出す
  const rules = session.mode === 'review' ? { out: question.out, bull: question.bull } : session.rules;
  const flight = session.mode === 'review' ? question.flight : session.flight;
  withEvaluator(rules, flight, (evaluator) => {
    const { score, darts } = question;
    turn = { score, darts, rules, flight, evaluator, route: [], afters: [], finished: false, hint: null, busy: false, saved: false, hideRest: settings.rest === 'off' };
    board = createBoard($('board'), rules, addDart);
    keypad = createKeypad($('keypad'), rules, addDart);
    const where = session.mode === 'review'
      ? `復習 ${session.index + 1} / ${session.questions.length}`
      : `${session.answered + 1}問目`;
    // 幅が狭いときは区切りの後ろで 2 行にする
    $('progress').replaceChildren(el('span', {}, `${where}・`), el('span', {}, outShort(rules.out)));
    update(`残り${score}。${darts}本以内の上がりルートを入力してください。`);
    showMode();
    showScreen('question');
  });
}

function showMode() {
  $('board').hidden = settings.input !== 'board';
  $('keypad').hidden = settings.input !== 'keypad';
}

const remaining = () => (turn.afters.length ? turn.afters[turn.afters.length - 1] : turn.score);

function update(message) {
  const { route, afters, darts, finished, hint, busy, hideRest } = turn;
  $('slots').replaceChildren(...Array.from({ length: darts }, (_, i) => {
    const seg = route[i];
    const filled = seg !== undefined;
    const done = finished && i === route.length - 1;
    return el('li', { class: `slot${filled ? ' is-filled' : ''}${done ? ' is-finish' : ''}` },
      el('span', { class: 'visually-hidden' }, `${i + 1}投目`),
      el('span', { class: 'slot-seg' }, filled ? shortName(seg, turn.rules) : '−'),
      el('span', { class: 'slot-rest' }, !filled ? `${i + 1}投目` : hideRest ? '' : done ? '上がり' : `残り${afters[i]}`));
  }));
  // 大きな数字は今の残り。隠すときは問題の点数のままにする
  const live = !hideRest && route.length > 0;
  $('score').textContent = String(live ? remaining() : turn.score);
  $('score-label').textContent = hideRest && route.length ? '問題' : '残り';
  $('score-from').textContent = live ? `${turn.score}から` : '';
  board.show(route, hint);
  keypad.showHint(hint);
  $('undo').disabled = busy || !route.length;
  $('hint').disabled = busy || Boolean(hint);
  $('pass').disabled = busy;
  $('submit').disabled = busy || (!hideRest && !finished);
  $('submit').textContent = busy ? '計算中…' : '評価する';
  if (message !== undefined) $('q-message').textContent = message;
}

/** 受け付けたら true */
function addDart(seg) {
  if (!turn || turn.busy) return false;
  // 残り点数を隠すときは、バーストや上がりの後も受け付けて何も知らせない
  if (turn.hideRest) {
    if (turn.route.length >= turn.darts) {
      update(`${turn.darts}本を入力しました。「戻す」で直すか「評価する」を押してください。`);
      return false;
    }
    turn.route.push(seg);
    update(`${turn.route.length}投目 ${longName(seg, turn.rules)}。`);
    return true;
  }
  if (turn.finished) {
    update('上がりまで入力済みです。「評価する」か「戻す」を押してください。');
    return false;
  }
  if (turn.route.length >= turn.darts) {
    update(`${turn.darts}本を使い切りました。「戻す」で直してください。`);
    return false;
  }
  const result = applyDart(remaining(), seg, turn.rules);
  if (result.status === 'bust') {
    update(bustText(remaining(), seg, turn.rules, {
      segName: (s) => shortName(s, turn.rules), outName: OUT_LABELS[turn.rules.out],
    }));
    return false;
  }
  turn.route.push(seg);
  turn.afters.push(result.status === 'finish' ? 0 : result.remaining);
  turn.finished = result.status === 'finish';
  const added = `${turn.route.length}投目 ${longName(seg, turn.rules)}。`;
  if (turn.finished) update(`${added}上がりです。`);
  else if (turn.route.length === turn.darts) update(`${added}${turn.darts}本で残り${remaining()}。上がれていないので「戻す」で直してください。`);
  else update(`${added}残り${remaining()}。`);
  return true;
}

function undo() {
  if (!turn.route.length) return;
  turn.route.pop();
  turn.afters.pop();
  turn.finished = false;
  update(turn.hideRest ? '1投戻しました。' : `1投戻しました。残り${remaining()}。`);
  if ($('undo').disabled) $('question-title').focus({ preventScroll: true });
}

function showHint() {
  const [best] = turn.evaluator.bestRoutes(turn.score, { darts: turn.darts, limit: 1 });
  if (!best) return;
  turn.hint = best.route[0];
  update(`ヒント: おすすめの1投目は ${shortName(turn.hint, turn.rules)} です。`);
}

async function finishTurn(pass) {
  if (turn.busy || (!pass && !turn.hideRest && !turn.finished)) return;
  if (!pass && !turn.route.length) {
    update('ダーツを入力してから「評価する」を押してください。');
    return;
  }
  const current = turn;
  const mine = ++ticket;
  current.busy = true;
  update('計算中…');
  await nextPaint();
  if (mine !== ticket) return;
  try {
    const { evaluator, rules, flight, score, darts, route, hideRest } = current;
    const failed = !pass && !validateRoute(score, route, rules, darts).ok;
    if (failed && !hideRest) throw new Error('invalid route');
    const best = evaluator.bestRoutes(score, { darts, limit: 3 });
    const record = {
      t: Date.now(), score, darts, out: rules.out, bull: rules.bull, flight,
      route: [], percent: null, pass, hint: Boolean(current.hint),
    };
    let evaluation = null;
    if (failed) {
      Object.assign(record, { route: route.slice(), percent: 0 });
    } else if (!pass) {
      evaluation = evaluator.evaluate(score, route, { darts });
      if (!evaluation.ok) throw new Error(`evaluate failed: ${evaluation.reason}`);
      Object.assign(record, { route: evaluation.route, percent: evaluation.percent });
    }
    // 表示で失敗してやり直しても、二重には保存しない
    if (!current.saved) current.saved = appendHistory(record);
    session.answered++;
    const last = session.mode === 'review' && session.index === session.questions.length - 1;
    const back = session.back;
    renderEvaluation($('screen-evaluation'), {
      record: { ...record, evaluation }, best, rules, flight, saveFailed: !current.saved,
      comparison: compareBest(evaluator, {
        // 失敗はパスと同じく 2 番手と比べる
        score, darts, rules, best, route: failed ? [] : record.route, storedPercent: failed ? null : record.percent,
      }),
      actions: [
        last ? { label: '履歴に戻る', onClick: back } : { label: '次の問題', onClick: next },
        { label: 'ホームに戻る', onClick: goHome },
      ],
    });
    turn = null;
    showScreen('evaluation');
  } catch (error) {
    console.error(error);
    current.busy = false;
    update('評価できませんでした。ルートを直すか、ページを再読み込みしてください。');
  }
}

function next() {
  if (loading || turn || !session) return;
  session.index++;
  if (session.index >= session.questions.length) {
    // 一巡したら順番を変えて続ける
    const { rules, flight, range, questions } = session;
    session.questions = createQuiz({
      evaluator: getEvaluator(rules, flight), range, darts: 3, avoid: questions[questions.length - 1].score,
    });
    session.index = 0;
  }
  ask();
}

/* ---- 履歴 ---- */

/** restore なら一覧の件数とスクロール位置を戻す */
function showHistory({ restore = false, focus = true } = {}) {
  ticket++;
  loading = false;
  session = null;
  turn = null;
  if (!restore) Object.assign(historyView, { shown: PAGE, scrollY: 0 });
  const records = loadHistory();
  const queue = reviewQueue(records);
  renderHistory($('screen-history'), {
    records,
    summary: summarize(records),
    reviewCount: queue.length,
    shown: historyView.shown,
    onOpen: openDetail,
    onMore: () => {
      const rows = () => $('screen-history').querySelectorAll('.record');
      const first = rows().length;
      historyView.scrollY = window.scrollY;
      historyView.shown += PAGE;
      showHistory({ restore: true, focus: false });
      rows()[first]?.focus({ preventScroll: true });
    },
    onReview: () => startReview(queue, () => showHistory()),
    onHome: goHome,
    onClear: () => {
      if (!clearHistory()) return false;
      showHistory();
      return true;
    },
  });
  showScreen('history', focus);
  if (restore) window.scrollTo(0, historyView.scrollY);
}

function openDetail(record) {
  if (loading) return;
  historyView.scrollY = window.scrollY;
  const rules = { out: record.out, bull: record.bull };
  const { score, darts, flight, route, pass, percent } = record;
  const back = () => showHistory({ restore: true });
  withEvaluator(rules, flight, (evaluator) => {
    let evaluation = null;
    const failed = !pass && !validateRoute(score, route, rules, darts).ok;
    if (!pass && !failed) {
      evaluation = evaluator.evaluate(score, route, { darts });
      if (!evaluation.ok) throw new Error(`evaluate failed: ${evaluation.reason}`);
      // 見出しと解説は保存時の値に合わせる
      Object.assign(evaluation, { percent, grade: grade(percent) });
    }
    const best = evaluator.bestRoutes(score, { darts, limit: 3 });
    renderEvaluation($('screen-evaluation'), {
      record: { ...record, evaluation },
      best,
      comparison: compareBest(evaluator, {
        score, darts, rules, best, route: evaluation ? route : [], storedPercent: evaluation ? percent : null,
      }),
      rules, flight,
      context: `${timeLabel(record.t)}・${OUT_LABELS[rules.out]}`,
      actions: [
        { label: 'もう一度解く', onClick: () => startReview([record], back) },
        { label: '履歴に戻る', onClick: back },
      ],
    });
    showScreen('evaluation');
  });
}

/* ---- 起動 ---- */

initSetup();
refreshHome();
$('open-history').addEventListener('click', () => showHistory());
for (const input of document.querySelectorAll('input[name="input"]')) {
  input.checked = input.value === settings.input;
  input.addEventListener('change', () => {
    settings.input = input.value;
    saveSettings(settings);
    if (turn) showMode();
  });
}
$('quit').addEventListener('click', goHome);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
$('pass').addEventListener('click', () => finishTurn(true));
$('submit').addEventListener('click', () => finishTurn(false));
