'use strict';
// The autopilot: completes the current objective by playing the game's own events.
//
// Closed loop, one action at a time:  plan -> travel -> approach -> run -> settle -> plan …
// It re-plans after every action, so whatever the game does in between (autorun
// cutscenes on arrival, an event that already did the job) is taken into account.
// It stops when the objective's goal holds, when the ladder moves on, or when it
// cannot make progress.
//
// Modes
//   guide    walk you to the next thing to interact with, then hand back control
//   play     do everything at normal speed: scenes play, text advances at reading pace
//   instant  same steps with dialogue skipped, the clock sped up and sound muted
/* global $gameMap, $gamePlayer, $gameMessage, $gameSwitches, $dataMap, $dataCommonEvents,
   SceneManager, AudioManager */
const C = require('../core/conditions');
const nav = require('./nav');
const { inGame } = require('./scene');

const SETTLE_FRAMES = 20;      // idle frames after a run/transfer before judging the result
const MAX_TRIES = 3;           // runs of the same event without progress before avoiding it
const MAX_RUNS = 60;           // safety stop for one objective
const STUCK_FRAMES = 90;       // frames without movement while walking before re-pathing
const ROUTE_STALL_FRAMES = 120; // frames a cutscene may wait on a blocked scripted walk

const MODES = {
  guide: { speed: 1, autoText: 'off', autoChoose: false, travel: 'walk' },
  play: { speed: 1, autoText: 'read', autoChoose: true, travel: 'warp' },
  instant: { speed: 6, autoText: 'instant', autoChoose: true, travel: 'warp', skipScenes: true, mute: true },
};

function createAutopilot({ graph, planner, world, quest, control, snapshots, avoid, notify, onFinish }) {
  const links = nav.buildLinks(graph);
  let s = null;                // state of the current run, null when idle

  const sceneReady = () => inGame() && SceneManager._scene.isActive() &&
    !$gamePlayer.isTransferring() && !SceneManager.isSceneChanging();
  const gameBusy = () => $gameMap.isEventRunning() || $gameMessage.isBusy();

  function start(mode, opts = {}) {
    if (s) stop('restart');
    if (!inGame()) return notify('Load a save first.');
    const objective = quest.current();
    if (!objective || objective.done) return notify('Nothing left to do: you finished this update.');
    avoid.clear();                                         // failures are per objective
    snapshots.take(`Before “${objective.text.slice(0, 40)}…”`);
    const m = { ...MODES[mode], ...(opts.travel ? { travel: opts.travel } : {}) };
    s = { mode, m, objective, goal: objective.goal, phase: 'plan', wait: 0, runs: 0, tries: new Map(),
      action: null, walk: null, stall: 0, allowShortcuts: opts.allowShortcuts !== false,
      saved: { skip: graph.skipSwitch ? $gameSwitches.value(graph.skipSwitch) : null, volume: AudioManager.masterVolume } };
    Object.assign(control, { speed: m.speed, autoText: m.autoText, autoChoose: m.autoChoose, choices: [], answers: new Map() });
    if (m.mute) AudioManager.masterVolume = 0;
    if (m.skipScenes && graph.skipSwitch) $gameSwitches.setValue(graph.skipSwitch, true);
    control.onMapUpdate = tick;
    status(mode === 'guide' ? 'Finding the way…' : 'Working out what to do…');
  }

  function stop(reason, extra = {}) {
    if (!s) return;
    const { saved, objective, mode } = s;
    stopWalking();
    Object.assign(control, { speed: 1, autoText: 'off', autoChoose: false, choices: [], answers: new Map() });
    AudioManager.masterVolume = saved.volume;
    if (graph.skipSwitch && saved.skip !== null) $gameSwitches.setValue(graph.skipSwitch, saved.skip);
    control.onMapUpdate = null;
    s = null;
    onFinish({ reason, mode, objective, next: quest.current(), ...extra });
  }

  const status = (text) => { if (s && s.status !== text) { s.status = text; notify(null, s); } };

  // ---------------------------------------------------------------- frame loop
  function tick() {
    if (!s || control.paused) return;
    if (!sceneReady()) return;
    if (s.walk) return walkTick();
    if (gameBusy()) {
      s.wait = SETTLE_FRAMES;
      unstickRoutes();
      if (s.mode !== 'guide') status(s.mode === 'instant' ? 'Skipping through…' : 'Playing it out…');
      return;
    }
    if (s.wait > 0) { s.wait--; return; }

    if (objectiveDone()) return stop('done');
    if (s.runs >= MAX_RUNS) return stop('stuck', { why: 'It kept trying without finishing. Try “Show the way”.' });

    switch (s.phase) {
      case 'plan': return planNext();
      case 'travel': return travel();
      case 'approach': return approach();
      case 'run': return run();
    }
  }

  function objectiveDone() {
    if (world.test(s.goal) === true) return true;
    const now = quest.current();
    return !now || now.step !== s.objective.step;
  }

  // A cutscene waiting on a scripted walk that can never finish (someone in the way)
  // would wait forever. After a while, let the blocked step be skipped, the way the
  // event editor's "skip if cannot move" option does.
  function unstickRoutes() {
    let it = $gameMap._interpreter;
    while (it._childInterpreter && it._childInterpreter.isRunning()) it = it._childInterpreter;
    const ch = it._waitMode === 'route' && it._character;
    if (!ch || ch.isMoving()) { s.stall = 0; return; }
    if (++s.stall > ROUTE_STALL_FRAMES && ch._moveRoute && !ch._moveRoute.skippable) {
      ch._moveRoute = { ...ch._moveRoute, skippable: true };
      s.stall = 0;
    }
  }

  // ---------------------------------------------------------------- planning
  function planNext() {
    const p = planner.plan(s.goal);
    const a = p.actions[0];
    if (!a) return stop('stuck', { why: 'No way to complete this was found in the game data.' });
    if (a.type === 'force') return shortcut(a.cond, a.ctx);
    const tries = s.tries.get(a.site) || 0;
    if (tries >= MAX_TRIES) {                                      // ran it, nothing changed: try another way
      avoid.add(a.site);
      s.tries.delete(a.site);
      return;                                                      // re-plan next frame
    }
    s.action = a;
    s.phase = 'travel';
    status(describe(a));
  }

  // No event route: set the needed state directly (a "shortcut"), if allowed.
  function shortcut(cond, ctx) {
    if (s.mode === 'guide' || !s.allowShortcuts) {
      return stop('needs-shortcut', { why: 'This step has no route a player could walk (a mini-game or puzzle). Use “Do it for me” to skip it.' });
    }
    if (!world.apply(cond, ctx || {})) return stop('stuck', { why: 'This step depends on something that cannot be set directly.' });
    notify('Skipped a mini-game or puzzle step.');
    s.wait = SETTLE_FRAMES;
  }

  // ---------------------------------------------------------------- moving around
  // Map the action needs to be on: the event's map, or one named by its setup.
  function targetMap(a) {
    if (a.entry.kind === 'page') return a.entry.map;
    const m = a.setup.find((c) => c[0] === C.DATA && c[1] === 0);
    return m ? C.satisfy(m, $gameMap.mapId()).value : $gameMap.mapId();
  }

  function travel() {
    const target = targetMap(s.action);
    if ($gameMap.mapId() === target) { s.phase = 'approach'; return; }
    if (s.m.travel === 'warp') return warpTo(target, s.action.entry);
    const chain = nav.route(links, $gameMap.mapId(), target, linkUsable);
    if (!chain) {
      notify('No walking route from here, so it jumped there instead.');
      return warpTo(target, s.action.entry);
    }
    status(`${describe(s.action)} · ${chain.length} area${chain.length > 1 ? 's' : ''} away`);
    walkToEvent(chain[0].ev, chain[0].trig, () => { s.phase = 'plan'; });   // the door takes us on
  }

  function linkUsable(l) {
    if (l.map === $gameMap.mapId()) {
      const ev = $gameMap.event(l.ev);
      return !!ev && ev._pageIndex === l.pg;
    }
    const ctx = { map: l.map, ev: l.ev };
    return planner.localRequirements(l.site).req.every((r) => world.test(r, ctx) !== false);
  }

  // Teleport to a map. Things you walk up to: next to them. Cutscenes that start on
  // entering (autorun/parallel pages, common events): through the map's real entrance,
  // because their scripted walks assume the player came in by the door.
  function warpTo(mapId, entry) {
    let x, y, d = 2;
    if (entry.kind === 'page' && entry.trig <= 2) { x = entry.x; y = entry.y; } else {
      const chain = nav.route(links, $gameMap.mapId(), mapId, linkUsable);
      const door = chain && chain.length ? chain[chain.length - 1] : links.find((l) => l.to === mapId);
      if (door) { x = door.tx; y = door.ty; d = 0; } else if (entry.kind === 'page') { x = entry.x; y = entry.y; } else { x = $gamePlayer.x; y = $gamePlayer.y; }
    }
    $gamePlayer.reserveTransfer(mapId, x, y, d, 0);
    s.phase = 'plan';                                       // arrival may change things: re-plan
    s.wait = SETTLE_FRAMES;
  }

  function approach() {
    const e = s.action.entry;
    if (s.mode === 'guide' && e.kind === 'ce') {
      return stop('arrived', { why: 'The next step happens from your phone menu.' });
    }
    const ev = e.kind === 'page' && $gameMap.event(e.ev);
    if (!ev || e.trig >= 3) {                               // cutscenes: leave the hero where the door put him
      if (s.mode === 'guide') return stop('arrived', { why: 'This is the place. Have a look around.' });
      s.phase = 'run';
      return;
    }
    const touch = e.trig === 1 || e.trig === 2;
    if (s.mode === 'guide') {
      return walkToEvent(e.ev, e.trig, () => stop('arrived', { why: touch ? 'Step forward to continue.' : 'Interact here to continue.' }));
    }
    const spot = nav.freeTileNear(ev.x, ev.y);
    if (!touch || ev.x !== $gamePlayer.x || ev.y !== $gamePlayer.y) {
      $gamePlayer.locate(spot.x, spot.y);
      $gamePlayer.setDirection(spot.d);
    }
    s.phase = 'run';
  }

  // ---------------------------------------------------------------- walking
  function walkToEvent(evId, trig, done) {
    const ev = $gameMap.event(evId);
    if (!ev) return done();
    const onto = (trig === 1 || trig === 2) && ($gameMap.isPassable(ev.x, ev.y, 2) || ev.isThrough() || !ev.isNormalPriority());
    const goal = onto ? nav.ontoGoal(ev.x, ev.y) : nav.adjacentGoal(ev.x, ev.y);
    s.walk = { evId, trig, onto, goal, done, path: null, at: null, still: 0, repaths: 0 };
    control.direction = nextStep;
  }

  function nextStep() {
    const w = s && s.walk;
    if (!w || gameBusy()) return 0;
    const here = `${$gamePlayer.x},${$gamePlayer.y}`;
    if (!w.path || here !== w.at) {
      w.path = nav.pathTo(w.goal);
      w.repaths++;
      if (!w.path) return 0;
    }
    const d = w.path.shift();
    if (!d) return 0;
    w.at = `${$gamePlayer.x + nav.DX[d]},${$gamePlayer.y + nav.DY[d]}`;
    return d;
  }

  function walkTick() {
    const w = s.walk, ev = $gameMap.event(w.evId);
    if (gameBusy() || !ev) { stopWalking(); s.wait = SETTLE_FRAMES; return; }   // a door or event took over
    if ($gamePlayer.isMoving()) { w.still = 0; return; }
    if (w.goal($gamePlayer.x, $gamePlayer.y)) {
      const d = nav.directionTowards($gamePlayer.x, $gamePlayer.y, ev.x, ev.y);
      if (d) $gamePlayer.setDirection(d);
      stopWalking();
      if (s.phase === 'travel') {                           // a door: use it like a player would
        if (w.trig === 0) ev.start();
        else if (!w.onto && d) $gamePlayer.moveStraight(d);
        s.wait = SETTLE_FRAMES;
      }
      return w.done();
    }
    if (++w.still > STUCK_FRAMES) {
      if (w.repaths > 8 || !nav.pathTo(w.goal)) {
        stopWalking();
        notify('The way is blocked, so it jumped ahead.');
        const spot = nav.freeTileNear(ev.x, ev.y);
        $gamePlayer.locate(spot.x, spot.y);
        $gamePlayer.setDirection(spot.d);
        s.wait = SETTLE_FRAMES;
        return;
      }
      w.path = null;
      w.still = 0;
    }
  }

  function stopWalking() {
    if (s) s.walk = null;
    control.direction = null;
  }

  // ---------------------------------------------------------------- running
  function run() {
    const a = s.action, e = a.entry;
    const ctx = e.kind === 'page' ? { map: e.map, ev: e.ev } : {};
    const answers = new Map();
    for (const c of a.setup) {
      if (c[0] === C.VARIABLE) (answers.get(c[1]) || answers.set(c[1], []).get(c[1])).push(c[3]);
      else if (c[0] === C.POS) world.apply(c, ctx);
    }
    control.answers = answers;
    control.choices = a.choices.map(choiceOptions).filter(Boolean);
    if (s.m.skipScenes && graph.skipSwitch) $gameSwitches.setValue(graph.skipSwitch, true);   // scenes may reset it
    const list = e.kind === 'page' ? pageList(e) : $dataCommonEvents[e.ce] && $dataCommonEvents[e.ce].list;
    s.tries.set(a.site, (s.tries.get(a.site) || 0) + 1);
    s.runs++;
    s.phase = 'plan';
    s.wait = SETTLE_FRAMES;
    if (!list) return;
    $gameMap._interpreter.setup(list, e.kind === 'page' ? e.ev : 0);
  }

  function pageList(e) {
    const ev = $dataMap && $dataMap.events[e.ev];
    return ev && ev.pages[e.pg] && ev.pages[e.pg].list;
  }

  // A planned choice as {options, n}: the menu's labels identify it at run time.
  function choiceOptions(ch) {
    const c = graph.conts[ch.cont];
    const list = c.t === 'c' ? $dataCommonEvents[c.ce].list
      : c.map === $gameMap.mapId() && $dataMap.events[c.ev] ? $dataMap.events[c.ev].pages[c.pg].list : null;
    const cmd = list && list[ch.cmd];
    return cmd && cmd.code === 102 ? { options: cmd.parameters[0], n: ch.n } : null;
  }

  // ---------------------------------------------------------------- text
  function describe(a) {
    const e = a.entry;
    if (e.kind === 'ce') return 'Using your phone…';
    const map = graph.maps[e.map];
    const place = map ? (map.d || map.n) : 'somewhere';
    return `${s.mode === 'guide' ? 'Heading to' : 'Going to'} ${place}`;
  }

  return {
    start, stop,
    isActive: () => !!s,
    state: () => s && { mode: s.mode, status: s.status, objective: s.objective, runs: s.runs },
  };
}

module.exports = { createAutopilot, MODES };
