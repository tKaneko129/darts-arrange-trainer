// 画面の流れと出題中の操作。
import {
  RANGES, FLIGHTS, aimRates, applyDart, buildHitTable, createEvaluator, createOpponent, createQuiz,
  describeOpponent, grade, isSetupScore, judgeTurn, pct, throwDart, validateRoute,
} from '../engine/index.js';
import { bustText } from './attempt.js';
import { createBoard } from './board-view.js';
import { createKeypad } from './keypad-view.js';
import { appendHistory, clearHistory, loadHistory, reviewQueue } from './history.js';
import { renderMatchEvaluation } from './match-view.js';
import { renderEvaluation, renderHistory, timeLabel } from './screens.js';
import { OUT_LABELS, el, loadSettings, longName, outShort, saveSettings, shortName } from './state.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings();
const evaluators = new Map(); // 条件ごとの { evaluator, hitTable }
const PAGE = 50;    // 履歴の一覧に一度に足す件数
const LOCK_MS = 400;   // 実践で 1 投した直後に入力を受け付けない時間
const RESULT_MS = 1500; // 実践のラウンドが終わってから評価へ進むまで
const START_LABELS = { start: '練習を始める', 'start-match': '実践で鍛える' };
// 練習、実践、または復習・投げ直し(review) 1 回分。mode は practice / match
let session = null;
const historyView = { shown: PAGE, scrollY: 0 };
let loading = false; // 評価器の準備中は画面の操作を受け付けない
let turn = null;    // 出題中の 1 問
let board = null;
let ticket = 0;     // 中断された非同期処理を捨てるための番号

// 計算の前に一度描画させる
const nextPaint = () => new Promise((resolve) => {
  const timer = setTimeout(resolve, 100);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(timer); resolve(); }, 0));
});

const evaluatorKey = (rules, flight) => `${rules.out}|${rules.bull}|${flight}`;

function getEvaluator(rules, flight) {
  const key = evaluatorKey(rules, flight);
  if (!evaluators.has(key)) {
    const hitTable = buildHitTable(rules, FLIGHTS[flight]);
    evaluators.set(key, { evaluator: createEvaluator(rules, hitTable), hitTable });
  }
  return evaluators.get(key);
}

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
    const { evaluator, hitTable } = getEvaluator(rules, flight);
    then(evaluator, hitTable);
  } catch (error) {
    console.error(error);
    goHome();
    $('setup-message').textContent = '表示できませんでした。ページを再読み込みしてください。';
  }
}

/**
 * 100% の理由で比べる 2 ルートを評価する。比較相手は入力したルート。
 * 失敗やパス(過去の履歴)、それが 1 番のルートと同じときは 2 番手。
 * storedPercent は入力ルートの保存時の %
 */
function compareBest(evaluator, { score, darts, rules, best, route, storedPercent }) {
  if (!best.length) return null;
  // fat の SB と DB は同じ狙いとみなす
  // 上がれない点数では投げる順も区別しない
  const key = (r) => {
    const aims = r.map((seg) => (rules.bull === 'fat' && seg === 'SB' ? 'DB' : seg));
    return (isSetupScore(score, darts) ? aims.sort() : aims).join();
  };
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
  const records = loadHistory();
  const counts = [['練習', 'practice'], ['実践', 'match']].map(([label, mode]) => {
    const count = records.filter((r) => r.mode === mode).length;
    return count ? `${label}${count}問` : null;
  });
  $('history-summary').textContent = counts.filter(Boolean).join('・') || 'まだありません';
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

// 命中率の表。計算は初めて開いたときだけ行う
let rates = null;
function showRates() {
  if (!$('rates').open) return;
  rates ??= Object.entries(FLIGHTS).map(([id, flight]) => ({ id, label: flight.label, ...aimRates(flight) }));
  const cell = (value) => el('td', {}, `${(value * 100).toFixed(1)}%`);
  $('rates-body').replaceChildren(...rates.map(({ id, label, bull, triple, double }) => {
    const current = id === settings.flight;
    return el('tr', { class: current ? 'is-current' : '' },
      el('th', { scope: 'row' }, current ? `${label}(選択中)` : label), cell(bull), cell(triple), cell(double));
  }));
}

function initSetup() {
  const option = (name, value, label) =>
    el('label', {}, el('input', { type: 'radio', name, value }), el('span', {}, label));
  $('range-options').replaceChildren(...RANGES.map((r) => option('range', r.id, r.label)));
  $('flight-options').replaceChildren(...Object.entries(FLIGHTS).map(([id, s]) => option('flight', id, s.label)));

  const form = $('setup-form');
  for (const name of ['out', 'bull', 'input', 'rest', 'range', 'flight']) {
    for (const input of form.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === String(settings[name]);
      input.addEventListener('change', () => {
        settings[name] = input.value;
        saveSettings(settings);
        if (name === 'flight') { showFlightInfo(); showRates(); }
        $('setup-message').textContent = '';
      });
    }
  }
  showFlightInfo();
  $('rates').addEventListener('toggle', showRates);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    start('practice');
  });
  $('start-match').addEventListener('click', () => start('match'));
}

async function start(mode) {
  const mine = ++ticket;
  loading = false;
  const buttons = Object.keys(START_LABELS).map($);
  for (const button of buttons) {
    button.disabled = true;
    button.textContent = '計算中…';
  }
  try {
    await nextPaint();
    if (mine !== ticket) return;
    const rules = { out: settings.out, bull: settings.bull };
    const flight = settings.flight;
    const { evaluator } = getEvaluator(rules, flight);
    const range = RANGES.find((r) => r.id === settings.range);
    const questions = createQuiz({ evaluator, range, darts: 3 });
    if (!questions.length) {
      $('setup-message').textContent = 'この条件で出題できる点数がありません。出題範囲を変えてください。';
      return;
    }
    session = { mode, review: false, rules, flight, range, questions, index: 0, answered: 0 };
    ask();
  } catch (error) {
    console.error(error);
    $('setup-message').textContent = '開始できませんでした。ページを再読み込みしてください。';
  } finally {
    for (const button of buttons) {
      button.disabled = false;
      button.textContent = START_LABELS[button.id];
    }
  }
}

/** records を出題する。実践の記録なら同じ条件で投げ直す。back は終わりに戻る先 */
function startReview(records, back) {
  if (loading || !records.length) return;
  session = { mode: records[0].mode, review: true, questions: records, index: 0, answered: 0, back };
  ask();
}

/* ---- 出題 ---- */

function ask() {
  const question = session.questions[session.index];
  const match = session.mode === 'match';
  // 復習と投げ直しは回答時のルールとフライトで出す
  const rules = session.review ? { out: question.out, bull: question.bull } : session.rules;
  const flight = session.review ? question.flight : session.flight;
  withEvaluator(rules, flight, (evaluator, hitTable) => {
    const { score, darts } = question;
    turn = { score, darts, rules, flight, evaluator, match, route: [], afters: [], finished: false, busy: false, saved: false, hideRest: settings.rest === 'off' };
    if (match) {
      // over はラウンドを終えた投の status。終わるまで null
      const opponent = session.review ? question.opponent : createOpponent(evaluator);
      Object.assign(turn, { hitTable, opponent, throws: [], over: null, lockedUntil: 0 });
    }
    const pick = match ? throwAt : addDart;
    board = createBoard($('board'), rules, pick);
    createKeypad($('keypad'), rules, pick);
    let where;
    if (match) where = session.review ? '実践 投げ直し' : `実践 ${session.answered + 1}問目`;
    else if (session.review) where = `復習 ${session.index + 1} / ${session.questions.length}`;
    else where = `${session.answered + 1}問目`;
    // 幅が狭いときは区切りの後ろで 2 行にする
    $('progress').replaceChildren(el('span', {}, `${where}・`), el('span', {}, outShort(rules.out)));
    $('screen-question').classList.toggle('is-match', match);
    $('undo').hidden = match;
    $('opponent').hidden = !match;
    if (match) {
      showOpponent();
      updateMatch(`残り${score}。相手は残り${turn.opponent}。的を選ぶと、その場で1投になります。`);
    } else {
      update(isSetupScore(score, darts)
        ? `残り${score}。次に良い数字を残せるように、${darts}投の狙いを入力してください。`
        : `残り${score}。${darts}本以内の上がりルートを入力してください。`);
    }
    showMode();
    showScreen('question');
  });
}

function showOpponent() {
  const { score, chance, label } = describeOpponent(turn.evaluator, turn.opponent);
  const about = chance >= 0.001 ? '約' : '';
  $('opponent').replaceChildren(
    el('strong', {}, `相手 残り ${score}`),
    el('span', {}, chance > 0 ? `次で上がる確率 ${about}${pct(chance)}・${label}` : label));
}

function showMode() {
  $('board').hidden = settings.input !== 'board';
  $('keypad').hidden = settings.input !== 'keypad';
}

const remaining = () => (turn.afters.length ? turn.afters[turn.afters.length - 1] : turn.score);

// 評価できるところまで入力したか。上がれない点数では、本数を使い切ればよい
const isComplete = () => turn.finished || (isSetupScore(turn.score, turn.darts) && turn.route.length === turn.darts);

function update(message) {
  const { route, afters, darts, finished, busy, hideRest } = turn;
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
  board.show(route);
  $('undo').disabled = busy || !route.length;
  $('submit').disabled = busy || (!hideRest && !isComplete());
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
    update(isComplete() ? `${turn.darts}本を入力済みです。「評価する」か「戻す」を押してください。` : `${turn.darts}本を使い切りました。「戻す」で直してください。`);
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
  else if (isComplete()) update(`${added}残り${remaining()}を残します。`);
  else if (turn.route.length === turn.darts) update(`${added}${turn.darts}本で残り${remaining()}。上がれていないので「戻す」で直してください。`);
  else update(`${added}残り${remaining()}。`);
  return true;
}

/* ---- 実践の 1 ラウンド ---- */

function updateMatch(message) {
  const { score, darts, rules, throws, afters, over, busy, hideRest } = turn;
  // 残り点数を隠すときも、ラウンドが終われば見せる
  const reveal = !hideRest || over !== null;
  $('slots').replaceChildren(...Array.from({ length: darts }, (_, i) => {
    const thrown = throws[i];
    const end = i === throws.length - 1 ? over : null;
    let rest = `${i + 1}投目`;
    if (thrown) {
      if (!reveal) rest = '';
      else if (end === 'finish') rest = '上がり';
      else if (end === 'bust') rest = 'バースト';
      else rest = `残り${afters[i]}`;
    }
    return el('li', { class: `slot${thrown ? ' is-filled' : ''}${end === 'finish' ? ' is-finish' : ''}` },
      el('span', { class: 'visually-hidden' }, `${i + 1}投目`),
      el('span', { class: 'slot-seg' }, thrown ? shortName(thrown.hit, rules) : '−'),
      el('span', { class: 'slot-aim' }, thrown ? `狙い ${shortName(thrown.aim, rules)}` : ''),
      el('span', { class: 'slot-rest' }, rest));
  }));
  const live = reveal && throws.length > 0;
  $('score').textContent = String(live ? remaining() : score);
  $('score-label').textContent = !reveal && throws.length ? '問題' : '残り';
  $('score-from').textContent = !live ? '' : over === 'bust' ? 'バースト' : `${score}から`;
  board.showThrows(throws);
  $('submit').disabled = busy || over === null;
  $('submit').textContent = busy ? '計算中…' : '評価へ';
  if (message !== undefined) $('q-message').textContent = message;
}

/** 狙って 1 投する。受け付けたら true */
function throwAt(aim) {
  if (!turn || turn.busy || turn.over || performance.now() < turn.lockedUntil) return false;
  const { score, rules, darts } = turn;
  const hit = throwDart(turn.hitTable, aim);
  const result = applyDart(remaining(), hit, rules);
  turn.throws.push({ aim, hit });
  // バーストは開始時の点数に戻る
  turn.afters.push(result.status === 'bust' ? score : result.remaining);
  if (result.status !== 'continue' || turn.throws.length === darts) turn.over = result.status;
  turn.lockedUntil = performance.now() + LOCK_MS;

  const count = turn.throws.length;
  let message = `${count}投目 狙い ${shortName(aim, rules)} → 着弾 ${shortName(hit, rules)}。`;
  if (turn.over === 'finish') message += '上がりです。';
  else if (turn.over === 'bust') message += `バースト。残りは${score}に戻ります。`;
  else if (turn.over) message += `${darts}投を終えて残り${remaining()}。`;
  else if (!turn.hideRest) message += `残り${remaining()}。`;
  updateMatch(message);

  if (turn.over) {
    const mine = ++ticket;
    setTimeout(() => { if (mine === ticket) finishMatch(); }, RESULT_MS);
  }
  return true;
}

async function finishMatch() {
  if (!turn || turn.busy || !turn.over) return;
  const current = turn;
  const mine = ++ticket; // 自動で進むタイマーを無効にする
  current.busy = true;
  updateMatch();
  await nextPaint();
  if (mine !== ticket) return;
  try {
    const { evaluator, rules, flight, score, darts, opponent, throws } = current;
    const evaluation = judgeTurn(evaluator, rules, { score, opponent, throws });
    if (!evaluation.ok) throw new Error(`judge failed: ${evaluation.reason}`);
    const record = {
      t: Date.now(), score, darts, out: rules.out, bull: rules.bull, flight,
      route: [], percent: evaluation.percent, pass: false, hint: false,
      mode: 'match', opponent, throws: throws.slice(),
    };
    // 表示で失敗してやり直しても、二重には保存しない
    if (!current.saved) current.saved = appendHistory(record);
    session.answered++;
    renderMatchEvaluation($('screen-evaluation'), {
      evaluation, rules, flight, saveFailed: !current.saved, actions: resultActions(),
    });
    turn = null;
    showScreen('evaluation');
  } catch (error) {
    console.error(error);
    current.busy = false;
    updateMatch('評価できませんでした。ページを再読み込みしてください。');
  }
}

// 出題直後の評価画面の操作
function resultActions() {
  const last = session.review && session.index === session.questions.length - 1;
  return [
    last ? { label: '履歴に戻る', onClick: session.back } : { label: '次の問題', onClick: next },
    { label: 'ホームに戻る', onClick: goHome },
  ];
}

/* ---- 練習の評価 ---- */

function undo() {
  if (!turn.route.length) return;
  turn.route.pop();
  turn.afters.pop();
  turn.finished = false;
  update(turn.hideRest ? '1投戻しました。' : `1投戻しました。残り${remaining()}。`);
  if ($('undo').disabled) $('question-title').focus({ preventScroll: true });
}

async function finishTurn() {
  if (turn.busy || (!turn.hideRest && !isComplete())) return;
  if (!turn.route.length) {
    update('ダーツを入力してから「評価する」を押してください。');
    return;
  }
  if (isSetupScore(turn.score, turn.darts) && turn.route.length < turn.darts) {
    update(`このラウンドでは上がれない点数です。${turn.darts}投ぶん入力してください。`);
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
    const failed = !validateRoute(score, route, rules, darts).ok;
    if (failed && !hideRest) throw new Error('invalid route');
    const best = evaluator.bestRoutes(score, { darts, limit: 3 });
    const record = {
      t: Date.now(), score, darts, out: rules.out, bull: rules.bull, flight,
      route: route.slice(), percent: 0, pass: false, hint: false, mode: 'practice',
    };
    let evaluation = null;
    if (!failed) {
      evaluation = evaluator.evaluate(score, route, { darts });
      if (!evaluation.ok) throw new Error(`evaluate failed: ${evaluation.reason}`);
      Object.assign(record, { route: evaluation.route, percent: evaluation.percent });
    }
    // 表示で失敗してやり直しても、二重には保存しない
    if (!current.saved) current.saved = appendHistory(record);
    session.answered++;
    renderEvaluation($('screen-evaluation'), {
      record: { ...record, evaluation }, best, rules, flight, saveFailed: !current.saved,
      comparison: compareBest(evaluator, {
        // 失敗は 2 番手と比べる
        score, darts, rules, best, route: failed ? [] : record.route, storedPercent: failed ? null : record.percent,
      }),
      actions: resultActions(),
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
      evaluator: getEvaluator(rules, flight).evaluator, range, darts: 3, avoid: questions[questions.length - 1].score,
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
  const context = `${timeLabel(record.t)}・${OUT_LABELS[rules.out]}`;
  const actions = [
    { label: 'もう一度解く', onClick: () => startReview([record], back) },
    { label: '履歴に戻る', onClick: back },
  ];
  if (record.mode === 'match') {
    withEvaluator(rules, flight, (evaluator) => {
      const evaluation = judgeTurn(evaluator, rules, record);
      if (!evaluation.ok) throw new Error(`judge failed: ${evaluation.reason}`);
      // 見出しは保存時の値にし、今の計算と違えばその値を添える
      const currentPercent = evaluation.percent;
      Object.assign(evaluation, { percent, grade: grade(percent) });
      renderMatchEvaluation($('screen-evaluation'), { evaluation, currentPercent, rules, flight, context, actions });
      showScreen('evaluation');
    });
    return;
  }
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
      rules, flight, context, actions,
    });
    showScreen('evaluation');
  });
}

/* ---- 起動 ---- */

initSetup();
refreshHome();
$('open-history').addEventListener('click', () => showHistory());
$('quit').addEventListener('click', goHome);
$('undo').addEventListener('click', undo);
$('submit').addEventListener('click', () => (turn?.match ? finishMatch() : finishTurn()));
