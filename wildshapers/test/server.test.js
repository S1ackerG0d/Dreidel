'use strict';

// Drives Wildshapers through handleAction (no HTTP), the same entry point the
// browser uses: specific rules first, then whole games played by a bot that
// only ever picks moves the server offers.

const { handleAction, getRoom, stateFor, terminate, summary } = require('../server.js');
const E = require('../engine.js');

let failures = 0;
function check(cond, msg) {
  if (cond) console.log('ok - ' + msg);
  else { failures++; console.error('FAIL - ' + msg); }
}

const room = () => getRoom();
const act = (type, playerId, extra = {}) => handleAction({ type, playerId, ...extra });
const P = (id) => room().players.find((p) => p.id === id);

function setup(names, peoples = []) {
  terminate();
  const ids = names.map((n) => act('join', null, { name: n }).json.playerId);
  peoples.forEach((k, i) => { if (k) act('pickPeople', ids[i], { people: k }); });
  return ids;
}

// ---- map ---------------------------------------------------------------------
for (let k = 0; k < 20; k++) {
  const map = E.generateMap();
  const counts = {};
  for (const t of map) counts[t] = (counts[t] || 0) + 1;
  if (!E.LAND.every((t) => counts[t] >= 9) || !counts.river) { check(false, 'map has rivers and ≥9 of every terrain'); break; }
  if (k === 19) check(true, 'maps always have rivers and ≥9 of every terrain');
}
check(E.neighbors(0).length === 2 || E.neighbors(0).length === 3, 'corner hex has few neighbours');
check(E.neighbors(E.COLS * 2 + 5).length === 6, 'inner hex has six neighbours');

// ---- lobby ---------------------------------------------------------------------
let [a, b, c] = setup(['Ann', 'Bob', 'Cat'], ['thornkin', 'mirefolk']);
check(act('join', null, { name: 'Forest Fan' }).status === 400, 'terrain names are refused');
check(act('join', null, { name: 'ann' }).status === 400, 'duplicate names are refused');
check(act('pickPeople', b, { people: 'thornkin' }).status === 400, 'two players can’t lead the same people');
check(act('start', b).status === 403, 'only the admin starts');
check(act('start', a).status === 200 && room().phase === 'setup', 'admin starts; setup begins');
check(!!P(c).people && P(c).people !== 'thornkin' && P(c).people !== 'mirefolk', 'an unclaimed player gets a free people');
check(act('join', null, { name: 'Dan' }).status === 400, 'can’t join mid-game');

// ---- setup: snake order ---------------------------------------------------------
const homeCells = (id) => room().map.map((t, i) => [t, i])
  .filter(([t, i]) => t === E.PEOPLES[P(id).people].home && !room().buildings[i]).map(([, i]) => i);
check(summary(a).myTurn && !summary(b).myTurn, 'first player places first');
const wrong = room().map.findIndex((t) => t !== E.PEOPLES[P(a).people].home);
check(act('setupHut', a, { cell: wrong }).status === 400, 'starting Huts only go on home terrain');
check(act('setupHut', b, { cell: homeCells(b)[0] }).status === 400, 'out of turn is refused');
const order = [];
for (let k = 0; k < 6; k++) {
  const id = E.currentId(room());
  order.push(id);
  act('setupHut', id, { cell: homeCells(id)[0] });
}
check(order.join() === [a, b, c, c, b, a].join(), 'setup goes in snake order');
check(room().phase === 'playing' && room().round === 1, 'round 1 starts after setup');
check(P(a).workers === E.START.workers + 1 + 2 && P(a).coins === E.START.coins + 2, 'income: base + 1 worker per Hut');

// ---- core moves -----------------------------------------------------------------
{
  const r = room();
  const pa = P(a);
  const opts = stateFor(a).options;
  check(opts && Object.keys(opts.cells).length > 0, 'the current player gets move options');
  check(stateFor(b).options === null, 'other players get no move options');
  // Reshape-and-build somewhere directly adjacent (no ferry) and check costs.
  const pick = Object.entries(opts.cells).find(([cell, list]) =>
    list.some((o) => o.type === 'settle') && E.reachable(r, pa).get(Number(cell)) === 0);
  const cell = Number(pick[0]);
  const from = r.map[cell];
  const before = { w: pa.workers, c: pa.coins, vp: pa.vp };
  const want = Math.max(1, E.TERRAINS[from].hard - 1); // Thornkin: 1 fewer worker
  check(act('settle', a, { cell }).status === 200, 'reshape and build in one action');
  check(r.map[cell] === 'forest' && r.buildings[cell] && r.buildings[cell].kind === 'hut', 'the hex becomes Forest with a Hut');
  check(before.w - pa.workers === want + 1, 'Thornkin pay 1 fewer worker to reshape');
  check(before.c - pa.coins === 2, 'a Hut costs 2 coins');
  check(pa.vp > before.vp, 'building scores VP');
  check(E.currentId(r) === b, 'the turn passes on');
  check(act('settle', a, { cell }).status === 400, 'can’t move out of turn');
}

// Far hexes are refused.
{
  const r = room();
  const far = r.map.findIndex((t, i) => t !== 'river' && !r.buildings[i] && !E.reachable(r, P(b)).has(i));
  check(act('reshape', b, { cell: far }).status === 400, 'hexes away from your buildings are refused');
}

// Trades are free; pass gives coins to the first passer and sets next order.
{
  const r = room();
  const pb = P(b);
  pb.coins = 10;
  const w = pb.workers;
  check(act('trade', b, { trade: 'buyWorker' }).status === 200 && pb.workers === w + 1 && pb.coins === 7, 'trade 3 coins → 1 worker');
  check(E.currentId(r) === b, 'trading doesn’t use your turn');
  check(act('pass', b).status === 200 && pb.coins === 9, 'first to pass takes 2 coins');
  check(E.currentId(r) === c, 'passed players are skipped');
  act('pass', c);
  check(E.currentId(r) === a, 'back to the one player still going');
  act('pass', a);
  check(r.round === 2 && r.order.join() === [b, c, a].join(), 'pass order is the next round’s turn order');
}

// Upgrades and Lore.
{
  const r = room();
  const id = E.currentId(r);
  const p = P(id);
  p.coins = 50; p.workers = 50; p.insight = 10;
  const hut = Number(Object.entries(r.buildings).find(([, x]) => x.owner === id && x.kind === 'hut')[0]);
  check(act('upgrade', id, { cell: hut, to: 'tower' }).status === 400, 'a Hut can’t jump to a Tower');
  check(act('upgrade', id, { cell: hut, to: 'workshop' }).status === 200 && r.buildings[hut].kind === 'workshop', 'Hut → Workshop');
  const id2 = E.currentId(r);
  act('pass', id2);
  const id3 = E.currentId(r);
  act('pass', id3);
  check(E.currentId(r) === id, 'back to the upgrader');
  check(act('upgrade', id, { cell: hut, to: 'citadel' }).status === 200 && r.buildings[hut].kind === 'citadel', 'Workshop → Citadel');
  check(act('study', id, { lore: 'grand' }).status === 200, 'studying Lore');
  check(p.lore.includes('grand') && p.insight === 6, 'Lore costs insight');
  check(act('study', id, { lore: 'grand' }).status === 400, 'each Lore once');
}

// ---- full games by a random bot ---------------------------------------------------
function botGame(n, seed) {
  let s = seed;
  const rng = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const names = ['Ann', 'Bob', 'Cat', 'Dee', 'Eve'].slice(0, n);
  const ids = setup(names);
  act('start', ids[0]);
  let steps = 0;
  while (room().phase !== 'gameover' && steps++ < 5000) {
    const id = E.currentId(room());
    let opts = stateFor(id).options;
    if (room().phase === 'setup') {
      const cells = Object.keys(opts.cells);
      act('setupHut', id, { cell: Number(cells[Math.floor(rng() * cells.length)]) });
      continue;
    }
    if (rng() < 0.15) {
      const t = opts.trades.filter((x) => x.afford);
      if (t.length) act('trade', id, { trade: t[Math.floor(rng() * t.length)].id });
      opts = stateFor(id).options; // trading changes what you can afford
    }
    const moves = [];
    for (const [cell, list] of Object.entries(opts.cells)) for (const o of list) if (o.afford) moves.push({ ...o, cell: Number(cell) });
    for (const l of opts.lore) if (l.afford) moves.push({ type: 'study', lore: l.id });
    if (!moves.length || rng() < 0.08) { act('pass', id); continue; }
    // Prefer building over reshaping alone so the board fills up.
    const good = moves.filter((m) => m.type !== 'reshape');
    const pool = good.length && rng() < 0.8 ? good : moves;
    const m = pool[Math.floor(rng() * pool.length)];
    const out = act(m.type, id, m);
    if (out.status !== 200) { check(false, `offered move was refused: ${m.type} → ${out.json.error}`); return; }
    for (const p of room().players) {
      if (p.coins < 0 || p.workers < 0 || p.insight < 0) { check(false, 'resources never go negative'); return; }
    }
  }
  const r = room();
  check(r.phase === 'gameover' && r.round === E.ROUNDS, `${n}-player bot game reaches the end of round ${E.ROUNDS}`);
  check(r.standings.length === n && r.standings[0].vp >= r.standings[n - 1].vp, 'final standings are sorted');
  for (const p of r.players) {
    for (const [k, info] of Object.entries(E.BUILDINGS)) {
      if (E.count(r, p.id, k) > info.supply) check(false, `${k} supply respected`);
    }
  }
  const occupied = Object.keys(r.buildings).every((cell) => r.map[cell] === E.PEOPLES[E.player(r, r.buildings[cell].owner).people].home);
  check(occupied, 'every building stands on its owner’s home terrain');
  console.log(`   scores: ${r.standings.map((x) => `${x.name} ${x.vp}`).join(', ')}`);
}
for (const [n, seed] of [[2, 1], [3, 7], [4, 42], [5, 99]]) botGame(n, seed);

// ---- networks --------------------------------------------------------------------
{
  terminate();
  const fake = { map: new Array(E.ROWS * E.COLS).fill('forest'), buildings: {}, players: [] };
  const p = { id: 'x', people: 'thornkin', lore: [] };
  fake.players.push(p);
  fake.buildings[0] = { owner: 'x', kind: 'hut' };
  fake.buildings[1] = { owner: 'x', kind: 'hut' };
  fake.buildings[2] = { owner: 'x', kind: 'hut' };
  fake.buildings[10] = { owner: 'x', kind: 'hut' };
  check(E.largestNetwork(fake, p) === 3, 'largest network counts connected buildings only');
  fake.map[3] = 'river';
  fake.buildings[4] = { owner: 'x', kind: 'hut' };
  check(E.largestNetwork(fake, p) === 4, 'a one-hex river crossing links a network');
}

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll Wildshapers checks passed.');
