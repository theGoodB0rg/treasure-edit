// Evaluate a JS expression (or @file) in the Nadia+ WebView via the DevTools protocol.
// usage: node cdp.js <port> <expression>   (awaits promises, prints JSON result)
const [port, a] = process.argv.slice(2); const expr = a.startsWith('@') ? require('fs').readFileSync(a.slice(1), 'utf8') : a;
(async () => {
  const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = list.find(p => p.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id === 1) { console.log(process.env.RAW ? JSON.stringify(d) : (d.result && d.result.result && "value" in d.result.result ? d.result.result.value : JSON.stringify(d, null, 1))); ws.close(); process.exit(0); } };
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
  setTimeout(() => { console.log('timeout'); process.exit(1); }, 60000);
})();
