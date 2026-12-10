'use strict';
// Gets the game out of states it can't leave by itself. Runs every map frame,
// whether or not the autopilot is on, and logs everything it does.
//
//  blocked scripted walk  A cutscene waits for a character's move route that can
//                         never finish (someone or something in the way: usually
//                         because the hero was not where the scene expected). After
//                         a while the blocked step is allowed to be skipped, as the
//                         event editor's "Skip if cannot move" option does.
//  boxed in               In free play the hero stands on a tile he can't leave in
//                         any direction (placed inside an object). He is moved to the
//                         nearest tile he can walk from.
/* global $gameMap, $gamePlayer, $gameMessage, SceneManager */
const nav = require('./nav');
const log = require('./log').scope('rescue');

const LIMITS = {
  routeStall: 120,     // frames a scripted walk may stay blocked
  boxedIn: 45,         // frames the hero may stay boxed in during free play
};

const state = { routeStall: 0, boxed: 0 };

// The character the map's interpreter is waiting on, if it waits on a move route.
function waitingRouteCharacter() {
  let it = $gameMap._interpreter;
  if (!it || !it.isRunning()) return null;
  while (it._childInterpreter && it._childInterpreter.isRunning()) it = it._childInterpreter;
  return it._waitMode === 'route' ? { ch: it._character, ev: it._eventId, index: it._index } : null;
}

function unstickRoute() {
  const w = waitingRouteCharacter();
  if (!w || !w.ch || w.ch.isMoving()) { state.routeStall = 0; return false; }
  if (++state.routeStall <= LIMITS.routeStall) return false;
  state.routeStall = 0;
  const route = w.ch._moveRoute;
  if (!route || route.skippable) return false;
  w.ch._moveRoute = { ...route, skippable: true };
  log.warn('a scripted walk was blocked; letting it skip the blocked step', {
    character: w.ch === $gamePlayer ? 'hero' : w.ch._eventId, at: [w.ch.x, w.ch.y], event: w.ev, index: w.index });
  return true;
}

function freePlay() {
  return !$gameMap.isEventRunning() && !$gameMessage.isBusy() && !$gamePlayer._moveRouteForcing &&
    !$gamePlayer.isTransferring() && !$gamePlayer.isMoving() && !$gamePlayer.isInVehicle() &&
    !$gamePlayer.isThrough() && !SceneManager.isSceneChanging();
}

function unbox() {
  const p = $gamePlayer;
  if (!freePlay() || nav.canLeave(p.x, p.y)) { state.boxed = 0; return false; }
  if (++state.boxed < LIMITS.boxedIn) return false;
  state.boxed = 0;
  const to = nav.nearestFreeTile(p.x, p.y);
  if (!to) { log.error('hero is boxed in and no free tile is near', { at: [p.x, p.y] }); return false; }
  const from = [p.x, p.y];
  p.locate(to.x, to.y);
  const face = nav.directionTowards(to.x, to.y, from[0], from[1]);
  if (face) p.setDirection(face);
  log.warn('hero was boxed in; moved to the nearest free tile', { from, to: [to.x, to.y], here: $gameMap.eventsXy(from[0], from[1]).map((e) => e.eventId()) });
  return true;
}

// Per map frame.
function update() {
  const unstuck = unstickRoute();
  return unbox() || unstuck;
}

module.exports = { update, state, LIMITS };
