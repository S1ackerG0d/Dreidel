'use strict';

// Realmshapers engine tests (no HTTP): targeted rule checks plus many complete
// random games played by bots through handleAction — the same entry point the
// browser uses — checking invariants after every move.
//   node realmshapers/test/server.test.js

const RS = require('../public/data.js');
const srv = require('../server.js');
const { handleAction, getGame, TOPO } = srv;

let failures = 0;
let passes = 0;
function check(cond, msg) {
  if (cond) passes++;
  else { failures++; console.error('FAIL - ' + msg); }
}
const act = (body) => handleAction(body);
const ok = (out) => out.status === 200;
const game = () => getGame();
const P = (id) => game().players.find((p) => p.id === id);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function newTable(names, factions) {
  srv.terminate();
  const ids = names.map((n) => act({ type: 'join', name: n }).json.playerId);
  check(ok(act({ type: 'start', playerId: ids[0] })), 'admin starts the game');
  ids.forEach((id, i) => {
    const f = factions ? factions[i] : RS.FACTION_IDS.find((x) => !game().players.some((p) => p.faction === x));
    check(ok(act({ type: 'chooseFaction', playerId: id, faction: f })), `chooses ${f}`);
  });
  return ids;
}

function placeAll() {
  let guard = 0;
  while (game().phase === 'placement' && guard++ < 20) {
    const pid = game().setupOrder[0];
    const home = RS.FACTIONS[P(pid).faction].home;
    const spots = TOPO.land.filter((h) => game().terrain[h] === home && !game().buildings[h]);
    check(ok(act({ type: 'placeInitial', playerId: pid, hex: pick(spots) })), 'places a starting cottage');
  }
  while (game().phase === 'boons' && guard++ < 40) {
    const pid = game().setupOrder[0];
    check(ok(act({ type: 'startBoon', playerId: pid, boon: game().boons[0].id })), 'takes a starting boon');
  }
}

// ---------------------------------------------------------------------------
// 1. Data sanity
// ---------------------------------------------------------------------------
check(TOPO.hexes.length === 113, '113 spaces on the map');
check(TOPO.land.length === 77, '77 land spaces (11 per terrain)');
check(TOPO.bridges.length > 20, 'plenty of bridge spots');
check(RS.terraformSteps('meadow', 'dune') === 1, 'terrain cycle wraps around');
check(RS.terraformSteps('meadow', 'woodland') === 3, 'opposite terrains are 3 shovels apart');
check(RS.FACTION_IDS.length === 7, 'seven factions');
check(new Set(RS.FACTION_IDS.map((f) => RS.FACTIONS[f].home)).size === 7, 'one faction per terrain');
check(RS.BLESSINGS.reduce((s, b) => s + b.copies, 0) === 28, '28 blessing tiles');

// ---------------------------------------------------------------------------
// 2. Setup + targeted rules
// ---------------------------------------------------------------------------
{
  const [a, b] = newTable(['Ann', 'Bob'], ['hearthfolk', 'mirewardens']);
  check(game().phase === 'placement', 'placement after factions');
  check(!ok(act({ type: 'placeInitial', playerId: b, hex: TOPO.land[0] })), 'out-of-turn placement refused');
  const wrong = TOPO.land.find((h) => game().terrain[h] !== 'meadow');
  check(!ok(act({ type: 'placeInitial', playerId: a, hex: wrong })), 'starting cottage must be on home terrain');
  placeAll();
  check(game().phase === 'play' && game().round === 1, 'round 1 begins after boons');
  const pa = P(a);
  // Income: 3 workers start + (1 base + 2 cottages) = 6 (+ boon workers)
  const boonW = (RS.BOON[pa.boon].income.workers || 0);
  check(pa.workers === 3 + 3 + boonW, 'round-1 income includes cottages and base worker');

  check(pa.mana.reduce((s, x) => s + x, 0) === 12, 'mana totals 12 at start');

  // Conversions only on your turn.
  const cur = game().order[game().turn];
  const other = cur === a ? b : a;
  P(cur).mana = [0, 0, 12];
  check(!ok(act({ type: 'convert', playerId: other, kind: 'mana2coin' })), 'cannot convert on another player’s turn');
  const coins = P(cur).coins;
  check(ok(act({ type: 'convert', playerId: cur, kind: 'mana2coin' })), 'convert 1 mana to a coin');
  check(P(cur).coins === coins + 1 && P(cur).mana[0] === 1 && P(cur).mana[2] === 11, 'mana moves III → I when spent');
  check(game().order[game().turn] === cur, 'conversion does not end the turn');

  // Burn
  P(cur).mana = [0, 5, 0];
  check(ok(act({ type: 'convert', playerId: cur, kind: 'burn' })), 'burn mana');
  check(P(cur).mana[1] === 3 && P(cur).mana[2] === 1, 'burn removes one token and moves one to III');

  // Sailing
  P(cur).sages = 1; P(cur).coins = 10;
  const vp0 = P(cur).vp;
  const sail0 = P(cur).sailing;
  check(ok(act({ type: 'sailing', playerId: cur })), 'advance sailing');
  check(P(cur).sailing === sail0 + 1 && P(cur).vp === vp0 + sail0 + 2, 'sailing gives level+1 points');
  check(game().order[game().turn] === other, 'main action ends the turn');
}

// Spirit tracks: thresholds, key needed for 10.
{
  const [a, b] = newTable(['Cat', 'Dan'], ['emberkin', 'tidecallers']);
  placeAll();
  const cur = game().order[game().turn];
  const p = P(cur);
  p.spirit.flame = 2; p.mana = [5, 7, 0]; p.sages = 3;
  check(ok(act({ type: 'sendSage', playerId: cur, spirit: 'flame', spot: 0 })), 'send sage to the 3-step space');
  check(p.spirit.flame === 5, 'advanced 3 steps');
  check(p.mana[0] === 2 && p.mana[1] === 10, 'passing 3 and 5 gives 1+2 mana');
  check(game().spiritSpots.flame[0] === cur && p.sagesSpent === 1, 'sage stays on the track space');
  const other = game().order[game().turn];
  P(other).spirit.tide = 8; P(other).sages = 1;
  check(ok(act({ type: 'sendSage', playerId: other, spirit: 'tide', spot: 1 })), 'send sage toward 10 without a key');
  check(P(other).spirit.tide === 9, 'stopped at 9 without a town key');
}

// Building, leech and market discount.
{
  const [a, b] = newTable(['Eve', 'Fay'], ['sandriders', 'hearthfolk']);
  // Hand-place structures for a controlled test.
  const g = game();
  g.phase = 'placement';
  // Find two adjacent land hexes for a and b.
  const ha = TOPO.land.find((h) => TOPO.hexes[h].nb.some((n) => !TOPO.hexes[n].river));
  const hb = TOPO.hexes[ha].nb.find((n) => !TOPO.hexes[n].river);
  g.terrain[ha] = 'dune'; g.terrain[hb] = 'meadow';
  g.setupOrder = [a, b, b, a];
  act({ type: 'placeInitial', playerId: a, hex: ha });
  act({ type: 'placeInitial', playerId: b, hex: hb });
  const spareA = TOPO.land.find((h) => g.terrain[h] === 'dune' && !g.buildings[h] && !TOPO.hexes[h].nb.includes(hb));
  const spareB = TOPO.land.find((h) => g.terrain[h] === 'meadow' && !g.buildings[h] && !TOPO.hexes[h].nb.includes(ha));
  act({ type: 'placeInitial', playerId: b, hex: spareB });
  act({ type: 'placeInitial', playerId: a, hex: spareA });
  placeAll();
  const pa = P(a), pb = P(b);
  // Make sure it's a's turn.
  if (g.order[g.turn] !== a) g.turn = g.order.indexOf(a);
  pa.workers = 10; pa.coins = 20;
  pb.mana = [0, 6, 6]; pb.vp = 20;
  check(ok(act({ type: 'upgrade', playerId: a, hex: ha, to: 'market' })), 'upgrade cottage to market');
  check(pa.coins === 17, 'market next to an opponent costs 3 coins');
  // Fay's cottage (value 1) is next door: 1 mana costs 0 points, so it is taken automatically.
  check(g.pending.length === 0 && pb.mana[2] === 7 && pb.mana[1] === 5 && pb.vp === 20, 'a free 1-mana offer is accepted automatically');
  check(g.order[g.turn] === b, 'turn passes once nothing is pending');
  // Fay upgrades to a Market: Eve's Market (value 2) is next door → a 2-mana offer costing 1 point.
  pb.workers = 10; pb.coins = 20;
  const ea = P(a);
  ea.mana = [4, 8, 0]; ea.vp = 30;
  check(ok(act({ type: 'upgrade', playerId: b, hex: hb, to: 'market' })), 'Fay upgrades next to Eve');
  check(g.pending.length === 1 && g.pending[0].pid === a && g.pending[0].amount === 2 && g.pending[0].cost === 1, 'Eve is offered 2 mana for 1 point');
  check(!ok(act({ type: 'sailing', playerId: a })), 'nobody acts while an offer is open');
  check(ok(act({ type: 'leech', playerId: a, accept: true })), 'Eve accepts');
  check(ea.mana[0] === 2 && ea.mana[1] === 10 && ea.vp === 29, 'Eve gains 2 mana (I→II) and pays 1 point');
  check(g.order[g.turn] === a, 'turn moves on after the offer is answered');
}

// ---------------------------------------------------------------------------
// 3. Random full games
// ---------------------------------------------------------------------------
function candidateActions(p) {
  const g = game();
  const out = [];
  const reach = [...srv.reachSet(p)].filter((h) => !g.buildings[h]);
  const home = RS.FACTIONS[p.faction].home;
  for (const h of reach) {
    out.push({ type: 'transform', hex: h, target: home, build: true });
    out.push({ type: 'transform', hex: h, target: home, build: false });
  }
  for (const [h, b] of Object.entries(g.buildings)) {
    if (b.owner !== p.id) continue;
    for (const [to, from] of Object.entries(RS.UPGRADES)) if (from === b.type) out.push({ type: 'upgrade', hex: +h, to });
  }
  out.push({ type: 'sailing' }, { type: 'digging' });
  for (const s of RS.SPIRIT_IDS) for (const spot of [0, 1, 2, 3, 'return']) out.push({ type: 'sendSage', spirit: s, spot });
  for (const a of ['sage', 'workers', 'coins']) out.push({ type: 'manaAction', id: a });
  for (const spot of TOPO.bridges.map((b) => b.id)) out.push({ type: 'manaAction', id: 'bridge', spot });
  for (const h of reach) {
    out.push({ type: 'manaAction', id: 'shovel1', hex: h, target: home, build: true });
    out.push({ type: 'manaAction', id: 'shovel2', hex: h, target: home, build: true });
    out.push({ type: 'special', which: 'boonShovel', hex: h, target: home, build: true });
    out.push({ type: 'special', which: 'citadel', hex: h, target: home, build: true });
  }
  for (const s of RS.SPIRIT_IDS) {
    out.push({ type: 'special', which: 'boonSpirit', spirit: s });
    out.push({ type: 'special', which: 'blessSpirit', spirit: s });
    out.push({ type: 'special', which: 'citadel', spirit: s });
  }
  out.push({ type: 'special', which: 'citadel' });
  for (const spot of TOPO.bridges.map((b) => b.id)) out.push({ type: 'special', which: 'citadel', spot });
  for (const h of TOPO.land) if (g.terrain[h] === 'woodland') out.push({ type: 'special', which: 'citadel', hex: h });
  return out;
}

function invariants(label) {
  const g = game();
  for (const p of g.players) {
    if (!p.faction) continue;
    const m = p.mana[0] + p.mana[1] + p.mana[2];
    if (!(m <= 12 && m >= 0 && p.mana.every((x) => x >= 0))) { check(false, `${label}: mana pools valid for ${p.name} ${p.mana}`); return false; }
    if (!(p.workers >= 0 && p.coins >= 0 && p.sages >= 0 && p.vp >= 0)) { check(false, `${label}: resources non-negative for ${p.name}`); return false; }
    if (p.sages + p.sagesSpent > RS.MAX_SAGES) { check(false, `${label}: sage limit for ${p.name}`); return false; }
    for (const s of RS.SPIRIT_IDS) if (p.spirit[s] < 0 || p.spirit[s] > 10) { check(false, 'spirit range'); return false; }
    const onBoard = {};
    for (const b of Object.values(g.buildings)) if (b.owner === p.id) onBoard[b.type] = (onBoard[b.type] || 0) + 1;
    for (const t of RS.BUILDING_IDS) {
      if ((onBoard[t] || 0) !== p.built[t] || p.built[t] > RS.BUILDINGS[t].max) { check(false, `${label}: built counts for ${p.name} ${t}`); return false; }
    }
  }
  for (const s of RS.SPIRIT_IDS) {
    if (g.players.filter((p) => p.spirit && p.spirit[s] === 10).length > 1) { check(false, 'only one player on 10'); return false; }
  }
  for (const [h, b] of Object.entries(g.buildings)) {
    const p = P(b.owner);
    if (g.terrain[h] !== RS.FACTIONS[p.faction].home) { check(false, `${label}: building on non-home terrain`); return false; }
  }
  return true;
}

function resolvePending() {
  const g = game();
  let guard = 0;
  while (g.pending.length && guard++ < 50) {
    const item = g.pending.find((x) => x.kind !== 'leech') || g.pending[0];
    const p = P(item.pid);
    let out;
    if (item.kind === 'leech') out = act({ type: 'leech', playerId: p.id, accept: Math.random() < 0.7 });
    else if (item.kind === 'blessing') {
      const opts = Object.keys(g.blessings).filter((id) => g.blessings[id] > 0 && !p.blessings.includes(id));
      out = act({ type: 'pickBlessing', playerId: p.id, id: pick(opts) });
    } else if (item.kind === 'charter') {
      const opts = Object.keys(g.charters).filter((id) => g.charters[id] > 0);
      out = act({ type: 'pickCharter', playerId: p.id, id: pick(opts) });
    } else if (item.kind === 'shovels') {
      const reach = [...srv.reachSet(p)].filter((h) => !g.buildings[h]);
      const home = RS.FACTIONS[p.faction].home;
      const tries = reach.filter((h) => RS.terraformSteps(g.terrain[h], home) <= item.count && g.terrain[h] !== home);
      out = tries.length && Math.random() < 0.8
        ? act({ type: 'transform', playerId: p.id, hex: pick(tries), target: home, source: 'pending' })
        : act({ type: 'skipShovels', playerId: p.id });
    }
    if (!ok(out)) { check(false, `pending ${item.kind} could not be resolved: ${out.json.error}`); return false; }
  }
  return true;
}

function randomGame(n) {
  const names = ['Ann', 'Bob', 'Cat', 'Dan', 'Eve'].slice(0, n);
  const facs = [];
  newTable(names, null);
  placeAll();
  const g = game();
  let moves = 0;
  const counts = {};
  while (g.phase === 'play' && moves < 3000) {
    if (!resolvePending()) return;
    if (g.phase !== 'play') break;
    const pid = g.order[g.turn];
    const p = P(pid);
    // Sometimes convert first.
    if (Math.random() < 0.2) act({ type: 'convert', playerId: pid, kind: pick(['mana2coin', 'mana2worker', 'burn', 'mana2sage']) });
    const cands = candidateActions(p).sort(() => Math.random() - 0.5);
    // Prefer acting; pass with some probability, more as resources dwindle.
    let done = false;
    if (Math.random() > 0.08) {
      for (const c of cands.slice(0, 400)) {
        const before = g.turn;
        const out = act({ ...c, playerId: pid });
        if (ok(out)) { counts[c.type + (c.id ? ':' + c.id : '') + (c.which ? ':' + c.which : '')] = 1 + (counts[c.type] || 0); done = true; break; }
      }
    }
    if (!done) {
      const out = act({ type: 'pass', playerId: pid, boon: g.boons.length ? pick(g.boons).id : undefined });
      if (!ok(out)) { check(false, 'pass failed: ' + out.json.error); return; }
    }
    moves++;
    if (!invariants(`game(${n}) move ${moves}`)) return;
  }
  check(g.phase === 'gameover', `${n}-player random game reaches the end (phase ${g.phase}, round ${g.round}, moves ${moves})`);
  check(g.final && g.final.winners.length >= 1, 'final scoring names a winner');
  return counts;
}

const allCounts = {};
const seen = { town: 0, blessing: 0, endShovels: 0, track10: 0, bridges: 0 };
for (let i = 0; i < 40; i++) {
  const c = randomGame(2 + (i % 4));
  if (c) for (const k of Object.keys(c)) allCounts[k] = (allCounts[k] || 0) + c[k];
  const g = game();
  seen.town += g.players.reduce((s, p) => s + p.towns, 0);
  seen.blessing += g.players.reduce((s, p) => s + p.blessings.length, 0);
  seen.track10 += g.players.reduce((s, p) => s + RS.SPIRIT_IDS.filter((x) => p.spirit[x] === 10).length, 0);
  seen.bridges += Object.keys(g.bridges).length;
  seen.endShovels += g.log.filter((l) => /free shovel/.test(l.message)).length;
}
console.log('action types exercised:', Object.keys(allCounts).sort().join(', '));
console.log('across 40 games:', JSON.stringify(seen));
check(seen.town > 0 && seen.blessing > 0 && seen.bridges > 0, 'random games found towns, took blessings and built bridges');

console.log(`\n${passes} passed, ${failures} failed`);
if (failures) process.exit(1);
