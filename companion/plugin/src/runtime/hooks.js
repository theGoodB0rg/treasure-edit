'use strict';
// Engine hooks. Each one is inert unless `control` (owned by the autopilot) asks
// for something, so the game behaves exactly as before when the companion is idle.
/* global Game_Interpreter, Game_Player, Window_Message, Scene_Map, SceneManager, $gameMessage, $gameVariables */
const { wrap } = require('./patch');
const log = require('./log');
const solid = require('./solid');
const rescue = require('./rescue');
const trace = require('./trace');

// Work done on every map frame, autopilot or not: safety checks, the hint marker.
// Each runs inside log.guard, so one failing never stops the game or the others.
const frameHooks = [];
function onMapFrame(name, fn) { frameHooks.push([name, fn]); }
onMapFrame('solid', solid.update);
onMapFrame('rescue', rescue.update);

const L = log.scope('menu');

const control = {
  paused: false,        // freeze the game (companion panel open)
  speed: 1,             // game clock multiplier
  autoText: 'off',      // 'off' | 'read' (paced) | 'instant'
  autoChoose: false,    // pick the default choice when no plan says otherwise
  choices: [],          // [{options, n}] planned picks; options identify the menu
  answers: new Map(),   // prompt variable -> queue of answers
  direction: null,      // () => 0..8: walking direction supplier
  onMapUpdate: null,    // per-frame callback while on the map
};

// Index of `sub` inside `arr` as a contiguous run (menus may be merged by the
// game's Choices plugin, which appends consecutive menus into one).
function indexOfRun(arr, sub) {
  for (let i = 0; i + sub.length <= arr.length; i++) {
    let ok = true;
    for (let j = 0; j < sub.length && ok; j++) ok = arr[i + j] === sub[j];
    if (ok) return i;
  }
  return -1;
}

function install() {
  // --- Menus: answer planned choices; otherwise the default when asked to.
  wrap(Game_Interpreter.prototype, 'setupChoices', (original) => function (params) {
    original.call(this, params);
    const options = $gameMessage.choices();
    let pick = null;
    for (const c of control.choices) {
      const at = indexOfRun(options, c.options);
      if (at >= 0) { pick = c.n < 0 ? $gameMessage.choiceCancelType() : at + c.n; break; }
    }
    if (pick === null && control.autoChoose) pick = Math.max(0, $gameMessage.choiceDefaultType());
    if (pick !== null || control.choices.length) {
      L.info(pick === null ? 'menu shown, no planned answer' : 'menu answered', { options, pick, planned: control.choices, autoChoose: control.autoChoose });
    }
    if (pick !== null) {
      $gameMessage.onChoice(pick);
      $gameMessage.clear();
    }
  });

  // --- Prompts (Select Item / Input Number): answer from the queue.
  const answer = (original) => function (params) {
    const queue = control.answers.get(params[0]);
    if (queue && queue.length) {
      L.info('prompt answered from plan', { variable: params[0], value: queue[0] });
      $gameVariables.setValue(params[0], queue.shift());
      $gameMessage.clear();
      return;
    }
    if (control.autoChoose) { L.info('prompt answered with 0 (no plan)', { variable: params[0] }); $gameVariables.setValue(params[0], 0); $gameMessage.clear(); return; }
    original.call(this, params);
  };
  wrap(Game_Interpreter.prototype, 'setupItemChoice', answer);
  wrap(Game_Interpreter.prototype, 'setupNumInput', answer);

  // --- Text: advance by itself, paced for reading or instantly.
  wrap(Window_Message.prototype, 'startPause', (original) => function () {
    this._npPausedAt = performance.now();
    original.call(this);
  });
  wrap(Window_Message.prototype, 'isTriggered', (original) => function () {
    if (control.autoText === 'instant') return true;
    if (control.autoText === 'read' && this.pause) {
      const chars = ($gameMessage.allText() || '').replace(/\\[a-zA-Z]+\[[^\]]*\]/g, '').length;
      return performance.now() - (this._npPausedAt || 0) > Math.max(1400, chars * 45);
    }
    return original.call(this);
  });

  // --- Clock: a virtual time base lets the game run faster without touching logic.
  const realNow = SceneManager._getTimeInMsWithoutMobileSafari;
  let last = null, virtual = 0;
  SceneManager._getTimeInMsWithoutMobileSafari = function () {
    const t = realNow.call(this);
    if (last === null) { virtual = t; last = t; }
    virtual += (t - last) * control.speed;
    last = t;
    return virtual;
  };

  // --- Pause: keep rendering, stop updating.
  wrap(SceneManager, 'updateScene', (original) => function () {
    if (!control.paused) original.call(this);
  });

  // --- Walking: the autopilot steers like a d-pad, so touch events and doors
  // trigger exactly as they do for a player.
  wrap(Game_Player.prototype, 'getInputDirection', (original) => function () {
    const d = control.direction && control.direction();
    return d || original.call(this);
  });
  wrap(Game_Player.prototype, 'isDashButtonPressed', (original) => function () {
    return !!control.direction || original.call(this);
  });

  wrap(Scene_Map.prototype, 'update', (original) => function () {
    original.call(this);
    for (const [name, fn] of frameHooks) log.guard(name, `${name} frame`, () => fn(this));
    if (control.onMapUpdate) control.onMapUpdate(this);
  });

  solid.install();
  trace.install();
}

module.exports = { control, install, onMapFrame };
