'use strict';
// Semantic patch model for Treasure of Nadia saves.
//
// A patch is DATA, not code:
//   { "money": 100000000, "moan": 4, "kamasutra": "all", "items": [...ids] }
// The model resolves each semantic key into writes on a *store*, so the same
// model edits a decoded save file (the adb pipeline) and the running game
// (the Nadia+ companion). A store is:
//   { setGold(n), setVariable(id, v), setSwitch(id, bool), itemCount(id), setItemCount(id, n) }

function toLocaleMoney(n) {
  return '$' + Number(n).toLocaleString('en-US');
}

function apply(patch, store, cfg) {
  if (patch.money !== undefined) {
    const value = Number(patch.money);
    store.setGold(value);
    for (const id of cfg.fields.money.variables) store.setVariable(id, value);
    // var[51] is the HUD money string ("$100,000,000").
    store.setVariable(51, toLocaleMoney(value));
  }

  if (patch.moan !== undefined) {
    for (const id of cfg.fields.moan.variables) store.setVariable(id, Number(patch.moan));
  }

  if (patch.kamasutra === 'all') {
    const ks = cfg.kamasutra;
    for (const id of ks.page_switches) store.setSwitch(id, true);
    for (const id of ks.girl_variables) store.setVariable(id, ks.pages_per_girl);
    for (const id of cfg.fields.kamasutra_total.variables) store.setVariable(id, ks.total_pages);
    store.setVariable(cfg.fields.kamasutra_total.status_variable, `${ks.total_pages}/${ks.total_pages}`);
  }

  if (Array.isArray(patch.items)) {
    for (const id of patch.items) if (store.itemCount(id) < 1) store.setItemCount(id, 1);
  }

  if (patch.item_quantities && typeof patch.item_quantities === 'object') {
    for (const [id, qty] of Object.entries(patch.item_quantities)) store.setItemCount(Number(id), Number(qty));
  }

  if (patch.switches && typeof patch.switches === 'object') {
    for (const [id, val] of Object.entries(patch.switches)) store.setSwitch(Number(id), !!val);
  }

  if (patch.variables && typeof patch.variables === 'object') {
    for (const [id, val] of Object.entries(patch.variables)) store.setVariable(Number(id), val);
  }
}

// Store over a decoded save object (JsonEx "@a" arrays; "@c" left untouched).
function saveStore(save) {
  const arr = (w) => {
    if (w && Array.isArray(w['@a'])) return w['@a'];
    throw new Error('expected JsonEx wrapped array with "@a"');
  };
  const vars = arr(save.variables._data);
  const sw = arr(save.switches._data);
  const items = save.party._items;
  return {
    setGold: (n) => { save.party._gold = n; },
    setVariable: (id, v) => { vars[id] = v; },
    setSwitch: (id, b) => { sw[id] = b; },
    itemCount: (id) => items[String(id)] || 0,
    setItemCount: (id, n) => { items[String(id)] = n; },
  };
}

module.exports = { apply, saveStore };
