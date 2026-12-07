'use strict';
// Export every RPG Maker storage entry (save slots, global info, config) from a
// fetched WebView leveldb into a Nadia+ save bundle, importable in the companion app.
// Usage: node src/cli/export-saves.js <leveldb-dir> <out.json>

const fs = require('fs');
const { openDir, readAll } = require('../storage/ldb.js');
const { decodeLevelValue } = require('../codec/rpgmv.js');
const LZString = require('lz-string');

// Chromium localStorage leveldb keys: "_" + origin + "\x00" + "\x01" + key (latin-1).
const KEY = /^_file:\/\/\x00\x01(RPG .+)$/;

(async () => {
  const [ldbDir, outFile] = process.argv.slice(2);
  if (!ldbDir || !outFile) {
    console.error('usage: export-saves.js <leveldb-dir> <out.json>');
    process.exit(2);
  }
  const db = await openDir(ldbDir, { readOnly: true });
  const entries = await readAll(db);
  await db.close();

  const files = {};
  for (const [keyHex, value] of entries) {
    const m = Buffer.from(keyHex, 'hex').toString('latin1').match(KEY);
    if (!m) continue;
    // Stored as LZString base64 already; re-encode from the decoded JSON to normalise.
    files[m[1]] = LZString.compressToBase64(decodeLevelValue(value));
  }
  if (!Object.keys(files).length) {
    console.error('export-saves: no RPG Maker entries found');
    process.exit(1);
  }
  const bundle = { format: 'nadia-plus-saves', v: 1, exported: new Date().toISOString(), files };
  fs.writeFileSync(outFile, JSON.stringify(bundle));
  console.log(`exported ${Object.keys(files).join(', ')} -> ${outFile}`);
})().catch((e) => { console.error('export-saves: ' + e.message); process.exit(1); });
