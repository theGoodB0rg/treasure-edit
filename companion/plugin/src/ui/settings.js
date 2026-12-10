'use strict';
// Persistent companion preferences.
const KEY = 'NadiaPlus Settings';
const DEFAULTS = { allowShortcuts: true, travel: 'warp', fab: null, keepSolid: true, verboseLog: true, hintNudges: true };

let values = null;

function load() {
  if (!values) {
    try { values = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (e) { values = { ...DEFAULTS }; }
  }
  return values;
}

const get = (k) => load()[k];
function set(k, v) {
  load()[k] = v;
  localStorage.setItem(KEY, JSON.stringify(values));
}

module.exports = { get, set };
