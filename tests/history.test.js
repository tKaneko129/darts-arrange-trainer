import { test, assert, equal } from './harness.js';
import { appendHistory, clearHistory, loadHistory, reviewQueue, summarize } from '../js/ui/history.js';

const KEY = 'arrange-lab:history:v1';

function fake(initial) {
  const data = new Map(initial === undefined ? [] : [[KEY, initial]]);
  return {
    data,
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

const record = (extra = {}) => ({
  t: 1000, score: 40, darts: 3, out: 'double', bull: 'separate', flight: 'BB',
  route: ['D20'], percent: 100, pass: false, hint: false, mode: 'practice', ...extra,
});
const passed = (extra = {}) => record({ route: [], percent: null, pass: true, ...extra });

test('history round trip and clear', () => {
  const storage = fake();
  equal(loadHistory(storage), []);
  assert(appendHistory(record(), storage));
  assert(appendHistory(passed({ t: 2000 }), storage));
  equal(loadHistory(storage), [record(), passed({ t: 2000 })]);
  assert(clearHistory(storage));
  equal(loadHistory(storage), []);
});

test('history ignores corrupt JSON and drops invalid items', () => {
  for (const text of ['{', '{"a":1}', 'null', '5']) equal(loadHistory(fake(text)), []);
  const bad = [
    null, 1, 'x', {}, record({ t: '1' }), record({ t: -1 }), record({ score: 0 }), record({ score: 40.5 }),
    record({ score: 181 }), record({ darts: 4 }), record({ out: 'x' }), record({ bull: 'x' }),
    record({ flight: 'toString' }), record({ route: 'D20' }), record({ route: ['X1'] }), record({ route: [] }),
    record({ route: ['S20'] }), record({ percent: 101 }), record({ percent: -1 }), record({ percent: null }),
    record({ percent: '50' }), record({ pass: 1 }), record({ hint: null }),
    passed({ percent: 0 }), passed({ route: ['D20'] }),
  ];
  equal(loadHistory(fake(JSON.stringify([...bad, record({ extra: 'x' })]))), [record()]);
  const storage = fake();
  assert(!appendHistory(record({ route: ['X1'] }), storage));
  equal(storage.data.size, 0);
  const corrupt = fake('{');
  assert(appendHistory(record(), corrupt));
  equal(loadHistory(corrupt), [record()]);
});

test('history drops records saved with the old skill field', () => {
  const { flight, ...rest } = record();
  equal(loadHistory(fake(JSON.stringify([{ ...rest, skill: 'intermediate' }]))), []);
});

test('history keeps the newest 1000', () => {
  const storage = fake(JSON.stringify(Array.from({ length: 1000 }, (_, i) => record({ t: i }))));
  assert(appendHistory(record({ t: 1000 }), storage));
  const list = loadHistory(storage);
  equal([list.length, list[0].t, list[999].t], [1000, 1, 1000]);
});

test('history never throws when storage does', () => {
  const fail = () => { throw new Error('denied'); };
  const broken = { getItem: fail, setItem: fail, removeItem: fail };
  equal(loadHistory(broken), []);
  equal(appendHistory(record(), broken), false);
  equal(clearHistory(broken), false);

  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: fail });
  try {
    equal(loadHistory(), []);
    equal(appendHistory(record()), false);
    equal(clearHistory(), false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});

test('history keeps old data when the quota is exceeded', () => {
  const storage = fake(JSON.stringify([record()]));
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  equal(appendHistory(record({ t: 2000 }), storage), false);
  equal(loadHistory(storage), [record()]);
});

test('summary excludes passes and uses the recent 20 scored answers', () => {
  equal(summarize([]), { total: 0, scored: 0, average: null, recentAverage: null });
  equal(summarize([passed()]), { total: 1, scored: 0, average: null, recentAverage: null });
  const records = [
    ...Array.from({ length: 10 }, () => record({ percent: 10 })),
    ...Array.from({ length: 20 }, () => record({ percent: 70 })),
    passed(),
  ];
  equal(summarize(records), { total: 31, scored: 30, average: 50, recentAverage: 70 });
});

test('review uses the latest answer per condition, newest first', () => {
  const records = [
    record({ t: 1, percent: 10 }),                  // 後で解き直したので対象外
    record({ t: 2, score: 32, route: ['D16'], percent: 79 }),
    record({ t: 3, flight: 'C', hint: true }),
    passed({ t: 4, out: 'open' }),
    record({ t: 5, percent: 80 }),
    record({ t: 6, bull: 'fat', percent: 0 }),
  ];
  equal(reviewQueue(records).map((r) => r.t), [6, 4, 3, 2]);
});

// 残り点数を隠して失敗した回答
const failed = (extra = {}) => record({ score: 61, route: ['S20', 'S1'], percent: 0, ...extra });

test('history keeps failed routes scored 0% and reviews them', () => {
  const list = [
    failed({ t: 1 }),                                   // 上がれていない
    failed({ t: 2, score: 40, route: ['T20', 'D20'] }), // バースト
    failed({ t: 3, score: 32, route: ['D16', 'S1'] }),  // 上がった後の余分な投
  ];
  const storage = fake();
  for (const item of list) assert(appendHistory(item, storage));
  equal(loadHistory(storage), list);
  equal(summarize([...list, record({ percent: 100 })]).average, 25);
  equal(reviewQueue(loadHistory(storage)).map((r) => r.t), [3, 2, 1]);
});

test('history rejects other unfinished routes', () => {
  const bad = [
    failed({ percent: 1 }), failed({ route: [] }), failed({ route: ['S20', 'X1'] }),
    failed({ route: ['MISS'] }), failed({ route: ['S1', 'S1', 'S1', 'S1'] }),
    failed({ darts: 1, score: 60 }), failed({ pass: true }),
    record({ score: 301, route: ['T20', 'T20'], percent: 50 }),
  ];
  equal(loadHistory(fake(JSON.stringify(bad))), []);
});

// 実践の回答。61 から S20, 外れて盤外, S1 で残り 40
const match = (extra = {}) => record({
  score: 61, route: [], percent: 70, mode: 'match', opponent: 40,
  throws: [{ aim: 'S20', hit: 'S20' }, { aim: 'S1', hit: 'MISS' }, { aim: 'S1', hit: 'S1' }],
  ...extra,
});
const at = (aim, hit = aim) => ({ aim, hit });

test('history round trips match records', () => {
  const list = [
    match({ t: 1 }),
    match({ t: 2, score: 40, throws: [at('D20')] }),                  // 1 投で上がり
    match({ t: 3, score: 32, throws: [at('S1'), at('D16', 'T16')] }), // 2 投でバースト
    match({ t: 4, score: 180, opponent: 260 }),
    match({ t: 5, opponent: 2 }),
    match({ t: 6, score: 360, throws: [at('T20'), at('T20', 'S20'), at('T20', 'MISS')] }),
    record({ t: 7, score: 301, route: ['T20', 'T20', 'S1'] }),       // 上がれない点数の練習
  ];
  const storage = fake();
  for (const item of list) assert(appendHistory(item, storage));
  equal(loadHistory(storage), list);
});

test('history rejects broken match records', () => {
  const bad = [
    match({ score: 361 }), match({ score: 0 }), match({ darts: 2, score: 61 }), match({ route: ['S20'] }),
    match({ percent: null }), match({ percent: 101 }), match({ percent: 50.5 }),
    match({ pass: true }), match({ hint: true }),
    match({ opponent: 1 }), match({ opponent: 261 }), match({ opponent: 40.5 }), match({ opponent: undefined }),
    match({ throws: undefined }), match({ throws: [] }), match({ throws: [null] }),
    match({ throws: [at('X1', 'S1')] }), match({ throws: [at('MISS')] }), match({ throws: [at('S1', 'X1')] }),
    match({ throws: [at('S1'), at('S1')] }),                              // ラウンドの途中
    match({ throws: [at('S1'), at('S1'), at('S1'), at('S1')] }),
    match({ score: 40, throws: [at('D20'), at('S1')] }),                  // 上がった後の投
    match({ score: 32, throws: [at('T20'), at('S1'), at('S1')] }),        // バーストした後の投
    match({ mode: 'x' }), record({ mode: 'x' }), record({ mode: null }),
  ];
  equal(loadHistory(fake(JSON.stringify(bad))), []);
});

test('history treats records without mode as practice', () => {
  const { mode, ...old } = record();
  equal(loadHistory(fake(JSON.stringify([old]))), [record()]);
});

test('summaries are taken per mode and review skips match records', () => {
  const list = [
    record({ t: 1, percent: 40 }), match({ t: 2, percent: 90 }),
    match({ t: 3, percent: 10, score: 40, out: 'double', throws: [at('D20', 'T20')] }),
  ];
  const of = (mode) => summarize(list.filter((r) => r.mode === mode));
  equal(of('practice'), { total: 1, scored: 1, average: 40, recentAverage: 40 });
  equal(of('match'), { total: 2, scored: 2, average: 50, recentAverage: 50 });
  // 同じ条件の新しい実践があっても、練習の復習は残る
  equal(reviewQueue(list).map((r) => r.t), [1]);
});
