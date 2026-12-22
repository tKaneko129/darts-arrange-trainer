/** 命中モデル: 狙点を中心とする等方 2 次元正規分布を盤面上で数値積分する。 */
import { BOARD_ORDER, DIM, aimPoint } from './board.js';
import { listTargets } from './rules.js';

/** 想定レベル。sigma (mm) は仮の設定値。 */
export const SKILLS = Object.freeze({
  beginner: Object.freeze({ label: '初級', sigma: 30 }),
  intermediate: Object.freeze({ label: '中級', sigma: 18 }),
  advanced: Object.freeze({ label: '上級', sigma: 10 }),
});

// 極座標で積分する。輪と扇の境界が格子の境界に一致するので、小さいブルでも面積誤差が出ない
const RADIAL_STEP = 1; // mm (上限)
const ANGLE_DIVISIONS = 24; // 1 扇 (18 度) あたりの分割数
const SEGMENTS = [...listTargets(), 'MISS'];

const BANDS = [
  { from: 0, to: DIM.db, segmentOf: () => 'DB' },
  { from: DIM.db, to: DIM.sb, segmentOf: () => 'SB' },
  { from: DIM.sb, to: DIM.tripleIn, segmentOf: (n) => `S${n}` },
  { from: DIM.tripleIn, to: DIM.tripleOut, segmentOf: (n) => `T${n}` },
  { from: DIM.tripleOut, to: DIM.doubleIn, segmentOf: (n) => `S${n}` },
  { from: DIM.doubleIn, to: DIM.doubleOut, segmentOf: (n) => `D${n}` },
];

let angles = null;

function getAngles() {
  if (angles) return angles;
  const count = BOARD_ORDER.length * ANGLE_DIVISIONS;
  const step = (2 * Math.PI) / count;
  const sin = new Float64Array(count);
  const cos = new Float64Array(count);
  const number = new Uint8Array(count);
  const start = -Math.PI / BOARD_ORDER.length; // 20 の扇の左端
  for (let i = 0; i < count; i++) {
    const angle = start + (i + 0.5) * step;
    sin[i] = Math.sin(angle);
    cos[i] = Math.cos(angle);
    number[i] = BOARD_ORDER[Math.floor(i / ANGLE_DIVISIONS)];
  }
  angles = { count, step, sin, cos, number };
  return angles;
}

function integrate(aim, sigma) {
  const { count, step, sin, cos, number } = getAngles();
  const inv = 1 / (2 * sigma * sigma);
  const norm = step * inv / Math.PI;
  const aimSquared = aim.x * aim.x + aim.y * aim.y;
  // 距離の内積項は向きだけで決まるので先に求める
  const dot = new Float64Array(count);
  for (let i = 0; i < count; i++) dot[i] = aim.x * sin[i] - aim.y * cos[i];

  const row = Object.fromEntries(SEGMENTS.map((seg) => [seg, 0]));
  const sector = new Float64Array(BOARD_ORDER.length + 1);
  for (const band of BANDS) {
    sector.fill(0);
    const rings = Math.ceil((band.to - band.from) / RADIAL_STEP);
    const dr = (band.to - band.from) / rings;
    for (let k = 0; k < rings; k++) {
      const r = band.from + (k + 0.5) * dr;
      const weight = norm * r * dr;
      const base = r * r + aimSquared;
      const twice = 2 * r;
      for (let i = 0; i < count; i++) sector[number[i]] += weight * Math.exp((twice * dot[i] - base) * inv);
    }
    for (let n = 1; n <= BOARD_ORDER.length; n++) row[band.segmentOf(n)] += sector[n];
  }

  let onBoard = 0;
  for (const seg of SEGMENTS) onBoard += row[seg];
  // 盤外の質量は MISS。数値誤差で 1 を超えた場合は全体を正規化する
  row.MISS = Math.max(0, 1 - onBoard);
  const total = onBoard + row.MISS;
  for (const seg of SEGMENTS) row[seg] /= total;
  return row;
}

// 20 方向の行を index だけ時計回りに回転する
function rotateRow(base, index) {
  const row = { ...base };
  for (const ring of ['S', 'D', 'T']) {
    for (let j = 0; j < 20; j++) {
      row[`${ring}${BOARD_ORDER[(j + index) % 20]}`] = base[`${ring}${BOARD_ORDER[j]}`];
    }
  }
  return row;
}

/**
 * 狙い → 着弾セグメントの確率表を作る。
 * @param {{bull:'fat'|'separate'}} rules
 * @param {{sigma:number}} skill sigma は mm
 * @returns {{sigma:number, rows:Object<string,Object<string,number>>}} 各行の和は 1
 */
export function buildHitTable(rules, { sigma }) {
  if (!(sigma > 0)) throw new Error('sigma must be positive');
  const rows = {};
  for (const ring of ['S', 'D', 'T']) {
    const base = integrate(aimPoint(`${ring}20`, rules), sigma);
    BOARD_ORDER.forEach((number, i) => {
      rows[`${ring}${number}`] = rotateRow(base, i);
    });
  }
  rows.DB = integrate(aimPoint('DB', rules), sigma);
  rows.SB = rules.bull === 'fat' ? { ...rows.DB } : integrate(aimPoint('SB', rules), sigma);
  return { sigma, rows };
}
