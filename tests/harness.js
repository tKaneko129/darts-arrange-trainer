// jsc と Node の両方で動く最小のテスト道具
const log = typeof globalThis.print === 'function' ? globalThis.print : (s) => console.log(s);
const cases = [];

export function test(name, fn) {
  cases.push({ name, fn });
}

export function assert(condition, message = 'assertion failed') {
  if (!condition) throw new Error(message);
}

export function equal(actual, expected, message = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message} expected ${e}, got ${a}`);
}

export function close(actual, expected, tolerance, message = '') {
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${message} expected ${expected} +-${tolerance}, got ${actual}`);
  }
}

export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function run() {
  const failures = [];
  const started = Date.now();
  for (const { name, fn } of cases) {
    try {
      fn();
    } catch (error) {
      failures.push(name);
      log(`FAIL ${name}: ${error.message}`);
    }
  }
  log(`${cases.length - failures.length}/${cases.length} passed (${Date.now() - started} ms)`);
  if (failures.length > 0) throw new Error(`${failures.length} test(s) failed`);
}
