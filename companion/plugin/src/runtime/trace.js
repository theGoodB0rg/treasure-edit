'use strict';
// Read-only tracing of what the game does, for the debug log. Nothing here changes
// behaviour: every wrapper calls the original and returns its result.
// To trace something new, add one entry to TRACES.
/* global Game_Interpreter, Game_Player, Game_Event, Scene_Map, DataManager, $gameMap, $gamePlayer */
const { wrap } = require('./patch');
const log = require('./log').scope('engine');

const runningEvent = () => ($gameMap._interpreter.isRunning() ? $gameMap._interpreter._eventId : null);

// [owner, method, level, describe(self, args) -> [message, data] | null (skip)]
const TRACES = () => [
  [Game_Player.prototype, 'reserveTransfer', 'info', (p, [to, x, y, d]) =>
    ['transfer', { from: $gameMap.mapId(), fromXY: [p.x, p.y], to, toXY: [x, y], d, ev: runningEvent() }]],
  [Scene_Map.prototype, 'onMapLoaded', 'info', (sc) =>
    ['map loaded', { map: $gamePlayer.newMapId() || $gameMap.mapId(), scene: sc.constructor.name }]],
  [Game_Event.prototype, 'start', 'debug', (ev) =>
    ['event started', { map: ev._mapId, ev: ev._eventId, page: ev._pageIndex, trigger: ev._trigger, at: [ev.x, ev.y] }]],
  [Game_Interpreter.prototype, 'setup', 'debug', (it, [list, eventId]) =>
    (window.$gameMap && it === $gameMap._interpreter ? ['map interpreter runs', { ev: eventId || 0, commands: list ? list.length : 0 }] : null)],
];

// Calls whose result matters: logged after they return.
const RESULTS = () => [
  [DataManager, 'saveGame', (ok, [id]) => [ok ? 'info' : 'warn', `save to slot ${id}: ${ok ? 'ok' : 'FAILED'}`]],
  [DataManager, 'loadGame', (ok, [id]) => [ok ? 'info' : 'warn', `load slot ${id}: ${ok ? 'ok' : 'FAILED'}`]],
];

function install() {
  for (const [owner, name, level, describe] of TRACES()) {
    wrap(owner, name, (original) => function (...args) {
      try { const r = describe(this, args); if (r) log[level](r[0], r[1]); } catch (e) { log.warn(`trace ${name} failed`, e); }
      return original.apply(this, args);
    });
  }
  for (const [owner, name, describe] of RESULTS()) {
    wrap(owner, name, (original) => function (...args) {
      const result = original.apply(this, args);
      try { const [level, msg] = describe(result, args); log[level](msg); } catch (e) { log.warn(`trace ${name} failed`, e); }
      return result;
    });
  }
}

module.exports = { install };
