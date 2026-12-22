// SVG の盤面。入力用(輪を太くした模式図)と、評価画面用(実寸比)の 2 種類。
import { BOARD_ORDER, DIM, aimPoint } from '../engine/index.js';
import { isSingleBull, longName } from './state.js';

const NS = 'http://www.w3.org/2000/svg';
// 押しやすさを優先した半径。評価計算には使わない
const R = { db: 20, sb: 40, tripleIn: 82, tripleOut: 114, doubleIn: 142, doubleOut: 174, label: 190 };

function svg(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

// 角度は真上を 0 として時計回り(度)
function polar(r, deg) {
  const a = (deg * Math.PI) / 180;
  return { x: r * Math.sin(a), y: -r * Math.cos(a) };
}

function sectorPath(inner, outer, index) {
  const a0 = index * 18 - 9;
  const a1 = a0 + 18;
  const p = (r, a) => { const q = polar(r, a); return `${q.x.toFixed(2)} ${q.y.toFixed(2)}`; };
  return `M${p(outer, a0)}A${outer} ${outer} 0 0 1 ${p(outer, a1)}L${p(inner, a1)}A${inner} ${inner} 0 0 0 ${p(inner, a0)}Z`;
}

/** 4 つの輪と数字を描き、作った扇形を返す */
function drawRings(root, radii, labelRadius) {
  const bands = [
    ['S', radii.sb, radii.tripleIn, false],
    ['T', radii.tripleIn, radii.tripleOut, true],
    ['S', radii.tripleOut, radii.doubleIn, false],
    ['D', radii.doubleIn, radii.doubleOut, true],
  ];
  const sectors = [];
  BOARD_ORDER.forEach((number, index) => {
    bands.forEach(([kind, inner, outer, ring], band) => {
      const color = ring ? (index % 2 ? 'green' : 'red') : (index % 2 ? 'light' : 'dark');
      const node = svg('path', { d: sectorPath(inner, outer, index), class: `sector ${color}` });
      root.append(node);
      sectors.push({ node, seg: `${kind}${number}`, band, index });
    });
    const at = polar(labelRadius, index * 18);
    root.append(svg('text', { x: at.x, y: at.y, class: 'board-number', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'aria-hidden': 'true' }, String(number)));
  });
  return sectors;
}

function marker(x, y, text, radius) {
  const g = svg('g', { class: 'marker', 'aria-hidden': 'true' });
  g.append(
    svg('circle', { cx: x, cy: y, r: radius }),
    svg('text', { x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, text),
  );
  return g;
}

// 模式図上の、セグメントの中心
function center(seg) {
  if (seg === 'DB') return { x: 0, y: 0 };
  if (seg === 'SB') return polar((R.db + R.sb) / 2, 0);
  const at = BOARD_ORDER.indexOf(Number(seg.slice(1))) * 18;
  const r = seg[0] === 'T' ? (R.tripleIn + R.tripleOut) / 2
    : seg[0] === 'D' ? (R.doubleIn + R.doubleOut) / 2
    : (R.tripleOut + R.doubleIn) / 2;
  return polar(r, at);
}

/**
 * 入力用の盤面。キーボードでは Tab で盤面に入り、矢印キーで移動して Enter で入力する。
 */
export function createBoard(container, rules, onPick) {
  const root = svg('svg', { viewBox: '-204 -204 408 408', role: 'group', 'aria-label': 'ダーツ盤。矢印キーで選び、Enterで入力' });
  const sectors = drawRings(root, R, R.label);
  const single = isSingleBull(rules);

  const bulls = single ? [['DB', R.sb, 'red']] : [['SB', R.sb, 'green'], ['DB', R.db, 'red']];
  for (const [seg, r, color] of bulls) {
    const node = svg('circle', { r, class: `sector ${color}` });
    root.append(node);
    sectors.push({ node, seg, band: seg === 'DB' && !single ? -2 : -1, index: 0 });
  }
  if (single) root.append(svg('text', { class: 'bull-text', 'text-anchor': 'middle', 'dominant-baseline': 'central', 'aria-hidden': 'true' }, 'BULL'));

  const overlay = svg('g');
  root.append(overlay);

  // 内側シングルは外側シングルと同じ的なので、フォーカス対象からは外す
  const focusable = sectors.filter((s) => s.band !== 0);
  for (const sector of sectors) {
    const { node, seg } = sector;
    node.addEventListener('click', () => pick(sector));
    if (sector.band === 0) {
      node.setAttribute('aria-hidden', 'true');
      continue;
    }
    node.setAttribute('role', 'button');
    node.setAttribute('aria-label', longName(seg, rules));
    node.setAttribute('tabindex', '-1');
    node.addEventListener('keydown', (event) => onKey(event, sector));
  }
  let current = focusable.find((s) => s.seg === 'T20');
  current.node.setAttribute('tabindex', '0');

  function moveTo(next) {
    if (!next) return;
    current.node.setAttribute('tabindex', '-1');
    current = next;
    current.node.setAttribute('tabindex', '0');
    current.node.focus();
  }

  function onKey(event, sector) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(sector);
      return;
    }
    const turn = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
    if (!turn && !step) return;
    event.preventDefault();
    const rings = single ? [-1, 1, 2, 3] : [-2, -1, 1, 2, 3];
    if (turn) {
      if (sector.band < 0) return;
      const index = (sector.index + turn + 20) % 20;
      moveTo(focusable.find((s) => s.band === sector.band && s.index === index));
    } else {
      const band = rings[rings.indexOf(sector.band) + step];
      if (band === undefined) return;
      const index = sector.band < 0 ? 0 : sector.index;
      moveTo(focusable.find((s) => s.band === band && (band < 0 || s.index === index)));
    }
  }

  function pick(sector) {
    if (onPick(sector.seg)) {
      sector.node.classList.add('is-flash');
      setTimeout(() => sector.node.classList.remove('is-flash'), 180);
    }
  }

  container.replaceChildren(root);

  return {
    show(route, hintSeg) {
      overlay.replaceChildren();
      if (hintSeg) {
        for (const { node, seg } of sectors) {
          if (seg !== hintSeg) continue;
          const ring = node.cloneNode(false);
          for (const name of ['role', 'tabindex', 'aria-label', 'aria-hidden']) ring.removeAttribute(name);
          ring.setAttribute('class', 'hint-ring');
          overlay.append(ring);
        }
      }
      // 同じ的を複数回狙うときは 1 つの目印にまとめる
      const numbers = new Map();
      route.forEach((seg, i) => numbers.set(seg, [...(numbers.get(seg) ?? []), i + 1]));
      for (const [seg, list] of numbers) {
        const { x, y } = center(seg);
        overlay.append(marker(x, y, list.join('·'), 10 + list.length * 4));
      }
    },
  };
}

/** 実寸比の盤面に、狙点と半径 sigma の円を描く */
export function createSpreadBoard(route, rules, sigma, label) {
  const root = svg('svg', { viewBox: '-206 -206 412 412', class: 'mini-board', role: 'img', 'aria-label': label });
  drawRings(root, DIM, 195);
  root.append(
    svg('circle', { r: DIM.sb, class: 'sector green' }),
    svg('circle', { r: DIM.db, class: 'sector red' }),
  );
  const points = new Map();
  route.forEach((seg, i) => {
    const { x, y } = aimPoint(seg, rules);
    const key = `${x.toFixed(1)},${y.toFixed(1)}`;
    if (!points.has(key)) points.set(key, { x, y, numbers: [] });
    points.get(key).numbers.push(i + 1);
  });
  for (const { x, y } of points.values()) {
    root.append(
      svg('circle', { cx: x, cy: y, r: sigma, class: 'spread-edge' }),
      svg('circle', { cx: x, cy: y, r: sigma, class: 'spread' }),
      svg('circle', { cx: x, cy: y, r: 2.5, class: 'aim-dot' }),
    );
  }
  // 番号は円を隠さないよう、円の縁より盤の中心寄りへずらす。ブルは真下に置く
  for (const { x, y, numbers } of points.values()) {
    const size = 6 + numbers.length * 3;
    const distance = Math.hypot(x, y);
    const shift = sigma + size + 1;
    const [mx, my] = distance < 1 ? [0, shift] : [x - (x / distance) * shift, y - (y / distance) * shift];
    root.append(marker(mx, my, numbers.join('·'), size));
  }
  return root;
}
