'use strict';
// Talk to the Nadia+ WebView from a PC over Chrome DevTools: find the app, forward
// its DevTools socket, evaluate JS in the page. Shared by the PC tools.
const { execFileSync } = require('child_process');

const PACKAGE = 'nlt.media.treasure.plus';
const PORT = 9333;

const adb = (args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();

// The app's process id, or null when it is not running.
function appPid() {
  try { return adb(['shell', 'pidof', PACKAGE]) || null; } catch (e) { return null; }
}

// Forward the app's DevTools socket to localhost:port; returns the port.
function forward(port = PORT) {
  const pid = appPid();
  if (!pid) throw new Error(`${PACKAGE} is not running on the phone`);
  adb(['forward', `tcp:${port}`, `localabstract:webview_devtools_remote_${pid}`]);
  return port;
}

// Evaluate `expression` in the game page; resolves to its value (promises awaited).
async function evaluate(port, expression, timeoutMs = 60000) {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find((p) => p.type === 'page');
  if (!page) throw new Error('no page in the WebView');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
  try {
    return await new Promise((ok, fail) => {
      const timer = setTimeout(() => fail(new Error('DevTools evaluate timed out')), timeoutMs);
      ws.onmessage = (m) => {
        const d = JSON.parse(m.data);
        if (d.id !== 1) return;
        clearTimeout(timer);
        const r = d.result || {};
        if (r.exceptionDetails) return fail(new Error(`page threw: ${JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails)}`));
        ok(r.result && 'value' in r.result ? r.result.value : r);
      };
      ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  } finally {
    ws.close();
  }
}

module.exports = { PACKAGE, PORT, adb, appPid, forward, evaluate };
