/** 出題の生成。 */
import { isSetupScore } from './rules.js';

/** 出題範囲の一覧。 */
export const RANGES = Object.freeze([
  { id: '2-40', label: '2–40', min: 2, max: 40 },
  { id: '41-80', label: '41–80', min: 41, max: 80 },
  { id: '81-120', label: '81–120', min: 81, max: 120 },
  { id: '121-180', label: '121–180', min: 121, max: 180 },
  { id: '181-360', label: '181–360', min: 181, max: 360 },
  { id: 'all', label: 'すべて', min: 2, max: 360 },
].map(Object.freeze));

// 上がれる点数と混ぜて出すときの、上がれない点数(181 以上)の割合
const SETUP_SHARE = 0.2;

/**
 * 上がれる点数と上がれない点数の両方を含む範囲では、上がれない点数を一巡ごとに選び直して約 2 割に抑える。
 * @param {object} options
 * @param {{canFinish:(score:number, darts:number)=>boolean}} options.evaluator
 * @param {string|{min:number,max:number}} options.range RANGES の id または要素
 * @param {number} [options.count] 省略時は範囲の点数を一巡分
 * @param {number} [options.darts]
 * @param {() => number} [options.rng] [0,1) の乱数
 * @param {number} [options.avoid] 1 問目に置かない点数(他に点数がないときを除く)
 * @returns {{score:number, darts:number}[]} 上がれる点数がなければ空配列
 */
export function createQuiz({ evaluator, range, count, darts = 3, rng = Math.random, avoid }) {
  const bounds = typeof range === 'string' ? RANGES.find((r) => r.id === range) : range;
  if (!bounds) throw new Error(`unknown range: ${range}`);
  const finishable = [];
  const setup = [];
  for (let score = bounds.min; score <= bounds.max; score++) {
    if (isSetupScore(score, darts)) setup.push(score);
    else if (evaluator.canFinish(score, darts)) finishable.push(score);
  }
  const share = finishable.length
    ? Math.min(setup.length, Math.round((finishable.length * SETUP_SHARE) / (1 - SETUP_SHARE))) : setup.length;
  const round = () => shuffle([...finishable, ...shuffle(setup.slice(), rng).slice(0, share)], rng);
  const size = finishable.length + share;
  const total = count ?? size;
  const questions = [];
  let bag = [];
  while (size > 0 && questions.length < total) {
    if (bag.length === 0) {
      bag = round();
      // 周回の境目で同じ点数が続かないようにする
      const previous = questions.length ? questions[questions.length - 1].score : avoid;
      if (bag.length > 1 && bag[bag.length - 1] === previous) bag.unshift(bag.pop());
    }
    questions.push({ score: bag.pop(), darts });
  }
  return questions;
}

function shuffle(list, rng) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
