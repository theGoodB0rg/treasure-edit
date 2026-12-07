'use strict';
// A planner "world" backed by a decoded save file, for offline tests and CLI use.
const LZString = require('lz-string');
const C = require('../plugin/src/core/conditions');

function decodeSlot(bundle, key) {
  const json = LZString.decompressFromBase64(bundle.files[key]);
  if (!json) throw new Error(`cannot decode ${key}`);
  return JSON.parse(json);
}

const arr = (w) => (w && w['@a']) || w || [];

function saveWorld(save) {
  const sw = arr(save.switches._data), vars = arr(save.variables._data);
  const self = save.selfSwitches._data || {};
  const items = save.party._items || {};
  let gold = save.party._gold || 0;

  function test(c, ctx = {}) {
    if (c[0] === 'not') { const r = test(c[1], ctx); return r === null ? null : !r; }
    switch (c[0]) {
      case C.SWITCH: return !!sw[c[1]] === (c[2] === 0);
      case C.VARIABLE: {
        const a = vars[c[1]] || 0, b = c[2] === 0 ? c[3] : (vars[c[3]] || 0);
        return C.compare(a, c[4], b);
      }
      case C.SELF: {
        if (ctx.map === undefined) return null;
        return !!self[`${ctx.map},${ctx.ev},${c[1]}`] === (c[2] === 0);
      }
      case C.GOLD: return [gold >= c[1], gold <= c[1], gold < c[1]][c[2]];
      case C.ITEM: return (items[c[1]] || 0) > 0;
      case C.QTY: return c[1] === 0 ? C.compare(items[c[2]] || 0, c[3], c[4]) : null;
      case C.DATA: return c[1] === 2 ? C.compare(gold, c[2], c[3]) : null;
      case 4: return true;                                     // actor in party: single-hero game
      default: return null;
    }
  }
  const value = (c) => (c[0] === C.VARIABLE ? vars[c[1]] || 0 : undefined);
  const current = (c) => {
    const b = c[0] === 'not' ? c[1] : c;
    return b[0] === C.VARIABLE ? vars[b[1]] || 0 : b[0] === C.GOLD ? gold : b[0] === C.ITEM ? items[b[1]] || 0 : 0;
  };
  // Make a condition true in this (simulated) save.
  function apply(c, ctx = {}) {
    const a = C.satisfy(c, current(c));
    if (!a) return false;
    switch (a.kind) {
      case 'switch': sw[a.id] = a.value; break;
      case 'variable': vars[a.id] = a.value; break;
      case 'self': self[`${ctx.map},${ctx.ev},${a.id}`] = a.value; break;
      case 'item': items[a.id] = a.value; break;
      case 'gold': gold = a.value; break;
    }
    return true;
  }
  return { test, value, apply, map: save.map, player: save.player };
}

module.exports = { decodeSlot, saveWorld };
