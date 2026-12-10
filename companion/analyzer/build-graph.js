'use strict';
// Builds the quest graph the in-game companion uses to plan and execute objectives.
//
//   node build-graph.js <game data dir> <out file>
//
// The graph is a static index of the game's event data:
//   conts  - every command container: one per event page, one per common event.
//            Each carries `req`: its activation conditions, written as Conditional
//            Branch (code 111) parameter arrays so one evaluator handles everything.
//   paths  - de-duplicated branch paths (see event-walker.js).
//   sites  - [containerIndex, commandIndex, pathIndex]: a command and how to reach it.
//   fx     - effect key -> [[siteIndex, value], ...]: who changes what (see effectsOf).
//   maps   - id -> {n: editor name, d: display name}.
//   inputs - variables filled by Select Item / Input Number prompts.
const fs = require('fs');
const path = require('path');
const { walk, effectsOf, derive } = require('./event-walker');

function readJson(dir, name) {
  return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8').replace(/^﻿/, ''));
}

// Page conditions -> Conditional Branch parameter arrays.
function pageReq(c) {
  const r = [];
  if (c.switch1Valid) r.push([0, c.switch1Id, 0]);
  if (c.switch2Valid) r.push([0, c.switch2Id, 0]);
  if (c.variableValid) r.push([1, c.variableId, 0, c.variableValue, 1]);
  if (c.selfSwitchValid) r.push([2, c.selfSwitchCh, 0]);
  if (c.itemValid) r.push([8, c.itemId]);
  if (c.actorValid) r.push([4, c.actorId, 0]);
  return r;
}

function build(dataDir) {
  const system = readJson(dataDir, 'System.json');
  const infos = readJson(dataDir, 'MapInfos.json');
  const commons = readJson(dataDir, 'CommonEvents.json');

  const conts = [], sites = [], paths = [], fx = {};
  const pathIds = new Map();
  const internPath = (p) => {
    const key = JSON.stringify(p);
    let id = pathIds.get(key);
    if (id === undefined) { id = paths.length; paths.push(p); pathIds.set(key, id); }
    return id;
  };
  // Variables the player fills through a prompt: Select Item (104) and Input Number
  // (103). Events test them right after the prompt ("use item X here"), so the
  // executor answers the prompt instead of treating them as story state.
  const itemInputs = new Set(), numberInputs = new Set();
  const index = (list, contIdx) => walk(list, (cmd, i, p) => {
    if (cmd.code === 104) itemInputs.add(cmd.parameters[0]);
    if (cmd.code === 103) numberInputs.add(cmd.parameters[0]);
    const effects = effectsOf(cmd);
    if (!effects.length) return;
    const site = sites.length;
    sites.push([contIdx, i, internPath(p)]);
    for (const e of effects) (fx[e.k] = fx[e.k] || []).push([site, e.v]);
  });

  const maps = {};
  for (const info of infos) {
    if (!info) continue;
    const file = `Map${String(info.id).padStart(3, '0')}.json`;
    if (!fs.existsSync(path.join(dataDir, file))) continue;
    const map = readJson(dataDir, file);
    maps[info.id] = { n: info.name, d: map.displayName || '', w: map.width, h: map.height };
    for (const ev of map.events) {
      if (!ev) continue;
      ev.pages.forEach((pg, pi) => {
        const contIdx = conts.length;
        conts.push({ t: 'm', map: info.id, ev: ev.id, pg: pi, x: ev.x, y: ev.y, trig: pg.trigger,
          name: ev.name, req: pageReq(pg.conditions), through: pg.through || undefined,
          img: (pg.image && pg.image.characterName) || undefined });   // picture file: tells a person from a door
        index(pg.list, contIdx);
      });
    }
  }
  for (const ce of commons) {
    if (!ce) continue;
    const contIdx = conts.length;
    conts.push({ t: 'c', ce: ce.id, trig: ce.trigger, name: ce.name,
      req: ce.trigger ? [[0, ce.switchId, 0]] : [] });
    index(ce.list, contIdx);
  }

  deriveGlobally(conts, paths, sites, fx);
  const hint = commons.find((c) => c && /^hint system$/i.test(c.name));
  // The game's own "skip dialogue" flag, as set by its Skip button event.
  const skip = commons.find((c) => c && /^skip message$/i.test(c.name));
  const skipCmd = skip && skip.list.find((c) => c.code === 121 && c.parameters[2] === 0);
  return {
    v: 1,
    versionId: system.versionId,
    title: system.gameTitle,
    hintCe: hint ? hint.id : null,
    skipSwitch: skipCmd ? skipCmd.parameters[0] : null,
    inputs: { item: [...itemInputs].sort((a, b) => a - b), number: [...numberInputs].sort((a, b) => a - b) },
    maps, ...prune(conts, sites), paths, fx,
  };
}

// A variable that only ever holds one game-data value (e.g. "event 19's x", copied
// by a parallel event) is rewritten everywhere it is tested, not just in the list that
// copies it (event-walker handles that case).
function deriveGlobally(conts, paths, sites, fx) {
  const sources = new Map();
  for (const key of Object.keys(fx)) {
    if (key[0] !== 'v') continue;
    let src = null, ok = true;
    for (const [site, v] of fx[key]) {
      if (v.op !== 0 || !v.src) { ok = false; break; }
      let s = v.src;
      if (s[0] === 5 && s[1] === 0) {                       // "this event": pin it to the writer
        const c = conts[sites[site][0]];
        if (c.t !== 'm') { ok = false; break; }
        s = [5, c.ev, s[2]];
      }
      if (src && JSON.stringify(src) !== JSON.stringify(s)) { ok = false; break; }
      src = s;
    }
    if (ok && src) sources.set(Number(key.slice(1)), src);
  }
  const rewrite = (c) => {
    if (c[0] !== 1 || c[2] !== 0 || !sources.has(c[1])) return c;
    return derive(sources.get(c[1]), c[4], c[3]) || c;
  };
  for (const p of paths) for (const e of p) if (e[0] === 'if') e[1] = rewrite(e[1]);
  for (const c of conts) c.req = c.req.map(rewrite);
}

// Drop containers no site refers to and renumber the rest.
function prune(conts, sites) {
  const keep = new Map();
  for (const s of sites) if (!keep.has(s[0])) keep.set(s[0], 0);
  const kept = [];
  [...keep.keys()].sort((a, b) => a - b).forEach((old) => { keep.set(old, kept.length); kept.push(conts[old]); });
  return { conts: kept, sites: sites.map(([c, i, p]) => [keep.get(c), i, p]) };
}

if (require.main === module) {
  const [dataDir, outFile] = process.argv.slice(2);
  if (!dataDir || !outFile) {
    console.error('usage: node build-graph.js <game data dir> <out file>');
    process.exit(2);
  }
  const graph = build(dataDir);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(graph));
  const kb = (fs.statSync(outFile).size / 1024).toFixed(0);
  console.log(`quest graph: ${Object.keys(graph.maps).length} maps, ${graph.conts.length} containers, ` +
    `${graph.sites.length} sites, ${graph.paths.length} paths, ${Object.keys(graph.fx).length} effect keys -> ${outFile} (${kb} KB)`);
}

module.exports = { build };
