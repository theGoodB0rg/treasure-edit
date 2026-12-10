'use strict';
// The hint marker: a bouncing arrow over a spot on the map and a pulsing ring on its
// tile. When the spot is off screen, the arrow sits at the screen edge and points
// towards it. Drawn as game sprites, so it scrolls with the map; hidden while an
// event or message runs, so it never covers a scene.
//
//   marker.set(() => ({x, y}) | null)   what to point at (map tiles, fractions ok)
//   marker.update(scene)                once per map frame
/* global Sprite, Bitmap, Graphics, $gameMap, $gameMessage */

const ARROW_W = 40, ARROW_H = 46, EDGE = 34;

function drawArrow() {
  const b = new Bitmap(ARROW_W, ARROW_H);
  const ctx = b._context || b.context;
  ctx.save();
  ctx.beginPath();                                   // a downward arrow
  ctx.moveTo(ARROW_W / 2, ARROW_H - 3);
  ctx.lineTo(3, ARROW_H / 2);
  ctx.lineTo(ARROW_W * 0.32, ARROW_H / 2);
  ctx.lineTo(ARROW_W * 0.32, 3);
  ctx.lineTo(ARROW_W * 0.68, 3);
  ctx.lineTo(ARROW_W * 0.68, ARROW_H / 2);
  ctx.lineTo(ARROW_W - 3, ARROW_H / 2);
  ctx.closePath();
  ctx.fillStyle = '#e9b54b';
  ctx.strokeStyle = '#1b1406';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  dirty(b);
  return b;
}

function drawRing(w, h) {
  const b = new Bitmap(w, h);
  const ctx = b._context || b.context;
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(w / 2, h / 2, w / 2 - 3, h / 2 - 3, 0, 0, Math.PI * 2);
  ctx.strokeStyle = '#e9b54b';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
  dirty(b);
  return b;
}

// Tell the engine a bitmap drawn by hand changed (MV versions differ).
function dirty(b) {
  if (b._setDirty) b._setDirty();
  else if (b._baseTexture && b._baseTexture.update) b._baseTexture.update();
}

function createMarker() {
  let target = null;                     // () => {x, y} | null
  let arrow = null, ring = null, owner = null;

  function attach(spriteset) {
    if (owner === spriteset) return;
    detach();
    owner = spriteset;
    const tw = $gameMap.tileWidth(), th = $gameMap.tileHeight();
    ring = new Sprite(drawRing(tw, Math.round(th * 0.6)));
    ring.anchor.x = 0.5; ring.anchor.y = 0.5;
    arrow = new Sprite(drawArrow());
    arrow.anchor.x = 0.5; arrow.anchor.y = 1;
    spriteset.addChild(ring);
    spriteset.addChild(arrow);
  }

  function detach() {
    if (owner) { owner.removeChild(ring); owner.removeChild(arrow); }
    owner = arrow = ring = null;
  }

  function update(scene) {
    const spot = target && target();
    const spriteset = scene && scene._spriteset;
    if (!spot || !spriteset) { detach(); return; }
    attach(spriteset);
    const busy = $gameMap.isEventRunning() || $gameMessage.isBusy();
    arrow.visible = ring.visible = !busy;
    if (busy) return;

    const tw = $gameMap.tileWidth(), th = $gameMap.tileHeight();
    const sx = $gameMap.adjustX(spot.x) * tw + tw / 2;
    const sy = $gameMap.adjustY(spot.y) * th + th / 2;
    const t = Graphics.frameCount;
    const W = Graphics.width, H = Graphics.height;
    const onScreen = sx > EDGE && sx < W - EDGE && sy > EDGE + th && sy < H - EDGE;

    ring.visible = onScreen;
    ring.x = sx; ring.y = sy + th * 0.25;
    ring.opacity = 120 + Math.round(100 * Math.sin(t / 10));
    const pulse = 1 + 0.08 * Math.sin(t / 10);
    ring.scale.x = ring.scale.y = pulse;

    if (onScreen) {
      arrow.rotation = 0;
      arrow.x = sx;
      arrow.y = sy - th * 0.55 + 6 * Math.sin(t / 8);
    } else {                             // at the edge, pointing at the spot
      const cx = Math.max(EDGE, Math.min(W - EDGE, sx));
      const cy = Math.max(EDGE + ARROW_H / 2, Math.min(H - EDGE, sy));
      arrow.x = cx; arrow.y = cy;
      arrow.rotation = Math.atan2(sy - cy, sx - cx) - Math.PI / 2;
    }
  }

  return {
    set: (fn) => { target = fn; },
    clear: () => { target = null; },
    isOn: () => !!target,
    update,
  };
}

module.exports = { createMarker };
