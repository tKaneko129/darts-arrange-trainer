/** 盤の形状。座標は mm、原点は盤の中心、x は右向き、y は下向き。 */

/** 20 から時計回りに並ぶ数字。 */
export const BOARD_ORDER = Object.freeze([20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]);

/** 中心からの半径 (mm)。 */
export const DIM = Object.freeze({
  db: 6.35,
  sb: 15.9,
  tripleIn: 99,
  tripleOut: 107,
  doubleIn: 162,
  doubleOut: 170,
});

const SECTOR = (2 * Math.PI) / BOARD_ORDER.length;
// S は面積の広い外側シングル帯を狙う
const SINGLE_AIM = (DIM.tripleOut + DIM.doubleIn) / 2;
const TRIPLE_AIM = (DIM.tripleIn + DIM.tripleOut) / 2;
const DOUBLE_AIM = (DIM.doubleIn + DIM.doubleOut) / 2;
const SB_AIM = (DIM.db + DIM.sb) / 2;

/**
 * 狙点を返す。
 * @param {string} seg 'S1'〜'T20', 'SB', 'DB'
 * @param {{bull:'fat'|'separate'}} rules
 * @returns {{x:number, y:number}}
 */
export function aimPoint(seg, rules) {
  if (seg === 'DB') return { x: 0, y: 0 };
  // fat では SB と DB が同点なので中心を狙う
  if (seg === 'SB') return rules.bull === 'fat' ? { x: 0, y: 0 } : { x: 0, y: -SB_AIM };
  const index = BOARD_ORDER.indexOf(Number(seg.slice(1)));
  const radius = seg[0] === 'T' ? TRIPLE_AIM : seg[0] === 'D' ? DOUBLE_AIM : seg[0] === 'S' ? SINGLE_AIM : NaN;
  if (index < 0 || Number.isNaN(radius)) throw new Error(`unknown target: ${seg}`);
  const angle = index * SECTOR;
  return { x: radius * Math.sin(angle), y: -radius * Math.cos(angle) };
}

/**
 * 座標が属するセグメント。
 * @param {number} x
 * @param {number} y
 * @returns {string} 盤外は 'MISS'
 */
export function segmentAt(x, y) {
  const radius = Math.sqrt(x * x + y * y);
  if (radius <= DIM.db) return 'DB';
  if (radius <= DIM.sb) return 'SB';
  if (radius > DIM.doubleOut) return 'MISS';
  const angle = Math.atan2(x, -y); // 真上が 0、時計回りが正
  const count = BOARD_ORDER.length;
  const number = BOARD_ORDER[(Math.floor(angle / SECTOR + 0.5) + count) % count];
  if (radius >= DIM.doubleIn) return `D${number}`;
  if (radius >= DIM.tripleIn && radius <= DIM.tripleOut) return `T${number}`;
  return `S${number}`;
}
