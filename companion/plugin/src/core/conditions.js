'use strict';
// Conditions are RPG Maker "Conditional Branch" (code 111) parameter arrays, the
// same shape the game uses, so the game's own interpreter can evaluate them.
// A negated condition is ['not', params] when no direct inverse exists.
//
//   [0, switchId, 0|1]                     switch ON (0) / OFF (1)
//   [1, varId, 0, value, op]               variable <op> constant (op: 0 == 1 >= 2 <= 3 > 4 < 5 !=)
//   [1, varId, 1, otherVarId, op]          variable <op> variable
//   [2, 'A'..'D', 0|1]                     self switch ON / OFF
//   [7, amount, 0|1|2]                     gold >= / <= / <
//   [8, itemId]                            has item
//   [12, script]                           script
// plus the derived tests the analyzer writes (see analyzer/event-walker.js):
//   ['pos', character, axis, op, value]    character position/direction
//   ['qty', kind, id, op, value]           item/weapon/armor count
//   ['data', param, op, value]             other game data (0 = map id)

const SWITCH = 0, VARIABLE = 1, SELF = 2, GOLD = 7, ITEM = 8, SCRIPT = 12;
const POS = 'pos', QTY = 'qty', DATA = 'data';
const VAR_INVERSE = { 0: 5, 1: 4, 2: 3, 3: 2, 4: 1, 5: 0 };
const DERIVED = new Set([POS, QTY, DATA]);

function negate(c) {
  if (c[0] === 'not') return c[1];
  if (DERIVED.has(c[0])) {
    const n = c.slice();
    n[n.length - 2] = VAR_INVERSE[n[n.length - 2]];
    return n;
  }
  switch (c[0]) {
    case SWITCH: case SELF: return [c[0], c[1], c[2] === 0 ? 1 : 0];
    case VARIABLE: return [VARIABLE, c[1], c[2], c[3], VAR_INVERSE[c[4]]];
    case GOLD:
      if (c[2] === 0) return [GOLD, c[1], 2];           // !(>= a)  ->  < a
      if (c[2] === 2) return [GOLD, c[1], 0];           // !(< a)   ->  >= a
      return [GOLD, c[1] + 1, 0];                       // !(<= a)  ->  >= a+1
    default: return ['not', c];
  }
}

function compare(a, op, b) {
  switch (op) {
    case 0: return a === b;
    case 1: return a >= b;
    case 2: return a <= b;
    case 3: return a > b;
    case 4: return a < b;
    case 5: return a !== b;
  }
  return false;
}

// Would writing `value` with variable operation `op` (0 set, 1 add, 2 sub) move the
// variable towards satisfying the condition? Returns 'once', 'repeat' or null.
function variableStepHelps(cond, op, value, current) {
  if (value === null || value === undefined || cond[2] !== 0) return null;
  const target = cond[3], cmp = cond[4];
  if (op === 0) return compare(value, cmp, target) ? 'once' : null;
  const grows = (op === 1 && value > 0) || (op === 2 && value < 0);
  const shrinks = (op === 1 && value < 0) || (op === 2 && value > 0);
  if ((cmp === 1 || cmp === 3) && grows) return 'repeat';
  if ((cmp === 2 || cmp === 4) && shrinks) return 'repeat';
  if (cmp === 0 && current !== undefined) {
    if (current < target && grows) return 'repeat';
    if (current > target && shrinks) return 'repeat';
  }
  return null;
}

// The smallest direct state change that makes `cond` true, given the current value
// for variables/gold/items. Returns {kind: 'switch'|'variable'|'self'|'gold'|'item', id, value}
// or null when the condition cannot be set directly (scripts, variable-vs-variable).
// Value that satisfies `current <op> b`, changing `current` as little as possible.
function target(current, op, b) {
  if (compare(current, op, b)) return current;
  return { 0: b, 1: b, 2: b, 3: b + 1, 4: b - 1, 5: b + 1 }[op];
}

function satisfy(cond, current = 0) {
  if (cond[0] === 'not') {
    const c = cond[1];
    return c[0] === ITEM ? { kind: 'item', id: c[1], value: 0 } : null;
  }
  switch (cond[0]) {
    case POS: return { kind: 'place', id: cond[1], axis: cond[2], value: target(current, cond[3], cond[4]) };
    case QTY: return cond[1] === 0 ? { kind: 'item', id: cond[2], value: target(current, cond[3], cond[4]) } : null;
    case DATA:
      if (cond[1] === 0) return { kind: 'map', id: 0, value: target(current, cond[2], cond[3]) };
      if (cond[1] === 2) return { kind: 'gold', id: 0, value: target(current, cond[2], cond[3]) };
      return null;
    case SWITCH: return { kind: 'switch', id: cond[1], value: cond[2] === 0 };
    case SELF: return { kind: 'self', id: cond[1], value: cond[2] === 0 };
    case ITEM: return { kind: 'item', id: cond[1], value: Math.max(1, current) };
    case GOLD: {
      const [, a, op] = cond;
      const ok = [current >= a, current <= a, current < a][op];
      return { kind: 'gold', id: 0, value: ok ? current : [a, a, a - 1][op] };
    }
    case VARIABLE:
      if (cond[2] !== 0) return null;
      return { kind: 'variable', id: cond[1], value: target(current, cond[4], cond[3]) };
  }
  return null;
}

module.exports = { SWITCH, VARIABLE, SELF, GOLD, ITEM, SCRIPT, POS, QTY, DATA,
  negate, compare, variableStepHelps, satisfy };
