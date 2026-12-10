'use strict';
// Pull the Nadia+ debug log from the phone to work/logs/.
//   node companion/tools/pull-log.js            the app's own log (this and the previous session)
//   node companion/tools/pull-log.js --logcat   also the shell's logcat lines ([NP] entries, page errors)
// If the app is not running (crashed, closed), the logcat dump is all there is, so it
// is taken automatically; the in-app log is still on the phone for next start.
const fs = require('fs');
const path = require('path');
const dt = require('./devtools');

const OUT = path.resolve(__dirname, '..', '..', 'work', 'logs');
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const wantLogcat = process.argv.includes('--logcat');
  const written = [];
  if (dt.appPid()) {
    const text = await dt.evaluate(dt.forward(), 'window.NadiaPlus && NadiaPlus.log ? NadiaPlus.log.exportText("pulled over DevTools") : "Nadia+ is running but its log is not loaded (start-up failed?)"');
    const file = path.join(OUT, `nadia-plus-log-${stamp}.txt`);
    fs.writeFileSync(file, text);
    written.push(file);
  } else {
    console.log(`${dt.PACKAGE} is not running: taking the logcat dump instead.`);
  }
  if (wantLogcat || !written.length) {
    const file = path.join(OUT, `nadia-plus-logcat-${stamp}.txt`);
    fs.writeFileSync(file, dt.adb(['logcat', '-d', '-v', 'time', '-s', 'NadiaConsole:*', 'NadiaPlus:*', 'AndroidRuntime:E', 'chromium:*']));
    written.push(file);
  }
  for (const f of written) console.log(f);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
