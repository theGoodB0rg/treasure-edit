'use strict';
// Goal-regression planner over the quest graph.
//
// A goal is a condition (see conditions.js). The planner finds event commands that
// make it true ("achievers"), then recursively plans whatever those commands need:
// their event page conditions, the branch conditions on the path to the command,
// and, for common events, a caller that reaches them. The result is an ordered list
// of actions:
//   {type:'run', entry, choices, setup, site, why}  run an event page / common event
//   {type:'force', cond, ctx}                        set state directly (no event achieves it)
// `setup` lists conditions the executor arranges right before the run, the way a
// player would: answer an item prompt, stand on a tile, push a statue into place,
// be on a map. `choices` are the menu picks along the path to the effect.
//
// The planner is pure: the live game is reached only through `world.test(cond, ctx)`
// (true | false | null when unknown) and `world.value(cond)` (current value for
// variable goals). The executor re-plans after every action, so plans only need to
// be good, not complete: a "repeat" achiever (e.g. +1 to a counter) is run once and
// the next plan runs it again.
const C = require('./conditions');

const MAX_DEPTH = 40;
const MAX_ACHIEVERS = 10;
const COST_RUN = 1;
const COST_FORCE = 100;
const COST_UNKNOWN = 3;

function createPlanner(graph, world, opts = {}) {
  const excludedMaps = new Set(opts.excludedMaps || []);
  const itemInputs = new Set((graph.inputs && graph.inputs.item) || []);
  const numberInputs = new Set((graph.inputs && graph.inputs.number) || []);
  const conts = graph.conts, sites = graph.sites, paths = graph.paths, fx = graph.fx;

  const contOf = (site) => conts[sites[site][0]];
  const avoid = opts.avoid || new Set();                         // sites that failed at run time
  const usable = (site) => {
    if (avoid.has(site)) return false;
    const c = contOf(site);
    return c.t !== 'm' || !excludedMaps.has(c.map);
  };

  // Conditions that must hold for a command to execute, in its own container, split
  // into story requirements (planned), run setup (arranged on the spot) and choices.
  // Setup entries that test prompt variables form the prompt answers, in order.
  const localCache = new Map();
  function localRequirements(site) {
    if (!localCache.has(site)) localCache.set(site, computeLocal(site));
    const l = localCache.get(site);
    return { req: l.req.slice(), setup: l.setup.slice(), choices: l.choices.slice() };
  }

  function computeLocal(site) {
    const [ci, , pi] = sites[site];
    const cont = conts[ci];
    const req = [], setup = [], choices = [];
    const need = (c) => {
      if (c[0] === C.VARIABLE && (itemInputs.has(c[1]) || numberInputs.has(c[1]))) {
        if (c[2] !== 0 || c[4] !== 0) return;                       // only "answer == X" is plannable
        setup.push(c);
        if (itemInputs.has(c[1]) && c[3] > 0) req.push([C.ITEM, c[3]]);   // you can only pick what you own
        return;
      }
      if (c[0] === C.POS) {                                         // "this event" -> its id
        setup.push(c[1] === 0 && cont.t === 'm' ? [C.POS, cont.ev, c[2], c[3], c[4]] : c);
        return;
      }
      if (c[0] === C.DATA && c[1] === 0) { setup.push(c); return; } // be on a map
      const parts = c[0] === C.VARIABLE && c[2] === 0 && c[4] === 0 && accumulate(c[1], c[3]);
      if (parts) {                                                  // e.g. a crafting recipe
        for (const p of parts) {
          const l = localRequirements(p);
          req.push(...l.req);
          setup.push(...l.setup);
        }
        return;
      }
      req.push(c);
    };
    cont.req.forEach(need);
    for (const e of paths[pi]) {
      if (e[0] === 'if') need(e[2] ? C.negate(e[1]) : e[1]);
      else if (e[0] === 'ch') choices.push({ cont: ci, cmd: e[1], n: e[2] });
    }
    return { req, setup, choices };
  }

  // Accumulator variables are reset to 0 and then built up by constant additions,
  // each behind its own condition (a crafting shrine adds one code per ingredient).
  // Returns the add sites (at most 4, repeats allowed) whose sum is `target`, or null
  // when the variable is not an accumulator or a single write already reaches it.
  const accCache = new Map();
  function accumulate(id, target) {
    const key = id + ':' + target;
    if (accCache.has(key)) return accCache.get(key);
    const writes = fx['v' + id] || [];
    const adds = new Map();                                         // value -> site
    let resets = false;
    for (const [site, v] of writes) {
      if (v.op === 0 && v.val === target) { accCache.set(key, null); return null; }
      if (v.op === 0 && v.val === 0) resets = true;
      else if (v.op === 1 && v.val > 0 && usable(site) && !adds.has(v.val)) adds.set(v.val, site);
    }
    let found = null;
    if (resets && adds.size) {
      const vals = [...adds.keys()];
      const pairs = new Map();
      for (let i = 0; i < vals.length; i++)
        for (let j = i; j < vals.length; j++) pairs.set(vals[i] + vals[j], [vals[i], vals[j]]);
      if (adds.has(target)) found = [target];
      else if (pairs.has(target)) found = pairs.get(target);
      else {
        for (const v of vals) if (pairs.has(target - v)) { found = [v, ...pairs.get(target - v)]; break; }
        if (!found) for (const [s, pr] of pairs) if (pairs.has(target - s)) { found = [...pr, ...pairs.get(target - s)]; break; }
      }
    }
    const result = found && found.map((v) => adds.get(v));
    accCache.set(key, result);
    return result;
  }

  // Event commands whose effect would make `cond` true.
  function achievers(cond, ctx) {
    let neg = false;
    if (cond[0] === 'not') { neg = true; cond = cond[1]; }
    const out = [];
    const add = (list, accept) => {
      for (const [site, v] of list || []) {
        if (!usable(site)) continue;
        const how = accept(v, site);
        if (how) out.push({ site, how });
      }
    };
    switch (cond[0]) {
      case C.SWITCH: {
        const want = cond[2] === 0;
        add(fx['s' + cond[1]], (v) => v === want && 'once');
        break;
      }
      case C.SELF: {
        const want = cond[2] === 0;
        add(fx['ss' + cond[1]], (v, site) => {
          const c = contOf(site);
          // Self switches inside common events act on the calling event; accept them
          // only when we know nothing better (they are resolved at run time).
          if (c.t === 'm') return c.map === ctx.map && c.ev === ctx.ev && v === want && 'once';
          return v === want && 'once';
        });
        break;
      }
      case C.VARIABLE: {
        const current = world.value ? world.value(cond) : undefined;
        add(fx['v' + cond[1]], (v) => C.variableStepHelps(cond, v.op, v.val, current));
        break;
      }
      case C.ITEM:
        add(fx['i' + cond[1]], (v) => (neg ? v !== null && v < 0 : v === null || v > 0) && 'once');
        break;
      case C.GOLD:
        if (cond[2] === 0) add(fx.g, (v) => v !== null && v > 0 && 'repeat');
        break;
      case C.QTY:
        if (cond[1] === 0) add(fx['i' + cond[2]], (v) => (v === null || v > 0) && 'repeat');
        break;
    }
    return out;
  }

  const forceable = (cond) => C.satisfy(cond) !== null;

  const condKey = (cond, ctx) => JSON.stringify(cond) + (cond[0] === C.SELF ? `@${ctx.map}:${ctx.ev}` : '');

  function plan(goal, ctx = {}) {
    const memo = new Map();
    const stack = new Set();

    // Results carry `cut` when a cycle or the depth limit truncated the search below
    // them; those are not memoised, so a later, shallower visit can do better.
    function solveCond(cond, ctx, depth) {
      const t = world.test(cond, ctx);
      if (t === true) return { cost: 0, actions: [] };
      if (t === null) return { cost: COST_UNKNOWN, actions: [] };     // can't tell; let the run decide
      const key = condKey(cond, ctx);
      if (memo.has(key)) return memo.get(key);
      if (stack.has(key) || depth > MAX_DEPTH) return { ...fallback(cond, ctx), cut: true };
      stack.add(key);
      let best = null;
      const cands = achievers(cond, ctx)
        .map((a) => ({ ...a, pre: quickUnmet(a.site, ctx) }))
        .sort((a, b) => a.pre - b.pre)
        .slice(0, MAX_ACHIEVERS);
      for (const a of cands) {
        const r = solveSite(a.site, ctx, depth + 1, cond);
        if (r && (!best || r.cost < best.cost)) best = r;
        if (best && best.cost <= COST_RUN) break;
      }
      stack.delete(key);
      const result = best && best.cost < COST_FORCE ? best : cheaper(best, fallback(cond, ctx));
      if (!result.cut) memo.set(key, result);
      return result;
    }

    const cheaper = (a, b) => (!a ? b : a.cost <= b.cost ? a : b);

    function fallback(cond, ctx) {
      if (!forceable(cond)) return { cost: COST_FORCE * 2, actions: [], blocked: [cond] };
      return { cost: COST_FORCE, actions: [{ type: 'force', cond, ctx }] };
    }

    // Cheap estimate used to order candidates: unmet local requirements.
    function quickUnmet(site, ctx) {
      const c = contOf(site);
      const local = c.t === 'm' ? { map: c.map, ev: c.ev } : ctx;
      let n = 0;
      for (const r of localRequirements(site).req) if (world.test(r, local) === false) n++;
      if (c.trig === 4) n += 0.25;              // prefer pages a player would trigger over parallel loops
      if (c.t === 'c' && !c.trig) n += 0.5;     // needs a caller
      return n;
    }

    // Plan everything needed to execute `site`, ending with the run action.
    function solveSite(site, ctx, depth, goal) {
      const c = contOf(site);
      const { req, setup, choices } = localRequirements(site);
      let entry, local = ctx, pre = { cost: 0, actions: [], blocked: [] };

      if (c.t === 'm') {
        local = { map: c.map, ev: c.ev };
        entry = { kind: 'page', map: c.map, ev: c.ev, pg: c.pg, x: c.x, y: c.y, trig: c.trig, name: c.name, img: c.img };
      } else if (c.trig) {
        entry = { kind: 'ce', ce: c.ce, name: c.name };
      } else {
        const caller = bestCaller(c.ce, ctx, depth);
        if (caller) {
          pre = caller.pre;
          entry = caller.entry;
          local = caller.ctx;
          choices.unshift(...caller.choices);
          setup.unshift(...caller.setup);
        } else {
          // Reached from a menu, a screen button or a script rather than an event
          // (the phone's item menu, for one): run it directly, as that menu would.
          entry = { kind: 'ce', ce: c.ce, name: c.name };
          pre = { cost: COST_UNKNOWN, actions: [] };
        }
      }

      let cost = pre.cost + COST_RUN, cut = !!pre.cut;
      const actions = pre.actions.slice();
      const blocked = (pre.blocked || []).slice();
      for (const r of req) {
        const s = solveCond(r, local, depth + 1);
        cost += s.cost;
        cut = cut || !!s.cut;
        actions.push(...s.actions);
        if (s.blocked) blocked.push(...s.blocked);
      }
      actions.push({ type: 'run', entry, choices, setup, site, why: goal });
      return { cost, actions, blocked, cut };
    }

    // The cheapest way to get common event `ce` called, as {entry, ctx, choices, pre}.
    function bestCaller(ce, ctx, depth) {
      const key = 'ce' + ce;
      if (stack.has(key) || depth > MAX_DEPTH) return null;
      stack.add(key);
      let best = null;
      const callers = (fx[key] || []).filter((x) => usable(x[0]))
        .map(([site]) => ({ site, pre: quickUnmet(site, ctx) }))
        .sort((a, b) => a.pre - b.pre)
        .slice(0, MAX_ACHIEVERS);
      for (const { site } of callers) {
        const r = solveSite(site, ctx, depth + 1, null);
        if (!r) continue;
        if (!best || r.cost < best.pre.cost + 1) {
          const run = r.actions.pop();                       // the caller's own run becomes our entry
          best = { entry: run.entry, choices: run.choices, setup: run.setup, ctx: entryCtx(run.entry, ctx),
            pre: { cost: r.cost - COST_RUN, actions: r.actions, blocked: r.blocked, cut: r.cut } };
        }
      }
      stack.delete(key);
      return best;
    }

    const res = solveCond(goal, ctx, 0);
    const forced = res.actions.filter((a) => a.type === 'force');
    return { goal, ok: !(res.blocked && res.blocked.length), cost: res.cost,
      actions: res.actions, forced, blocked: res.blocked || [] };
  }

  const entryCtx = (entry, ctx) => (entry.kind === 'page' ? { map: entry.map, ev: entry.ev } : ctx);

  return { plan, achievers, localRequirements };
}

// The map an action happens on: the event's map, or one its setup names (a common
// event that must run on a certain map); otherwise wherever the player is.
function actionMap(action, currentMap) {
  if (action.entry && action.entry.kind === 'page') return action.entry.map;
  const m = (action.setup || []).find((c) => c[0] === C.DATA && c[1] === 0);
  return m ? C.satisfy(m, currentMap).value : currentMap;
}

module.exports = { createPlanner, actionMap };
