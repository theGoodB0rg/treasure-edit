'use strict';
// Lookups into the game's data that several modules need: event command lists,
// menu labels, item and map names. One place, so they all read the data the same way.
/* global $dataMap, $dataCommonEvents, $dataItems, $gameMap, $gameParty */
const { cleanText } = require('../core/objective');
const { mapLabel } = require('../core/describe');

function createGameData(graph) {
  const itemInputs = new Set((graph.inputs && graph.inputs.item) || []);

  // The command list of a graph container, when its data is loaded (common events
  // always; map pages only for the current map).
  function listOf(cont) {
    if (cont.t === 'c') return $dataCommonEvents[cont.ce] && $dataCommonEvents[cont.ce].list;
    if (cont.map !== $gameMap.mapId() || !$dataMap || !$dataMap.events[cont.ev]) return null;
    const page = $dataMap.events[cont.ev].pages[cont.pg];
    return page && page.list;
  }

  // A planned menu pick ({cont, cmd, n}) as {options, n}: the menu's labels, which
  // identify it at run time. Null when its data is not loaded.
  function choiceMenu(choice) {
    const list = listOf(graph.conts[choice.cont]);
    const cmd = list && list[choice.cmd];
    return cmd && cmd.code === 102 ? { options: cmd.parameters[0], n: choice.n } : null;
  }

  function choiceLabel(choice) {
    const m = choiceMenu(choice);
    return m && m.n >= 0 && m.options[m.n] ? cleanText(String(m.options[m.n])) : null;
  }

  const mapName = (id) => mapLabel(graph.maps[id]);
  const itemName = (id) => {
    const it = $dataItems[id];
    return it && it.name ? cleanText(it.name) : `item #${id}`;
  };
  const itemCount = (id) => ($dataItems[id] ? $gameParty.numItems($dataItems[id]) : 0);

  // The `names` interface core/describe.js works through.
  const names = {
    mapName, itemName, itemCount, choiceLabel,
    gold: () => $gameParty.gold(),
    isItemPrompt: (varId) => itemInputs.has(varId),
  };

  return { listOf, choiceMenu, choiceLabel, mapName, itemName, itemCount, names };
}

module.exports = { createGameData };
