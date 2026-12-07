'use strict';
// Walk the hint ladder from a save to the end, planning each objective and applying
// the plan's intended effects to a simulated save. Reports how each step would be
// completed: by events only, or needing forced state. A coverage check for the planner.
//   node test/simulate.js <game data dir> <questgraph.json> <saves bundle> [slot]
const fs = require('fs'), path = require('path');
const { decodeSlot, saveWorld } = require('./save-world');
const { createPlanner } = require('../plugin/src/core/planner');
const { currentObjective } = require('../plugin/src/core/objective');
const { excludedMapIds } = require('../plugin/src/core/maps');
const [dataDir, graphFile, bundleFile, slot = 'RPG File2'] = process.argv.slice(2);
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const g = read(graphFile), sys = read(path.join(dataDir, 'System.json'));
const hint = read(path.join(dataDir, 'CommonEvents.json'))[g.hintCe].list;
const w = saveWorld(decodeSlot(read(bundleFile), slot));
const planner = createPlanner(g, w, { excludedMaps: excludedMapIds(g.maps) });
const d = (c) => (c[0] === 'not' ? 'NOT ' + d(c[1]) : c[0] === 0 ? `sw${c[1]} "${sys.switches[c[1]]}"` : c[0] === 1 ? `var${c[1]} "${sys.variables[c[1]]}"` : JSON.stringify(c));
let steps = 0, clean = 0, forcedSteps = 0, guard = 0;
const forcedOn = new Map();
const t0 = Date.now();
for (;;) {
  const o = currentObjective(hint, (c) => w.test(c));
  if (!o || o.done || ++guard > 2000) break;
  const p = planner.plan(o.goal);
  steps++;
  if (p.forced.length) {
    forcedSteps++;
    for (const f of p.forced) forcedOn.set(d(f.cond), (forcedOn.get(d(f.cond)) || 0) + 1);
  } else clean++;
  for (const a of p.actions) w.apply(a.type === 'force' ? a.cond : a.why || [0, 0, 0], a.ctx || {});
  w.apply(o.goal);
}
console.log(`${steps} objectives simulated in ${Date.now() - t0} ms: ${clean} completed by events alone, ${forcedSteps} needed forced state`);
console.log('most forced:', [...forcedOn].sort((a, b) => b[1] - a[1]).slice(0, 25));
