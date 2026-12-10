'use strict';
// Print the hint the app would give, offline, from a save: the same planner and the
// same wording (core/describe.js), with names read from the game's data files.
//   node test/hint-cli.js <game data dir> <questgraph.json> <saves bundle> [slot key] [--all]
// --all prints the hint for every objective from this save on (a wording check).
const fs = require('fs');
const path = require('path');
const { decodeSlot, saveWorld } = require('./save-world');
const { createPlanner, actionMap } = require('../plugin/src/core/planner');
const { currentObjective, ladderSteps, cleanText } = require('../plugin/src/core/objective');
const { negate } = require('../plugin/src/core/conditions');
const { excludedMapIds } = require('../plugin/src/core/maps');
const { describeAction, describeNeed, mapLabel } = require('../plugin/src/core/describe');

const [dataDir, graphFile, bundleFile, slotArg, flag] = process.argv.slice(2);
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const graph = read(graphFile);
const items = read(path.join(dataDir, 'Items.json'));
const commons = read(path.join(dataDir, 'CommonEvents.json'));
const slot = slotArg && slotArg !== '--all' ? slotArg : 'RPG File2';
const save = decodeSlot(read(bundleFile), slot);
const world = saveWorld(save);
const planner = createPlanner(graph, world, { excludedMaps: excludedMapIds(graph.maps) });

const mapFiles = new Map();
const mapData = (id) => {
  if (!mapFiles.has(id)) mapFiles.set(id, read(path.join(dataDir, `Map${String(id).padStart(3, '0')}.json`)));
  return mapFiles.get(id);
};
const itemCount = (id) => (save.party._items && save.party._items[id]) || 0;
const names = {
  mapName: (id) => mapLabel(graph.maps[id]),
  itemName: (id) => (items[id] && items[id].name ? cleanText(items[id].name) : `item #${id}`),
  itemCount,
  gold: () => save.party._gold,
  isItemPrompt: (v) => (graph.inputs.item || []).includes(v),
  choiceLabel: (ch) => {
    const c = graph.conts[ch.cont];
    const list = c.t === 'c' ? commons[c.ce].list : mapData(c.map).events[c.ev].pages[c.pg].list;
    const cmd = list[ch.cmd];
    return cmd && cmd.code === 102 && ch.n >= 0 ? cleanText(String(cmd.parameters[0][ch.n])) : null;
  },
};

const here = save.map._mapId;
function show(goal, title) {
  const p = planner.plan(goal);
  console.log(`\n${title}`);
  p.actions.slice(0, 3).forEach((a, i) => {
    const d = describeAction(a, names);
    const m = actionMap(a, here);
    const gets = a.why && describeNeed(a.why, names);
    const extra = [
      a.type === 'run' && a.entry.kind !== 'ce' ? `@ ${m === here ? 'here' : names.mapName(m)}` : null,
      d.uses.length ? `use ${d.uses.map((u) => `${u.name} ${u.have ? '✓' : '✗'}`).join(', ')}` : null,
      d.choose.length ? `pick ${d.choose.map((c) => `“${c}”`).join(', ')}` : null,
      gets && gets.item ? `gets ${gets.text}` : null,
    ].filter(Boolean).join(' · ');
    console.log(`  ${i ? 'then' : 'NOW '} ${d.text}${extra ? `   [${extra}]` : ''}`);
  });
  if (!p.actions.length) console.log('  (no plan)');
}

const ladder = commons[graph.hintCe].list;
const obj = currentObjective(ladder, (c) => world.test(c));
console.log(`save ${slot}: map ${here} (${names.mapName(here)})`);
if (!obj || obj.done) { console.log('ladder finished'); process.exit(0); }
show(obj.goal, `objective ${obj.step + 1}/${obj.steps}: ${obj.text}`);
if (flag === '--all' || slotArg === '--all') {
  ladderSteps(ladder).forEach((s, i) => { if (i > obj.step) show(negate(s.cond), `objective ${i + 1}`); });
}
