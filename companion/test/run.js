'use strict';
// The tiny runner every offline test file uses:  run({ 'name'() { ... }, ... })
// Silences the companion's console logging; exits non-zero when anything fails.
function run(tests) {
  const out = process.stdout;
  console.log = console.warn = console.error = () => {};
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    try { fn(); out.write(`ok    ${name}\n`); } catch (e) { failed++; out.write(`FAIL  ${name}\n      ${e.message}\n`); }
  }
  const total = Object.keys(tests).length;
  out.write(`${total - failed}/${total} passed\n`);
  process.exitCode = failed ? 1 : 0;
}

module.exports = { run };
