'use strict';
// Replace an engine method with a wrapper around it: make(original) -> replacement.
// Shared by every module that hooks the engine, so all wrappers are built the same way.
function wrap(owner, name, make) {
  const original = owner[name];
  if (typeof original !== 'function') throw new Error(`cannot wrap ${name}: not a function`);
  owner[name] = make(original);
  return original;
}

module.exports = { wrap };
