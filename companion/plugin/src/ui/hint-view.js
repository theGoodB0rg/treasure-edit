'use strict';
// The body of a hint card, from a hint built by runtime/hint.js.
const { h, icon } = require('./dom');

const tick = (have) => h('span', { class: 'mark ' + (have ? 'yes' : 'no') }, have ? '✓' : '✗');

function row(ic, ...content) {
  return h('div', { class: 'hint-row' }, h('span', { class: 'hint-ic' }, icon(ic)), h('div', { class: 'grow' }, content));
}

// A requirement with whether you have it and, if not, how to get it.
function need(n) {
  return h('div', { class: 'need' }, tick(n.have), h('div', { class: 'grow' },
    h('div', {}, n.text, n.have === true ? h('span', { class: 'sub' }, ' in your bag') : null),
    !n.have && n.how ? h('div', { class: 'sub' }, `Get it: ${n.how}`) : null));
}

function stepRows(s) {
  return [
    s.where && row('pin', s.where.text, s.where.near ? null : h('span', { class: 'sub' }, ' · the arrow points at the way in')),
    s.uses.length > 0 && row('bag', 'Use ', s.uses.map((u, i) => [i ? ', ' : '', h('b', {}, u.name), ' ', tick(u.have)])),
    s.choose.length > 0 && row('quest', 'Pick ', s.choose.map((c, i) => [i ? ', then ' : '', h('b', {}, `“${c}”`)])),
    s.stand && row('pin', 'Stand on the right spot first'),
    s.gets && row('check', `This gets you ${s.gets}`),
    s.missing.length > 0 && h('div', { class: 'needs' }, s.missing.map(need)),
  ];
}

// {title, body} for the card.
function hintView(hint) {
  if (hint.kind === 'none' || hint.kind === 'done') return { title: hint.title, body: null };
  if (hint.kind === 'objective') {
    if (!hint.now) return { title: 'No hint found for this step', body: h('p', {}, hint.objective) };
    return {
      title: hint.now.text,
      body: h('div', { class: 'hint-body' },
        stepRows(hint.now),
        hint.then.length > 0 && row('route', h('span', { class: 'sub' }, 'Then: '), hint.then.map((t) => t.text).join(' → ')),
        hint.objective && h('div', { class: 'objective' }, hint.objective)),
    };
  }
  // kind 'event': what this door / person / object needs
  const door = /^(opens the way|lets you through)/.test(hint.does || '');
  const name = hint.label ? (hint.label.kind === 'person' ? hint.label.name : `This ${hint.label.name}`) : door ? 'This door' : 'This spot';
  const nextRow = hint.next && row('route', h('span', { class: 'sub' }, 'For now: '), hint.next);
  if (!hint.does) return { title: `${name} has nothing more for you right now`, body: h('div', { class: 'hint-body' }, nextRow) };
  if (hint.later && !hint.needs.length) {
    return { title: `${name}: not yet`, body: h('div', { class: 'hint-body' },
      h('div', {}, `It ${hint.does}, later in the story. Nothing you can do here yet.`), nextRow) };
  }
  return {
    title: hint.blocked ? `${name} needs something first` : `${name}: here’s how`,
    body: h('div', { class: 'hint-body' },
      h('div', { class: 'sub' }, `It ${hint.does}.`),
      hint.needs.length > 0 && h('div', { class: 'needs' }, hint.needs.map(need)),
      !hint.blocked && hint.uses.length > 0 && row('bag', 'Use ', hint.uses.map((u, i) => [i ? ', ' : '', h('b', {}, u.name)]), ' on it'),
      hint.choose.length > 0 && row('quest', 'Pick ', hint.choose.map((c, i) => [i ? ', then ' : '', h('b', {}, `“${c}”`)])),
      hint.later && h('div', {}, 'It also opens up further in the story.'),
      hint.inPlan === false && hint.blocked && nextRow),
  };
}

module.exports = { hintView };
