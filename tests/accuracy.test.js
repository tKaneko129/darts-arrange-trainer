import { test, assert, equal, close, seeded } from './harness.js';
import { BOARD_ORDER, FLIGHTS, aimPoint, aimRates, segmentAt, buildHitTable, createEvaluator } from '../js/engine/index.js';

const rules = { out: 'double', bull: 'separate' };

test('rows sum to 1 and are non-negative', () => {
  for (const sigma of [2, 13, 24, 38, 200]) {
    const { rows } = buildHitTable(rules, { sigma });
    assert(Object.keys(rows).length === 62);
    for (const [target, row] of Object.entries(rows)) {
      let sum = 0;
      for (const p of Object.values(row)) {
        assert(p >= 0, target);
        sum += p;
      }
      close(sum, 1, 1e-9, `${target} sigma ${sigma}`);
    }
  }
});

test('flights are ordered weakest first with the documented sigma', () => {
  equal(Object.keys(FLIGHTS), ['C', 'CC', 'B', 'BB', 'A', 'AA', 'SA']);
  const documented = [37.0, 24.9, 20.2, 17.3, 14.9, 12.5, 10.2];
  const rings = [29.9, 22.4, 18.3, 15.2, 12.5, 10.1, 7.4];
  Object.entries(FLIGHTS).forEach(([id, flight], i, all) => {
    equal(flight.label, id);
    close(flight.sigma, documented[i], 0.1, id);
    close(flight.ringSigma, rings[i], 0.1, id);
    if (i > 0) assert(flight.sigma < all[i - 1][1].sigma && flight.ringSigma < all[i - 1][1].ringSigma, id);
  });
});

test('aiming at DB hits the bull at the flight bull rate', () => {
  for (const [id, flight] of Object.entries(FLIGHTS)) {
    const { DB } = buildHitTable(rules, flight).rows;
    close(DB.SB + DB.DB, flight.bullRate, 0.002, id);
  }
});

test('aimRates agrees with the hit table and the documented values', () => {
  const documented = {
    C: [8.8, 4.4, 6.6], CC: [18.4, 7.5, 10.8], B: [26.7, 10.8, 14.6], BB: [34.6, 14.9, 19.1],
    A: [43.6, 20.2, 24.2], AA: [55.5, 27.6, 30.6], SA: [70.5, 39.8, 40.9],
  };
  for (const [id, flight] of Object.entries(FLIGHTS)) {
    const { rows } = buildHitTable(rules, flight);
    const rates = aimRates(flight);
    close(rates.bull, rows.DB.SB + rows.DB.DB, 1e-12, id);
    close(rates.triple, rows.T7.T7, 1e-12, id);
    close(rates.double, rows.D3.D3, 1e-12, id);
    close(rates.triple, flight.tripleRate, 3e-4, id);
    assert(rates.double > rates.triple, id);
    [rates.bull, rates.triple, rates.double].forEach((rate, i) => close(rate * 100, documented[id][i], 0.0501, id));
  }
});

test('rows are rotation symmetric', () => {
  const { rows } = buildHitTable(rules, FLIGHTS.BB);
  BOARD_ORDER.forEach((n, i) => {
    for (const ring of ['S', 'D', 'T']) {
      for (const other of ['S', 'D', 'T']) {
        for (let j = 0; j < 20; j++) {
          close(rows[`${ring}${n}`][`${other}${BOARD_ORDER[(j + i) % 20]}`],
            rows[`${ring}20`][`${other}${BOARD_ORDER[j]}`], 1e-12);
        }
      }
      close(rows[`${ring}${n}`].DB, rows[`${ring}20`].DB, 1e-12);
    }
  });
  close(rows.T20.T1, rows.T20.T5, 1e-9);
});

test('bulls use sigma and the other targets use ringSigma', () => {
  const mixed = buildHitTable(rules, { sigma: 17, ringSigma: 12 }).rows;
  const wide = buildHitTable(rules, { sigma: 17 }).rows;
  const tight = buildHitTable(rules, { sigma: 12 }).rows;
  for (const seg of ['SB', 'DB']) equal(mixed[seg], wide[seg]);
  for (const seg of ['S7', 'D7', 'T7']) equal(mixed[seg], tight[seg]);
});

test('hit rate rises as sigma falls', () => {
  const tables = [38, 24, 13, 6].map((sigma) => buildHitTable(rules, { sigma }));
  for (const seg of ['S20', 'T20', 'D20', 'DB', 'SB']) {
    for (let i = 1; i < tables.length; i++) {
      assert(tables[i].rows[seg][seg] > tables[i - 1].rows[seg][seg], seg);
    }
  }
});

// 独立した検証: 着弾点を乱数で生成して segmentAt に通す
function sampler(seed, sigma) {
  const rng = seeded(seed);
  return (seg) => {
    const aim = aimPoint(seg, rules);
    const radius = sigma * Math.sqrt(-2 * Math.log(1 - rng()));
    const angle = 2 * Math.PI * rng();
    return segmentAt(aim.x + radius * Math.cos(angle), aim.y + radius * Math.sin(angle));
  };
}

test('Monte Carlo agrees with hit table rows', () => {
  const n = 300000;
  for (const [target, sigma] of [['T20', 24], ['DB', 13]]) {
    const row = buildHitTable(rules, { sigma }).rows[target];
    const throwAt = sampler(1234, sigma);
    const counts = {};
    for (let i = 0; i < n; i++) {
      const seg = throwAt(target);
      counts[seg] = (counts[seg] || 0) + 1;
    }
    for (const [seg, p] of Object.entries(row)) {
      close((counts[seg] || 0) / n, p, 5 * Math.sqrt(p * (1 - p) / n) + 0.001, `${target}->${seg}`);
    }
  }
});

test('Monte Carlo agrees with straightProb', () => {
  const sigma = FLIGHTS.SA.sigma;
  const evaluator = createEvaluator(rules, buildHitTable(rules, { sigma }));
  const route = ['T20', 'D20'];
  const expected = evaluator.evaluate(100, route).straightProb;
  const throwAt = sampler(99, sigma);
  const n = 300000;
  let hits = 0;
  for (let i = 0; i < n; i++) {
    if (throwAt(route[0]) === route[0] && throwAt(route[1]) === route[1]) hits++;
  }
  close(hits / n, expected, 5 * Math.sqrt(expected * (1 - expected) / n) + 0.001);
});
