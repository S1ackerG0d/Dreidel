'use strict';

// Shared player-name filter, used by every game's join handler.
//
//   const { checkName } = require('../names');
//   const r = checkName(body.name, {
//     game: 'Settlers',                       // used in error messages
//     taken: game.players.map((p) => p.name), // names already in the room
//     words: ['Red', 'Robber'],               // banned as a whole word anywhere in the name
//     exact: ['Road'],                        // banned only as the entire name
//     patterns: [{ re: /^[a-j](10|[1-9])$/, why: 'a board coordinate' }],
//   });
//   if (r.error) return { status: 400, json: { error: r.error } };
//   const name = r.name;
//
// Matching ignores case, accents, punctuation and spacing, so "red", "RED",
// "R.E.D", "Réd" and "  Red  " are all treated as "Red". The same goes for
// duplicates: "Bob" and "b o b" count as the same name.

const DEFAULT_MAX = 20;

// Banned in every game: words that read like part of the UI or the game log.
const GLOBAL_WORDS = [
  'Admin', 'Host', 'Moderator', 'Narrator', 'System', 'Server',
  'Everyone', 'Everybody', 'Nobody', 'Player', 'Opponent',
];
const GLOBAL_EXACT = [
  'You', 'Me', 'Myself', 'Yourself', 'Someone', 'Anyone', 'No one', 'None',
  'Null', 'Undefined', 'NaN', 'Game', 'Bot', 'Computer', 'Unknown',
  'Winner', 'Loser', 'Spectator',
];

// Lowercase, strip accents, turn every run of non-letters/digits into one
// space. "Réd-Team!" → "red team".
function toWords(s) {
  return String(s)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

// The comparison key: the words run together ("r e d" → "red"). Names with
// no letters or digits at all (emoji names) fall back to the visible text.
function toKey(s) {
  const k = toWords(s).replace(/ /g, '');
  return k || String(s).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

// Make the raw input safe to show: drop control and invisible characters
// (zero-width spaces etc., which could otherwise sneak past the checks),
// collapse whitespace, cap the length without splitting an emoji.
function clean(raw, maxLen) {
  const s = String(raw == null ? '' : raw)
    .normalize('NFKC')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(s).slice(0, maxLen).join('').trim();
}

function findWord(nameWords, nameKey, terms) {
  const padded = ` ${nameWords} `;
  for (const term of terms) {
    const tw = toWords(term);
    if (!tw) continue;
    if (padded.includes(` ${tw} `) || nameKey === tw.replace(/ /g, '')) return term;
  }
  return null;
}

function findExact(nameKey, terms) {
  for (const term of terms) if (toKey(term) === nameKey) return term;
  return null;
}

function checkName(raw, opts = {}) {
  const maxLen = opts.maxLen || DEFAULT_MAX;
  const name = clean(raw, maxLen);
  if (!name) return { error: 'Name is required.' };

  const words = toWords(name);
  const key = toKey(name);
  const where = opts.game ? ` in ${opts.game}` : '';

  if (/^[\d ]+$/.test(words)) {
    return { error: 'Names can’t be just a number — pick something else.' };
  }

  const clash = (opts.taken || []).find((t) => toKey(t) === key);
  if (clash) return { error: `“${clash}” is already taken — pick a different name.` };

  const hit =
    findWord(words, key, [...(opts.words || []), ...GLOBAL_WORDS]) ||
    findExact(key, [...(opts.exact || []), ...GLOBAL_EXACT]);
  if (hit) {
    const same = toKey(hit) === key;
    return {
      error: same
        ? `“${name}” can’t be used as a name${where} — it would be confusing. Pick something else.`
        : `Names${where} can’t include “${hit}” — it would be confusing. Pick something else.`,
    };
  }

  for (const p of opts.patterns || []) {
    if (p.re.test(key)) {
      return { error: `“${name}” looks like ${p.why}${where} — pick something else.` };
    }
  }

  return { name };
}

module.exports = { checkName, toKey, toWords, GLOBAL_WORDS, GLOBAL_EXACT };
