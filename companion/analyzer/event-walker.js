'use strict';
// Walks an RPG Maker MV event command list and reports, for every command,
// the chain of branch decisions (if/else/choice) that must hold to reach it.
//
// Path entries:
//   ['if', params111, negate]   - inside a Conditional Branch (negate=true for its Else)
//   ['ch', cmdIndex102, n]      - inside "When [choice n]" of the Show Choices at cmdIndex102
//                                 (n = -1 for the cancel branch)

const IF = 111, ELSE = 411, CHOICES = 102, WHEN = 402, WHEN_CANCEL = 403, SET_VAR = 122;

// Events often copy game data into a variable and test the variable right after
// ("var = player x; if var == 12"). Such tests are rewritten into what they really
// check, so the planner can act on the cause rather than the copy:
//   ['pos', character, axis, op, value]   character -1 player, 0 this event, n event n;
//                                         axis 0 x, 1 y, 2 direction
//   ['qty', kind, id, op, value]          party holds <op> value of item/weapon/armor
//   ['data', param, op, value]            other game data (0 map id, 2 gold, 3 steps ...)
function derive(src, op, value) {
  const [type, p1, p2] = src;
  if (type === 5) return ['pos', p1, p2, op, value];
  if (type <= 2) return ['qty', type, p1, op, value];
  if (type === 7) return ['data', p1, op, value];
  return null;
}

function walk(list, visit) {
  const openers = [];          // openers[d] = path entry opened by a command at indent d
  const lastIf = [];           // lastIf[d]  = params of the latest 111 at indent d
  const lastChoice = [];       // lastChoice[d] = index of the latest 102 at indent d
  const copied = new Map();    // variable -> game data source it currently holds
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const d = c.indent;
    openers.length = d;        // leaving deeper blocks
    const path = openers.filter(Boolean);
    visit(c, i, path);
    if (c.code === SET_VAR) {
      const p = c.parameters;
      for (let v = p[0]; v <= p[1]; v++) {
        if (p[2] === 0 && p[3] === 3) copied.set(v, [p[4], p[5], p[6]]);
        else copied.delete(v);
      }
    }
    switch (c.code) {
      case IF: {
        const p = c.parameters;
        const src = p[0] === 1 && p[2] === 0 && copied.get(p[1]);
        const cond = (src && derive(src, p[4], p[3])) || p;
        lastIf[d] = cond; openers[d] = ['if', cond, false];
        break;
      }
      case ELSE: openers[d] = ['if', lastIf[d], true]; break;
      case CHOICES: lastChoice[d] = i; break;
      case WHEN: openers[d] = ['ch', lastChoice[d], c.parameters[0]]; break;
      case WHEN_CANCEL: openers[d] = ['ch', lastChoice[d], -1]; break;
      default: openers[d] = null;
    }
  }
}

// Effects a single command has on persistent game state.
// Returns an array of {k: key, v: value-descriptor}.
//   s<id>  switch      v: true|false
//   v<id>  variable    v: {op, val}   (val is a number when constant, else null)
//   i<id>  item        v: delta (number) or null when variable/unknown
//   g      gold        v: delta or null
//   ss<L>  self switch v: true|false   (event-local; caller qualifies it)
//   ce<id> common event call
//   tr     transfer    v: {map,x,y} or {byVar:[m,x,y]}
const SCRIPT_SW = /\$gameSwitches\.setValue\(\s*(\d+)\s*,\s*(true|false)\s*\)/g;
const SCRIPT_VAR = /\$gameVariables\.setValue\(\s*(\d+)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)/g;
const SCRIPT_ITEM = /\$gameParty\.gainItem\(\s*\$dataItems\[\s*(\d+)\s*\]\s*,\s*(-?\d+)/g;

function effectsOf(c) {
  const p = c.parameters, out = [];
  switch (c.code) {
    case 121: for (let s = p[0]; s <= p[1]; s++) out.push({ k: 's' + s, v: p[2] === 0 }); break;
    case 122: for (let v = p[0]; v <= p[1]; v++) {
      const val = { op: p[2], val: p[3] === 0 ? p[4] : null };
      if (p[3] === 3) val.src = [p[4], p[5], p[6]];        // game data: [type, param1, param2]
      out.push({ k: 'v' + v, v: val });
    } break;
    case 123: out.push({ k: 'ss' + p[0], v: p[1] === 0 }); break;
    case 125: out.push({ k: 'g', v: p[1] === 0 ? (p[0] === 0 ? p[2] : -p[2]) : null }); break;
    case 126: out.push({ k: 'i' + p[0], v: p[2] === 0 ? (p[1] === 0 ? p[3] : -p[3]) : null }); break;
    case 117: out.push({ k: 'ce' + p[0], v: true }); break;
    case 201: out.push({ k: 'tr', v: p[0] === 0 ? { map: p[1], x: p[2], y: p[3] } : { byVar: [p[1], p[2], p[3]] } }); break;
    case 355: case 655: {
      const s = String(p[0]);
      for (const m of s.matchAll(SCRIPT_SW)) out.push({ k: 's' + m[1], v: m[2] === 'true' });
      for (const m of s.matchAll(SCRIPT_VAR)) out.push({ k: 'v' + m[1], v: { op: 0, val: Number(m[2]) } });
      for (const m of s.matchAll(SCRIPT_ITEM)) out.push({ k: 'i' + m[1], v: Number(m[2]) });
      break;
    }
  }
  return out;
}

module.exports = { walk, effectsOf, derive };
