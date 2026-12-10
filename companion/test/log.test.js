'use strict';
// Offline tests for the debug log:  node companion/test/log.test.js
const assert = require('assert');
console.log = console.warn = console.error = () => {};
const log = require('../plugin/src/runtime/log');

const tests = {
  'identical entries in a row fold into one with a count'() {
    log.clear();
    const L = log.scope('t');
    for (let i = 0; i < 500; i++) L.debug('event started', { ev: 3 });
    L.debug('event started', { ev: 4 });
    assert.strictEqual(log.entries().length, 2);
    assert.strictEqual(log.entries()[0].repeat, 500);
    assert.strictEqual(log.counts().debug, 501);
  },
  'guard logs an exception and returns the fallback'() {
    log.clear();
    const r = log.guard('t', 'thing', () => { throw new Error('boom'); }, 'fallback');
    assert.strictEqual(r, 'fallback');
    const e = log.entries()[0];
    assert.strictEqual(e.level, 'error');
    assert.strictEqual(e.data.message, 'boom');
    assert.ok(e.ctx, 'errors carry the game state');
  },
  'traceCalls logs calls and results, and rethrows'() {
    log.clear();
    const mod = { add: (a, b) => a + b, bad: () => { throw new Error('nope'); } };
    log.traceCalls('m', mod, ['add', 'bad']);
    assert.strictEqual(mod.add(2, 3), 5);
    assert.throws(() => mod.bad(), /nope/);
    const [call, fail] = log.entries();
    assert.deepStrictEqual([call.msg, call.data.result], ['add', 5]);
    assert.strictEqual(fail.level, 'error');
  },
  'values that cannot be serialised do not break logging'() {
    log.clear();
    const cyclic = { a: 1 }; cyclic.self = cyclic;
    log.scope('t').info('odd data', { cyclic, fn() {}, big: 'x'.repeat(5000), list: new Array(100).fill(1) });
    assert.ok(log.exportText().includes('odd data'));
  },
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); process.stdout.write(`ok    ${name}\n`); } catch (e) { failed++; process.stdout.write(`FAIL  ${name}\n      ${e.message}\n`); }
}
process.stdout.write(`${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed\n`);
process.exit(failed ? 1 : 0);
