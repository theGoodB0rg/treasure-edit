'use strict';
// Offline tests for hint wording (core/describe.js):  node companion/test/describe.test.js
const assert = require('assert');
const { run } = require('./run');
const { eventLabel, describeAction, describeNeed, mapLabel } = require('../plugin/src/core/describe');

const ITEMS = { 19: 'Chest Key', 30: 'Philweed', 41: 'Crowbar' };
const BAG = { 30: 1 };
const names = {
  mapName: (id) => ({ 5: 'Beach', 83: 'Entryway' })[id] || 'somewhere',
  itemName: (id) => ITEMS[id] || `item #${id}`,
  itemCount: (id) => BAG[id] || 0,
  gold: () => 500,
  isItemPrompt: (v) => v === 99,
  choiceLabel: (c) => (c.n === 1 ? 'Break it open' : null),
};
const page = (over) => ({ type: 'run', entry: { kind: 'page', map: 5, ev: 1, trig: 0, ...over }, setup: [], choices: [] });

run({
  'event pictures become people and things'() {
    assert.deepStrictEqual(eventLabel('$PEOPLE-AliaWak@(7)'), { kind: 'person', name: 'Alia' });
    assert.deepStrictEqual(eventLabel('$PEOPLE-!NPCW1@(7)'), { kind: 'person', name: 'someone' });
    assert.deepStrictEqual(eventLabel('$Lock@(6)'), { kind: 'thing', name: 'lock' });
    assert.deepStrictEqual(eventLabel('$Chest4'), { kind: 'thing', name: 'chest' });
    assert.deepStrictEqual(eventLabel('$OldBook'), { kind: 'thing', name: 'old book' });
    assert.deepStrictEqual(eventLabel('$TwinkleBlue'), { kind: 'thing', name: 'sparkle' });
    assert.deepStrictEqual(eventLabel('$ANIMAL-Gull@(8)'), { kind: 'animal', name: 'gull' });
    assert.strictEqual(eventLabel(''), null, 'no picture: a hidden spot');
    assert.strictEqual(eventLabel('$PuzzleBlocks'), null, 'invisible helper graphics');
  },

  'map names are readable'() {
    assert.strictEqual(mapLabel({ n: 'EsteroKeyOutside', d: '' }), 'Estero Key Outside');
    assert.strictEqual(mapLabel({ n: 'X', d: 'Beach' }), 'Beach');
    assert.strictEqual(mapLabel({ n: 'MAP', d: '' }), 'the world map');
  },

  'using an item on a thing names the item'() {
    const a = page({ img: '$Chest4' });
    a.setup = [[1, 99, 0, 19, 0]];                       // select item prompt answer: Chest Key
    const d = describeAction(a, names);
    assert.strictEqual(d.text, 'Use the Chest Key on the chest');
    assert.deepStrictEqual(d.uses, [{ id: 19, name: 'Chest Key', have: false }]);
  },

  'giving an item to a person'() {
    const a = page({ img: '$PEOPLE-DianaWak@(7)' });
    a.setup = [[1, 99, 0, 30, 0]];
    assert.strictEqual(describeAction(a, names).text, 'Give Diana the Philweed');
  },

  'talking, picking up, checking and hidden spots'() {
    assert.strictEqual(describeAction(page({ img: '$PEOPLE-ClareWak@(7)' }), names).text, 'Talk to Clare');
    assert.strictEqual(describeAction({ ...page({ img: '$Crowbar' }), why: [8, 41] }, names).text, 'Pick up the crowbar');
    assert.strictEqual(describeAction({ ...page({ img: '$TwinkleBlue' }), why: [8, 41] }, names).text, 'Check the sparkle');
    assert.strictEqual(describeAction(page({ img: '$OldBook' }), names).text, 'Check the old book');
    assert.strictEqual(describeAction(page({ img: '', trig: 1 }), names).text, 'Go to the marked spot');
    assert.strictEqual(describeAction(page({ trig: 3, map: 83 }), names).text, 'Go to Entryway');
  },

  'menu answers are named'() {
    const a = page({ img: '$Lock@(6)' });
    a.choices = [{ cont: 0, cmd: 3, n: 1 }];
    assert.deepStrictEqual(describeAction(a, names).choose, ['Break it open']);
  },

  'requirements say whether you have them'() {
    assert.deepStrictEqual(describeNeed([8, 41], names), { text: 'the Crowbar', have: false, item: 41 });
    assert.deepStrictEqual(describeNeed([8, 30], names), { text: 'the Philweed', have: true, item: 30 });
    assert.strictEqual(describeNeed(['qty', 0, 30, 1, 3], names).text, '3 × Philweed (you have 1)');
    assert.deepStrictEqual(describeNeed([7, 1000, 0], names), { text: '$1,000', have: false });
    assert.strictEqual(describeNeed([0, 12, 0], names), null, 'story switches have no plain name');
  },

  'puzzles and the phone'() {
    assert.strictEqual(describeAction({ type: 'force', cond: [0, 1, 0] }, names).kind, 'puzzle');
    assert.strictEqual(describeAction({ type: 'run', entry: { kind: 'ce', ce: 3 }, setup: [], choices: [] }, names).text, 'Use your phone (the menu button)');
  },
});
