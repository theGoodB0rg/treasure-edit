'use strict';
// Which screen the game is on. The game shows an intro map before the title
// (Scene_PretitleMap, a Scene_Map subclass): it is not gameplay, and its map data
// loads asynchronously, so nothing may touch game state while it runs.
/* global SceneManager, Scene_Map, Scene_Title, $gameMap */

const scene = () => SceneManager._scene;

// On the real game map with a game loaded.
const inGame = () => !!scene() && scene().constructor === Scene_Map && !!window.$gameMap && $gameMap.mapId() > 0;

// Somewhere a save can safely be loaded from: the title screen or the game map,
// with no scene change under way.
const canLoad = () => !SceneManager.isSceneChanging() && !!scene() &&
  (scene().constructor === Scene_Title || scene().constructor === Scene_Map);

module.exports = { inGame, canLoad };
