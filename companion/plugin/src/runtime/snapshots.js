'use strict';
// In-memory undo points: the full game state, taken with the engine's own save
// serialiser before the companion changes anything.
/* global DataManager, JsonEx, $gameSystem, $gamePlayer, $gameMap */

const { inGame } = require('./scene');
const L = require('./log').scope('undo');

const LIMIT = 6;
const list = [];

function take(label) {
  L.info('undo point taken', { label });
  list.unshift({ label, at: new Date(), data: JsonEx.stringify(DataManager.makeSaveContents()) });
  list.length = Math.min(list.length, LIMIT);
}

function restore(index) {
  const snap = list[index];
  if (!snap || !inGame()) { L.warn('undo point not restored', { index, exists: !!snap, inGame: inGame() }); return false; }
  L.info('undo point restored', { index, label: snap.label });
  DataManager.extractSaveContents(JsonEx.parse(snap.data));
  $gameSystem.onAfterLoad();
  $gamePlayer.reserveTransfer($gameMap.mapId(), $gamePlayer.x, $gamePlayer.y, $gamePlayer.direction(), 0);
  $gamePlayer.requestMapReload();
  return true;
}

const all = () => list.map(({ label, at }, index) => ({ label, at, index }));

module.exports = { take, restore, all };
