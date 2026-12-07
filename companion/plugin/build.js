'use strict';
// Bundles the companion plugin into dist/companion.js: a tiny CommonJS linker
// (relative requires, .json and .css as modules) plus the generated `@presets`
// module built from the repo's patches/*.json.
//   node plugin/build.js
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REPO = path.resolve(ROOT, '..');
const ENTRY = path.join(__dirname, 'src', 'main.js');
const OUT = path.join(ROOT, 'dist', 'companion.js');

// Presets: every patch file, named from its file name ("unblock-river-rock" -> "Unblock river rock").
function presetsModule() {
  const dir = path.join(REPO, 'patches');
  const list = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort() : [];
  const presets = list.map((f) => {
    const base = f.replace(/\.json$/, '').replace(/[-_]+/g, ' ');
    return { name: base[0].toUpperCase() + base.slice(1), patch: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) };
  });
  return `module.exports = ${JSON.stringify(presets)};`;
}

const modules = new Map();          // absolute path -> {id, code}

function load(file) {
  if (modules.has(file)) return modules.get(file).id;
  const id = modules.size;
  const entry = { id, code: '' };
  modules.set(file, entry);
  let src = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  if (file.endsWith('.json')) src = `module.exports = ${JSON.stringify(JSON.parse(src))};`;
  else if (file.endsWith('.css')) src = `module.exports = ${JSON.stringify(src)};`;
  else {
    src = src.replace(/require\((['"])([^'"]+)\1\)/g, (m, q, spec) => {
      if (spec === '@presets') return `__req(${loadVirtual('@presets', presetsModule())})`;
      if (!spec.startsWith('.')) throw new Error(`${path.relative(ROOT, file)}: only relative requires are bundled (${spec})`);
      return `__req(${load(resolve(path.dirname(file), spec))})`;
    });
  }
  entry.code = src;
  return id;
}

function loadVirtual(name, code) {
  if (!modules.has(name)) modules.set(name, { id: modules.size, code });
  return modules.get(name).id;
}

function resolve(dir, spec) {
  for (const cand of [spec, spec + '.js', path.join(spec, 'index.js')]) {
    const p = path.resolve(dir, cand);
    if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
  }
  throw new Error(`cannot resolve ${spec} from ${dir}`);
}

const entryId = load(ENTRY);
const body = [...modules.values()].sort((a, b) => a.id - b.id)
  .map((m) => `/* ${m.id} */ function (module, exports, __req) {\n${m.code}\n}`).join(',\n');
const bundle = `/* Nadia+ companion — built ${new Date().toISOString()} */
(function () {
'use strict';
var defs = [
${body}
];
var cache = [];
function __req(id) {
  if (cache[id]) return cache[id].exports;
  var module = cache[id] = { exports: {} };
  defs[id](module, module.exports, __req);
  return module.exports;
}
__req(${entryId});
})();
`;
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, bundle);
console.log(`companion.js: ${modules.size} modules, ${(bundle.length / 1024).toFixed(0)} KB -> ${path.relative(REPO, OUT)}`);
