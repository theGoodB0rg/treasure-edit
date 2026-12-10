'use strict';
// Routes between maps through the doors and exits the player can use right now.
// Shared by the autopilot (to travel) and hints (to point at the next door).
/* global $gameMap */
const nav = require('./nav');

function createRouter({ graph, planner, world }) {
  const links = nav.buildLinks(graph);

  // Can this door be used now? On this map: its page is the one showing. Elsewhere:
  // the page's requirements hold, as far as can be told from here.
  function usable(l) {
    if (l.map === $gameMap.mapId()) {
      const ev = $gameMap.event(l.ev);
      return !!ev && ev._pageIndex === l.pg;
    }
    const ctx = { map: l.map, ev: l.ev };
    return planner.localRequirements(l.site).req.every((r) => world.test(r, ctx) !== false);
  }

  // Doors to take from here to `mapId`, in order, or null; [] when already there.
  const chainTo = (mapId) => nav.route(links, $gameMap.mapId(), mapId, usable);

  // The door the player comes in through when arriving at `mapId` (for warps), or null.
  function entranceTo(mapId) {
    const chain = chainTo(mapId);
    return chain && chain.length ? chain[chain.length - 1] : links.find((l) => l.to === mapId) || null;
  }

  return { links, usable, chainTo, entranceTo };
}

module.exports = { createRouter };
