import { test, equal } from './harness.js';
import { BOARD_ORDER, DIM, aimPoint, segmentAt, listTargets } from '../js/engine/index.js';

test('board order', () => {
  equal(BOARD_ORDER, [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]);
});

test('segmentAt of every aim point is the target', () => {
  for (const bull of ['fat', 'separate']) {
    for (const seg of listTargets()) {
      const p = aimPoint(seg, { out: 'open', bull });
      const expected = seg === 'SB' && bull === 'fat' ? 'DB' : seg;
      equal(segmentAt(p.x, p.y), expected, `${seg} ${bull}`);
    }
  }
});

test('segmentAt directions and boundaries', () => {
  equal(segmentAt(0, -130), 'S20');
  equal(segmentAt(0, 130), 'S3');
  equal(segmentAt(130, 0), 'S6');
  equal(segmentAt(-130, 0), 'S11');
  equal(segmentAt(0, -(DIM.doubleOut + 0.1)), 'MISS');
  equal(segmentAt(0, -DIM.db), 'DB');
  equal(segmentAt(0, -DIM.sb), 'SB');
});
