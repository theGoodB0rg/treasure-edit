'use strict';
// Live editing of money, items, switches and variables. Semantic edits go through
// the repo's patch model (src/model/nadia.js), so a patch file means the same thing
// whether applied to a backup on the PC or to the running game.
/* global $gameParty, $gameVariables, $gameSwitches, $gameMap, $dataItems, $dataSystem */
const model = require('../../../../src/model/nadia.js');
const config = require('../../../../config/nadia.json');

const liveStore = {
  setGold: (n) => $gameParty.gainGold(n - $gameParty.gold()),
  setVariable: (id, v) => $gameVariables.setValue(id, v),
  setSwitch: (id, b) => $gameSwitches.setValue(id, b),
  itemCount: (id) => $gameParty.numItems($dataItems[id]),
  setItemCount: (id, n) => $gameParty.gainItem($dataItems[id], n - $gameParty.numItems($dataItems[id])),
};

function applyPatch(patch) {
  model.apply(patch, liveStore, config);
  $gameMap.requestRefresh();
}

// The game keeps its own money variable (what the HUD shows) alongside party gold.
const money = () => Number($gameVariables.value(config.fields.money.variables[0])) || $gameParty.gold();
const setMoney = (n) => applyPatch({ money: Math.max(0, Math.floor(n)) });

// Items with a name, owned first, then by name.
function items(query = '') {
  const q = query.trim().toLowerCase();
  const out = [];
  for (const it of $dataItems) {
    if (!it || !it.name || it.name.startsWith('-')) continue;
    if (q && !it.name.toLowerCase().includes(q)) continue;
    out.push({ id: it.id, name: it.name, icon: it.iconIndex, description: it.description, count: liveStore.itemCount(it.id) });
  }
  return out.sort((a, b) => (b.count > 0) - (a.count > 0) || a.name.localeCompare(b.name));
}

function setItemCount(id, n) {
  liveStore.setItemCount(id, Math.max(0, Math.min(99, n)));
  $gameMap.requestRefresh();
}

// Named switches and variables matching a query (name or id).
function flags(query) {
  const q = query.trim().toLowerCase();
  if (q.length < 2 && !/^\d+$/.test(q)) return [];
  const out = [];
  const scan = (names, kind) => names.forEach((name, id) => {
    if (!name || (!name.toLowerCase().includes(q) && String(id) !== q)) return;
    out.push({ kind, id, name, value: kind === 'switch' ? $gameSwitches.value(id) : $gameVariables.value(id) });
  });
  scan($dataSystem.switches, 'switch');
  scan($dataSystem.variables, 'variable');
  return out.slice(0, 80);
}

function setFlag(kind, id, value) {
  if (kind === 'switch') liveStore.setSwitch(id, !!value);
  else liveStore.setVariable(id, value);
  $gameMap.requestRefresh();
}

module.exports = { applyPatch, money, setMoney, items, setItemCount, flags, setFlag };
