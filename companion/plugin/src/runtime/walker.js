'use strict';
// Walks the hero to a map event like a player with a d-pad would, so doors and
// touch events trigger exactly as they do in normal play.
//
// One walk at a time. The owner starts it and calls tick() once per map frame;
// tick() answers with what happened:
//   'walking'      still on the way
//   'arrived'      standing at the goal, facing the event
//   'interrupted'  the game took over (an event started, the target is gone)
//   'failed'       no way there; result.why says why ('no-path', 'blocked', 'timeout', 'stuck')
//
// It never retries forever: a step that fails when actually tried is remembered and
// routed around for a while, and a walk that keeps bumping, can't find a way, or
// takes too long fails with a reason for the owner to act on.
/* global $gameMap, $gamePlayer, $gameMessage */
const nav = require('./nav');
const solid = require('./solid');
const log = require('./log').scope('walk');

const LIMITS = {
  bumps: 6,            // failed steps in one walk before giving up
  blockedFor: 240,     // frames a failed step is avoided (whatever blocked it may move)
  stillFrames: 90,     // frames with no step taken before re-planning the path
  stills: 3,           // re-plans in a row without progress before giving up
  frames: 60 * 60,     // one minute per walk at most
};

function createWalker(control) {
  let w = null;

  const busy = () => $gameMap.isEventRunning() || $gameMessage.isBusy();
  const here = () => [$gamePlayer.x, $gamePlayer.y];

  // Steps that failed recently, for the path search.
  function liveBlocked() {
    const now = w.frames;
    for (const [k, at] of w.blocked) if (now - at > LIMITS.blockedFor) w.blocked.delete(k);
    return new Set(w.blocked.keys());
  }

  function start({ evId, trig, label }) {
    stop();
    const ev = $gameMap.event(evId);
    if (!ev) { log.warn('walk target not on this map', { evId, label }); return false; }
    solid.ensure('before walking');
    // Touch events the hero can stand on: walk onto them. Anything else: stand beside it.
    const onto = (trig === 1 || trig === 2) && ($gameMap.isPassable(ev.x, ev.y, 2) || ev.isThrough() || !ev.isNormalPriority());
    w = { evId, trig, label, onto, target: [ev.x, ev.y], goal: onto ? nav.ontoGoal(ev.x, ev.y) : nav.adjacentGoal(ev.x, ev.y),
      path: null, noPath: false, issued: null, expect: null, blocked: new Map(), bumps: 0, repaths: 0, still: 0, stills: 0, frames: 0, steps: 0 };
    control.direction = nextStep;
    log.info('walk started', { label, evId, trig, onto, from: here(), to: w.target });
    return true;
  }

  function stop() {
    w = null;
    control.direction = null;
  }

  // The d-pad: called by the engine whenever the hero could take a step.
  function nextStep() {
    if (!w || busy()) return 0;
    if (!w.path) {
      w.path = nav.pathTo(w.goal, liveBlocked());
      w.repaths++;
      if (!w.path) { w.noPath = true; return 0; }
      log.debug('path planned', { from: here(), steps: w.path.length, avoiding: w.blocked.size });
    }
    const d = w.path.shift();
    if (!d) { w.path = null; return 0; }
    w.issued = { x: $gamePlayer.x, y: $gamePlayer.y, d };
    return d;
  }

  const result = (status, extra = {}) => ({ status, onto: w && w.onto, ...extra });

  function finish(status, extra = {}) {
    const summary = w && { label: w.label, steps: w.steps, bumps: w.bumps, repaths: w.repaths, frames: w.frames, at: here(), target: w.target };
    const r = result(status, extra);
    if (status === 'failed') log.warn(`walk failed: ${extra.why}`, summary);
    else log.info(`walk ${status}`, summary);
    stop();
    return r;
  }

  // Once per map frame, after the engine has moved the hero.
  function tick() {
    if (!w) return result('idle');
    const ev = $gameMap.event(w.evId);
    if (busy() || !ev) return finish('interrupted', { by: ev ? 'event' : 'target gone' });
    w.frames++;

    if (w.issued) {                                  // judge the step handed to the engine
      const { x, y, d } = w.issued;
      if ($gamePlayer.isMoving()) {
        w.issued = null; w.steps++; w.still = 0; w.stills = 0;
        w.expect = [x + nav.DX[d], y + nav.DY[d]];
      } else if ($gamePlayer.x === x && $gamePlayer.y === y) {
        w.issued = null;
        w.bumps++;
        w.blocked.set(nav.edgeKey(x, y, d), w.frames);
        w.path = null;
        log.warn('bumped into something the map said was free', { at: [x, y], dir: d, bumps: w.bumps });
        if (w.bumps >= LIMITS.bumps) return finish('failed', { why: 'blocked' });
      } else {
        w.issued = null;
      }
    }
    if ($gamePlayer.isMoving()) return result('walking');
    if (w.expect) {                                  // pushed off the planned line: plan again from here
      if (w.expect[0] !== $gamePlayer.x || w.expect[1] !== $gamePlayer.y) {
        log.debug('off the planned path; planning again', { expected: w.expect, at: here() });
        w.path = null;
      }
      w.expect = null;
    }

    if (w.goal($gamePlayer.x, $gamePlayer.y)) {
      const dir = nav.directionTowards($gamePlayer.x, $gamePlayer.y, ev.x, ev.y);
      if (dir) $gamePlayer.setDirection(dir);
      return finish('arrived', { dir, ev });
    }

    if (w.noPath) {
      w.noPath = false;
      if (w.onto) {                                  // can't stand on it: stand beside it instead
        w.onto = false;
        w.goal = nav.adjacentGoal(ev.x, ev.y);
        w.path = null;
        log.info('cannot step onto the target; going beside it instead', { target: w.target });
        return result('walking');
      }
      return finish('failed', { why: 'no-path' });
    }
    if (w.frames > LIMITS.frames) return finish('failed', { why: 'timeout' });
    if (++w.still > LIMITS.stillFrames) {
      w.still = 0;
      w.path = null;
      if (++w.stills > LIMITS.stills) return finish('failed', { why: 'stuck' });
      log.debug('no progress; planning again', { at: here(), stills: w.stills });
    }
    return result('walking');
  }

  return {
    start, stop, tick,
    isActive: () => !!w,
    state: () => w && { label: w.label, evId: w.evId, onto: w.onto, target: w.target, steps: w.steps, bumps: w.bumps, repaths: w.repaths, frames: w.frames },
  };
}

module.exports = { createWalker, LIMITS };
