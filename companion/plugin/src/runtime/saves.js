'use strict';
// Save slots, and moving saves in and out of the app as one file.
//
// A Nadia+ save bundle is the game's own storage entries, verbatim:
//   { format: 'nadia-plus-saves', v: 1, exported, files: { 'RPG File2': <LZString base64>, … } }
// The PC tool `src/cli/export-saves.js` writes the same format from an adb backup.
/* global DataManager, StorageManager, SceneManager, Scene_Map, $gameSystem, $gamePlayer, $gameMap,
   LZString */

const { canLoad } = require('./scene');

const FORMAT = 'nadia-plus-saves';
const BACKUP_KEY = 'NadiaPlus Backup';
const KEY = /^RPG (File\d+|Global|Config)$/;

function storageKeys() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (KEY.test(k)) keys.push(k);
  }
  return keys.sort();
}

function bundle() {
  const files = {};
  for (const k of storageKeys()) files[k] = localStorage.getItem(k);
  return { format: FORMAT, v: 1, exported: new Date().toISOString(), files };
}

const exportText = () => JSON.stringify(bundle());

// Accepts a bundle, or a single desktop `.rpgsave` file (imported into `slot`).
function parseImport(text, slot) {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    const b = JSON.parse(trimmed);
    if (b.format !== FORMAT || !b.files) throw new Error('This is not a Nadia+ save file.');
    for (const [k, v] of Object.entries(b.files)) {
      if (!KEY.test(k) || !LZString.decompressFromBase64(v)) throw new Error(`Damaged entry: ${k}`);
    }
    return b.files;
  }
  const json = LZString.decompressFromBase64(trimmed);
  if (!json || !json.includes('"party"')) throw new Error('This is not a save file.');
  return { [`RPG File${slot}`]: trimmed };
}

// Writes the entries, keeping the previous ones for one-tap revert. Returns slot ids written.
function importFiles(files) {
  localStorage.setItem(BACKUP_KEY, exportText());
  for (const [k, v] of Object.entries(files)) localStorage.setItem(k, v);
  if (!files['RPG Global']) rebuildGlobalInfo(Object.keys(files));
  return Object.keys(files).map((k) => (k.match(/File(\d+)/) || [])[1]).filter(Boolean).map(Number);
}

const hasBackup = () => !!localStorage.getItem(BACKUP_KEY);

function revertImport() {
  const text = localStorage.getItem(BACKUP_KEY);
  if (!text) return false;
  const files = JSON.parse(text).files;
  for (const k of storageKeys()) if (!(k in files)) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(files)) localStorage.setItem(k, v);
  localStorage.removeItem(BACKUP_KEY);
  return true;
}

// The load screen lists slots from the global info entry; add imported slots to it.
function rebuildGlobalInfo(keys) {
  const info = DataManager.loadGlobalInfo() || [];
  for (const k of keys) {
    const id = Number((k.match(/File(\d+)/) || [])[1]);
    if (!id) continue;
    try {
      const contents = JSON.parse(LZString.decompressFromBase64(localStorage.getItem(k)));
      info[id] = info[id] || { globalId: DataManager._globalId, title: gameTitle(), characters: [], faces: [],
        playtime: contents.system && contents.system._framesOnSave ? formatFrames(contents.system._framesOnSave) : '',
        timestamp: Date.now() };
    } catch (e) { /* leave the slot out of the list */ }
  }
  DataManager.saveGlobalInfo(info);
}

const gameTitle = () => (window.$dataSystem ? window.$dataSystem.gameTitle : '');
function formatFrames(frames) {
  const s = Math.floor(frames / 60), pad = (n) => String(n).padStart(2, '0');
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

// Slots as the load screen sees them.
function slots() {
  const info = DataManager.loadGlobalInfo() || [];
  const out = [];
  for (let id = 1; id <= DataManager.maxSavefiles(); id++) {
    if (StorageManager.exists(id)) out.push({ id, playtime: info[id] && info[id].playtime, timestamp: info[id] && info[id].timestamp });
  }
  return out;
}

function saveTo(id) {
  $gameSystem.onBeforeSave();
  return DataManager.saveGame(id);
}

function loadFrom(id) {
  if (!canLoad() || !DataManager.loadGame(id)) return false;
  $gameSystem.onAfterLoad();
  if ($gameSystem.versionId() !== window.$dataSystem.versionId) {
    $gamePlayer.reserveTransfer($gameMap.mapId(), $gamePlayer.x, $gamePlayer.y);
    $gamePlayer.requestMapReload();
  }
  SceneManager.goto(Scene_Map);
  return true;
}

module.exports = { exportText, parseImport, importFiles, hasBackup, revertImport, slots, saveTo, loadFrom };
