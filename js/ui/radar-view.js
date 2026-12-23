// 5 軸などの点数を多角形で描く。値は 0〜1、null は採点なし。
import { el } from './state.js';

const NS = 'http://www.w3.org/2000/svg';
const RADIUS = 92;
const RINGS = [0.25, 0.5, 0.75, 1];

function svg(tag, attributes, text) {
  const node = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

/** @param {{label:string, score:number|null}[]} axes 真上から時計回り */
function createRadar(axes) {
  const at = (i, r) => {
    const angle = (2 * Math.PI * i) / axes.length;
    return [r * Math.sin(angle), -r * Math.cos(angle)];
  };
  const path = (points) => points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const text = (score) => (score === null ? '−' : String(Math.round(score * 100)));
  const root = svg('svg', {
    viewBox: '-170 -138 340 262',
    role: 'img',
    'aria-label': axes.map(({ label, score }) => `${label} ${score === null ? '採点なし' : `${text(score)}点`}`).join('、'),
  });
  for (const ring of RINGS) {
    root.append(svg('polygon', { points: path(axes.map((_, i) => at(i, RADIUS * ring))), class: ring === 1 ? 'radar-ring is-outer' : 'radar-ring' }));
  }
  axes.forEach((_, i) => {
    const [x, y] = at(i, RADIUS);
    root.append(svg('line', { x1: 0, y1: 0, x2: x, y2: y, class: 'radar-spoke' }));
  });
  // 採点なしの軸をまたぐ辺は引かない。塗りは中心へ折り返す
  const points = axes.map(({ score }, i) => (score === null ? null : at(i, RADIUS * score)));
  root.append(svg('polygon', { points: path(points.map((point) => point ?? [0, 0])), class: 'radar-area' }));
  points.forEach((point, i) => {
    const next = points[(i + 1) % points.length];
    if (point && next) root.append(svg('polyline', { points: path([point, next]), class: 'radar-edge' }));
  });
  for (const [x, y] of points.filter(Boolean)) root.append(svg('circle', { cx: x, cy: y, r: 4, class: 'radar-dot' }));
  axes.forEach(({ label, score }, i) => {
    const [x, y] = at(i, RADIUS + 14);
    const anchor = Math.abs(x) < 1 ? 'middle' : x > 0 ? 'start' : 'end';
    // 下側の 2 軸は中央寄せにして、長い名前を枠に収める
    const low = y > 40;
    const props = { x: low ? x * 1.15 : x, 'text-anchor': low ? 'middle' : anchor };
    const top = low ? y + 6 : Math.abs(x) < 1 ? y - 16 : y - 8;
    root.append(
      svg('text', { ...props, y: top, class: 'radar-label' }, label),
      svg('text', { ...props, y: top + 20, class: 'radar-score' }, text(score)),
    );
  });
  return el('div', { class: 'radar' }, root);
}

/**
 * 五角形と、軸の意味を書いた開閉欄。
 * @param {object[]} axes createRadar と同じ
 * @param {Object<string,string>} notes 軸の id ごとの説明
 * @param {string} footer 点数の付け方の説明
 */
export function axisSection(axes, notes, footer) {
  return [
    el('h2', {}, 'アレンジの5軸'),
    createRadar(axes),
    el('details', { class: 'help axis-help' },
      el('summary', {}, '5軸の見方'),
      el('dl', {}, ...axes.flatMap(({ id, label }) => [el('dt', {}, label), el('dd', {}, notes[id])])),
      el('p', {}, footer)),
  ];
}
