'use strict';
// Nadia+ companion: entry point. Loaded by the Android shell after the game's own
// scripts (see companion/android GameAssetServer), or by the PC dev server.
/* global $dataSystem */
const log = require('./runtime/log');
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
const settings = require('./ui/settings');
const solid = require('./runtime/solid');
const presets = require('@presets');

const VERSION = '1.1.0';
const L = log.scope('boot');

// Catch errors from the very first moment, including the game's own start-up.
log.install();

// The game adds its plugin scripts dynamically; hook the engine only after they have
// all run, so our wrappers sit on top of theirs.
const pageLoaded = () => new Promise((resolve) => {
  if (document.readyState === 'complete') resolve();
  else window.addEventListener('load', resolve, { once: true });
});

async function boot() {
  await pageLoaded();
  L.info(`Nadia+ ${VERSION} starting`, { url: location.href });
  hooks.install();
  log.installEngine();
  solid.state.enabled = settings.get('keepSolid');
  log.setMirror(settings.get('verboseLog') ? 'debug' : 'info');
  const res = await fetch('__companion__/questgraph.json');
  if (!res.ok) throw new Error(`questgraph.json: HTTP ${res.status}`);
  const graph = await res.json();
  L.info('quest graph loaded', { versionId: graph.versionId, gameVersionId: window.$dataSystem && $dataSystem.versionId });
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

  log.setContextProvider(() => autopilot.debugState());
  log.traceCalls('saves', saves, ['importFiles', 'revertImport', 'saveTo', 'loadFrom']);
  log.traceCalls('editor', editor, ['applyPatch', 'setMoney', 'setItemCount', 'setFlag']);

  app = createApp({ quest, autopilot, editor, saves, snapshots, host, presets, about, log, solid }, hooks.control);
  window.NadiaPlus = { app, autopilot, planner, quest, world, graph, log, version: VERSION };
  L.info('ready');
}

boot().catch((e) => { log.scope('boot').error('Nadia+ failed to start', e); log.flush(); });
