'use strict';
// File access through the Android shell (window.CompanionHost), with browser
// fallbacks so the same build runs in desktop Chrome for development.

const host = typeof window !== 'undefined' ? window.CompanionHost : null;
const pending = {};

if (typeof window !== 'undefined') {
  window.__companionHostCallback = (r) => {
    const resolve = pending[r.op];
    delete pending[r.op];
    if (resolve) resolve(r);
  };
}

const wait = (op) => new Promise((resolve) => { pending[op] = resolve; });

async function saveFile(name, text, mime = 'application/json') {
  if (host) {
    const done = wait('save');
    host.saveFile(name, mime, text);
    return (await done).ok;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return true;
}

// Resolves to {name, content} or null when cancelled.
async function openFile(mime = '*/*') {
  if (host) {
    const done = wait('open');
    host.openFile(mime);
    const r = await done;
    return r.ok ? { name: r.name, content: r.content } : null;
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.onchange = async () => {
      const f = input.files[0];
      resolve(f ? { name: f.name, content: await f.text() } : null);
    };
    input.click();
  });
}

const vibrate = (ms) => { if (host) host.vibrate(ms); else if (navigator.vibrate) navigator.vibrate(ms); };

module.exports = { saveFile, openFile, vibrate, native: !!host };
