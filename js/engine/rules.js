/** 01 の上がりルール。 */

const TARGETS = [];
for (const ring of ['S', 'D', 'T']) {
  for (let n = 1; n <= 20; n++) TARGETS.push(`${ring}${n}`);
}
TARGETS.push('SB', 'DB');

/**
 * 狙える全セグメント (62 個)。
 * @param {object} [rules]
 * @returns {string[]}
 */
export function listTargets(rules) {
  return TARGETS.slice();
}

/**
 * セグメントの点数。
 * @param {string} seg
 * @param {{bull:'fat'|'separate'}} rules
 * @returns {number}
 */
export function scoreOf(seg, rules) {
  if (seg === 'MISS') return 0;
  if (seg === 'DB') return 50;
  if (seg === 'SB') return rules.bull === 'fat' ? 50 : 25;
  const multiplier = seg[0] === 'T' ? 3 : seg[0] === 'D' ? 2 : 1;
  return Number(seg.slice(1)) * multiplier;
}

/**
 * その的で 0 にしたとき上がりになるか。
 * @param {string} seg
 * @param {{out:'open'|'master'|'double'}} rules
 * @returns {boolean}
 */
export function canFinishWith(seg, rules) {
  if (seg === 'MISS') return false;
  if (rules.out === 'open') return true;
  if (seg === 'DB') return true;
  if (rules.out === 'master') return seg === 'SB' || seg[0] === 'D' || seg[0] === 'T';
  // ダブルアウトでは SB は 50/50 でも上がりにならない
  return seg[0] === 'D';
}

/**
 * 1 投を適用する。
 * @param {number} remaining 投げる前の残り
 * @param {string} seg 着弾
 * @param {object} rules
 * @returns {{status:'finish'|'continue'|'bust', remaining:number}} bust の remaining は投げる前の値
 */
export function applyDart(remaining, seg, rules) {
  const next = remaining - scoreOf(seg, rules);
  if (next === 0 && canFinishWith(seg, rules)) return { status: 'finish', remaining: 0 };
  if (next <= 0 || (next === 1 && rules.out !== 'open')) return { status: 'bust', remaining };
  return { status: 'continue', remaining: next };
}

/** このラウンドでは上がれず、次に残す数字を作る点数か。上限は 2 ラウンド分 */
export const isSetupScore = (score, darts = 3) => score > 60 * darts && score <= 120 * darts;

/**
 * ルートが上がりになるか検証する。上がれない点数(isSetupScore)では、本数を使い切っていればよい。
 * @param {number} score
 * @param {string[]} route
 * @param {object} rules
 * @param {number} [darts]
 * @returns {{ok:boolean, reason:null|'bust'|'incomplete'|'too_many', remainings:number[]}}
 *   remainings は各投の後の残り
 */
export function validateRoute(score, route, rules, darts = 3) {
  const remainings = [];
  const fail = (reason) => ({ ok: false, reason, remainings });
  if (route.length > darts) return fail('too_many');
  let remaining = score;
  for (let i = 0; i < route.length; i++) {
    if (!TARGETS.includes(route[i])) return fail('incomplete');
    const result = applyDart(remaining, route[i], rules);
    remaining = result.remaining;
    remainings.push(remaining);
    if (result.status === 'bust') return fail('bust');
    if (result.status === 'finish') {
      // 上がった後の投げは余分
      return i === route.length - 1 ? { ok: true, reason: null, remainings } : fail('too_many');
    }
  }
  if (isSetupScore(score, darts) && route.length === darts) return { ok: true, reason: null, remainings };
  return fail('incomplete');
}
