'use strict';
// Maps the planner must never route through: developer test rooms and the bonus
// gallery, whose events set story switches wholesale for scene replays.
const EXCLUDED = /^(test map|debug map|template|bonus area)$/i;

function excludedMapIds(maps) {
  return Object.keys(maps).filter((id) => EXCLUDED.test(maps[id].n.trim())).map(Number);
}

module.exports = { excludedMapIds };
