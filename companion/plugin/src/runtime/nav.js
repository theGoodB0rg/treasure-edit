'use strict';
// Navigation: tile paths on the current map and routes across maps.
/* global $gameMap, $gamePlayer */

const DIRS = [2, 4, 6, 8];
const DX = { 2: 0, 4: -1, 6: 1, 8: 0 };
const DY = { 2: 1, 4: 0, 6: 0, 8: -1 };
const REVERSE = { 2: 8, 4: 6, 6: 4, 8: 2 };

// Breadth-first search from the player to the nearest tile accepted by `isGoal`,
// using the engine's own passability (tiles, events, through flags).
// `blocked` holds steps ("x,y,d") that failed when actually tried: something the
// map data does not show (a moving NPC, a plugin's rule) is in the way there.
// Returns a list of directions, [] when already there, or null.
const edgeKey = (x, y, d) => `${x},${y},${d}`;
function pathTo(isGoal, blocked = null, limit = 40000) {
  const sx = $gamePlayer.x, sy = $gamePlayer.y, w = $gameMap.width();
  const key = (x, y) => y * w + x;
  if (isGoal(sx, sy)) return [];
  const prev = new Map([[key(sx, sy), null]]);
  const queue = [[sx, sy]];
  for (let head = 0; head < queue.length && prev.size < limit; head++) {
    const [x, y] = queue[head];
    for (const d of DIRS) {
      if (blocked && blocked.has(edgeKey(x, y, d))) continue;
      if (!$gamePlayer.canPass(x, y, d)) continue;
      const nx = $gameMap.roundXWithDirection(x, d), ny = $gameMap.roundYWithDirection(y, d);
      const k = key(nx, ny);
      if (prev.has(k)) continue;
      prev.set(k, [x, y, d]);
      if (isGoal(nx, ny)) {
        const dirs = [];
        for (let p = prev.get(k); p; p = prev.get(key(p[0], p[1]))) dirs.unshift(p[2]);
        return dirs;
      }
      queue.push([nx, ny]);
    }
  }
  return null;
}

// Goals for reaching a target tile: standing on it (touch events) or next to it,
// facing it (talking to someone).
function adjacentGoal(tx, ty) {
  return (x, y) => DIRS.some((d) => x + DX[d] === tx && y + DY[d] === ty);
}
const ontoGoal = (tx, ty) => (x, y) => x === tx && y === ty;

function directionTowards(x, y, tx, ty) {
  for (const d of DIRS) if (x + DX[d] === tx && y + DY[d] === ty) return d;
  return 0;
}

// Tiles the hero can stand on and walk away from (never inside an object).
const canLeave = (x, y) => DIRS.some((d) => $gamePlayer.canPass(x, y, d));
const solidEventAt = (x, y) => $gameMap.eventsXyNt(x, y).some((e) => e.isNormalPriority());

// The nearest tile (by steps on the grid) the hero could stand on and walk away from.
function nearestFreeTile(sx, sy, radius = 12) {
  for (let r = 1; r <= radius; r++) {
    let best = null;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.abs(dx) + Math.abs(dy) !== r) continue;
        const x = sx + dx, y = sy + dy;
        if (!$gameMap.isValid(x, y) || solidEventAt(x, y) || !canLeave(x, y)) continue;
        if (!best || Math.abs(dy) < Math.abs(best.dy)) best = { x, y, dy };   // prefer the same row
      }
    }
    if (best) return best;
  }
  return null;
}

// A free tile beside (tx, ty) for teleporting next to something.
// Returns {x, y, d}: the tile and the direction that faces the target from it.
// With nothing free beside it: the nearest free tile, never the target's own tile.
function freeTileNear(tx, ty) {
  for (const d of DIRS) {
    const x = tx + DX[d], y = ty + DY[d], face = REVERSE[d];
    if ($gameMap.isValid(x, y) && $gameMap.isPassable(x, y, face) && !$gameMap.eventsXyNt(x, y).length && canLeave(x, y)) return { x, y, d: face };
  }
  const near = nearestFreeTile(tx, ty);
  return near ? { x: near.x, y: near.y, d: directionTowards(near.x, near.y, tx, ty) || 2 } : { x: $gamePlayer.x, y: $gamePlayer.y, d: $gamePlayer.direction() };
}

// Map-to-map links from the quest graph: event pages that transfer the player.
function buildLinks(graph) {
  const links = [];
  for (const [site, v] of graph.fx.tr || []) {
    if (v.map === undefined) continue;                      // transfer target held in variables
    const c = graph.conts[graph.sites[site][0]];
    if (c.t !== 'm' || c.trig > 2 || c.map === v.map) continue;
    links.push({ site, map: c.map, ev: c.ev, pg: c.pg, x: c.x, y: c.y, trig: c.trig, to: v.map, tx: v.x, ty: v.y });
  }
  return links;
}

// Fewest-hops chain of links from one map to another, or null.
function route(links, from, to, usable) {
  if (from === to) return [];
  const byMap = new Map();
  for (const l of links) if (usable(l)) (byMap.get(l.map) || byMap.set(l.map, []).get(l.map)).push(l);
  const prev = new Map([[from, null]]);
  const queue = [from];
  for (let head = 0; head < queue.length; head++) {
    const m = queue[head];
    for (const l of byMap.get(m) || []) {
      if (prev.has(l.to)) continue;
      prev.set(l.to, l);
      if (l.to === to) {
        const chain = [];
        for (let p = l; p; p = prev.get(p.map)) chain.unshift(p);
        return chain;
      }
      queue.push(l.to);
    }
  }
  return null;
}

module.exports = { pathTo, edgeKey, canLeave, nearestFreeTile, adjacentGoal, ontoGoal, directionTowards, freeTileNear, buildLinks, route, DX, DY };
