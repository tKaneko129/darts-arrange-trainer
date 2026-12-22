// 設定の読み書きと、表記の共通処理。
import { RANGES, SKILLS } from '../engine/index.js';

const KEY = 'arrange-lab:settings:v1';

const defaultRange = (RANGES.find((r) => r.min === 41) ?? RANGES[0]).id;
const DEFAULTS = { out: 'open', bull: 'fat', range: defaultRange, skill: 'intermediate', count: 10, input: 'board' };

const ALLOWED = {
  out: ['open', 'master', 'double'],
  bull: ['fat', 'separate'],
  range: RANGES.map((r) => r.id),
  skill: Object.keys(SKILLS),
  count: [5, 10, 20],
  input: ['board', 'keypad'],
};

export function loadSettings() {
  const settings = { ...DEFAULTS };
  try {
    const stored = JSON.parse(localStorage.getItem(KEY));
    for (const [name, values] of Object.entries(ALLOWED)) {
      if (values.includes(stored?.[name])) settings[name] = stored[name];
    }
  } catch {
    // 保存できない環境や壊れた値では既定値を使う
  }
  return settings;
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 保存できなくても動作は続ける
  }
}

export const OUT_LABELS = { open: 'オープンアウト', master: 'マスターアウト', double: 'ダブルアウト' };

/** SB と DB を区別せず「ブル」1 つにするルールか */
export const isSingleBull = (rules) => rules.bull === 'fat' && rules.out !== 'double';

export function shortName(seg, rules) {
  if (seg === 'MISS') return '盤外';
  if (isSingleBull(rules) && (seg === 'SB' || seg === 'DB')) return 'BULL';
  return seg;
}

export function longName(seg, rules) {
  if (seg === 'MISS') return '盤外';
  if (seg === 'SB' || seg === 'DB') {
    if (isSingleBull(rules)) return 'ブル';
    return seg === 'SB' ? 'シングルブル' : 'ダブルブル';
  }
  return { S: 'シングル', D: 'ダブル', T: 'トリプル' }[seg[0]] + seg.slice(1);
}

export const routeText = (route, rules) => route.map((seg) => shortName(seg, rules)).join(' → ');

/** 確率の表示。10% 未満は差が見えるよう小数 1 桁にする */
export function pct(probability) {
  const value = probability * 100;
  if (value > 0 && value < 0.1) return '0.1%未満';
  return value > 0 && value < 9.95 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;
}

/** 要素を作る。文字列は textContent になる */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === 'class') node.className = value;
    else if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else node.setAttribute(name, value);
  }
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
