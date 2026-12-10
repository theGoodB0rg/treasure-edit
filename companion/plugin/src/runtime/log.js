'use strict';
// Debug log: everything the companion decides and everything that goes wrong, with
// the game state at that moment, so a problem on the phone can be read afterwards.
//
//   in memory   the last RING entries of this session
//   on disk     the last KEEP entries, in localStorage, saved every few seconds and
//               at once on an error; the previous session's log is kept beside it,
//               so a crash or freeze can still be read after a restart
//   in logcat   every entry is also written to the console with an "[NP]" prefix;
//               the Android shell forwards it:  adb logcat -s NadiaConsole
//
// Read it from the phone: Tools -> Debug log -> Save, or from a PC:
//   node companion/tools/pull-log.js
/* global SceneManager, Graphics, $gameMap, $gamePlayer, $gameMessage */

const KEY = 'NadiaPlus Log';
const PREV_KEY = 'NadiaPlus Log (previous session)';
const RING = 4000;
const KEEP = 1500;
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
const entries = [];
let counts = { debug: 0, info: 0, warn: 0, error: 0 };
let dirty = false, flushTimer = null;
let contextProvider = null;            // extra state (the autopilot's) for every snapshot
let mirror = 'debug';                  // lowest level copied to the console / logcat
const listeners = new Set();

// localStorage, or null where there is none (or touching it throws).
function storage() {
  try { return typeof localStorage !== 'undefined' && localStorage ? localStorage : null; } catch (e) { return null; }
}

const frame = () => (typeof Graphics !== 'undefined' && Graphics.frameCount) || 0;

// Compact, JSON-safe copy of anything: errors keep message and stack, cycles and
// engine objects are cut short so a log entry never throws or grows huge.
function safe(v, depth = 0) {
  if (v === null || v === undefined) return v;
  if (v instanceof Error) return { error: v.name, message: v.message, stack: String(v.stack || '').split('\n').slice(0, 12).join('\n') };
  const t = typeof v;
  if (t === 'string') return v.length > 600 ? v.slice(0, 600) + '…' : v;
  if (t === 'number' || t === 'boolean') return v;
  if (t === 'function') return `[fn ${v.name || 'anonymous'}]`;
  if (depth > 3) return '[…]';
  if (Array.isArray(v)) return v.slice(0, 40).map((x) => safe(x, depth + 1)).concat(v.length > 40 ? [`…${v.length - 40} more`] : []);
  if (v instanceof Map) return safe([...v.entries()], depth);
  if (v instanceof Set) return safe([...v], depth);
  const out = {};
  let n = 0;
  for (const k of Object.keys(v)) {
    if (n++ > 30) { out['…'] = 'more keys'; break; }
    try { out[k] = safe(v[k], depth + 1); } catch (e) { out[k] = '[unreadable]'; }
  }
  return out;
}

// Where the game is right now. Every warning and error carries this.
function context() {
  const c = {};
  try {
    const sc = SceneManager._scene;
    c.scene = sc ? sc.constructor.name : null;
    if (window.$gameMap && $gameMap.mapId) {
      c.map = $gameMap.mapId();
      const p = $gamePlayer;
      c.player = { x: p.x, y: p.y, dir: p.direction(), through: !!p._through, moving: p.isMoving(),
        routeForced: !!p._moveRouteForcing, transferring: p.isTransferring() };
      const it = $gameMap._interpreter;
      if (it && it.isRunning()) {
        let deepest = it;
        while (deepest._childInterpreter && deepest._childInterpreter.isRunning()) deepest = deepest._childInterpreter;
        const cmd = deepest._list && deepest._list[deepest._index];
        c.interpreter = { ev: it._eventId, childEv: deepest._eventId, index: deepest._index, code: cmd && cmd.code, wait: deepest._waitMode || null };
      }
      c.message = $gameMessage.isBusy();
    }
    if (contextProvider) c.companion = contextProvider();
  } catch (e) {
    c.contextError = e.message;
  }
  return c;
}

// Identical entries in a row (an event the engine re-starts every frame, say) are
// folded into the first one with a repeat count, so they can't flush out the rest.
function repeatOf(level, cat, msg, data) {
  const last = entries[entries.length - 1];
  if (!last || last.level !== level || last.cat !== cat || last.msg !== msg) return null;
  const json = data === undefined ? undefined : JSON.stringify(safe(data));
  return json === (last.data === undefined ? undefined : JSON.stringify(last.data)) ? last : null;
}

function write(level, cat, msg, data) {
  const same = repeatOf(level, cat, msg, data);
  if (same) {
    same.repeat = (same.repeat || 1) + 1;
    same.lastAt = new Date().toISOString();
    counts[level]++;
    dirty = true;
    scheduleFlush();
    return same;
  }
  const e = { t: Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - t0), at: new Date().toISOString(), f: frame(), level, cat, msg };
  if (data !== undefined) e.data = safe(data);
  if (LEVELS[level] >= LEVELS.warn) e.ctx = safe(context());
  entries.push(e);
  if (entries.length > RING) entries.splice(0, entries.length - RING);
  counts[level]++;
  dirty = true;
  if (LEVELS[level] >= LEVELS[mirror]) {
    const line = `[NP] ${level.toUpperCase()} ${cat}: ${msg}${e.data !== undefined ? ' ' + JSON.stringify(e.data) : ''}${e.ctx ? ' ctx=' + JSON.stringify(e.ctx) : ''}`;
    try { (level === 'error' ? console.error : level === 'warn' ? console.warn : console.log)(line); } catch (x) { /* console gone */ }
  }
  if (level === 'error') flush(); else scheduleFlush();
  for (const fn of listeners) { try { fn(e); } catch (x) { /* a broken listener must not break logging */ } }
  return e;
}

function scheduleFlush() {
  if (flushTimer || typeof setTimeout === 'undefined') return;
  flushTimer = setTimeout(() => { flushTimer = null; flush(); }, 3000);
}

function flush() {
  const store = storage();
  if (!dirty || !store) return;
  dirty = false;
  try {
    store.setItem(KEY, JSON.stringify(entries.slice(-KEEP)));
  } catch (e) {
    // Storage full: keep fewer rather than none.
    try { store.setItem(KEY, JSON.stringify(entries.slice(-200))); } catch (x) { /* give up quietly */ }
  }
}

// A named logger for one part of the companion: log.scope('walk').warn('bumped', {...})
function scope(cat) {
  return {
    debug: (msg, data) => write('debug', cat, msg, data),
    info: (msg, data) => write('info', cat, msg, data),
    warn: (msg, data) => write('warn', cat, msg, data),
    error: (msg, data) => write('error', cat, msg, data),
  };
}

// Run fn; on an exception log it (with state) and return `fallback` instead of throwing.
function guard(cat, what, fn, fallback) {
  try { return fn(); } catch (e) { write('error', cat, `${what} failed`, e); return fallback; }
}

// Log every call to the named functions of a module (arguments, result, time,
// exceptions), keeping their behaviour. Async functions are followed to the end.
//   traceCalls('saves', savesModule, ['saveTo', 'loadFrom'])
function traceCalls(cat, target, names, level = 'info') {
  const L = scope(cat);
  for (const name of names) {
    const fn = target[name];
    if (typeof fn !== 'function') { L.warn(`traceCalls: ${name} is not a function`); continue; }
    target[name] = function (...args) {
      const started = performance.now();
      const done = (result) => { L[level](`${name}`, { args, result, ms: Math.round(performance.now() - started) }); return result; };
      const failed = (e) => { L.error(`${name} threw`, { args, error: e }); throw e; };
      let r;
      try { r = fn.apply(this, args); } catch (e) { failed(e); }
      return r && typeof r.then === 'function' ? r.then(done, failed) : done(r);
    };
  }
  return target;
}

let installed = false;
// Keep the last session's log, start a new one, and catch everything uncaught.
function install() {
  if (installed) return;
  installed = true;
  const store = storage();
  try {
    const prev = store && store.getItem(KEY);
    if (prev) store.setItem(PREV_KEY, prev);
    if (store) store.removeItem(KEY);
  } catch (e) { /* storage refused */ }

  window.addEventListener('error', (ev) => {
    write('error', 'uncaught', ev.message || 'script error', { source: ev.filename, line: ev.lineno, col: ev.colno, error: ev.error });
  });
  window.addEventListener('unhandledrejection', (ev) => write('error', 'uncaught', 'unhandled promise rejection', ev.reason));
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { write('info', 'app', document.hidden ? 'went to background' : 'back in front'); flush(); });
}

// The engine catches its own errors (SceneManager.catchException) and shows its
// error screen; record them too, with state, before that happens.
function installEngine() {
  if (typeof SceneManager === 'undefined') return;
  for (const name of ['catchException', 'onError']) {
    const original = SceneManager[name];
    if (typeof original !== 'function') continue;
    SceneManager[name] = function (e) {
      write('error', 'engine', `SceneManager.${name}`, e && e.error ? e.error : e);
      flush();
      return original.apply(this, arguments);
    };
  }
}

function previous() {
  try { const store = storage(); return JSON.parse((store && store.getItem(PREV_KEY)) || '[]'); } catch (e) { return []; }
}

function format(list) {
  return list.map((e) => {
    let s = `${e.at} +${(e.t / 1000).toFixed(2)}s f${e.f} ${e.level.toUpperCase().padEnd(5)} ${e.cat}: ${e.msg}`;
    if (e.repeat) s += `  (×${e.repeat}, last ${e.lastAt})`;
    if (e.data !== undefined) s += `\n    data ${JSON.stringify(e.data)}`;
    if (e.ctx) s += `\n    ctx  ${JSON.stringify(e.ctx)}`;
    return s;
  }).join('\n');
}

// The whole log as text, current session first, with a header describing the device.
function exportText(header = '') {
  const prev = previous();
  return [
    `Nadia+ debug log, exported ${new Date().toISOString()}`,
    header,
    typeof navigator !== 'undefined' ? `user agent: ${navigator.userAgent}` : '',
    `this session: ${entries.length} entries (${Object.entries(counts).map(([k, v]) => `${v} ${k}`).join(', ')})`,
    `state now: ${JSON.stringify(safe(context()))}`,
    '',
    '=== this session ===',
    format(entries),
    '',
    `=== previous session (${prev.length} entries) ===`,
    format(prev),
  ].filter((l) => l !== null).join('\n');
}

function clear() {
  entries.length = 0;
  counts = { debug: 0, info: 0, warn: 0, error: 0 };
  dirty = true;
  flush();
  try { const store = storage(); if (store) store.removeItem(PREV_KEY); } catch (e) { /* storage refused */ }
}

module.exports = {
  install, installEngine, scope, guard, traceCalls, context, flush, exportText, clear, previous,
  entries: () => entries,
  counts: () => ({ ...counts }),
  recent: (minLevel = 'warn', n = 20) => entries.filter((e) => LEVELS[e.level] >= LEVELS[minLevel]).slice(-n),
  setContextProvider: (fn) => { contextProvider = fn; },
  setMirror: (level) => { if (LEVELS[level]) mirror = level; },
  onEntry: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
};
