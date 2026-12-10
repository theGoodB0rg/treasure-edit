'use strict';
// The planner's view of the running game: evaluates conditions with the game's own
// Conditional Branch implementation and makes conditions true when forced or set up.
/* global Game_Interpreter, $gameVariables, $gameSwitches, $gameSelfSwitches, $gameParty,
   $gameMap, $gamePlayer, $dataItems, $dataWeapons, $dataArmors */
const C = require('../core/conditions');
const L = require('./log').scope('world');

const failedTests = new Set();   // each broken condition is logged once, not every frame

const probe = new Game_Interpreter();

// Run one Conditional Branch through the engine (scripts included, as the game would).
function engineTest(params, ctx) {
  probe._list = [{ code: 111, indent: 0, parameters: params }, { code: 0, indent: 0, parameters: [] }];
  probe._index = 0;
  probe._indent = 0;
  probe._params = params;
  probe._branch = {};
  probe._mapId = ctx.map !== undefined ? ctx.map : $gameMap.mapId();
  probe._eventId = ctx.ev || 0;
  try {
    probe.command111();
    return !!probe._branch[0];
  } catch (e) {
    const key = JSON.stringify(params);
    if (!failedTests.has(key)) { failedTests.add(key); L.warn('a game condition could not be evaluated; treated as unknown', { params, ctx, error: e }); }
    return null;
  }
}

const dataFor = (kind) => [$dataItems, $dataWeapons, $dataArmors][kind];

function character(id) {
  return id === -1 ? $gamePlayer : $gameMap.event(id);
}

function current(cond, ctx = {}) {
  const c = cond[0] === 'not' ? cond[1] : cond;
  switch (c[0]) {
    case C.VARIABLE: return Number($gameVariables.value(c[1])) || 0;
    case C.GOLD: return $gameParty.gold();
    case C.ITEM: return $gameParty.numItems($dataItems[c[1]]);
    case C.QTY: return dataFor(c[1]) && dataFor(c[1])[c[2]] ? $gameParty.numItems(dataFor(c[1])[c[2]]) : 0;
    case C.DATA: return c[1] === 0 ? $gameMap.mapId() : c[1] === 2 ? $gameParty.gold() : 0;
    case C.POS: {
      const ch = character(c[1] === 0 ? ctx.ev : c[1]);
      return ch ? [ch.x, ch.y, ch.direction()][c[2]] : 0;
    }
  }
  return 0;
}

function test(cond, ctx = {}) {
  if (cond[0] === 'not') { const r = test(cond[1], ctx); return r === null ? null : !r; }
  switch (cond[0]) {
    case C.QTY: case C.DATA: return C.compare(current(cond, ctx), cond[cond.length - 2], cond[cond.length - 1]);
    case C.POS: {
      if (ctx.map !== undefined && ctx.map !== $gameMap.mapId()) return null;
      return C.compare(current(cond, ctx), cond[3], cond[4]);
    }
    case C.SELF: if (!ctx.ev) return null; break;
    case 4: return true;                                  // actor in party: the hero always is
  }
  return engineTest(cond, ctx);
}

// Make `cond` true right now. Returns false when it can't be set directly.
// (A map requirement is the executor's job: it travels there.)
function apply(cond, ctx = {}) {
  const a = C.satisfy(cond, current(cond, ctx));
  if (!a) { L.warn('cannot set this condition directly', { cond, ctx }); return false; }
  L.info(`set ${a.kind}`, { cond, ctx, change: a });
  switch (a.kind) {
    case 'switch': $gameSwitches.setValue(a.id, a.value); break;
    case 'variable': $gameVariables.setValue(a.id, a.value); break;
    case 'self':
      if (!ctx.ev) return false;
      $gameSelfSwitches.setValue([ctx.map, ctx.ev, a.id], a.value);
      break;
    case 'item': $gameParty.gainItem($dataItems[a.id], a.value - $gameParty.numItems($dataItems[a.id])); break;
    case 'gold': $gameParty.gainGold(a.value - $gameParty.gold()); break;
    case 'place': {
      const ch = character(a.id === 0 ? ctx.ev : a.id);
      if (!ch) return false;
      if (a.axis === 0) ch.locate(a.value, ch.y);
      else if (a.axis === 1) ch.locate(ch.x, a.value);
      else ch.setDirection(a.value);
      break;
    }
    case 'map': return a.value === $gameMap.mapId();
  }
  $gameMap.requestRefresh();
  return true;
}

const value = (cond) => (cond[0] === C.VARIABLE ? current(cond) : undefined);

module.exports = { test, apply, value, current, character };
