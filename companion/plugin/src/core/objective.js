'use strict';
// Reads the game's own hint ladder (the "Hint System" common event) to find the
// current objective. The ladder is a sequence of top-level Conditional Branches,
// typically "if <story switch> is OFF -> set hint text -> show hint -> exit".
// The first branch that fires is the current objective; its condition, negated,
// is the goal that completes it. Nested branches inside it only pick a sub-hint.

const { negate } = require('./conditions');

const HINT_TEXT = /\$gameVariables\.setValue\(\s*21\s*,\s*(["'])([\s\S]*?)\1\s*\)/;

function cleanText(s) {
  return s.replace(/\\[a-zA-Z]+\[\d+\]/g, '').replace(/�/g, '’').replace(/\s+/g, ' ').trim();
}

// Index of the block end (412) or else (411) for the branch opened at `i`.
function branchEnd(list, i) {
  const indent = list[i].indent;
  for (let j = i + 1; j < list.length; j++) {
    const c = list[j];
    if (c.indent === indent && (c.code === 411 || c.code === 412)) return j;
  }
  return list.length;
}

// Top-level ladder steps, in order: [{index, cond}]
function ladderSteps(list) {
  const steps = [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c.indent === 0 && c.code === 111) steps.push({ index: i, cond: c.parameters });
  }
  return steps;
}

// The common event that displays a hint: the one the ladder calls most often.
function showHintEvent(list) {
  const counts = new Map();
  for (const c of list) if (c.code === 117) counts.set(c.parameters[0], (counts.get(c.parameters[0]) || 0) + 1);
  let best = null, n = 0;
  for (const [id, k] of counts) if (k > n) { best = id; n = k; }
  return best;
}

// Returns {step, steps, cond, goal, text, done} or null when nothing is shown.
function currentObjective(list, test, hintEventId = showHintEvent(list)) {
  const steps = ladderSteps(list);
  const taken = [];
  let text = null, step = null;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c.code === 111) {
      const ok = test(c.parameters) === true;
      taken[c.indent] = ok;
      if (c.indent === 0) step = steps.findIndex((s) => s.index === i);
      if (!ok) i = branchEnd(list, i);          // land on else/end; the loop moves past it
      continue;
    }
    if (c.code === 411) {                       // else: run only when its if failed
      if (taken[c.indent]) i = branchEnd(list, i);
      continue;
    }
    if (c.code === 355 || c.code === 655) {
      const m = String(c.parameters[0]).match(HINT_TEXT);
      if (m) text = cleanText(m[2]);
      continue;
    }
    if (c.code === 117 && c.parameters[0] === hintEventId) {
      if (c.indent === 0) step = null;          // final "you've finished" message
      const s = step === null ? null : steps[step];
      return { step, steps: steps.length, cond: s ? s.cond : null, goal: s ? negate(s.cond) : null, text, done: !s };
    }
    if (c.code === 115) break;
  }
  return null;
}

module.exports = { currentObjective, ladderSteps, showHintEvent, cleanText };
