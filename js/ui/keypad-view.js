// S/D/T と 1〜20、ブルのキーパッド。
import { el, isSingleBull, longName } from './state.js';

export function createKeypad(container, rules, onPick) {
  let multiplier = 'S';
  let hintSeg = null;

  const numbers = Array.from({ length: 20 }, (_, i) => {
    const number = i + 1;
    return el('button', { type: 'button', class: 'btn', onclick: () => onPick(`${multiplier}${number}`) }, String(number));
  });

  function refresh() {
    numbers.forEach((button, i) => {
      const seg = `${multiplier}${i + 1}`;
      button.setAttribute('aria-label', longName(seg, rules));
      button.classList.toggle('is-hint', seg === hintSeg);
    });
    for (const button of bulls) button.classList.toggle('is-hint', button.dataset.seg === hintSeg);
  }

  const choice = (value, label) => {
    const input = el('input', { type: 'radio', name: 'multiplier', value });
    input.checked = value === multiplier;
    input.addEventListener('change', () => { multiplier = value; refresh(); });
    return el('label', {}, input, el('span', {}, el('span', { 'aria-hidden': 'true' }, value), el('span', { class: 'visually-hidden' }, label)));
  };

  const bulls = (isSingleBull(rules) ? [['DB', 'BULL']] : [['SB', 'SB'], ['DB', 'DB']]).map(([seg, text]) =>
    el('button', { type: 'button', class: 'btn', 'data-seg': seg, 'aria-label': longName(seg, rules), onclick: () => onPick(seg) }, text));

  container.replaceChildren(
    el('div', { class: 'keypad-top' },
      el('fieldset', {},
        el('legend', { class: 'visually-hidden' }, '倍率'),
        el('div', { class: 'seg' }, choice('S', 'シングル'), choice('D', 'ダブル'), choice('T', 'トリプル'))),
      ...bulls),
    el('div', { class: 'keypad-grid' }, ...numbers),
  );
  refresh();

  return {
    showHint(seg) {
      hintSeg = seg;
      refresh();
    },
  };
}
