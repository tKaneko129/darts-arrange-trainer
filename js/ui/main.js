// 画面の流れと出題中の操作。
import {
  RANGES, SKILLS, applyDart, buildHitTable, createEvaluator, createQuiz, scoreOf, validateRoute,
} from '../engine/index.js';
import { createBoard } from './board-view.js';
import { createKeypad } from './keypad-view.js';
import { needsReview, renderEvaluation, renderResult } from './screens.js';
import { OUT_LABELS, el, loadSettings, longName, routeText, saveSettings, shortName } from './state.js';

const $ = (id) => document.getElementById(id);
const settings = loadSettings();
const evaluators = new Map();
let session = null; // 練習 1 回分
let turn = null;    // 出題中の 1 問
let board = null;
let keypad = null;
let ticket = 0;     // 中断された非同期処理を捨てるための番号

// 計算の前に一度描画させる
const nextPaint = () => new Promise((resolve) => {
  const timer = setTimeout(resolve, 100);
  requestAnimationFrame(() => setTimeout(() => { clearTimeout(timer); resolve(); }, 0));
});

function getEvaluator(rules, skill) {
  const key = `${rules.out}|${rules.bull}|${skill}`;
  if (!evaluators.has(key)) {
    evaluators.set(key, createEvaluator(rules, buildHitTable(rules, { sigma: SKILLS[skill].sigma })));
  }
  return evaluators.get(key);
}

function showScreen(name, focus = true) {
  for (const id of ['setup', 'question', 'evaluation', 'result']) $(`screen-${id}`).hidden = id !== name;
  window.scrollTo(0, 0);
  if (focus) $(`screen-${name}`).querySelector('h1')?.focus({ preventScroll: true });
}

/* ---- 設定 ---- */

function initSetup() {
  const option = (name, value, label) =>
    el('label', {}, el('input', { type: 'radio', name, value }), el('span', {}, label));
  $('range-options').replaceChildren(...RANGES.map((r) => option('range', r.id, r.label)));
  $('skill-options').replaceChildren(...Object.entries(SKILLS).map(([id, s]) => option('skill', id, s.label)));

  const form = $('setup-form');
  for (const name of ['out', 'bull', 'range', 'skill', 'count']) {
    for (const input of form.querySelectorAll(`input[name="${name}"]`)) {
      input.checked = input.value === String(settings[name]);
      input.addEventListener('change', () => {
        settings[name] = name === 'count' ? Number(input.value) : input.value;
        saveSettings(settings);
        $('setup-message').textContent = '';
      });
    }
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    start();
  });
}

async function start() {
  const mine = ++ticket;
  const button = $('start');
  button.disabled = true;
  button.textContent = '計算中…';
  try {
    await nextPaint();
    if (mine !== ticket) return;
    const rules = { out: settings.out, bull: settings.bull };
    const skill = settings.skill;
    const evaluator = getEvaluator(rules, skill);
    const range = RANGES.find((r) => r.id === settings.range);
    const questions = createQuiz({ evaluator, range, count: settings.count, darts: 3 });
    if (!questions.length) {
      $('setup-message').textContent = 'この条件で出題できる点数がありません。出題範囲を変えてください。';
      return;
    }
    begin({ rules, skill, evaluator, questions });
  } catch (error) {
    console.error(error);
    $('setup-message').textContent = '開始できませんでした。ページを再読み込みしてください。';
  } finally {
    button.disabled = false;
    button.textContent = '練習を始める';
  }
}

function begin({ rules, skill, evaluator, questions }) {
  session = { rules, skill, evaluator, questions, index: 0, records: [] };
  board = createBoard($('board'), rules, addDart);
  ask();
}

function quit() {
  ticket++;
  session = null;
  turn = null;
  showScreen('setup');
}

/* ---- 出題 ---- */

function ask() {
  const { score, darts } = session.questions[session.index];
  turn = { score, darts, route: [], afters: [], finished: false, hint: null, busy: false };
  keypad = createKeypad($('keypad'), session.rules, addDart);
  $('progress').textContent = `${session.index + 1} / ${session.questions.length}問・${OUT_LABELS[session.rules.out]}`;
  $('score').textContent = String(score);
  update(`残り${score}。${darts}本以内の上がりルートを入力してください。`);
  showMode();
  showScreen('question');
}

function showMode() {
  $('board').hidden = settings.input !== 'board';
  $('keypad').hidden = settings.input !== 'keypad';
}

const remaining = () => (turn.afters.length ? turn.afters[turn.afters.length - 1] : turn.score);

function update(message) {
  const { route, afters, darts, finished, hint, busy } = turn;
  $('slots').replaceChildren(...Array.from({ length: darts }, (_, i) => {
    const seg = route[i];
    const filled = seg !== undefined;
    const done = finished && i === route.length - 1;
    return el('li', { class: `slot${filled ? ' is-filled' : ''}${done ? ' is-finish' : ''}` },
      el('span', { class: 'visually-hidden' }, `${i + 1}投目`),
      el('span', { class: 'slot-seg' }, filled ? shortName(seg, session.rules) : '−'),
      el('span', { class: 'slot-rest' }, filled ? (done ? '上がり' : `残り${afters[i]}`) : `${i + 1}投目`));
  }));
  board.show(route, hint);
  keypad.showHint(hint);
  $('undo').disabled = busy || !route.length;
  $('hint').disabled = busy || Boolean(hint);
  $('pass').disabled = busy;
  $('submit').disabled = busy || !finished;
  $('submit').textContent = busy ? '計算中…' : '評価する';
  if (message !== undefined) $('q-message').textContent = message;
}

function bustReason(seg) {
  const rest = remaining() - scoreOf(seg, session.rules);
  const name = shortName(seg, session.rules);
  if (rest < 0) return `${name}はバースト: 残り${remaining()}を超えます。`;
  if (rest === 0) return `${name}はバースト: ${OUT_LABELS[session.rules.out]}ではこの的で上がれません。`;
  return `${name}はバースト: 残り${rest}になり上がれません。`;
}

/** 受け付けたら true */
function addDart(seg) {
  if (!turn || turn.busy) return false;
  if (turn.finished) {
    update('上がりまで入力済みです。「評価する」か「戻す」を押してください。');
    return false;
  }
  if (turn.route.length >= turn.darts) {
    update(`${turn.darts}本を使い切りました。「戻す」で直してください。`);
    return false;
  }
  const result = applyDart(remaining(), seg, session.rules);
  if (result.status === 'bust') {
    update(bustReason(seg));
    return false;
  }
  turn.route.push(seg);
  turn.afters.push(result.status === 'finish' ? 0 : result.remaining);
  turn.finished = result.status === 'finish';
  const added = `${turn.route.length}投目 ${longName(seg, session.rules)}。`;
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
  update(`1投戻しました。残り${remaining()}。`);
  if ($('undo').disabled) $('question-title').focus({ preventScroll: true });
}

function showHint() {
  const [best] = session.evaluator.bestRoutes(turn.score, { darts: turn.darts, limit: 1 });
  if (!best) return;
  turn.hint = best.route[0];
  update(`ヒント: おすすめの1投目は ${shortName(turn.hint, session.rules)} です。`);
}

async function finishTurn(pass) {
  if (turn.busy || (!pass && !turn.finished)) return;
  const current = turn;
  const mine = ++ticket;
  current.busy = true;
  update('計算中…');
  await nextPaint();
  if (mine !== ticket) return;
  try {
    const { evaluator, rules, skill } = session;
    const { score, darts, route } = current;
    if (!pass && !validateRoute(score, route, rules, darts).ok) throw new Error('invalid route');
    const best = evaluator.bestRoutes(score, { darts, limit: 3 });
    const record = { score, darts, pass, hint: Boolean(current.hint) };
    if (pass) {
      record.route = best[0]?.route ?? [];
    } else {
      const evaluation = evaluator.evaluate(score, route, { darts });
      if (!evaluation.ok) throw new Error(`evaluate failed: ${evaluation.reason}`);
      Object.assign(record, { evaluation, route: evaluation.route, percent: evaluation.percent });
    }
    session.records.push(record);
    turn = null;
    renderEvaluation($('screen-evaluation'), {
      record, best, rules, skill,
      isLast: session.index === session.questions.length - 1,
      onNext: next, onQuit: quit,
    });
    showScreen('evaluation');
  } catch (error) {
    console.error(error);
    current.busy = false;
    update('評価できませんでした。ルートを直すか、ページを再読み込みしてください。');
  }
}

function next() {
  session.index++;
  if (session.index < session.questions.length) {
    ask();
    return;
  }
  renderResult($('screen-result'), {
    records: session.records, rules: session.rules, skill: session.skill,
    onReview: review, onBack: quit,
  });
  showScreen('result');
}

function review(records) {
  const questions = records.filter(needsReview).map(({ score, darts }) => ({ score, darts }));
  begin({ ...session, questions });
}

/* ---- 起動 ---- */

initSetup();
for (const input of document.querySelectorAll('input[name="input"]')) {
  input.checked = input.value === settings.input;
  input.addEventListener('change', () => {
    settings.input = input.value;
    saveSettings(settings);
    if (turn) showMode();
  });
}
$('quit').addEventListener('click', quit);
$('undo').addEventListener('click', undo);
$('hint').addEventListener('click', showHint);
$('pass').addEventListener('click', () => finishTurn(true));
$('submit').addEventListener('click', () => finishTurn(false));
