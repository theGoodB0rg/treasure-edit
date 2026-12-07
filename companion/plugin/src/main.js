'use strict';
// Nadia+ companion: entry point. Loaded by the Android shell after the game's own
// scripts (see companion/android GameAssetServer), or by the PC dev server.
/* global $dataSystem */
const hooks = require('./runtime/hooks');
const world = require('./runtime/world');
const snapshots = require('./runtime/snapshots');
const saves = require('./runtime/saves');
const editor = require('./runtime/editor');
const host = require('./runtime/host');
const { createQuest } = require('./runtime/quest');
const { createAutopilot } = require('./runtime/autopilot');
const { createPlanner } = require('./core/planner');
const { excludedMapIds } = require('./core/maps');
const { createApp } = require('./ui/app');
const presets = require('@presets');

const VERSION = '1.0.0';

// The game adds its plugin scripts dynamically; hook the engine only after they have
// all run, so our wrappers sit on top of theirs.
const pageLoaded = () => new Promise((resolve) => {
  if (document.readyState === 'complete') resolve();
  else window.addEventListener('load', resolve, { once: true });
});

async function boot() {
  await pageLoaded();
  hooks.install();
  const graph = await (await fetch('__companion__/questgraph.json')).json();
  const avoid = new Set();
  const planner = createPlanner(graph, world, { excludedMaps: excludedMapIds(graph.maps), avoid });
  const quest = createQuest(graph, world, planner);

  let app = null;
  const autopilot = createAutopilot({
    graph, planner, world, quest, snapshots, avoid,
    control: hooks.control,
    notify: (text, state) => { if (text) app.toast(text); if (state) app.showStatus(state); },
    onFinish: (r) => app.finished(r),
  });

  const about = () => {
    const stale = window.$dataSystem && $dataSystem.versionId !== graph.versionId;
    return `Nadia+ ${VERSION}${stale ? ' · The game was updated after this build; guidance may be off until it is rebuilt.' : ''}`;
  };

  app = createApp({ quest, autopilot, editor, saves, snapshots, host, presets, about }, hooks.control);
  window.NadiaPlus = { app, autopilot, planner, quest, world, graph, version: VERSION };
}

boot().catch((e) => console.error('Nadia+ failed to start:', e));
