'use strict';

// Realmshapers — a terraforming / engine-building game for 2–5 players.
// Fourteen peoples reshape a river valley: transform terrain to your home type,
// build and upgrade structures, cycle mana through three pools, climb the four
// Spirit tracks, found Towns, and score the most points over six rounds.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { checkName } = require('../names');
const { createUndo } = require('../undo');
const RS = require('./public/data.js');

const PORT = Number(process.env.PORT) || 3800;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_PLAYERS = 5;

const TOPO = RS.buildTopology();
const HEX = TOPO.hexes;
// HEX_DIST[h] = Map(other hex -> distance) for every space within 3 steps.
const HEX_DIST = HEX.map((h) => {
  const dist = new Map();
  let frontier = [h.id];
  const seen = new Set(frontier);
  for (let d = 1; d <= 3; d++) {
    const next = [];
    for (const x of frontier) for (const n of HEX[x].nb) if (!seen.has(n)) { seen.add(n); dist.set(n, d); next.push(n); }
    frontier = next;
  }
  return dist;
});

// The filter matches whole words, so "Riftmages" alone would let "Riftmage"
// through. Ban every term in both its singular and plural form.
const withPlurals = (terms) => [...new Set(terms.flatMap((t) =>
  [t, /s$/i.test(t) ? t.slice(0, -1) : `${t}s`]))];

const NAME_RULES = {
  game: 'Realmshapers',
  // The title (and its halves), every terrain, people, Spirit and building,
  // and the pieces the log talks about.
  words: withPlurals(['Realmshaper', 'Shaper',
    ...RS.TERRAINS.map((t) => t.name), ...Object.values(RS.FACTIONS).map((f) => f.name),
    ...RS.SPIRITS.map((s) => s.name), ...Object.values(RS.BUILDINGS).map((b) => b.name),
    'Sage', 'Power', 'Shovel', 'Bridge', 'Boon', 'Blessing', 'Charter', 'River']),
  // Fine inside a longer name ("Realm Walker"), confusing on their own.
  exact: [...withPlurals(['Realm', 'Town', 'Worker', 'Coin', 'Point', 'Spirit', 'Key', 'Faction',
    'Round', 'Goal', 'Pool', 'Boat']),
  'Sailing', 'Digging', 'People', 'Peoples', 'Income', 'Burn', 'Pass',
  // Special actions, which the log writes as "Ann's Communion".
  'Rift', 'Wild ride', 'Dust storm', 'Communion', 'Ordination', 'Pilgrimage', 'Plough day',
  'Great work', 'High tide'],
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The board is fixed (see MAP_ROWS in data.js): every game starts from the same
// terrain on the 77 land spaces.
function startingTerrain() {
  return Object.fromEntries(TOPO.land.map((id) => [id, HEX[id].terrain]));
}

// ---------------------------------------------------------------------------
// Game state (single shared room)
// ---------------------------------------------------------------------------
let game = freshGame();

function freshGame() {
  return {
    phase: 'lobby', // lobby | factions | placement | boons | play | gameover
    players: [],
    hostId: null,
    randomFactions: false,
    log: [],
    terrain: {},        // hexId -> terrain id (land only)
    buildings: {},      // hexId -> { owner, type }
    town: {},           // hexId -> true when the structure belongs to a Town
    riverTowns: {},     // river hexId -> owner, where Tidecallers joined a Town
    extra: null,        // { pid, left } — a Riftmages double turn in progress
    chant: null,        // { pid, took } — Chanters waiting on power answers
    bridges: {},        // bridge spot id -> owner
    round: 0,
    goals: [],          // 6 goal ids, one per round
    boons: [],          // [{ id, coins }] available to take
    blessings: {},      // id -> copies left
    charters: {},       // id -> copies left
    manaTaken: {},      // power action id -> true (this round)
    spiritSpots: {},    // spirit -> [playerId|null x4]
    setupOrder: [],     // player ids still to act in a setup phase
    order: [],          // play order for this round (player ids)
    turn: 0,            // index into order
    passed: [],         // player ids that have passed this round
    nextStart: null,    // first to pass this round
    pending: [],        // decisions the game waits for (see below)
    afterPending: null, // 'turn' | 'round' — what to do once pending clears
    final: null,        // final scoring breakdown
  };
}
// pending items:
//   { kind: 'leech', pid, amount, cost, from }  — accept or decline mana
//   { kind: 'blessing', pid }                   — pick a Blessing
//   { kind: 'charter', pid }                    — pick a Town charter
//   { kind: 'shovels', pid, count, source, build } — free shovels to place
//                                                 (build: may build one Cottage)
//   { kind: 'spirit', pid, steps, why }         — advance on a Spirit track of choice
//   { kind: 'ordain', pid, max }                — trade up to `max` Workers for Sages

const clients = new Map(); // playerId -> SSE response

function addLog(message) {
  game.log.push({ t: Date.now(), message });
  if (game.log.length > 150) game.log.shift();
}

const findPlayer = (id) => game.players.find((p) => p.id === id);
const fac = (p) => RS.FACTIONS[p.faction];
const pname = (p) => p.name;
const currentPlayer = () => (game.phase === 'play' ? findPlayer(game.order[game.turn]) : null);

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------
function canPay(p, cost) {
  return (p.workers >= (cost.workers || 0)) && (p.coins >= (cost.coins || 0)) && (p.sages >= (cost.sages || 0));
}
function pay(p, cost) {
  p.workers -= cost.workers || 0;
  p.coins -= cost.coins || 0;
  p.sages -= cost.sages || 0;
}
function costText(cost) {
  const parts = [];
  if (cost.workers) parts.push(plural(cost.workers, 'Worker'));
  if (cost.coins) parts.push(plural(cost.coins, 'Coin'));
  if (cost.sages) parts.push(plural(cost.sages, 'Sage'));
  return parts.join(', ') || 'nothing';
}
function needText(p, cost) {
  return `You need ${costText(cost)} (you have ${p.workers}W, ${p.coins}C, ${p.sages}S).`;
}

// Mana moves I → II, then II → III. Returns how much was actually gained.
function gainMana(p, n) {
  let g = 0;
  while (n > 0 && p.mana[0] > 0) { p.mana[0]--; p.mana[1]++; n--; g++; }
  while (n > 0 && p.mana[1] > 0) { p.mana[1]--; p.mana[2]++; n--; g++; }
  return g;
}
const manaRoom = (p) => 2 * p.mana[0] + p.mana[1];
function spendMana(p, n) { p.mana[2] -= n; p.mana[0] += n; }

function gainSages(p, n) {
  const room = RS.MAX_SAGES - p.sagesSpent - p.sages;
  const g = Math.max(0, Math.min(n, room));
  p.sages += g;
  return g;
}

// Apply a reward bundle { workers, coins, sages, mana, vp }.
function grant(p, r) {
  if (r.workers) p.workers += r.workers;
  if (r.coins) p.coins += r.coins;
  if (r.sages) gainSages(p, r.sages);
  if (r.mana) gainMana(p, r.mana);
  if (r.vp) p.vp += r.vp;
}

function addIncome(total, r) {
  for (const k of ['workers', 'coins', 'sages', 'mana']) total[k] += r[k] || 0;
}

function income(p) {
  const f = fac(p);
  const t = { workers: 0, coins: 0, sages: 0, mana: 0 };
  // Each faction's income table lists the total for 0, 1, 2, … of a structure.
  for (const [type, table] of Object.entries(f.income)) {
    for (const [k, list] of Object.entries(table)) t[k] += list[Math.min(p.built[type], list.length - 1)];
  }
  for (const b of p.blessings) if (RS.BLESSING[b].income) addIncome(t, RS.BLESSING[b].income);
  return t;
}

// What a player will collect at the start of the next round, or null in the
// last round. Boons pay out when taken, so they are never part of income.
function nextIncome(p) {
  if (game.round >= RS.ROUNDS) return null;
  return income(p);
}

// ---------------------------------------------------------------------------
// Board geometry & reach
// ---------------------------------------------------------------------------
const bridgeSpot = Object.fromEntries(TOPO.bridges.map((b) => [b.id, b]));

// Spaces linked to h by a bridge (of a given owner, or of anyone).
function bridgePartners(h, owner) {
  const out = [];
  for (const [id, o] of Object.entries(game.bridges)) {
    if (owner && o !== owner) continue;
    const b = bridgeSpot[id];
    if (b.a === h) out.push(b.b);
    else if (b.b === h) out.push(b.a);
  }
  return out;
}
// Directly adjacent spaces for a player: neighbours plus their own bridges.
function directFor(h, pid) { return HEX[h].nb.concat(bridgePartners(h, pid)); }

// Sailing for this round: a boon's bonus applies to the round it is held, i.e.
// the round after it was taken on passing (or round 1 for the starting boon).
function sailingOf(p) {
  if (!fac(p).sailingMax) return 0; // peoples without Sailing get nothing from a Sailing boon
  let s = p.sailing;
  if (p.boon && RS.BOON[p.boon].sailing) s += RS.BOON[p.boon].sailing;
  return s;
}
function digRate(p) { return RS.DIG_RATES[p.digging]; }

function ownHexes(pid) {
  return Object.keys(game.buildings).map(Number).filter((h) => game.buildings[h].owner === pid);
}

// Land spaces the player can transform / build on right now.
function reachSet(p) {
  const out = new Set();
  const sail = sailingOf(p);
  for (const s of ownHexes(p.id)) {
    for (const n of directFor(s, p.id)) if (!HEX[n].river) out.add(n);
    if (sail > 0) {
      for (const [n, d] of Object.entries(TOPO.riverDist[s])) if (d <= sail) out.add(Number(n));
    }
  }
  return out;
}
// Land spaces directly next to the player's structures (no bridges, no river).
function directSet(p) {
  const out = new Set();
  for (const s of ownHexes(p.id)) for (const n of HEX[s].nb) if (!HEX[n].river) out.add(n);
  return out;
}
// Extra spaces a Deepdelver tunnel / Skyweaver ride reaches (beyond reachSet).
function skipSet(p) {
  const out = new Set();
  const k = RS.skipRange(p.faction, p.built.citadel > 0);
  if (!k) return out;
  const near = reachSet(p);
  for (const s of ownHexes(p.id)) {
    for (const [n, d] of HEX_DIST[s]) if (d <= k + 1 && !HEX[n].river && !near.has(n)) out.add(n);
  }
  return out;
}
function canAdvance(p, s) {
  return p.spirit[s] < 9 || (p.spirit[s] === 9 && canReach10(p, s));
}
// Every shovel used, however it was got: Hearthfolk score, Mirebrewers gain mana.
function shovelsUsed(p, n) {
  if (!n) return;
  if (p.faction === 'hearthfolk') { p.vp += n; addLog(`${p.name} scores ${n} point${n === 1 ? '' : 's'} for shovels.`); }
  if (p.faction === 'mirebrewers' && p.built.citadel) {
    const g = gainMana(p, 2 * n);
    if (g) addLog(`${p.name} distils ${g} power from the shovels.`);
  }
}

// ---------------------------------------------------------------------------
// Spirit tracks
// ---------------------------------------------------------------------------
function keysLeft(p) {
  return p.towns - RS.SPIRIT_IDS.filter((s) => p.spirit[s] === 10).length;
}
function advanceSpirit(p, s, n) {
  const from = p.spirit[s];
  let to = Math.min(10, from + n);
  if (to === 10 && from < 10) {
    const taken = game.players.some((o) => o.id !== p.id && o.spirit && o.spirit[s] === 10);
    if (taken || keysLeft(p) <= 0) to = 9;
  }
  if (to <= from) return 0;
  let mana = 0;
  for (const [step, m] of Object.entries(RS.SPIRIT_MANA)) if (from < +step && to >= +step) mana += m;
  p.spirit[s] = to;
  if (mana) gainMana(p, mana);
  return to - from;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
function startGame() {
  if (game.players.length < 2) return { error: 'Need at least 2 players.' };
  game.terrain = startingTerrain();
  game.goals = shuffle(RS.GOALS.map((g) => g.id)).slice(0, RS.ROUNDS);
  game.boons = shuffle(RS.BOONS.map((b) => b.id)).slice(0, game.players.length + 3).map((id) => ({ id, coins: 0 }));
  game.blessings = Object.fromEntries(RS.BLESSINGS.map((b) => [b.id, b.copies]));
  game.charters = Object.fromEntries(RS.CHARTERS.map((c) => [c.id, 2]));
  game.spiritSpots = Object.fromEntries(RS.SPIRIT_IDS.map((s) => [s, [null, null, null, null]]));
  for (const p of game.players) p.faction = null;
  addLog(`The game begins. ${game.players.map(pname).join(', ')} — ${pname(game.players[0])} starts.`);
  if (game.randomFactions) {
    const homes = new Set();
    const picks = shuffle(RS.FACTION_IDS).filter((id) => {
      const h = RS.FACTIONS[id].home;
      if (homes.has(h)) return false;
      homes.add(h);
      return true;
    });
    game.players.forEach((p, i) => initFaction(p, picks[i]));
    addLog('Factions were dealt at random: ' + game.players.map((p) => `${p.name} — ${fac(p).name}`).join(', ') + '.');
    beginPlacement();
  } else {
    game.phase = 'factions';
    game.setupOrder = game.players.map((p) => p.id);
  }
  return {};
}

function initFaction(p, fid) {
  const f = RS.FACTIONS[fid];
  Object.assign(p, {
    faction: fid,
    color: f.color,
    workers: f.start.workers, coins: f.start.coins, sages: f.start.sages,
    mana: f.start.mana.slice(),
    vp: RS.START_VP,
    sagesSpent: 0,
    sailing: f.sailing, digging: f.digging,
    spirit: Object.fromEntries(RS.SPIRIT_IDS.map((s) => [s, (f.spirits && f.spirits[s]) || 0])),
    built: Object.fromEntries(RS.BUILDING_IDS.map((b) => [b, 0])),
    bridgesLeft: RS.BRIDGES,
    towns: 0,
    charters: [],
    blessings: [],
    boon: null,
    used: {}, // special actions used this round: boon, blessing, citadel
    vpLog: {},
  });
}

function chooseFaction(pid, fid) {
  if (game.phase !== 'factions') return { error: 'Not choosing factions now.' };
  if (game.setupOrder[0] !== pid) return { error: 'It is not your turn to choose.' };
  if (!RS.FACTIONS[fid]) return { error: 'Unknown faction.' };
  if (game.players.some((o) => o.faction === fid)) return { error: 'That faction is taken.' };
  const home = RS.FACTIONS[fid].home;
  const rival = game.players.find((o) => o.faction && RS.FACTIONS[o.faction].home === home);
  if (rival) return { error: `${rival.name} already plays on ${RS.TERRAIN[home].name} — pick another terrain.` };
  const p = findPlayer(pid);
  initFaction(p, fid);
  addLog(`${p.name} will lead the ${fac(p).name} (${RS.TERRAIN[fac(p).home].name}).`);
  game.setupOrder.shift();
  if (!game.setupOrder.length) beginPlacement();
  return {};
}

function beginPlacement() {
  game.phase = 'placement';
  // Everyone places one Cottage, then a second in reverse order. Peoples with
  // a third (Sandriders) place it next; those with only one (Riftmages) last.
  const n = (p) => RS.FACTIONS[p.faction].cottages;
  const two = game.players.filter((p) => n(p) >= 2).map((p) => p.id);
  const one = game.players.filter((p) => n(p) === 1).map((p) => p.id);
  const three = game.players.filter((p) => n(p) >= 3).map((p) => p.id);
  game.setupOrder = two.concat(two.slice().reverse(), three, one);
}

function placeInitial(pid, h) {
  if (game.phase !== 'placement') return { error: 'Not placing starting Cottages now.' };
  if (game.setupOrder[0] !== pid) return { error: 'It is not your turn to place.' };
  const p = findPlayer(pid);
  h = Number(h);
  if (!HEX[h] || HEX[h].river) return { error: 'Pick a land space.' };
  if (game.buildings[h]) return { error: 'That space is taken.' };
  if (game.terrain[h] !== fac(p).home) return { error: `Starting Cottages go on your home terrain (${RS.TERRAIN[fac(p).home].name}).` };
  game.buildings[h] = { owner: pid, type: 'cottage' };
  p.built.cottage++;
  addLog(`${p.name} places a starting Cottage at ${HEX[h].label}.`);
  game.setupOrder.shift();
  if (!game.setupOrder.length) {
    game.phase = 'boons';
    game.setupOrder = game.players.map((x) => x.id).reverse();
  }
  return {};
}

function takeBoon(p, boonId) {
  const idx = game.boons.findIndex((b) => b.id === boonId);
  if (idx === -1) return { error: 'That boon is not available.' };
  const [b] = game.boons.splice(idx, 1);
  p.boon = b.id;
  if (b.coins) p.coins += b.coins;
  grant(p, RS.BOON[b.id].gain); // paid at once, not as income
  return { coins: b.coins };
}

function pickStartBoon(pid, boonId) {
  if (game.phase !== 'boons') return { error: 'Not choosing boons now.' };
  if (game.setupOrder[0] !== pid) return { error: 'It is not your turn to choose.' };
  const p = findPlayer(pid);
  const r = takeBoon(p, boonId);
  if (r.error) return r;
  addLog(`${p.name} takes a boon: ${RS.BOON[boonId].text}.`);
  game.setupOrder.shift();
  if (!game.setupOrder.length) {
    game.order = game.players.map((x) => x.id);
    startRound();
  }
  return {};
}

// ---------------------------------------------------------------------------
// Rounds
// ---------------------------------------------------------------------------
function startRound() {
  game.round++;
  game.phase = 'play';
  game.passed = [];
  game.nextStart = null;
  game.turn = 0;
  game.manaTaken = {};
  game.extra = null;
  for (const p of game.players) p.used = {};
  const goal = RS.GOAL[game.goals[game.round - 1]];
  addLog(`— Round ${game.round} of ${RS.ROUNDS} — goal: ${goalText(goal)}.`);
  for (const pid of game.order) {
    const p = findPlayer(pid);
    const inc = income(p);
    p.workers += inc.workers;
    p.coins += inc.coins;
    const s = gainSages(p, inc.sages);
    const m = gainMana(p, inc.mana);
    addLog(`${p.name} collects income: ${inc.workers}W, ${inc.coins}C, ${s}S, ${m} power.`);
  }
}

function goalText(g) {
  const what = { cottage: 'Cottage built', market: 'Market built', great: 'Citadel/Oracle built', shovel: 'shovel used', town: 'Town founded' }[g.build];
  return `${g.vp} points per ${what}`;
}
function goalNow() { return RS.GOAL[game.goals[game.round - 1]]; }
function goalVp(p, kind, times = 1, why) {
  const g = goalNow();
  if (!g || g.build !== kind || !times) return;
  const vp = g.vp * times;
  p.vp += vp;
  addLog(`${p.name} scores ${vp} points from the round goal${why ? ` (${why})` : ''}.`);
}

function advanceTurn() {
  if (game.passed.length === game.order.length) { game.extra = null; endRound(); return; }
  // Riftmages double turn: the same player keeps acting.
  const x = game.extra;
  if (x) {
    if (x.pid === game.order[game.turn] && x.left > 0 && !game.passed.includes(x.pid)) { x.left--; return; }
    game.extra = null;
  }
  const n = game.order.length;
  for (let i = 1; i <= n; i++) {
    const idx = (game.turn + i) % n;
    if (!game.passed.includes(game.order[idx])) { game.turn = idx; return; }
  }
}

// Called after any action/decision: if nothing is pending, move on.
function settle() {
  if (game.pending.length) return;
  const next = game.afterPending;
  game.afterPending = null;
  if (next === 'turn') advanceTurn();
  else if (next === 'round') finishRound();
}

function endRound() {
  // Order for next round: clockwise from the first player to pass.
  const seat = game.players.map((p) => p.id);
  const start = seat.indexOf(game.nextStart);
  const nextOrder = seat.slice(start).concat(seat.slice(0, start));
  if (game.round >= RS.ROUNDS) { finalScoring(); return; }
  game.order = nextOrder;
  game.turn = 0;
  const g = goalNow();
  for (const pid of nextOrder) {
    const p = findPlayer(pid);
    const times = Math.floor(p.spirit[g.spirit] / g.per);
    if (!times) continue;
    const r = g.reward;
    if (r.shovels) {
      const count = r.shovels * times;
      if (p.faction === 'ashtitans' && count < 2) {
        addLog(`${p.name} earns 1 free shovel from ${RS.SPIRIT[g.spirit].name}, but a single shovel is no use to Ashtitans.`);
        continue;
      }
      game.pending.push({ kind: 'shovels', pid, count, source: 'spirit' });
      addLog(`${p.name} earns ${plural(count, 'free shovel')} from ${RS.SPIRIT[g.spirit].name}.`);
    } else {
      const bundle = {};
      for (const [k, v] of Object.entries(r)) bundle[k] = v * times;
      grant(p, bundle);
      addLog(`${p.name} earns ${rewardText(bundle)} from ${RS.SPIRIT[g.spirit].name}.`);
    }
  }
  game.afterPending = 'round';
  settle();
}

function rewardText(r) {
  const parts = [];
  if (r.workers) parts.push(plural(r.workers, 'Worker'));
  if (r.coins) parts.push(plural(r.coins, 'Coin'));
  if (r.sages) parts.push(plural(r.sages, 'Sage'));
  if (r.mana) parts.push(`${r.mana} power`);
  return parts.join(', ');
}

function finishRound() {
  for (const b of game.boons) b.coins++;
  startRound();
}

// ---------------------------------------------------------------------------
// Building & upgrading
// ---------------------------------------------------------------------------
// After a structure appears/changes at h, offer neighbours mana.
function offerLeech(builder, h) {
  const n = game.players.length;
  const seat = game.players.findIndex((x) => x.id === builder.id);
  const adj = HEX[h].nb.concat(bridgePartners(h));
  const chant = builder.faction === 'chanters' ? { pid: builder.id, took: false, asked: 0 } : null;
  for (let i = 1; i < n; i++) {
    const o = game.players[(seat + i) % n];
    let sum = 0;
    for (const a of adj) {
      const b = game.buildings[a];
      if (b && b.owner === o.id) sum += RS.BUILDINGS[b.type].value;
    }
    if (!sum) continue;
    let amount = Math.min(sum, manaRoom(o));
    if (!amount) continue;
    let cost = amount - 1;
    if (cost > o.vp) { cost = o.vp; amount = cost + 1; }
    if (cost === 0) {
      gainMana(o, amount);
      addLog(`${o.name} gains ${amount} power from ${builder.name}'s building.`);
      if (chant) chant.took = true;
    } else {
      game.pending.push({ kind: 'leech', pid: o.id, amount, cost, from: builder.name, chant: chant ? builder.id : undefined });
      if (chant) chant.asked++;
    }
  }
  if (!chant) return;
  if (chant.asked) game.chant = { pid: chant.pid, took: chant.took };
  else if (chant.took) devotion(builder);
}

// Chanters: an opponent took mana from their building → +1 on a track of choice.
function devotion(p) {
  if (!RS.SPIRIT_IDS.some((s) => canAdvance(p, s))) return;
  game.pending.push({ kind: 'spirit', pid: p.id, steps: 1, why: 'Devotion' });
}

function townGroup(pid, h) {
  const seen = new Set([h]);
  const stack = [h];
  while (stack.length) {
    const x = stack.pop();
    for (const n of directFor(x, pid)) {
      const b = game.buildings[n];
      if (b && b.owner === pid && !seen.has(n)) { seen.add(n); stack.push(n); }
    }
  }
  return [...seen];
}

function townQualifies(p, group) {
  const types = group.map((x) => game.buildings[x].type);
  const power = types.reduce((s, t) => s + RS.BUILDINGS[t].value, 0);
  const size = types.includes('oracle') ? 3 : RS.TOWN_SIZE;
  const needPower = p.blessings.some((b) => RS.BLESSING[b].town6) ? 6 : RS.TOWN_POWER;
  return group.length >= size && power >= needPower;
}

function checkTown(p, h) {
  if (!game.buildings[h] || game.buildings[h].owner !== p.id) return;
  const group = townGroup(p.id, h);
  if (group.some((x) => game.town[x])) { group.forEach((x) => { game.town[x] = true; }); return; }
  if (Object.values(game.charters).every((c) => !c)) return; // no charters left
  if (townQualifies(p, group)) { foundTown(p, group); return; }
  if (p.faction !== 'tidecallers') return;
  // Tidecallers may join their structures across one river space.
  const rivers = new Set();
  for (const x of group) for (const n of HEX[x].nb) if (HEX[n].river) rivers.add(n);
  for (const r of rivers) {
    const merged = new Set(group);
    for (const n of HEX[r].nb) {
      const b = game.buildings[n];
      if (!b || b.owner !== p.id || merged.has(n)) continue;
      const other = townGroup(p.id, n);
      if (other.some((x) => game.town[x])) continue;
      other.forEach((x) => merged.add(x));
    }
    if (merged.size > group.length && townQualifies(p, [...merged])) { foundTown(p, [...merged], r); return; }
  }
}

function foundTown(p, group, river) {
  group.forEach((x) => { game.town[x] = true; });
  if (river !== undefined) game.riverTowns[river] = p.id;
  p.towns++;
  addLog(`🏘️ ${p.name} founds a Town${river !== undefined ? ` across the river at ${HEX[river].label}` : ''}!`);
  goalVp(p, 'town', 1, 'Town');
  if (p.faction === 'shoalkin') { p.workers += 3; addLog(`${p.name}'s swarm brings 3 Workers.`); }
  if (p.faction === 'thornweavers') { p.vp += 5; addLog(`${p.name} scores 5 points for the Town.`); }
  game.pending.unshift({ kind: 'charter', pid: p.id });
}

function afterBuild(p, h, type, fromType) {
  offerLeech(p, h);
  checkTown(p, h);
  if (type === 'cottage') {
    goalVp(p, 'cottage', 1, 'Cottage');
    for (const b of p.blessings) if (RS.BLESSING[b].cottageVp) p.vp += RS.BLESSING[b].cottageVp;
  }
  if (type === 'market') {
    goalVp(p, 'market', 1, 'Market');
    for (const b of p.blessings) if (RS.BLESSING[b].marketVp) p.vp += RS.BLESSING[b].marketVp;
  }
  if (type === 'citadel' || type === 'oracle') goalVp(p, 'great', 1, RS.BUILDINGS[type].name);
  if (type === 'shrine' || type === 'oracle') {
    game.pending.unshift({ kind: 'blessing', pid: p.id });
    if (p.faction === 'riftmages') game.pending.unshift({ kind: 'blessing', pid: p.id });
  }
  if (type === 'citadel') citadelBuilt(p);
}

// One-off effects of building a Citadel.
function citadelBuilt(p) {
  switch (p.faction) {
    case 'hearthfolk':
      game.pending.push({ kind: 'shovels', pid: p.id, count: 3, source: 'citadel', build: true });
      addLog(`${p.name}'s Plough day: 3 free shovels to use.`);
      break;
    case 'chanters':
      p.vp += 7;
      addLog(`${p.name}'s Pilgrimage: +7 points.`);
      break;
    case 'mirebrewers': {
      const g = gainMana(p, 12);
      addLog(`${p.name}'s Great work: +${g} power.`);
      break;
    }
    case 'mirewardens': {
      const max = Math.min(3, p.workers, RS.MAX_SAGES - p.sagesSpent - p.sages);
      if (max > 0) game.pending.push({ kind: 'ordain', pid: p.id, max });
      break;
    }
    case 'tidecallers':
      if (p.sailing < fac(p).sailingMax) {
        p.sailing++;
        p.vp += fac(p).sailingVp[p.sailing];
        addLog(`${p.name}'s High tide: Sailing rises to ${p.sailing} (+${fac(p).sailingVp[p.sailing]} points).`);
      }
      break;
    case 'grovekin':
      game.pending.push({ kind: 'blessing', pid: p.id });
      addLog(`${p.name}'s Communion: take a Blessing.`);
      break;
    default:
  }
}

function placeCottage(p, h) {
  game.buildings[h] = { owner: p.id, type: 'cottage' };
  p.built.cottage++;
  afterBuild(p, h, 'cottage');
}

function hasOpponentNear(p, h) {
  return HEX[h].nb.concat(bridgePartners(h)).some((n) => game.buildings[n] && game.buildings[n].owner !== p.id);
}

function upgradeCost(p, h, to) {
  const f = fac(p);
  if (to === 'market') return hasOpponentNear(p, h) ? f.costs.marketNear : f.costs.market;
  return f.costs[to] || null;
}

function doUpgrade(p, h, to, free) {
  h = Number(h);
  const b = game.buildings[h];
  if (!b || b.owner !== p.id) return { error: 'That is not your structure.' };
  if (RS.UPGRADES[to] !== b.type) return { error: `A ${RS.BUILDINGS[b.type].name} can't become a ${RS.BUILDINGS[to] ? RS.BUILDINGS[to].name : '?'}.` };
  if (p.built[to] >= RS.BUILDINGS[to].max) return { error: `You have no ${RS.BUILDINGS[to].name}s left.` };
  const cost = free ? {} : upgradeCost(p, h, to);
  if (!canPay(p, cost)) return { error: needText(p, cost) };
  pay(p, cost);
  p.built[b.type]--;
  p.built[to]++;
  const from = b.type;
  b.type = to;
  addLog(`${p.name} upgrades a ${RS.BUILDINGS[from].name} to a ${RS.BUILDINGS[to].name} at ${HEX[h].label} (${free ? 'free' : costText(cost)}).`);
  afterBuild(p, h, to, from);
  return {};
}

// ---------------------------------------------------------------------------
// Transforming terrain
// ---------------------------------------------------------------------------
// opts: { hex, target, build, source }
// source: undefined (pay Workers), 'shovel1'/'shovel2' (mana action), 'boon',
// 'stomp' (Ashtitans citadel), 'pending' (free shovels from a reward).
// Deepdelvers / Skyweavers may reach one space further (two for Skyweavers with
// their Citadel) on any of these except 'pending' and 'stomp', for an extra cost.
const SKIP_SOURCES = [null, 'shovel1', 'shovel2', 'boon'];

function doTransform(p, opts) {
  const h = Number(opts.hex);
  const hex = HEX[h];
  if (!hex || hex.river) return { error: 'Pick a land space.' };
  if (game.buildings[h]) return { error: 'That space already has a structure.' };
  const source = opts.source || null;
  const pendingItem = source === 'pending' ? myFirstPending(p.id) : null;
  if (source === 'pending' && (!pendingItem || pendingItem.kind !== 'shovels' || pendingItem.pid !== p.id)) {
    return { error: 'You have no free shovels to place.' };
  }
  let skip = false;
  if (!reachSet(p).has(h)) {
    if (SKIP_SOURCES.includes(source) && skipSet(p).has(h)) skip = true;
    else return { error: 'That space is out of your reach (not next to your structures, by bridge or by sailing).' };
  }

  const cur = game.terrain[h];
  const home = fac(p).home;
  const target = source === 'stomp' ? home : (opts.target || cur);
  if (!RS.TERRAIN[target]) return { error: 'Unknown terrain.' };
  const steps = RS.shovelsNeeded(p.faction, cur, target);
  const build = !!opts.build;
  if (build && source === 'pending' && !pendingItem.build) return { error: 'You cannot build with these shovels — transform only.' };
  if (build && target !== home) return { error: 'You can only build a Cottage on your home terrain.' };
  if (!build && steps === 0) return { error: 'That space is already that terrain.' };
  if (build && p.built.cottage >= RS.BUILDINGS.cottage.max) return { error: 'You have no Cottages left.' };

  let free = 0;
  let manaCost = 0;
  if (source === 'shovel1' || source === 'shovel2') {
    const a = RS.MANA_ACTION[source];
    if (game.manaTaken[source]) return { error: 'That power action was already taken this round.' };
    if (p.mana[2] < a.cost) return { error: `You need ${a.cost} power in pool III.` };
    manaCost = a.cost;
    free = source === 'shovel1' ? 1 : 2;
  } else if (source === 'boon') {
    if (!p.boon || RS.BOON[p.boon].action !== 'shovel') return { error: 'Your boon has no shovel action.' };
    if (p.used.boon) return { error: 'You already used your boon this round.' };
    free = 1;
  } else if (source === 'stomp') {
    if (fac(p).citadelAction !== 'stomp' || !p.built.citadel) return { error: 'You need the Ashtitans’ Citadel.' };
    if (p.used.citadel) return { error: 'You already used your Citadel this round.' };
    if (steps === 0) return { error: `That space is already ${RS.TERRAIN[home].name}.` };
    free = 2;
  } else if (source === 'pending') {
    free = pendingItem.count;
    if (steps > free) return { error: `You only have ${plural(free, 'free shovel')}.` };
  } else if (source) {
    return { error: 'Unknown shovel source.' };
  }
  if (free && steps === 0) return { error: 'No transformation needed there — pick a space that needs shovels.' };

  const freeUsed = Math.min(free, steps);
  const bought = steps - freeUsed;
  const priestly = p.faction === 'mirewardens';
  const cost = priestly ? { sages: bought } : { workers: bought * digRate(p) };
  if (build) {
    cost.workers = (cost.workers || 0) + fac(p).costs.cottage.workers;
    cost.coins = fac(p).costs.cottage.coins;
  }
  if (skip) {
    const extra = RS.skipCost(p.faction, p.built.citadel > 0);
    for (const [k, v] of Object.entries(extra)) cost[k] = (cost[k] || 0) + v;
  }
  if (!canPay(p, cost)) return { error: needText(p, cost) };

  // Commit.
  pay(p, cost);
  if (manaCost) { spendMana(p, manaCost); game.manaTaken[source] = true; }
  if (source === 'boon') p.used.boon = true;
  if (source === 'stomp') p.used.citadel = true;
  if (skip) {
    p.vp += RS.SKIP_VP;
    addLog(`${p.name} ${p.faction === 'deepdelvers' ? 'tunnels' : 'rides the sky'} to ${HEX[h].label} (+${RS.SKIP_VP} points).`);
  }
  if (steps) {
    game.terrain[h] = target;
    const paid = bought ? (priestly ? `, ${plural(bought, 'Sage')}` : `, ${bought * digRate(p)} Workers`) : '';
    addLog(`${p.name} transforms ${HEX[h].label} from ${RS.TERRAIN[cur].name} to ${RS.TERRAIN[target].name} (${plural(steps, 'shovel')}${paid}).`);
    if (source !== 'pending' || pendingItem.source !== 'spirit') goalVp(p, 'shovel', steps, plural(steps, 'shovel'));
    if (priestly && bought) { p.vp += 2 * bought; addLog(`${p.name} scores ${2 * bought} points for sacred digging.`); }
    shovelsUsed(p, steps);
  }
  if (build) {
    placeCottage(p, h);
    addLog(`${p.name} builds a Cottage at ${HEX[h].label}.`);
  }
  // Leftover shovels.
  const giant = p.faction === 'ashtitans';
  if (source === 'pending') {
    pendingItem.count -= steps;
    if (build) pendingItem.build = false;
    if (pendingItem.count <= 0 || (giant && pendingItem.count < 2)) game.pending.splice(game.pending.indexOf(pendingItem), 1);
  } else if (free > freeUsed && target === home && !(giant && free - freeUsed < 2)) {
    game.pending.push({ kind: 'shovels', pid: p.id, count: free - freeUsed, source: 'leftover' });
  }
  return {};
}

// ---------------------------------------------------------------------------
// Other actions
// ---------------------------------------------------------------------------
function doSailing(p) {
  if (!fac(p).sailingMax) return { error: `The ${fac(p).name} have no Sailing.` };
  if (p.sailing >= fac(p).sailingMax) return { error: 'Your Sailing is already at its maximum.' };
  const cost = RS.COSTS.sailing;
  if (!canPay(p, cost)) return { error: needText(p, cost) };
  pay(p, cost);
  p.sailing++;
  const vp = fac(p).sailingVp[p.sailing];
  p.vp += vp;
  addLog(`${p.name} raises Sailing to ${p.sailing} (+${vp} points).`);
  return {};
}

function doDigging(p) {
  if (!fac(p).diggingMax) return { error: `The ${fac(p).name} cannot improve Digging.` };
  if (p.digging >= fac(p).diggingMax) return { error: 'Your Digging is already at its best.' };
  const cost = fac(p).diggingCost;
  if (!canPay(p, cost)) return { error: needText(p, cost) };
  pay(p, cost);
  p.digging++;
  p.vp += RS.DIGGING_VP;
  addLog(`${p.name} improves Digging: shovels now cost ${digRate(p)} Workers (+${RS.DIGGING_VP} points).`);
  return {};
}

function doSendSage(p, spirit, spot) {
  if (!RS.SPIRIT[spirit]) return { error: 'Unknown Spirit track.' };
  if (p.sages < 1) return { error: 'You have no Sage to send.' };
  if (p.spirit[spirit] >= 10 || (p.spirit[spirit] === 9 && !canReach10(p, spirit))) {
    return { error: `You can't advance further on ${RS.SPIRIT[spirit].name}.` };
  }
  let steps = 1;
  if (spot !== 'return' && spot !== undefined && spot !== null) {
    const i = Number(spot);
    const spots = game.spiritSpots[spirit];
    if (!(i >= 0 && i < spots.length)) return { error: 'Unknown sage space.' };
    if (spots[i]) return { error: 'That sage space is taken.' };
    steps = RS.SAGE_SPOTS[i];
    spots[i] = p.id;
    p.sagesSpent++;
  }
  p.sages--;
  const got = advanceSpirit(p, spirit, steps);
  addLog(`${p.name} sends a Sage to ${RS.SPIRIT[spirit].name}${steps === 1 ? ' (it returns)' : ''}: +${got} (now ${p.spirit[spirit]}).`);
  return {};
}
function canReach10(p, s) {
  return keysLeft(p) > 0 && !game.players.some((o) => o.id !== p.id && o.spirit && o.spirit[s] === 10);
}

// via: 'mana' (the mana action) or 'workers' (Bridgewrights, 2 Workers).
function doBridge(p, spotId, via) {
  if (via === 'workers' && p.faction !== 'bridgewrights') return { error: 'Only the Bridgewrights build Bridges with Workers.' };
  const spot = bridgeSpot[spotId];
  if (!spot) return { error: 'Pick a bridge spot.' };
  if (game.bridges[spotId]) return { error: 'There is already a bridge there.' };
  if (p.bridgesLeft <= 0) return { error: 'You have no bridges left.' };
  const own = (h) => game.buildings[h] && game.buildings[h].owner === p.id;
  if (!own(spot.a) && !own(spot.b)) return { error: 'A bridge must touch one of your structures.' };
  if (via === 'workers') {
    const cost = { workers: 2 };
    if (!canPay(p, cost)) return { error: needText(p, cost) };
    pay(p, cost);
  } else {
    const a = RS.MANA_ACTION.bridge;
    if (game.manaTaken.bridge) return { error: 'The bridge action was already taken this round.' };
    if (p.mana[2] < a.cost) return { error: `You need ${a.cost} power in pool III.` };
    spendMana(p, a.cost);
    game.manaTaken.bridge = true;
  }
  game.bridges[spotId] = p.id;
  p.bridgesLeft--;
  addLog(`${p.name} builds a Bridge between ${HEX[spot.a].label} and ${HEX[spot.b].label}.`);
  checkTown(p, spot.a);
  checkTown(p, spot.b);
  return {};
}

function doManaAction(p, id, body) {
  const a = RS.MANA_ACTION[id];
  if (!a) return { error: 'Unknown power action.' };
  if (id === 'bridge') return doBridge(p, body.spot, 'mana');
  if (id === 'shovel1' || id === 'shovel2') return doTransform(p, { ...body, source: id });
  if (game.manaTaken[id]) return { error: 'That power action was already taken this round.' };
  if (p.mana[2] < a.cost) return { error: `You need ${a.cost} power in pool III.` };
  if (id === 'sage' && RS.MAX_SAGES - p.sagesSpent - p.sages <= 0) return { error: 'All your Sages are already in play.' };
  spendMana(p, a.cost);
  game.manaTaken[id] = true;
  if (id === 'sage') gainSages(p, 1);
  if (id === 'workers') p.workers += 2;
  if (id === 'coins') p.coins += 7;
  addLog(`${p.name} spends ${a.cost} mana: ${a.text}.`);
  return {};
}

function doSpecial(p, body) {
  const which = body.which;
  if (which === 'boonSpirit' || which === 'blessSpirit') {
    if (which === 'boonSpirit') {
      if (!p.boon || RS.BOON[p.boon].action !== 'spirit') return { error: 'Your boon has no Spirit action.' };
      if (p.used.boon) return { error: 'You already used your boon this round.' };
    } else {
      if (!p.blessings.some((b) => RS.BLESSING[b].action === 'spirit')) return { error: 'You have no Blessing with a Spirit action.' };
      if (p.used.blessing) return { error: 'You already used that Blessing this round.' };
    }
    if (!RS.SPIRIT[body.spirit]) return { error: 'Pick a Spirit track.' };
    const got = advanceSpirit(p, body.spirit, 1);
    if (!got) return { error: `You can't advance further on ${RS.SPIRIT[body.spirit].name}.` };
    p.used[which === 'boonSpirit' ? 'boon' : 'blessing'] = true;
    addLog(`${p.name} advances on ${RS.SPIRIT[body.spirit].name} (now ${p.spirit[body.spirit]}).`);
    return {};
  }
  if (which === 'boonShovel') return doTransform(p, { ...body, source: 'boon' });

  // Citadel actions.
  const f = fac(p);
  if (!p.built.citadel || !f.citadelAction) return { error: 'You have no Citadel action.' };
  if (p.used.citadel) return { error: 'You already used your Citadel this round.' };
  switch (f.citadelAction) {
    case 'kindle': {
      if (!RS.SPIRIT[body.spirit]) return { error: 'Pick a Spirit track.' };
      const got = advanceSpirit(p, body.spirit, 2);
      if (!got) return { error: `You can't advance further on ${RS.SPIRIT[body.spirit].name}.` };
      p.used.citadel = true;
      addLog(`${p.name} holds a Communion on ${RS.SPIRIT[body.spirit].name}: +${got} (now ${p.spirit[body.spirit]}).`);
      return {};
    }
    case 'stomp': return doTransform(p, { ...body, source: 'stomp' });
    case 'bustle': {
      const h = Number(body.hex);
      const b = game.buildings[h];
      if (!b || b.owner !== p.id || b.type !== 'cottage') return { error: 'Pick one of your Cottages.' };
      const r = doUpgrade(p, h, 'market', true);
      if (r.error) return r;
      p.used.citadel = true;
      return {};
    }
    case 'wildride': {
      const h = Number(body.hex);
      if (!HEX[h] || HEX[h].river || game.terrain[h] !== 'forest') return { error: 'Pick an empty Forest space.' };
      if (game.buildings[h]) return { error: 'That space is taken.' };
      if (p.built.cottage >= RS.BUILDINGS.cottage.max) return { error: 'You have no Cottages left.' };
      p.used.citadel = true;
      placeCottage(p, h);
      addLog(`${p.name} takes a Wild ride and builds a free Cottage at ${HEX[h].label}.`);
      return {};
    }
    case 'rift':
      p.used.citadel = true;
      game.extra = { pid: p.id, left: 2 };
      addLog(`${p.name} opens a Rift: a double turn.`);
      return {};
    case 'duststorm': {
      const h = Number(body.hex);
      if (!HEX[h] || HEX[h].river) return { error: 'Pick a land space.' };
      if (game.buildings[h]) return { error: 'That space is taken.' };
      if (!directSet(p).has(h)) return { error: 'The dust storm only reaches spaces directly next to your structures (not across a river or bridge).' };
      if (game.terrain[h] === 'desert') return { error: 'That space is already Desert.' };
      const build = !!body.build;
      if (build) {
        if (p.built.cottage >= RS.BUILDINGS.cottage.max) return { error: 'You have no Cottages left.' };
        if (!canPay(p, fac(p).costs.cottage)) return { error: needText(p, fac(p).costs.cottage) };
        pay(p, fac(p).costs.cottage);
      }
      const from = game.terrain[h];
      game.terrain[h] = 'desert';
      p.used.citadel = true;
      addLog(`${p.name} raises a Dust storm: ${HEX[h].label} turns from ${RS.TERRAIN[from].name} to Desert.`);
      if (build) { placeCottage(p, h); addLog(`${p.name} builds a Cottage at ${HEX[h].label}.`); }
      return {};
    }
    default: return { error: 'You have no Citadel action.' };
  }
}

// Bridgewrights' Toll roads: Bridges with one of your structures at each end.
function tollBridges(p) {
  return Object.entries(game.bridges).filter(([id, o]) => {
    if (o !== p.id) return false;
    const b = bridgeSpot[id];
    const own = (h) => game.buildings[h] && game.buildings[h].owner === p.id;
    return own(b.a) && own(b.b);
  }).length;
}

function doPass(p, boonId) {
  const old = p.boon ? RS.BOON[p.boon] : null;
  const last = game.round >= RS.ROUNDS;
  if (!last && !game.boons.some((b) => b.id === boonId)) return { error: 'Pick a boon to take for next round.' };
  let vp = 0;
  if (old && old.pass === 'cottage') vp += p.built.cottage;
  if (old && old.pass === 'market') vp += 2 * p.built.market;
  if (old && old.pass === 'great') vp += 4 * (p.built.citadel + p.built.oracle);
  for (const b of p.blessings) {
    const t = RS.BLESSING[b].passMarkets;
    if (t) vp += t[p.built.market];
  }
  if (p.faction === 'bridgewrights' && p.built.citadel) vp += 3 * tollBridges(p);
  p.vp += vp;
  if (old) game.boons.push({ id: old.id, coins: 0 });
  p.boon = null;
  if (!game.passed.length) game.nextStart = p.id;
  game.passed.push(p.id);
  let msg = `${p.name} passes${vp ? ` (+${vp} points)` : ''}`;
  if (!last) {
    const r = takeBoon(p, boonId);
    msg += ` and takes a boon: ${RS.BOON[boonId].text}${r.coins ? ` (+${r.coins} Coins)` : ''}`;
  }
  addLog(msg + '.');
  return {};
}

// Free conversions, only on your own turn.
function doConvert(p, kind) {
  switch (kind) {
    case 'mana2sage':
      if (p.mana[2] < 5) return { error: 'You need 5 power in pool III.' };
      if (RS.MAX_SAGES - p.sagesSpent - p.sages <= 0) return { error: 'All your Sages are already in play.' };
      spendMana(p, 5); gainSages(p, 1); break;
    case 'mana2worker':
      if (p.mana[2] < 3) return { error: 'You need 3 power in pool III.' };
      spendMana(p, 3); p.workers++; break;
    case 'mana2coin':
      if (p.mana[2] < 1) return { error: 'You need 1 power in pool III.' };
      spendMana(p, 1); p.coins++; break;
    case 'sage2worker':
      if (p.sages < 1) return { error: 'You have no Sage.' };
      p.sages--; p.workers++; break;
    case 'worker2coin':
      if (p.workers < 1) return { error: 'You have no Worker.' };
      p.workers--; p.coins++; break;
    case 'vp2coin':
      if (p.faction !== 'mirebrewers') return { error: 'Only the Mirebrewers can trade points for Coins.' };
      if (p.vp < 1) return { error: 'You have no points to trade.' };
      p.vp--; p.coins++; break;
    case 'coins2vp':
      if (p.faction !== 'mirebrewers') return { error: 'Only the Mirebrewers can trade Coins for points.' };
      if (p.coins < 2) return { error: 'You need 2 Coins.' };
      p.coins -= 2; p.vp++; break;
    case 'burn':
      if (p.mana[1] < 2) return { error: 'You need at least 2 power in pool II to burn.' };
      p.mana[1] -= 2; p.mana[2] += 1;
      addLog(`${p.name} burns 1 power (pool II → III, one token lost).`);
      break;
    default: return { error: 'Unknown conversion.' };
  }
  return {};
}

// ---------------------------------------------------------------------------
// Pending decisions
// ---------------------------------------------------------------------------
function answerLeech(p, accept) {
  const i = game.pending.findIndex((x) => x.kind === 'leech' && x.pid === p.id);
  if (i === -1) return { error: 'No power offer is waiting for you.' };
  const item = game.pending[i];
  game.pending.splice(i, 1);
  if (accept) {
    const amount = Math.min(item.amount, manaRoom(p));
    const cost = Math.min(item.cost, Math.max(0, amount - 1), p.vp);
    gainMana(p, amount);
    p.vp -= cost;
    addLog(`${p.name} takes ${amount} power from ${item.from}'s building (−${cost} points).`);
  } else {
    addLog(`${p.name} declines ${item.amount} power.`);
  }
  if (item.chant && game.chant && game.chant.pid === item.chant) {
    if (accept) game.chant.took = true;
    if (!game.pending.some((x) => x.kind === 'leech' && x.chant === item.chant)) {
      const chanter = findPlayer(item.chant);
      if (game.chant.took && chanter) devotion(chanter);
      game.chant = null;
    }
  }
  return {};
}

function pickSpirit(p, spirit) {
  const item = myFirstPending(p.id);
  if (!item || item.kind !== 'spirit') return { error: 'You are not choosing a Spirit track now.' };
  if (!RS.SPIRIT[spirit]) return { error: 'Pick a Spirit track.' };
  const got = advanceSpirit(p, spirit, item.steps);
  if (!got) return { error: `You can't advance further on ${RS.SPIRIT[spirit].name}.` };
  game.pending.splice(game.pending.indexOf(item), 1);
  addLog(`${p.name}'s ${item.why}: +${got} on ${RS.SPIRIT[spirit].name} (now ${p.spirit[spirit]}).`);
  return {};
}

function ordain(p, n) {
  const item = myFirstPending(p.id);
  if (!item || item.kind !== 'ordain') return { error: 'You are not ordaining Sages now.' };
  n = Number(n);
  const max = Math.min(item.max, p.workers, RS.MAX_SAGES - p.sagesSpent - p.sages);
  if (!(Number.isInteger(n) && n >= 0 && n <= max)) return { error: `You can trade 0 to ${max} Workers.` };
  p.workers -= n;
  gainSages(p, n);
  game.pending.splice(game.pending.indexOf(item), 1);
  addLog(`${p.name}'s Ordination: ${plural(n, 'Worker')} become${n === 1 ? 's' : ''} ${plural(n, 'Sage')}.`);
  return {};
}

// Blessing/charter/shovel decisions resolve one at a time, in queue order
// (end-of-round shovels go in next round's play order). Mana offers (leech)
// can be answered by anyone at any time, in parallel.
function activeDecision() {
  return game.pending.find((x) => x.kind !== 'leech') || null;
}
function myFirstPending(pid) {
  const d = activeDecision();
  return d && d.pid === pid ? d : null;
}

function pickBlessing(p, id) {
  const item = myFirstPending(p.id);
  if (!item || item.kind !== 'blessing') return { error: 'You are not choosing a Blessing now.' };
  const b = RS.BLESSING[id];
  if (!b || !game.blessings[id]) return { error: 'That Blessing is not available.' };
  if (p.blessings.includes(id)) return { error: 'You already have that Blessing.' };
  game.blessings[id]--;
  p.blessings.push(id);
  game.pending.splice(game.pending.indexOf(item), 1);
  const got = advanceSpirit(p, b.spirit, b.steps);
  addLog(`${p.name} receives a Blessing: ${b.text} (+${got} ${RS.SPIRIT[b.spirit].name}).`);
  if (b.town6) for (const h of ownHexes(p.id)) checkTown(p, h);
  return {};
}

function pickCharter(p, id) {
  const item = myFirstPending(p.id);
  if (!item || item.kind !== 'charter') return { error: 'You are not choosing a Town charter now.' };
  const c = RS.CHARTER[id];
  if (!c || !game.charters[id]) return { error: 'That charter is not available.' };
  game.charters[id]--;
  game.pending.splice(game.pending.indexOf(item), 1);
  p.charters.push(id);
  p.vp += c.vp;
  if (c.reward.spirits) for (const s of RS.SPIRIT_IDS) advanceSpirit(p, s, 1);
  else grant(p, c.reward);
  addLog(`${p.name} takes a Town charter: ${c.text}.`);
  return {};
}

function skipShovels(p) {
  const item = myFirstPending(p.id);
  if (!item || item.kind !== 'shovels') return { error: 'You have no free shovels to place.' };
  game.pending.splice(game.pending.indexOf(item), 1);
  addLog(`${p.name} leaves ${plural(item.count, 'free shovel')} unused.`);
  return {};
}

// ---------------------------------------------------------------------------
// Final scoring
// ---------------------------------------------------------------------------
function splitTiers(entries, tiers) {
  // entries: [{ p, v }] with v > 0. Returns Map(p -> points).
  const out = new Map();
  const sorted = entries.filter((e) => e.v > 0).sort((a, b) => b.v - a.v);
  let rank = 0;
  while (rank < sorted.length && rank < tiers.length) {
    const v = sorted[rank].v;
    const group = sorted.filter((e) => e.v === v);
    const pot = tiers.slice(rank, rank + group.length).reduce((s, x) => s + x, 0);
    const each = Math.floor(pot / group.length);
    for (const e of group) out.set(e.p, each);
    rank += group.length;
  }
  return out;
}

function areaSize(p) {
  const mine = ownHexes(p.id);
  const set = new Set(mine);
  const skip = RS.skipRange(p.faction, p.built.citadel > 0);
  const seen = new Set();
  let best = 0;
  for (const start of mine) {
    if (seen.has(start)) continue;
    let size = 0;
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const x = stack.pop();
      size++;
      const links = directFor(x, p.id).slice();
      for (const [n, d] of Object.entries(TOPO.riverDist[x])) if (d <= p.sailing) links.push(Number(n));
      for (const [n, d] of HEX_DIST[x]) if (d <= skip + 1) links.push(n);
      for (const n of links) if (set.has(n) && !seen.has(n)) { seen.add(n); stack.push(n); }
    }
    best = Math.max(best, size);
  }
  return best;
}

function finalScoring() {
  const ps = game.players;
  const rows = Object.fromEntries(ps.map((p) => [p.id, { before: p.vp, spirits: {}, area: 0, areaSize: 0, resources: 0 }]));
  for (const s of RS.SPIRIT_IDS) {
    const m = splitTiers(ps.map((p) => ({ p: p.id, v: p.spirit[s] })), [8, 4, 2]);
    for (const p of ps) { const v = m.get(p.id) || 0; rows[p.id].spirits[s] = v; p.vp += v; }
  }
  const sizes = ps.map((p) => ({ p: p.id, v: areaSize(p) }));
  const am = splitTiers(sizes, [18, 12, 6]);
  for (const p of ps) {
    rows[p.id].areaSize = sizes.find((x) => x.p === p.id).v;
    rows[p.id].area = am.get(p.id) || 0;
    p.vp += rows[p.id].area;
    const coins = p.coins + p.workers + p.sages + p.mana[2] + Math.floor(p.mana[1] / 2);
    rows[p.id].resources = Math.floor(coins / 3);
    p.vp += rows[p.id].resources;
    rows[p.id].total = p.vp;
  }
  const top = Math.max(...ps.map((p) => p.vp));
  game.final = { rows, winners: ps.filter((p) => p.vp === top).map((p) => p.id) };
  game.phase = 'gameover';
  addLog(`🏁 Final scoring done. ${ps.filter((p) => p.vp === top).map(pname).join(' & ')} win${game.final.winners.length > 1 ? '' : 's'} with ${top} points!`);
}

// ---------------------------------------------------------------------------
// State for clients
// ---------------------------------------------------------------------------
function publicPlayer(p) {
  const out = { id: p.id, name: p.name, connected: p.connected, faction: p.faction || null };
  if (!p.faction) return out;
  Object.assign(out, {
    color: p.color, workers: p.workers, coins: p.coins, sages: p.sages, mana: p.mana, vp: p.vp,
    sagesSpent: p.sagesSpent, sailing: p.sailing, sailingNow: sailingOf(p), digging: p.digging,
    digRate: digRate(p), spirit: p.spirit, built: p.built, bridgesLeft: p.bridgesLeft,
    towns: p.towns, keys: keysLeft(p), charters: p.charters, blessings: p.blessings, boon: p.boon,
    used: p.used, income: nextIncome(p), passed: game.passed.includes(p.id),
  });
  return out;
}

function waitingOn() {
  if (game.phase === 'factions' || game.phase === 'placement' || game.phase === 'boons') return game.setupOrder.slice(0, 1);
  if (game.phase !== 'play') return [];
  if (game.pending.length) {
    const own = activeDecision();
    const ids = new Set(game.pending.filter((x) => x.kind === 'leech').map((x) => x.pid));
    if (own) ids.add(own.pid);
    return [...ids];
  }
  const c = currentPlayer();
  return c ? [c.id] : [];
}

function stateFor(pid) {
  const base = {
    phase: game.phase,
    hostId: game.hostId,
    randomFactions: game.randomFactions,
    log: game.log.slice(-40),
    players: game.players.map(publicPlayer),
  };
  if (game.phase === 'lobby') return base;
  Object.assign(base, {
    terrain: game.terrain,
    buildings: game.buildings,
    town: game.town,
    riverTowns: game.riverTowns,
    extra: game.extra,
    bridges: game.bridges,
    round: game.round,
    goals: game.goals,
    boons: game.boons,
    blessings: game.blessings,
    charters: game.charters,
    manaTaken: game.manaTaken,
    spiritSpots: game.spiritSpots,
    setupOrder: game.setupOrder,
    order: game.order,
    currentId: currentPlayer() ? currentPlayer().id : null,
    pending: game.pending.map((x) => ({ ...x })),
    waiting: waitingOn(),
    final: game.final,
  });
  const p = findPlayer(pid);
  if (p && p.faction && game.phase === 'play') {
    base.you = {
      reach: [...reachSet(p)],
      skip: [...skipSet(p)],
      direct: [...directSet(p)],
      bridgeSpots: TOPO.bridges.filter((b) => !game.bridges[b.id] &&
        [b.a, b.b].some((h) => game.buildings[h] && game.buildings[h].owner === p.id)).map((b) => b.id),
      marketNear: Object.fromEntries(ownHexes(p.id).map((h) => [h, hasOpponentNear(p, h)])),
    };
  }
  return base;
}

function broadcast() {
  for (const [pid, res] of clients) res.write(`data: ${JSON.stringify(stateFor(pid))}\n\n`);
}

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------
function playAction(p, body) {
  const type = body.type;
  if (game.phase !== 'play') return { error: 'The game is not in progress.' };

  // Pending decisions come first.
  if (type === 'leech') return answerLeech(p, !!body.accept);
  const mine = myFirstPending(p.id);
  if (type === 'pickBlessing') return pickBlessing(p, body.id);
  if (type === 'pickCharter') return pickCharter(p, body.id);
  if (type === 'skipShovels') return skipShovels(p);
  if (type === 'pickSpirit') return pickSpirit(p, body.spirit);
  if (type === 'ordain') return ordain(p, body.n);
  if (type === 'transform' && body.source === 'pending') {
    if (!mine || mine.kind !== 'shovels') return { error: 'You have no free shovels to place right now.' };
    return doTransform(p, body);
  }
  if (game.pending.length) {
    return { error: mine ? 'Finish your pending choice first.' : 'Waiting for other players to decide.' };
  }
  if (currentPlayer() !== p) return { error: 'It is not your turn.' };
  if (type === 'convert') return doConvert(p, body.kind);

  let r;
  switch (type) {
    case 'transform': r = doTransform(p, { ...body, source: undefined }); break;
    case 'upgrade': r = doUpgrade(p, body.hex, body.to); break;
    case 'sailing': r = doSailing(p); break;
    case 'digging': r = doDigging(p); break;
    case 'sendSage': r = doSendSage(p, body.spirit, body.spot); break;
    case 'manaAction': r = doManaAction(p, body.id, body); break;
    case 'wrightBridge': r = doBridge(p, body.spot, 'workers'); break;
    case 'special': r = doSpecial(p, body); break;
    case 'pass': r = doPass(p, body.boon); break;
    default: return { error: 'Unknown action.' };
  }
  if (r.error) return r;
  game.afterPending = 'turn'; // the turn ends once follow-up decisions settle
  return r;
}

function handleAction(body) {
  const { type, playerId } = body;

  if (type === 'join') {
    const checked = checkName(body.name, { ...NAME_RULES, taken: game.players.map((p) => p.name) });
    if (checked.error) return { status: 400, json: { error: checked.error } };
    if (game.phase !== 'lobby') return { status: 400, json: { error: 'Game already in progress.' } };
    if (game.players.length >= MAX_PLAYERS) return { status: 400, json: { error: `Game is full (${MAX_PLAYERS} players max).` } };
    const id = crypto.randomUUID();
    game.players.push({ id, name: checked.name, connected: false, faction: null });
    if (!game.hostId) game.hostId = id;
    addLog(`${checked.name} joined.`);
    broadcast();
    return { status: 200, json: { playerId: id, state: stateFor(id) } };
  }

  const p = findPlayer(playerId);
  if (!p) {
    if (type === 'leave') return { status: 200, json: { ok: true } };
    return { status: 400, json: { error: 'Unknown player.' } };
  }
  const isHost = playerId === game.hostId;
  let r = {};

  switch (type) {
    case 'start':
      if (!isHost) return { status: 403, json: { error: 'Only the admin can start the game.' } };
      if (game.phase !== 'lobby') return { status: 400, json: { error: 'Already started.' } };
      r = startGame();
      break;
    case 'setRandom':
      if (!isHost) return { status: 403, json: { error: 'Only the admin can change that.' } };
      if (game.phase !== 'lobby') return { status: 400, json: { error: 'Only in the lobby.' } };
      game.randomFactions = !!body.on;
      break;
    case 'newGame': {
      if (!isHost) return { status: 403, json: { error: 'Only the admin can start a new game.' } };
      const keep = game.players.map((x) => ({ id: x.id, name: x.name, connected: x.connected, faction: null }));
      const rnd = game.randomFactions;
      game = freshGame();
      game.players = keep;
      game.randomFactions = rnd;
      game.hostId = isHost ? playerId : keep[0].id;
      addLog('Back to the lobby.');
      break;
    }
    case 'chooseFaction': r = chooseFaction(playerId, body.faction); break;
    case 'placeInitial': r = placeInitial(playerId, body.hex); break;
    case 'startBoon': r = pickStartBoon(playerId, body.boon); break;
    case 'leave': {
      if (game.phase === 'lobby') {
        const idx = game.players.findIndex((x) => x.id === playerId);
        if (idx !== -1) {
          const [removed] = game.players.splice(idx, 1);
          clients.delete(playerId);
          if (game.hostId === removed.id) game.hostId = game.players[0] ? game.players[0].id : null;
          addLog(`${removed.name} left.`);
        }
      }
      broadcast();
      return { status: 200, json: { ok: true } };
    }
    default:
      r = playAction(p, body);
      if (!r.error) settle();
  }

  if (r && r.error) return { status: 400, json: { error: r.error } };
  broadcast();
  return { status: 200, json: { state: stateFor(playerId) } };
}

// ---------------------------------------------------------------------------
// HTTP + SSE plumbing
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

function handleSSE(req, res, playerId) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write('retry: 2000\n\n');
  const player = findPlayer(playerId);
  if (player) player.connected = true;
  clients.set(playerId, res);
  res.write(`data: ${JSON.stringify(stateFor(playerId))}\n\n`);
  broadcast();
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => {
    clearInterval(keepAlive);
    if (clients.get(playerId) === res) clients.delete(playerId);
    const p = findPlayer(playerId);
    if (p) p.connected = false;
    broadcast();
  });
}

function handleRequest(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/api/events' && req.method === 'GET') {
    const playerId = url.searchParams.get('playerId');
    if (!playerId) { res.writeHead(400).end('playerId required'); return; }
    handleSSE(req, res, playerId);
    return;
  }
  if (url.pathname === '/api/action' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1e5) req.destroy(); });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON.' }));
        return;
      }
      let out;
      try { out = undo.handle(parsed, handleAction); } catch (err) { console.error(err); out = { status: 500, json: { error: 'Server error.' } }; }
      res.writeHead(out.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
    return;
  }
  if (req.method === 'GET') { serveStatic(req, res); return; }
  res.writeHead(405).end('Method not allowed');
}

const server = http.createServer(handleRequest);

const undo = createUndo({
  snapshot: () => structuredClone(game),
  restore: (snap) => { game = snap; },
  players: () => game.players,
  clients,
  broadcast,
  log: addLog,
  labels: {
    chooseFaction: 'faction choice', placeInitial: 'starting Cottage', startBoon: 'boon choice',
    transform: 'transform/build', upgrade: 'upgrade', sailing: 'Sailing upgrade', digging: 'Digging upgrade',
    sendSage: 'sending a Sage', manaAction: 'power action', special: 'special action', pass: 'pass',
    convert: 'conversion', leech: 'power offer answer', pickBlessing: 'Blessing choice',
    pickCharter: 'Town charter choice', skipShovels: 'skipping shovels',
    pickSpirit: 'Spirit track choice', ordain: 'Ordination', wrightBridge: 'Bridge',
  },
});

function terminate() {
  undo.clear();
  game = freshGame();
  for (const res of clients.values()) {
    try { res.write('event: terminated\ndata: {}\n\n'); res.end(); } catch {}
  }
  clients.clear();
}

function summary(viewerId) {
  const players = game.players || [];
  const admin = players.find((p) => p.id === game.hostId);
  const inPlay = ['factions', 'placement', 'boons', 'play'].includes(game.phase);
  return {
    phase: inPlay ? 'play' : game.phase,
    players: players.length,
    connected: players.filter((p) => p.connected).length,
    admin: admin ? admin.name : null,
    joined: !!viewerId && players.some((p) => p.id === viewerId),
    isAdmin: !!viewerId && game.hostId === viewerId,
    myTurn: !!viewerId && inPlay && waitingOn().includes(viewerId),
  };
}

function lanAddresses() {
  const addrs = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const i of ifaces || []) if (i.family === 'IPv4' && !i.internal) addrs.push(i.address);
  }
  return addrs;
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log('\n  🌋  Realmshapers server running!\n');
    console.log('  On this computer:   http://localhost:' + PORT);
    for (const a of lanAddresses()) console.log('  On your LAN:         http://' + a + ':' + PORT);
    console.log('\n  Press Ctrl+C to stop.\n');
  });
}

module.exports = {
  handleRequest, summary, terminate, undo,
  handleAction, getGame: () => game, setGame: (g) => { game = g; }, TOPO, reachSet, skipSet, nextIncome, sailingOf,
};
