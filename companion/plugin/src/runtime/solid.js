'use strict';
// Keeps the hero solid.
//
// Cutscenes switch the hero to "Through" with a move route and back again later.
// When a scene is cut short (the autopilot warping, skipping or being stopped, an
// undo point taken mid-scene) the "Through OFF" never runs: the hero then walks
// through walls, and doors, which open when you bump into them, stop working.
// The flag is part of the save, so it outlives the session. Once the game is idle
// (no event, no message, no forced move route) the hero should never be in Through.
/* global Game_CharacterBase, SceneManager, $gameMap, $gameMessage, $gamePlayer */
const { wrap } = require('./patch');
const log = require('./log').scope('solid');

const IDLE_FRAMES = 30;          // idle frames with the hero still in Through before it is undone

const state = { enabled: true, lastSetBy: null };
let idle = 0;

// Is the game in free play, where nothing scripted could want the hero in Through?
function freePlay(p) {
  return !$gameMap.isEventRunning() && !$gameMessage.isBusy() && !p._moveRouteForcing &&
    !p.isTransferring() && !p.isMoving() && !p.isInVehicle() && !SceneManager.isSceneChanging();
}

// Per map frame.
function update() {
  const p = $gamePlayer;
  if (!state.enabled || !p || !p._through || !freePlay(p)) { idle = 0; return false; }
  if (++idle < IDLE_FRAMES) return false;
  idle = 0;
  p.setThrough(false);
  log.warn('hero was left walking through walls; made solid again', { setBy: state.lastSetBy, map: $gameMap.mapId(), x: p.x, y: p.y });
  return true;
}

// Make the hero solid now if nothing scripted is running (used before walking).
function ensure(reason) {
  const p = $gamePlayer;
  if (!p || !p._through || !freePlay(p)) return false;
  p.setThrough(false);
  log.warn(`hero made solid (${reason})`, { setBy: state.lastSetBy });
  return true;
}

// Remember who switches the hero's Through on or off, for the log.
function install() {
  wrap(Game_CharacterBase.prototype, 'setThrough', (original) => function (on) {
    if (this === $gamePlayer && !!on !== !!this._through) {
      const it = $gameMap && $gameMap._interpreter;
      const running = !!it && it.isRunning();
      state.lastSetBy = { on: !!on, map: $gameMap && $gameMap.mapId(), ev: running ? it._eventId : null,
        index: running ? it._index : null, routeForced: !!this._moveRouteForcing };
      log.info(`hero Through ${on ? 'ON' : 'OFF'}`, state.lastSetBy);
    }
    return original.call(this, on);
  });
}

module.exports = { install, update, ensure, state };
