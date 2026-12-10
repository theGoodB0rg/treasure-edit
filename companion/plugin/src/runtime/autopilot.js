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
const { createWalker } = require('./walker');
const log = require('./log');

const L = log.scope('autopilot');

const SETTLE_FRAMES = 20;      // idle frames after a run/transfer before judging the result
const MAX_TRIES = 3;           // runs of the same event without progress before avoiding it
const MAX_RUNS = 60;           // safety stop for one objective
const MAX_WALKS = 4;           // walks to the same place in one objective before treating it as unreachable
const ROUTE_STALL_FRAMES = 120; // frames a cutscene may wait on a blocked scripted walk

const MODES = {
  guide: { speed: 1, autoText: 'off', autoChoose: false, travel: 'walk' },
  play: { speed: 1, autoText: 'read', autoChoose: true, travel: 'warp' },
  instant: { speed: 6, autoText: 'instant', autoChoose: true, travel: 'warp', skipScenes: true, mute: true },
};

function createAutopilot({ graph, planner, world, quest, control, snapshots, avoid, notify, onFinish }) {
  const links = nav.buildLinks(graph);
  const walker = createWalker(control);
  let s = null;                // state of the current run, null when idle

  function setPhase(phase, why) {
    if (s.phase !== phase) L.debug(`phase ${s.phase} -> ${phase}`, why ? { why } : undefined);
    s.phase = phase;
  }

  const sceneReady = () => inGame() && SceneManager._scene.isActive() &&
    !$gamePlayer.isTransferring() && !SceneManager.isSceneChanging();
  const gameBusy = () => $gameMap.isEventRunning() || $gameMessage.isBusy();

  function start(mode, opts = {}) {
    if (s) stop('restart');
    if (!inGame()) { L.info('start refused: not in game', { mode }); return notify('Load a save first.'); }
    const objective = quest.current();
    if (!objective || objective.done) { L.info('start refused: nothing to do', { mode }); return notify('Nothing left to do: you finished this update.'); }
    avoid.clear();                                         // failures are per objective
    snapshots.take(`Before “${objective.text.slice(0, 40)}…”`);
    const m = { ...MODES[mode], ...(opts.travel ? { travel: opts.travel } : {}) };
    s = { mode, m, objective, goal: objective.goal, phase: 'plan', wait: 0, runs: 0, tries: new Map(),
      action: null, walk: null, walks: new Map(), stall: 0, allowShortcuts: opts.allowShortcuts !== false,
      saved: { skip: graph.skipSwitch ? $gameSwitches.value(graph.skipSwitch) : null, volume: AudioManager.masterVolume } };
    Object.assign(control, { speed: m.speed, autoText: m.autoText, autoChoose: m.autoChoose, choices: [], answers: new Map() });
    if (m.mute) AudioManager.masterVolume = 0;
    if (m.skipScenes && graph.skipSwitch) $gameSwitches.setValue(graph.skipSwitch, true);
    control.onMapUpdate = tick;
    L.info(`start ${mode}`, { objective: { step: objective.step, text: objective.text }, goal: objective.goal, options: m, allowShortcuts: s.allowShortcuts });
    status(mode === 'guide' ? 'Finding the way…' : 'Working out what to do…');
  }

  function stop(reason, extra = {}) {
    if (!s) return;
    const { saved, objective, mode } = s;
    L[reason === 'done' || reason === 'arrived' || reason === 'stopped' || reason === 'restart' ? 'info' : 'warn'](`stop: ${reason}`,
      { mode, runs: s.runs, phase: s.phase, action: summary(s.action), ...extra });
    stopWalking();
    Object.assign(control, { speed: 1, autoText: 'off', autoChoose: false, choices: [], answers: new Map() });
    AudioManager.masterVolume = saved.volume;
    if (graph.skipSwitch && saved.skip !== null) $gameSwitches.setValue(graph.skipSwitch, saved.skip);
    control.onMapUpdate = null;
    s = null;
    onFinish({ reason, mode, objective, next: quest.current(), ...extra });
  }

  const status = (text) => { if (s && s.status !== text) { s.status = text; L.debug(`status: ${text}`); notify(null, s); } };

  // A short description of a planned action, for the log.
  const summary = (a) => a && { type: a.type, site: a.site, entry: a.entry,
    setup: a.setup && a.setup.length, choices: a.choices && a.choices.length };

  // ---------------------------------------------------------------- frame loop
  // An exception inside the loop must not break the game's frame: log it and stop.
  function tick() {
    try { step(); } catch (e) {
      L.error('autopilot crashed', e);
      try { stop('error', { why: `Something went wrong (${e.message}). The debug log in Tools has the details.` }); } catch (x) { s = null; control.onMapUpdate = null; control.direction = null; }
    }
  }

  function step() {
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
      L.warn('a scripted walk was blocked; letting it skip the blocked step', { character: ch === $gamePlayer ? 'hero' : ch._eventId, at: [ch.x, ch.y] });
      ch._moveRoute = { ...ch._moveRoute, skippable: true };
      s.stall = 0;
    }
  }

  // ---------------------------------------------------------------- planning
  function planNext() {
    const p = planner.plan(s.goal);
    const a = p.actions[0];
    L.info('planned', { ok: p.ok, actions: p.actions.length, forced: p.forced && p.forced.length, next: summary(a), avoiding: [...avoid] });
    if (!a) return stop('stuck', { why: 'No way to complete this was found in the game data.' });
    if (a.type === 'force') return shortcut(a.cond, a.ctx);
    const tries = s.tries.get(a.site) || 0;
    if (tries >= MAX_TRIES) {                                      // ran it, nothing changed: try another way
      L.warn('ran this event without progress; trying another way', { site: a.site, tries });
      avoid.add(a.site);
      s.tries.delete(a.site);
      return;                                                      // re-plan next frame
    }
    s.action = a;
    setPhase('travel', 'planned');
    status(describe(a));
  }

  // No event route: set the needed state directly (a "shortcut"), if allowed.
  function shortcut(cond, ctx) {
    if (s.mode === 'guide' || !s.allowShortcuts) {
      return stop('needs-shortcut', { why: 'This step has no route a player could walk (a mini-game or puzzle). Use “Do it for me” to skip it.' });
    }
    L.warn('shortcut: setting the needed state directly', { cond, ctx });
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
    if ($gameMap.mapId() === target) { setPhase('approach', 'on the target map'); return; }
    if (s.m.travel === 'warp') return warpTo(target, s.action.entry);
    const chain = nav.route(links, $gameMap.mapId(), target, linkUsable);
    if (!chain) {
      L.warn('no walking route between maps', { from: $gameMap.mapId(), to: target });
      if (s.mode === 'guide') return stop('stuck', { why: 'There is no walkable way from here to there. Use “Do it for me” to jump there.' });
      notify('No walking route from here, so it jumped there instead.');
      return warpTo(target, s.action.entry);
    }
    status(`${describe(s.action)} · ${chain.length} area${chain.length > 1 ? 's' : ''} away`);
    L.debug('route', { chain: chain.map((l) => ({ map: l.map, ev: l.ev, to: l.to })) });
    walkToEvent(chain[0].ev, chain[0].trig, 'door', () => setPhase('plan', 'went through a door'));   // the door takes us on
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
    L.info('warp', { to: mapId, x, y, entry: entry.kind });
    $gamePlayer.reserveTransfer(mapId, x, y, d, 0);
    setPhase('plan', 'warped');                             // arrival may change things: re-plan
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
      setPhase('run', 'cutscene or phone');
      return;
    }
    const touch = e.trig === 1 || e.trig === 2;
    if (s.mode === 'guide') {
      return walkToEvent(e.ev, e.trig, 'target', () => stop('arrived', { why: touch ? 'Step forward to continue.' : 'Interact here to continue.' }));
    }
    const spot = nav.freeTileNear(ev.x, ev.y);
    if (!touch || ev.x !== $gamePlayer.x || ev.y !== $gamePlayer.y) {
      L.debug('placed beside the event', { ev: e.ev, spot });
      $gamePlayer.locate(spot.x, spot.y);
      $gamePlayer.setDirection(spot.d);
    }
    setPhase('run', 'next to it');
  }

  // ---------------------------------------------------------------- walking
  // Walking itself is the walker's job (./walker.js); this decides what a walk is
  // for and what to do when it ends.
  function walkToEvent(evId, trig, kind, done) {
    const key = `${$gameMap.mapId()}:${evId}`;
    const n = (s.walks.get(key) || 0) + 1;
    s.walks.set(key, n);
    if (n > MAX_WALKS) return walkFailed('repeated', kind);       // never circle the same spot forever
    if (!walker.start({ evId, trig, label: `${kind} ${key}` })) return done();
    s.walk = { evId, trig, kind, done };
  }

  function walkTick() {
    const w = s.walk;
    const r = walker.tick();
    switch (r.status) {
      case 'walking': return;
      case 'interrupted': s.walk = null; s.wait = SETTLE_FRAMES; return;   // a door or event took over
      case 'failed': s.walk = null; return walkFailed(r.why, w.kind);
      case 'arrived': {
        s.walk = null;
        if (s.phase === 'travel') {                         // a door: use it like a player would
          if (w.trig === 0) r.ev.start();
          else if (!r.onto && r.dir) $gamePlayer.moveStraight(r.dir);
          s.wait = SETTLE_FRAMES;
        }
        return w.done();
      }
      default: s.walk = null;
    }
  }

  // The walk can't get there. Show the way: say so and hand back control (no
  // teleporting, no retry loop). Other modes: jump there and carry on.
  function walkFailed(why, kind) {
    const where = s.action ? describe(s.action).replace(/^(Heading|Going) to /, '') : 'there';
    if (s.mode === 'guide') {
      const text = why === 'blocked' || why === 'stuck'
        ? `Something is in the way and there is no way round it to ${where}. Walk the last bit yourself, or use “Do it for me”.`
        : `No walkable way to ${where} was found from here. Use “Do it for me” to jump there.`;
      return stop('stuck', { why: text, walkFailed: why, kind });
    }
    notify('The way is blocked, so it jumped ahead.');
    if (s.phase === 'travel') return warpTo(targetMap(s.action), s.action.entry);
    setPhase('approach', `walk failed: ${why}`);
    s.wait = SETTLE_FRAMES;
  }

  function stopWalking() {
    if (s) s.walk = null;
    walker.stop();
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
    setPhase('plan', 'ran the event');
    s.wait = SETTLE_FRAMES;
    L.info('run event', { action: summary(a), answers: [...answers], choices: control.choices, found: !!list, try: s.tries.get(a.site), run: s.runs });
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
    // Everything about the current run, for the debug log's context.
    debugState: () => s && { mode: s.mode, phase: s.phase, status: s.status, step: s.objective.step, runs: s.runs, wait: s.wait,
      action: summary(s.action), walk: walker.state() },
  };
}

module.exports = { createAutopilot, MODES };
