'use strict';
// Show the current objective and the autopilot plan for a save, offline.
//   node test/plan-cli.js <game data dir> <questgraph.json> <saves bundle> [slot key] [--all]
// --all plans every ladder step from this save (a coverage check).
const fs = require('fs');
const path = require('path');
const { decodeSlot, saveWorld } = require('./save-world');
const { createPlanner } = require('../plugin/src/core/planner');
const { currentObjective, ladderSteps } = require('../plugin/src/core/objective');
const { negate } = require('../plugin/src/core/conditions');
const { excludedMapIds } = require('../plugin/src/core/maps');

const [dataDir, graphFile, bundleFile, slotArg, flag] = process.argv.slice(2);
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const graph = read(graphFile);
const system = read(path.join(dataDir, 'System.json'));
const items = read(path.join(dataDir, 'Items.json'));
const commons = read(path.join(dataDir, 'CommonEvents.json'));
const bundle = read(bundleFile);
const slot = slotArg && slotArg !== '--all' ? slotArg : 'RPG File2';
const world = saveWorld(decodeSlot(bundle, slot));
const planner = createPlanner(graph, world, { excludedMaps: excludedMapIds(graph.maps) });

function describe(c) {
  if (c[0] === 'not') return 'NOT ' + describe(c[1]);
  switch (c[0]) {
    case 0: return `switch ${c[1]} "${system.switches[c[1]]}" ${c[2] === 0 ? 'ON' : 'OFF'}`;
    case 1: return `var ${c[1]} "${system.variables[c[1]]}" ${['==', '>=', '<=', '>', '<', '!='][c[4]]} ${c[2] === 0 ? c[3] : 'var ' + c[3]}`;
    case 2: return `self switch ${c[1]} ${c[2] === 0 ? 'ON' : 'OFF'}`;
    case 7: return `gold ${['>=', '<=', '<'][c[2]]} ${c[1]}`;
    case 8: return `has item ${c[1]} "${items[c[1]] && items[c[1]].name}"`;
    default: return JSON.stringify(c);
  }
}
function describeAction(a) {
  if (a.type === 'force') return `FORCE ${describe(a.cond)}`;
  const e = a.entry;
  const where = e.kind === 'page' ? `map ${e.map} "${graph.maps[e.map].n}" event ${e.ev} "${e.name}" page ${e.pg + 1} @(${e.x},${e.y}) trig ${e.trig}`
    : `common event ${e.ce} "${e.name}"`;
  const ch = a.choices.length ? ` choices ${JSON.stringify(a.choices.map((c) => c.n))}` : '';
  return `RUN ${where}${ch}${a.why ? '  -> ' + describe(a.why) : ''}`;
}

const hint = commons[graph.hintCe].list;
const obj = currentObjective(hint, (c) => world.test(c));
console.log(`save ${slot}: map ${world.map._mapId} (${graph.maps[world.map._mapId].n})`);
if (!obj || obj.done) { console.log('ladder finished:', obj && obj.text); process.exit(0); }
console.log(`objective ${obj.step + 1}/${obj.steps}: ${obj.text}\n  goal: ${describe(obj.goal)}`);

if (flag === '--all' || slotArg === '--all') {
  const steps = ladderSteps(hint);
  let forced = 0, blocked = 0, ok = 0;
  const t0 = Date.now();
  for (const s of steps) {
    const p = planner.plan(negate(s.cond));
    if (p.blocked.length) blocked++; else if (p.forced.length) forced++; else ok++;
  }
  console.log(`all ${steps.length} steps planned in ${Date.now() - t0} ms: ${ok} by events only, ${forced} need a force, ${blocked} blocked`);
} else {
  const t0 = Date.now();
  const p = planner.plan(obj.goal);
  console.log(`plan (${Date.now() - t0} ms, cost ${p.cost}${p.blocked.length ? ', BLOCKED on ' + p.blocked.map(describe).join('; ') : ''}):`);
  p.actions.forEach((a, i) => console.log(`  ${i + 1}. ${describeAction(a)}`));
}
