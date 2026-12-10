'use strict';
// Plain-words descriptions of planner actions and conditions, for hints.
//
// Pure: everything about the live game comes through `names`:
//   mapName(id)           display name of a map
//   itemName(id)          item name
//   itemCount(id)         how many the party has
//   gold()                party gold
//   isItemPrompt(varId)   the variable a "Select Item" prompt writes
//   choiceLabel(choice)   label of a planned menu pick, or null when unknown
const C = require('./conditions');

// ------------------------------------------------------------------ events
// What an event looks like, from its picture file name:
//   "$PEOPLE-AliaWak@(7)" -> person "Alia", "$Lock@(6)" -> thing "lock",
//   "" (no picture) -> null: a hidden spot only the marker can show.
const INVISIBLE = /^(PuzzleBlocks|FilterBox|SceneBlocks|GreenBlocks|SM-None|TempleGUI|NewProfile|OrangeHud)/i;
const THING_NAMES = [
  [/^(Twinkle|OranageGlow|OrangeGlow|Glow|Sparkle)/i, 'sparkle'],
  [/^Exclamation/i, 'marked spot'],
  [/^ks-page/i, 'page'],
  [/^Chest/i, 'chest'],
  [/^(SM-)?Lock/i, 'lock'],
  [/^roach/i, 'roach'],
];

function words(s) {
  return s.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\d+/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function eventLabel(img) {
  if (!img) return null;
  const base = String(img).replace(/^[$!]+/, '').replace(/@\(\d+\)$/, '').replace(/[$!]/g, '');
  const person = base.match(/^PEOPLE-(.*)$/i);
  if (person) {
    const name = person[1].replace(/^!/, '').match(/^[A-Z][a-z]+/);
    return { kind: 'person', name: name && !/^NPC/i.test(person[1].replace(/^!/, '')) ? name[0] : 'someone' };
  }
  const animal = base.match(/^ANIMAL-(.*)$/i);
  if (animal) return { kind: 'animal', name: words(animal[1]) };
  if (INVISIBLE.test(base)) return null;
  for (const [re, name] of THING_NAMES) if (re.test(base)) return { kind: 'thing', name };
  const name = words(base);
  return name ? { kind: 'thing', name } : null;
}

// "the chest", "Alia", "the marked spot"
function targetName(label) {
  if (!label) return 'the marked spot';
  if (label.kind === 'person') return label.name;
  return `the ${label.name}`;
}

// Things that only mark a spot: you check them, you don't pick them up.
const MARKS = new Set(['sparkle', 'marked spot']);

const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// A map's name for people: its display name, else its editor name made readable
// ("EsteroKeyOutside" -> "Estero Key Outside").
const MAP_NAMES = { MAP: 'the world map' };
function mapLabel(map) {
  if (!map) return 'somewhere';
  if (map.d) return map.d;
  if (MAP_NAMES[map.n]) return MAP_NAMES[map.n];
  return String(map.n).replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\s+/g, ' ').trim() || 'somewhere';
}

// ------------------------------------------------------------------ conditions
// One requirement, as {text, have, item?}; null when it is story progress that has
// no plain name (a switch, a counter): hints explain those by the step that sets them.
function describeNeed(cond, names) {
  switch (cond[0]) {
    case C.ITEM: {
      const n = names.itemCount(cond[1]);
      return { text: `the ${names.itemName(cond[1])}`, have: n > 0, item: cond[1] };
    }
    case C.QTY: {
      if (cond[1] !== 0) return null;
      const [, , id, op, value] = cond;
      const n = names.itemCount(id);
      if (op === 0 || op === 1 || op === 3) {
        const want = op === 3 ? value + 1 : value;
        return { text: want > 1 ? `${want} × ${names.itemName(id)} (you have ${n})` : `the ${names.itemName(id)}`, have: C.compare(n, op, value), item: id };
      }
      return null;
    }
    case C.GOLD:
      return cond[2] === 0 ? { text: `$${Number(cond[1]).toLocaleString('en-US')}`, have: names.gold() >= cond[1] } : null;
    case C.DATA:
      if (cond[1] === 0 && cond[2] === 0) return { text: `to be in ${names.mapName(cond[3])}`, have: null };
      if (cond[1] === 2 && cond[2] === 1) return { text: `$${Number(cond[3]).toLocaleString('en-US')}`, have: names.gold() >= cond[3] };
      return null;
  }
  return null;
}

// Items a run hands over at "Select Item" prompts.
function itemsUsed(action, names) {
  const out = [];
  for (const c of action.setup || []) {
    if (c[0] === C.VARIABLE && names.isItemPrompt(c[1]) && c[3] > 0) {
      out.push({ id: c[3], name: names.itemName(c[3]), have: names.itemCount(c[3]) > 0 });
    }
  }
  return out;
}

// ------------------------------------------------------------------ actions
// A planner action as a hint step:
//   {text, place, map, label, uses: [{id, name, have}], choose: [label], stand, kind}
function describeAction(action, names) {
  if (!action) return null;
  if (action.type === 'force') {
    return { kind: 'puzzle', text: 'Finish the puzzle or mini-game here', place: null, uses: [], choose: [] };
  }
  const e = action.entry;
  const uses = itemsUsed(action, names);
  const choose = (action.choices || []).map((c) => names.choiceLabel(c)).filter(Boolean);
  const stand = (action.setup || []).some((c) => c[0] === C.POS);
  if (e.kind === 'ce') {
    return { kind: 'phone', text: uses.length ? `Use the ${list(uses.map((u) => u.name))} from your phone` : 'Use your phone (the menu button)',
      place: null, uses, choose, stand };
  }
  const label = eventLabel(e.img);
  const who = targetName(label);
  const place = names.mapName(e.map);
  let text;
  if (e.trig >= 3) text = `Go to ${place}`;
  else if (uses.length) {
    const items = `the ${list(uses.map((u) => u.name))}`;
    text = label && label.kind === 'person' ? `Give ${who} ${items}` : `Use ${items} on ${who}`;
  } else if (e.trig === 0) {
    const gets = action.why && describeNeed(action.why, names);
    text = label && label.kind === 'person' ? `Talk to ${who}` : gets && gets.item && label && !MARKS.has(label.name) ? `Pick up ${who}` : `Check ${who}`;
  }
  else text = label ? `Walk up to ${who}` : 'Go to the marked spot';
  return { kind: e.trig >= 3 ? 'arrive' : 'event', text, place, map: e.map, ev: e.ev, label, uses, choose, stand };
}

module.exports = { mapLabel, eventLabel, targetName, describeNeed, describeAction, itemsUsed, words };
