'use strict';

// node test/names.test.js — checks the shared player-name filter.
const assert = require('assert');
const { checkName } = require('../names');

const ok = (raw, opts, want) => {
  const r = checkName(raw, opts);
  assert.strictEqual(r.error, undefined, `${JSON.stringify(raw)} should be allowed, got: ${r.error}`);
  if (want) assert.strictEqual(r.name, want);
};
const no = (raw, opts, match) => {
  const r = checkName(raw, opts);
  assert.ok(r.error, `${JSON.stringify(raw)} should be rejected`);
  if (match) assert.match(r.error, match);
};

const catan = { game: 'Settlers', words: ['Red', 'Orange', 'Blue', 'Catan', 'Longest Road'], exact: ['Road'] };

// Required, trimmed, invisible characters stripped, length capped.
no('', {}, /required/);
no('   ', {}, /required/);
no('​​', {}, /required/);
ok('  Ann   Lee  ', {}, 'Ann Lee');
ok('Ann​ie', {}, 'Annie');
ok('x'.repeat(30), {}, 'x'.repeat(20));
ok('abcdefghijklmnopqrstu', { maxLen: 16 }, 'abcdefghijklmnop');

// Duplicates — case, accents, spacing and punctuation don't matter.
const taken = ['Bob', 'Zoë'];
no('bob', { taken }, /already taken/);
no(' B.O.B ', { taken }, /already taken/);
no('Zoe', { taken }, /already taken/);
ok('Bobby', { taken });

// Game words: whole-word, any spelling.
for (const n of ['Red', 'red', 'R.E.D', 'Réd', 'Red Ryan', 'Big blue', 'CATAN', 'LongestRoad', 'Longest-Road']) no(n, catan);
for (const n of ['Fred', 'Blueberry', 'Redd', 'Roadie', 'Road Runner']) ok(n, catan);
no('Road', catan);

// Global rules.
no('42', {}, /number/);
no('1 2 3', {}, /number/);
no('Admin', {});
no('Player 2', {});
no('Me', {});
ok('Me Too', {});
ok('Agent 47', {});
ok('🦊', {});

// Patterns.
const bs = { patterns: [{ re: /^[a-j](10|[1-9])$/, why: 'a board coordinate' }] };
for (const n of ['B7', 'j10', 'A 1']) no(n, bs, /coordinate/);
ok('K9', bs);

console.log('All name filter checks passed.');
