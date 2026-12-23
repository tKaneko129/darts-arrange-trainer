import { test, assert, equal } from './harness.js';
import { scoreOf, canFinishWith, applyDart, isSetupScore, listTargets, validateRoute } from '../js/engine/index.js';

const OUTS = ['open', 'master', 'double'];
const BULLS = ['fat', 'separate'];

test('targets and scores', () => {
  equal(listTargets().length, 62);
  equal(scoreOf('T19', { bull: 'fat' }), 57);
  equal(scoreOf('SB', { bull: 'fat' }), 50);
  equal(scoreOf('SB', { bull: 'separate' }), 25);
  equal(scoreOf('DB', { bull: 'separate' }), 50);
  equal(scoreOf('MISS', { bull: 'fat' }), 0);
});

test('finishing segments for all rules', () => {
  const expected = {
    open: { S1: true, D1: true, T1: true, SB: true, DB: true },
    master: { S1: false, D1: true, T1: true, SB: true, DB: true },
    double: { S1: false, D1: true, T1: false, SB: false, DB: true },
  };
  for (const out of OUTS) {
    for (const bull of BULLS) {
      for (const [seg, value] of Object.entries(expected[out])) {
        equal(canFinishWith(seg, { out, bull }), value, `${out} ${bull} ${seg}`);
      }
    }
  }
});

test('applyDart busts for all rules', () => {
  for (const out of OUTS) {
    for (const bull of BULLS) {
      const rules = { out, bull };
      equal(applyDart(10, 'S11', rules), { status: 'bust', remaining: 10 });
      equal(applyDart(3, 'S2', rules), out === 'open'
        ? { status: 'continue', remaining: 1 } : { status: 'bust', remaining: 3 });
      equal(applyDart(20, 'S20', rules), out === 'open'
        ? { status: 'finish', remaining: 0 } : { status: 'bust', remaining: 20 });
      equal(applyDart(60, 'T20', rules), out === 'double'
        ? { status: 'bust', remaining: 60 } : { status: 'finish', remaining: 0 });
      equal(applyDart(40, 'D20', rules), { status: 'finish', remaining: 0 });
      equal(applyDart(40, 'MISS', rules), { status: 'continue', remaining: 40 });
    }
  }
  equal(applyDart(50, 'SB', { out: 'double', bull: 'fat' }), { status: 'bust', remaining: 50 });
  equal(applyDart(25, 'SB', { out: 'master', bull: 'separate' }), { status: 'finish', remaining: 0 });
});

test('scores above 180 need every dart but no finish', () => {
  const double = { out: 'double', bull: 'separate' };
  equal([180, 181, 360, 361].map((score) => isSetupScore(score)), [false, true, true, false]);
  equal(validateRoute(301, ['T20', 'S1', 'S1'], double), { ok: true, reason: null, remainings: [241, 240, 239] });
  equal(validateRoute(301, ['T20', 'S1'], double).reason, 'incomplete');
  // 181 で 180 点を取ると残り 1。オープン以外はバースト
  equal(validateRoute(181, ['T20', 'T20', 'T20'], double).reason, 'bust');
  assert(validateRoute(181, ['T20', 'T20', 'T20'], { out: 'open', bull: 'fat' }).ok);
});

test('validateRoute reasons', () => {
  const rules = { out: 'double', bull: 'fat' };
  equal(validateRoute(100, ['T20', 'D20'], rules), { ok: true, reason: null, remainings: [40, 0] });
  equal(validateRoute(100, ['T20'], rules).reason, 'incomplete');
  equal(validateRoute(40, ['T20'], rules).reason, 'bust');
  equal(validateRoute(100, ['T20', 'D20'], rules, 1).reason, 'too_many');
  equal(validateRoute(40, ['D20', 'S1'], rules).reason, 'too_many');
});
