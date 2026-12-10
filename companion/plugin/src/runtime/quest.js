'use strict';
// The current objective (read from the game's hint ladder) and where it leads.
/* global $dataCommonEvents */
const { currentObjective } = require('../core/objective');
const { mapLabel } = require('../core/describe');

function createQuest(graph, world, planner) {
  const ladder = () => $dataCommonEvents[graph.hintCe].list;

  const current = () => currentObjective(ladder(), (c) => world.test(c));

  // What the plan for the objective looks like, for display.
  function preview(objective) {
    if (!objective || objective.done) return null;
    const p = planner.plan(objective.goal);
    const runs = p.actions.filter((a) => a.type === 'run');
    const last = runs[runs.length - 1];
    const map = last && last.entry.kind === 'page' ? graph.maps[last.entry.map] : null;
    return {
      steps: p.actions.length,
      place: map ? mapLabel(map) : last ? 'Your phone' : null,
      skips: p.forced.length,
      possible: p.ok && p.actions.length > 0,
    };
  }

  return { current, preview };
}

module.exports = { createQuest };
