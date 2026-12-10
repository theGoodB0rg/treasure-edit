'use strict';
// Hints: what to do next, in plain words, with a marker on the map.
//
//   forObjective()        the next step of the current objective: what to do, where,
//                         which item to use, which answer to pick, and what follows
//   explainEvent(map, ev) what a door, person or object needs before it does anything
//                         more, and how to get each missing thing
//   show(hint) / hide()   card content is the UI's job; this keeps the marker on the
//                         hint's spot and the hint up to date as you play
//
// Stuck detection: interacting with the same thing again and again while it still
// needs something calls onStuck({map, ev}), so the UI can offer to explain it.
/* global Game_Event, $gameMap */
const C = require('../core/conditions');
const { describeAction, describeNeed, itemsUsed, eventLabel } = require('../core/describe');
const { actionMap } = require('../core/planner');
const { wrap } = require('./patch');
const log = require('./log').scope('hint');

const STUCK = { pokes: 2, withinMs: 120000, quietMs: 300000 };
const REFRESH_FRAMES = 180;      // re-check a shown hint this often while playing

function createHints({ graph, planner, world, quest, router, gamedata, marker, isAutopilotActive, onStuck, onUpdate }) {
  const names = gamedata.names;
  const here = () => $gameMap.mapId();

  // ---------------------------------------------------------------- wording helpers
  function where(mapId) {
    if (mapId === here()) return { text: 'Right here, in this area', near: true };
    const chain = router.chainTo(mapId);
    const away = chain && chain.length ? ` · ${chain.length} area${chain.length > 1 ? 's' : ''} away` : '';
    return { text: `${gamedata.mapName(mapId)}${away}`, near: false };
  }

  // One line on how to get `cond` true: the first step of its plan. Null when there is
  // none, or when that step is `self` (the very thing being explained).
  function howToGet(cond, ctx = {}, self = null) {
    const a = planner.plan(cond, ctx).actions[0];
    if (!a) return null;
    if (self && a.type === 'run' && a.entry.kind === 'page' && a.entry.map === self.map && a.entry.ev === self.ev) return null;
    if (a.type === 'force') return 'a puzzle or mini-game';
    const d = describeAction(a, names);
    const m = actionMap(a, here());
    const place = gamedata.mapName(m);
    return a.type === 'run' && a.entry.kind === 'page' && m !== here() && !d.text.includes(place) ? `${d.text} (${place})` : d.text;
  }

  function step(a) {
    const d = describeAction(a, names);
    const m = actionMap(a, here());
    d.where = a.type === 'run' && a.entry.kind !== 'ce' ? where(m) : null;
    const gets = a.why && describeNeed(a.why, names);
    d.gets = gets && gets.item ? gets.text : null;            // "this gets you the Chest Key"
    d.missing = d.uses.filter((u) => !u.have).map((u) => ({ text: `the ${u.name}`, have: false, how: howToGet([C.ITEM, u.id]) }));
    return d;
  }

  // ---------------------------------------------------------------- next step
  function forObjective() {
    const obj = quest.current();
    if (!obj) return { kind: 'none', title: 'Load a save first' };
    if (obj.done) return { kind: 'done', title: 'You have done everything in this version' };
    const p = planner.plan(obj.goal);
    const first = p.actions[0];
    const hint = {
      kind: 'objective', step: obj.step, objective: obj.text,
      now: first ? step(first) : null,
      then: p.actions.slice(1, 3).map(step),
      remaining: p.actions.length,
      target: targetFor(first),
    };
    log.info('objective hint', { step: obj.step, now: hint.now && hint.now.text, where: hint.now && hint.now.where, remaining: hint.remaining });
    return hint;
  }

  // ---------------------------------------------------------------- explain a thing
  let idx = null;
  // Lazily built: map events -> their pages, pages -> commands with effects worth explaining.
  function index() {
    if (idx) return idx;
    const byEvent = new Map(), effects = new Map(), sitesByCont = new Map();
    graph.conts.forEach((c, ci) => {
      if (c.t !== 'm') return;
      const k = `${c.map}:${c.ev}`;
      (byEvent.get(k) || byEvent.set(k, []).get(k)).push(ci);
    });
    for (const [key, list] of Object.entries(graph.fx)) {
      const kind = key === 'tr' ? 'tr' : /^i\d/.test(key) ? 'i' : /^ss/.test(key) ? 'ss' : /^s\d/.test(key) ? 's' : null;
      if (!kind) continue;
      for (const [site, v] of list) (effects.get(site) || effects.set(site, []).get(site)).push({ kind, key, v });
    }
    graph.sites.forEach((s, site) => {
      if (!effects.has(site)) return;
      (sitesByCont.get(s[0]) || sitesByCont.set(s[0], []).get(s[0])).push(site);
    });
    idx = { byEvent, effects, sitesByCont };
    return idx;
  }

  function effectText(list) {
    const tr = list.find((e) => e.kind === 'tr');
    if (tr) return tr.v && tr.v.map !== undefined && tr.v.map !== here() ? `opens the way to ${gamedata.mapName(tr.v.map)}` : 'lets you through';
    const item = list.find((e) => e.kind === 'i' && (e.v === null || e.v > 0));
    if (item) return `gives you the ${gamedata.itemName(Number(item.key.slice(1)))}`;
    return 'moves the story on';
  }

  // Everything each effectful branch of this event needs, scored: fewer missing first,
  // the one the current objective's plan uses first of all.
  function candidates(mapId, evId, planSites) {
    const { byEvent, sitesByCont, effects } = index();
    const ctx = { map: mapId, ev: evId };
    const out = [];
    for (const ci of byEvent.get(`${mapId}:${evId}`) || []) {
      for (const site of sitesByCont.get(ci) || []) {
        const l = planner.localRequirements(site);
        const unmet = l.req.filter((r) => world.test(r, ctx) === false);
        const uses = itemsUsed({ setup: l.setup }, names);
        const missing = uses.filter((u) => !u.have);
        out.push({ site, unmet, uses, missing, choose: l.choices.map(names.choiceLabel).filter(Boolean),
          n: unmet.length + missing.length, fx: effects.get(site), inPlan: planSites.has(site) });
      }
    }
    const rank = (c) => (c.inPlan ? 0 : 1000) + (c.n === 0 && !c.uses.length && !c.choose.length ? 500 : 0) +
      c.n * 10 + (c.fx.some((e) => e.kind === 'tr' || e.kind === 'i') ? 0 : 1);
    return out.sort((a, b) => rank(a) - rank(b));
  }

  function explainEvent(mapId, evId) {
    const obj = quest.current();
    const plan = obj && !obj.done ? planner.plan(obj.goal) : null;
    const planSites = new Set(plan ? plan.actions.filter((a) => a.type === 'run').map((a) => a.site) : []);
    const next = plan && plan.actions[0] ? describeAction(plan.actions[0], names).text : null;
    const ev = mapId === here() && $gameMap.event(evId);
    // Its look: the page showing now when on this map, else its first page.
    const pages = (index().byEvent.get(`${mapId}:${evId}`) || []).map((ci) => graph.conts[ci]);
    const page = pages.find((c) => ev && c.pg === ev._pageIndex) || pages[0];
    const label = eventLabel(page && page.img);
    const best = candidates(mapId, evId, planSites)[0];
    const ctx = { map: mapId, ev: evId };
    // The arrow marks this thing when it is what you should use; otherwise your real next step.
    const self = () => (ev ? { x: ev._realX, y: ev._realY } : null);
    const toNext = (plan && targetFor(plan.actions[0])) || self;
    const hint = { kind: 'event', map: mapId, ev: evId, label, next, target: toNext };

    if (!best || (best.n === 0 && !best.uses.length && !best.choose.length)) {
      hint.blocked = false;
      hint.does = null;
      hint.needs = [];
      log.info('explain: nothing more here', { map: mapId, ev: evId });
      return hint;
    }
    hint.blocked = best.n > 0;
    hint.inPlan = best.inPlan;
    if (best.inPlan) hint.target = self;
    hint.does = effectText(best.fx);
    // Things you can hold (items, money) are always named. Story progress is spelled
    // out only when this is part of your objective; otherwise it simply opens later.
    const needs = [];
    const seen = new Set();
    let story = 0;
    for (const r of best.unmet) {
      const d = describeNeed(r, names);
      if (!d && !best.inPlan) { story++; continue; }
      const how = d && d.have ? null : howToGet(r, ctx, ctx);
      if (!d && !how) continue;                                   // nothing a player could do about it
      const text = d ? d.text : `first: ${how}`;
      const key = `${text}|${how}`;
      if (seen.has(key)) continue;
      seen.add(key);
      needs.push({ text, have: d ? d.have : false, how: d ? how : null });
    }
    hint.later = story > 0;
    for (const u of best.missing) needs.push({ text: `the ${u.name}`, have: false, how: howToGet([C.ITEM, u.id]) });
    hint.needs = needs.slice(0, 4);
    hint.uses = best.uses;
    hint.choose = best.choose;
    log.info('explain', { map: mapId, ev: evId, site: best.site, blocked: hint.blocked, does: hint.does, needs: hint.needs, uses: best.uses, choose: best.choose });
    return hint;
  }

  // ---------------------------------------------------------------- marker target
  // Where the marker goes for a step: the event itself on its map; elsewhere, the
  // next door on the way there. The route is worked out once per map.
  function targetFor(a) {
    if (!a || a.type !== 'run' || a.entry.kind !== 'page') return null;
    const e = a.entry;
    let routeFrom = null, door = null;
    return () => {
      if (here() === e.map) {
        const ev = $gameMap.event(e.ev);
        return ev ? { x: ev._realX, y: ev._realY } : { x: e.x, y: e.y };
      }
      if (routeFrom !== here()) {
        routeFrom = here();
        const chain = router.chainTo(e.map);
        door = chain && chain[0];
      }
      if (!door) return null;
      const dev = $gameMap.event(door.ev);
      return dev ? { x: dev._realX, y: dev._realY } : { x: door.x, y: door.y };
    };
  }

  // ---------------------------------------------------------------- showing
  let shown = null;
  let since = 0, lastMap = null, wasBusy = false;

  function show(hint) {
    shown = hint;
    marker.set(hint && hint.target ? hint.target : null);
    since = 0;
  }

  function hide() {
    if (shown) log.info('hint hidden');
    shown = null;
    marker.clear();
  }

  // Keep an objective hint current: after a map change, an event, or a while.
  function refresh() {
    if (!shown || shown.kind !== 'objective') return;
    const before = shown.now && shown.now.text;
    const next = forObjective();
    show(next);
    const now = next.now && next.now.text;
    if (now !== before && onUpdate) onUpdate(next, before);
  }

  // Per map frame.
  function frame(scene) {
    marker.update(scene);
    if (!shown) return;
    const busy = $gameMap.isEventRunning();
    const changed = here() !== lastMap || (wasBusy && !busy) || ++since > REFRESH_FRAMES;
    lastMap = here();
    wasBusy = busy;
    if (changed && !busy) refresh();
  }

  // ---------------------------------------------------------------- stuck detection
  const pokes = new Map();       // "map:ev" -> {times, step}
  const nudged = new Map();      // "map:ev" -> time of last nudge
  function onPoke(ev) {
    if (ev._trigger > 2 || isAutopilotActive()) return;        // things you press or walk into, not cutscenes
    const key = `${ev._mapId}:${ev._eventId}`;
    const now = Date.now();
    const obj = quest.current();
    const stepNow = obj ? obj.step : null;
    const p = pokes.get(key);
    const rec = p && p.step === stepNow ? p : { times: [], step: stepNow };
    rec.times = rec.times.filter((t) => now - t < STUCK.withinMs).concat(now);
    pokes.set(key, rec);
    if (rec.times.length < STUCK.pokes || now - (nudged.get(key) || 0) < STUCK.quietMs) return;
    const hint = explainEvent(ev._mapId, ev._eventId);
    if (!hint.blocked) return;                                   // it isn't waiting on anything
    nudged.set(key, now);
    log.info('player seems stuck here', { map: ev._mapId, ev: ev._eventId, pokes: rec.times.length });
    if (onStuck) onStuck(hint);
  }

  function install() {
    wrap(Game_Event.prototype, 'start', (original) => function () {
      const r = original.apply(this, arguments);
      try { onPoke(this); } catch (e) { log.warn('stuck detection failed', e); }
      return r;
    });
  }

  return { forObjective, explainEvent, show, hide, refresh, frame, install, isShown: () => !!shown, current: () => shown };
}

module.exports = { createHints, STUCK };
