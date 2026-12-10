'use strict';
// Offline tests for the walker and the solid guard, on a tiny fake engine:
//   node companion/test/walker.test.js
// The fake map is a grid of walls; "hidden" tiles look free to the path search but
// refuse the hero when he actually tries (what a wandering NPC or a plugin rule does).
const assert = require('assert');

function setup(rows, { hidden = [], events = {} } = {}) {
  const grid = rows.map((r) => r.split(''));
  const H = grid.length, W = grid[0].length;
  const DX = { 2: 0, 4: -1, 6: 1, 8: 0 }, DY = { 2: 1, 4: 0, 6: 0, 8: -1 };
  const wall = (x, y) => x < 0 || y < 0 || x >= W || y >= H || grid[y][x] === '#';
  const hiddenSet = new Set(hidden.map(([x, y]) => `${x},${y}`));
  let start = null;
  grid.forEach((r, y) => r.forEach((c, x) => { if (c === 'S') start = [x, y]; }));

  const evs = {};
  for (const [id, e] of Object.entries(events)) {
    evs[id] = { x: e.x, y: e.y, eventId: () => Number(id), isThrough: () => false, isNormalPriority: () => e.solid !== false, start() { this.started = true; } };
  }
  const solidEvent = (x, y) => Object.values(evs).some((e) => e.x === x && e.y === y && e.isNormalPriority());
  const player = {
    x: start[0], y: start[1], dir: 2, _through: false, _moveRouteForcing: false, moveFrames: 0, ok: true,
    canPass(x, y, d) {
      const nx = x + DX[d], ny = y + DY[d];
      if (this._through) return !(nx < 0 || ny < 0 || nx >= W || ny >= H);
      return !wall(nx, ny) && !solidEvent(nx, ny);
    },
    moveStraight(d) {
      this.dir = d;
      const nx = this.x + DX[d], ny = this.y + DY[d];
      this.ok = this.canPass(this.x, this.y, d) && (this._through || !hiddenSet.has(`${nx},${ny}`));
      if (this.ok) { this.x = nx; this.y = ny; this.moveFrames = 4; }
    },
    isMoving() { return this.moveFrames > 0; },
    isMovementSucceeded() { return this.ok; },
    setDirection(d) { this.dir = d; },
    direction() { return this.dir; },
    isTransferring: () => false,
    isThrough() { return this._through; },
    locate(x, y) { this.x = x; this.y = y; },
    isInVehicle: () => false,
    setThrough(on) { this._through = on; },
  };
  Object.assign(global, {
    $gamePlayer: player,
    $gameMessage: { isBusy: () => false },
    $gameMap: {
      width: () => W, mapId: () => 1, event: (id) => evs[id],
      isEventRunning: () => false,
      isValid: (x, y) => x >= 0 && y >= 0 && x < W && y < H,
      eventsXy: (x, y) => Object.values(evs).filter((e) => e.x === x && e.y === y),
      eventsXyNt: (x, y) => Object.values(evs).filter((e) => e.x === x && e.y === y && !e.isThrough()),
      _interpreter: { isRunning: () => false },
      isPassable: (x, y) => !wall(x, y),
      roundXWithDirection: (x, d) => x + DX[d], roundYWithDirection: (y, d) => y + DY[d],
    },
    SceneManager: { isSceneChanging: () => false },
    Graphics: { frameCount: 0 },
  });
  return { player, evs };
}

// Drive the fake engine: the hero asks the d-pad for a direction when standing still.
function walk(control, walker, maxFrames = 20000) {
  for (let f = 0; f < maxFrames; f++) {
    const p = global.$gamePlayer;
    if (p.moveFrames > 0) p.moveFrames--;
    else { const d = control.direction && control.direction(); if (d) p.moveStraight(d); }
    const r = walker.tick();
    if (r.status !== 'walking') return { ...r, frames: f };
  }
  return { status: 'never ended' };
}

const fresh = () => {
  for (const k of Object.keys(require.cache)) if (k.includes('runtime')) delete require.cache[k];
  return { createWalker: require('../plugin/src/runtime/walker').createWalker, solid: require('../plugin/src/runtime/solid'),
    rescue: require('../plugin/src/runtime/rescue'), nav: require('../plugin/src/runtime/nav') };
};

const tests = {
  'walks around walls to stand beside a person'() {
    const { player } = setup([
      '#######',
      '#S#...#',
      '#.#.#.#',
      '#...#E#',
      '#######'], { events: { 1: { x: 5, y: 3 } } });
    const { createWalker } = fresh();
    const control = {};
    const w = createWalker(control);
    w.start({ evId: 1, trig: 0, label: 'test' });
    const r = walk(control, w);
    assert.strictEqual(r.status, 'arrived');
    assert.deepStrictEqual([player.x, player.y], [5, 2]);
    assert.strictEqual(control.direction, null, 'hands the d-pad back');
  },

  'routes around a hidden blocker instead of bumping forever'() {
    const { player } = setup([
      '#######',
      '#S....#',
      '#.###.#',
      '#.....#',
      '#####E#'], { hidden: [[3, 1]], events: { 1: { x: 5, y: 4 } } });
    const { createWalker } = fresh();
    const control = {};
    const w = createWalker(control);
    w.start({ evId: 1, trig: 0, label: 'test' });
    const r = walk(control, w);
    assert.strictEqual(r.status, 'arrived');
    assert.deepStrictEqual([player.x, player.y], [5, 3]);
  },

  'gives up with a reason when the only way is blocked'() {
    setup([
      '#####',
      '#S..#',
      '###E#'], { hidden: [[2, 1]], events: { 1: { x: 3, y: 2 } } });
    const { createWalker } = fresh();
    const control = {};
    const w = createWalker(control);
    w.start({ evId: 1, trig: 0, label: 'test' });
    const r = walk(control, w);
    assert.strictEqual(r.status, 'failed');
    assert.ok(['blocked', 'no-path'].includes(r.why), r.why);
    assert.ok(r.frames < 2000, `ended quickly (${r.frames} frames)`);
  },

  'fails at once when walled off'() {
    setup([
      '#####',
      '#S#E#',
      '#####'], { events: { 1: { x: 3, y: 1 } } });
    const { createWalker } = fresh();
    const control = {};
    const w = createWalker(control);
    w.start({ evId: 1, trig: 0, label: 'test' });
    const r = walk(control, w);
    assert.strictEqual(r.status, 'failed');
    assert.strictEqual(r.why, 'no-path');
  },

  'a touch target that cannot be entered is approached from beside'() {
    const { player } = setup([
      '#####',
      '#S..#',
      '#####'], { events: { 1: { x: 3, y: 1 } } });
    // Touch event, looks enterable (tile passable, below hero) but the tile refuses.
    global.$gameMap.event(1).isNormalPriority = () => false;
    const { createWalker } = fresh();
    const control = {};
    const w = createWalker(control);
    w.start({ evId: 1, trig: 1, label: 'test' });
    const pass = player.canPass;
    player.canPass = function (x, y, d) { return !(x === 2 && y === 1 && d === 6) && pass.call(this, x, y, d); };
    const r = walk(control, w);
    assert.strictEqual(r.status, 'arrived');
    assert.deepStrictEqual([player.x, player.y], [2, 1]);
    assert.strictEqual(r.dir, 6, 'faces it');
  },

  'walking starts solid even if a scene left the hero in Through'() {
    const { player } = setup([
      '#####',
      '#S#E#',
      '#...#',
      '#####'], { events: { 1: { x: 3, y: 1 } } });
    player._through = true;
    const { createWalker } = fresh();
    const control = {};
    const w = createWalker(control);
    w.start({ evId: 1, trig: 0, label: 'test' });
    assert.strictEqual(player._through, false);
    const r = walk(control, w);
    assert.strictEqual(r.status, 'arrived');
    assert.deepStrictEqual([player.x, player.y], [3, 2], 'went round the wall, not through it');
  },

  'the solid guard undoes a leftover Through once the game is idle'() {
    const { player } = setup(['#S#']);
    const { solid } = fresh();
    player._through = true;
    let fixed = false;
    for (let i = 0; i < 29; i++) fixed = solid.update() || fixed;
    assert.strictEqual(fixed, false, 'waits a moment first');
    assert.strictEqual(solid.update(), true);
    assert.strictEqual(player._through, false);
  },

  'the solid guard leaves scripted Through alone'() {
    const { player } = setup(['#S#']);
    const { solid } = fresh();
    player._through = true;
    global.$gameMap.isEventRunning = () => true;
    for (let i = 0; i < 100; i++) solid.update();
    assert.strictEqual(player._through, true, 'during an event');
    global.$gameMap.isEventRunning = () => false;
    player._moveRouteForcing = true;
    for (let i = 0; i < 100; i++) solid.update();
    assert.strictEqual(player._through, true, 'during a forced move route');
    solid.state.enabled = false;
    player._moveRouteForcing = false;
    for (let i = 0; i < 100; i++) solid.update();
    assert.strictEqual(player._through, true, 'when switched off');
  },

  'a hero placed inside an object is moved to the nearest free tile'() {
    // The hidden-key spot on map 83: the hero was teleported onto a solid object.
    const { player } = setup([
      '#######',
      '#..#..#',
      '#..S..#',
      '#######'], { events: { 17: { x: 3, y: 2 } } });
    // Inside the object: no step out of it or into it.
    const pass = player.canPass;
    player.canPass = function (x, y, d) {
      const nx = x + ({ 4: -1, 6: 1 }[d] || 0), ny = y + ({ 2: 1, 8: -1 }[d] || 0);
      return !(x === 3 && y === 2) && !(nx === 3 && ny === 2) && pass.call(this, x, y, d);
    };
    const { rescue } = fresh();
    let moved = false;
    for (let i = 0; i < rescue.LIMITS.boxedIn + 1; i++) moved = rescue.update() || moved;
    assert.ok(moved, 'rescued');
    assert.notDeepStrictEqual([player.x, player.y], [3, 2]);
    assert.strictEqual(player.y, 2, 'stays on the same row when it can');
    assert.strictEqual(player.dir, player.x < 3 ? 6 : 4, 'faces the object');
  },

  'the free tile beside an event is never the event itself'() {
    setup([
      '#####',
      '#S..#',
      '#####'], { events: { 1: { x: 3, y: 1 } } });
    const { nav } = fresh();
    // Nothing free directly beside (3,1) except (2,1): that one must be chosen.
    const spot = nav.freeTileNear(3, 1);
    assert.deepStrictEqual([spot.x, spot.y, spot.d], [2, 1, 6]);
  },

  'a cutscene stuck on a blocked scripted walk is let through'() {
    const { player } = setup(['#S#']);
    const { rescue } = fresh();
    player._moveRoute = { list: [{ code: 4 }, { code: 0 }], repeat: false, skippable: false, wait: true };
    global.$gameMap._interpreter = { isRunning: () => true, _waitMode: 'route', _character: player, _eventId: 10, _index: 0 };
    for (let i = 0; i <= rescue.LIMITS.routeStall; i++) rescue.update();
    assert.strictEqual(player._moveRoute.skippable, true);
  },
};

// Keep the log quiet in tests.
console.log = () => {}; console.warn = () => {}; console.error = () => {};
const out = process.stdout;
let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); out.write(`ok    ${name}\n`); } catch (e) { failed++; out.write(`FAIL  ${name}\n      ${e.message}\n`); }
}
out.write(`${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed\n`);
process.exit(failed ? 1 : 0);
