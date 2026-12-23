// 回答履歴の保存と集計。DOM には触れない。形式は doc/spec.md の「履歴」。
import { FLIGHTS, applyDart, listTargets, validateRoute } from '../engine/index.js';

const KEY = 'arrange-lab:history:v1';
const LIMIT = 1000;
const RECENT = 20;
const OUTS = ['open', 'master', 'double'];
const BULLS = ['fat', 'separate'];
const REVIEW_BELOW = 80;

const isInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

/**
 * 実践の投を順に適用する。ちょうど 1 ラウンド(上がり・バースト・3 投目で終わる)でなければ null
 * @returns {{status:'finish'|'bust'|'continue', remaining:number}|null} バーストの remaining は開始時の点数
 */
export function replayTurn(score, throws, rules) {
  if (!Array.isArray(throws) || !throws.length || throws.length > 3) return null;
  const targets = listTargets(rules);
  let remaining = score;
  let status = 'continue';
  for (const item of throws) {
    if (status !== 'continue' || !targets.includes(item?.aim)) return null;
    if (item.hit !== 'MISS' && !targets.includes(item.hit)) return null;
    const result = applyDart(remaining, item.hit, rules);
    status = result.status;
    remaining = status === 'bust' ? score : result.remaining;
  }
  if (status === 'continue' && throws.length < 3) return null;
  return { status, remaining };
}

/** 正しい形なら必要な項目だけを写して返し、そうでなければ null */
function normalize(item) {
  if (!item || typeof item !== 'object') return null;
  // mode のない記録は練習
  const { t, score, darts, out, bull, flight, route, percent, pass, hint, mode = 'practice' } = item;
  // 8.64e15 は Date で扱える上限
  if (!isInteger(t, 0, 8.64e15) || !isInteger(darts, 1, 3) || !isInteger(score, 1, 120 * darts)) return null;
  if (!OUTS.includes(out) || !BULLS.includes(bull) || !Object.keys(FLIGHTS).includes(flight)) return null;
  if (typeof pass !== 'boolean' || typeof hint !== 'boolean') return null;
  if (!Array.isArray(route) || !route.every((seg) => typeof seg === 'string')) return null;
  const record = { t, score, darts, out, bull, flight, route: route.slice(), percent, pass, hint, mode };
  if (mode === 'match') {
    const { opponent, throws } = item;
    if (darts !== 3 || route.length || pass || hint || !isInteger(percent, 0, 100)) return null;
    if (!isInteger(opponent, 2, 260) || !replayTurn(score, throws, { out, bull })) return null;
    return { ...record, opponent, throws: throws.map(({ aim, hit }) => ({ aim, hit })) };
  }
  if (mode !== 'practice') return null;
  if (pass) {
    if (route.length || percent !== null) return null;
  } else {
    if (!isInteger(percent, 0, 100)) return null;
    // validateRoute は的の名前と、上がりになることも確かめる
    if (!validateRoute(score, route, { out, bull }, darts).ok) {
      // 上がりになっていないルートは、残り点数を隠して失敗した 0% だけ認める
      const targets = listTargets();
      if (percent !== 0 || !route.length || route.length > darts || !route.every((seg) => targets.includes(seg))) return null;
    }
  }
  return record;
}

// localStorage は参照するだけで例外になることがあるので、呼び出し側の try の中で解決する
const resolve = (storage) => storage ?? globalThis.localStorage;

function parse(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list.map(normalize).filter(Boolean).slice(-LIMIT) : [];
  } catch {
    return [];
  }
}

/** 古い順。読めなければ空 */
export function loadHistory(storage) {
  try {
    return parse(resolve(storage).getItem(KEY));
  } catch {
    return [];
  }
}

export function appendHistory(record, storage) {
  const item = normalize(record);
  if (!item) return false;
  try {
    const target = resolve(storage);
    // 直前に読み直す。読めないときは上書きしない
    const list = parse(target.getItem(KEY));
    list.push(item);
    target.setItem(KEY, JSON.stringify(list.slice(-LIMIT)));
    return true;
  } catch {
    return false;
  }
}

export function clearHistory(storage) {
  try {
    resolve(storage).removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

const mean = (records) =>
  (records.length ? Math.round(records.reduce((sum, r) => sum + r.percent, 0) / records.length) : null);

/** pass と hint は過去の履歴にだけある。パスは回答数に含め、平均からは除く。直近はパス以外の 20 問 */
export function summarize(records) {
  const scored = records.filter((r) => !r.pass);
  return {
    total: records.length,
    scored: scored.length,
    average: mean(scored),
    recentAverage: mean(scored.slice(-RECENT)),
  };
}

/** 練習の条件ごとの最新の回答のうち、復習が必要なもの。新しい順 */
export function reviewQueue(records) {
  const seen = new Set();
  const queue = [];
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (r.mode === 'match') continue;
    const key = [r.score, r.darts, r.out, r.bull, r.flight].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.pass || r.hint || r.percent < REVIEW_BELOW) queue.push(r);
  }
  return queue;
}
