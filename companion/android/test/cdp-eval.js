// Evaluate a JS expression (or @file) in the Nadia+ WebView via the DevTools protocol.
// usage: node cdp-eval.js <port> <expression|@file>   (awaits promises, prints the result)
// Forward first: adb forward tcp:9333 localabstract:webview_devtools_remote_<pid>
// (or use companion/tools/devtools.js forward()).
const fs = require('fs');
const { evaluate } = require('../../tools/devtools');

const [port, a] = process.argv.slice(2);
const expr = a.startsWith('@') ? fs.readFileSync(a.slice(1), 'utf8') : a;
evaluate(port, expr)
  .then((v) => { console.log(process.env.RAW || typeof v !== 'string' ? JSON.stringify(v, null, 1) : v); process.exit(0); })
  .catch((e) => { console.error(e.message); process.exit(1); });
