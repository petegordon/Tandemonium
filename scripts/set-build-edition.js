#!/usr/bin/env node
// Stamp which game a build is into js/edition-build.js, and its Steam app id into steam_appid.txt:
// `node scripts/set-build-edition.js demo|full`.
// A build step, run on a checkout that is about to be packaged or published. Never commit the result
// of `demo`: the repo holds 'full' (test/unit/edition.test.mjs checks that).
const fs = require('fs');
const path = require('path');

// The Steam app each edition runs as. 'full' is what the repo holds: the playtest.
const STEAM_APP_ID = { demo: '6043940', full: '4510250' };

const edition = process.argv[2];
if (edition !== 'demo' && edition !== 'full') {
  console.error('Usage: node scripts/set-build-edition.js demo|full');
  process.exit(1);
}
const file = path.join(__dirname, '..', 'js', 'edition-build.js');
const src = fs.readFileSync(file, 'utf8');
const line = /export const BUILD_EDITION = '(?:full|demo)';/;
if (!line.test(src)) {
  console.error('js/edition-build.js has no BUILD_EDITION line to rewrite.');
  process.exit(1);
}
fs.writeFileSync(file, src.replace(line, `export const BUILD_EDITION = '${edition}';`));
fs.writeFileSync(path.join(__dirname, '..', 'steam_appid.txt'), STEAM_APP_ID[edition] + '\n');
console.log(`This build is the ${edition === 'demo' ? 'demo' : 'full game'} (Steam app ${STEAM_APP_ID[edition]}).`);
