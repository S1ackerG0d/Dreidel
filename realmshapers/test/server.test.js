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
    const homes = game().players.filter((p) => p.faction).map((p) => RS.FACTIONS[p.faction].home);
    const f = factions ? factions[i] : pick(RS.FACTION_IDS.filter((x) => !homes.includes(RS.FACTIONS[x].home)));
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
check(RS.MAP_ROWS.length === 9 && RS.MAP_ROWS.every((row, r) => row.length === (r % 2 ? 12 : 13)), 'map is 9 rows, 13 and 12 wide');
check(RS.TERRAIN_IDS.every((t) => TOPO.land.filter((h) => TOPO.hexes[h].terrain === t).length === 11), 'fixed map has 11 of each terrain');
check(RS.terraformSteps('plains', 'desert') === 1, 'terrain cycle wraps around');
check(RS.terraformSteps('plains', 'forest') === 3, 'opposite terrains are 3 shovels apart');
check(RS.FACTION_IDS.length === 14, 'fourteen factions');
check(RS.TERRAIN_IDS.every((t) => RS.FACTION_IDS.filter((f) => RS.FACTIONS[f].home === t).length === 2), 'two factions per terrain');
check(RS.shovelsNeeded('ashtitans', 'desert', 'wasteland') === 2 && RS.shovelsNeeded('ashtitans', 'forest', 'wasteland') === 2, 'Ashtitans always need 2 shovels to Wasteland');
check(RS.shovelsNeeded('ashtitans', 'desert', 'plains') === 1, 'Ashtitans transform to other terrains normally');
check(RS.BLESSINGS.reduce((s, b) => s + b.copies, 0) === 28, '28 blessing tiles');
{
  // Starting Workers, Coins, Sages and mana (pool I, pool II) match the original game's faction boards.
  const START = {
    grovekin: [3, 15, 0, 5, 7], thornweavers: [3, 15, 0, 5, 7], mirebrewers: [3, 15, 0, 5, 7],
    mirewardens: [1, 15, 1, 5, 7], hearthfolk: [3, 15, 0, 3, 9], chanters: [3, 15, 0, 5, 7],
    bridgewrights: [2, 10, 0, 3, 9], deepdelvers: [3, 15, 0, 5, 7], tidecallers: [3, 15, 0, 3, 9],
    shoalkin: [8, 20, 0, 3, 9], riftmages: [4, 15, 0, 5, 7], ashtitans: [3, 15, 0, 5, 7],
    skyweavers: [3, 15, 0, 7, 5], sandriders: [2, 15, 0, 5, 7],
  };
  for (const [fid, [w, c, sg, m1, m2]] of Object.entries(START)) {
    const s = RS.FACTIONS[fid].start;
    check(s.workers === w && s.coins === c && s.sages === sg && s.mana.join() === [m1, m2, 0].join(), `${fid} starting resources`);
  }
}

// ---------------------------------------------------------------------------
// 2. Setup + targeted rules
// ---------------------------------------------------------------------------
{
  const [a, b] = newTable(['Ann', 'Bob'], ['hearthfolk', 'mirewardens']);
  check(game().phase === 'placement', 'placement after factions');
  check(TOPO.land.every((h) => game().terrain[h] === TOPO.hexes[h].terrain), 'game starts on the fixed board');
  check(!ok(act({ type: 'placeInitial', playerId: b, hex: TOPO.land[0] })), 'out-of-turn placement refused');
  const wrong = TOPO.land.find((h) => game().terrain[h] !== 'plains');
  check(!ok(act({ type: 'placeInitial', playerId: a, hex: wrong })), 'starting cottage must be on home terrain');
  placeAll();
  check(game().phase === 'play' && game().round === 1, 'round 1 begins after boons');
  const pa = P(a);
  // 3 workers start + income (1 base + 2 cottages) = 6, plus any Workers the starting boon paid
  const boonW = (RS.BOON[pa.boon].gain.workers || 0);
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
  const [a, b] = newTable(['Cat', 'Dan'], ['chanters', 'tidecallers']);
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
  const [a, b] = newTable(['Eve', 'Fay'], ['skyweavers', 'hearthfolk']);
  // Hand-place structures for a controlled test.
  const g = game();
  g.phase = 'placement';
  // Find two adjacent land hexes for a and b.
  const ha = TOPO.land.find((h) => TOPO.hexes[h].nb.some((n) => !TOPO.hexes[n].river));
  const hb = TOPO.hexes[ha].nb.find((n) => !TOPO.hexes[n].river);
  g.terrain[ha] = 'desert'; g.terrain[hb] = 'plains';
  g.setupOrder = [a, b, b, a];
  act({ type: 'placeInitial', playerId: a, hex: ha });
  act({ type: 'placeInitial', playerId: b, hex: hb });
  const spareA = TOPO.land.find((h) => g.terrain[h] === 'desert' && !g.buildings[h] && !TOPO.hexes[h].nb.includes(hb));
  const spareB = TOPO.land.find((h) => g.terrain[h] === 'plains' && !g.buildings[h] && !TOPO.hexes[h].nb.includes(ha));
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
// 2b. Faction abilities
// ---------------------------------------------------------------------------
// Put a game into round 1 with hand-placed Cottages. layout: { pid: [hex...] }.
function handSetup(ids, layout) {
  const g = game();
  for (const pid of ids) {
    for (const h of layout[pid]) {
      g.terrain[h] = RS.FACTIONS[P(pid).faction].home;
      g.buildings[h] = { owner: pid, type: 'cottage' };
      P(pid).built.cottage++;
    }
  }
  // Fixed round goals, so a randomly drawn "points per shovel" goal can't add
  // points to the exact scores these rule checks expect.
  g.goals = RS.GOALS.map((x) => x.id).filter((x) => RS.GOAL[x].build !== 'shovel').slice(0, RS.ROUNDS);
  g.phase = 'boons';
  g.setupOrder = ids.slice().reverse();
  placeAll();
  check(g.phase === 'play', 'hand setup reaches play');
  return g;
}
const landNb = (h) => TOPO.hexes[h].nb.filter((n) => !TOPO.hexes[n].river);
function giveTurn(pid) { const g = game(); g.pending = []; g.turn = g.order.indexOf(pid); }
// A land space with a run of land neighbours: h0 - h1 - h2 in a line-ish chain.
function landChain(len) {
  for (const start of TOPO.land) {
    const chain = [start];
    while (chain.length < len) {
      const last = chain[chain.length - 1];
      const next = landNb(last).find((n) => !chain.includes(n) && chain.every((c) => c === last || !TOPO.hexes[c].nb.includes(n)));
      if (next === undefined) break;
      chain.push(next);
    }
    if (chain.length === len) return chain;
  }
  return null;
}

{
  // Name filter: the title and its halves, and singular/plural forms of game terms.
  const join = (name) => { srv.terminate(); return ok(act({ type: 'join', name })); };
  for (const n of ['Shaper', 'shapers', 'Realm Shaper', 'Realm-Shapers', 'Shaper Sam', 'REALMSHAPER',
    'Realmshapers', 'Realm', 'Realms', 'Riftmage', 'Sandrider', 'Chanter', 'Cottages', 'Oracles',
    'Mountain', 'Lake', 'Plain', 'Fires', 'Water', 'Earth', 'Wind', 'Power', 'Sages', 'Bridges', 'Towns', 'Point', 'Key', 'Communion']) {
    check(!join(n), `name "${n}" refused`);
  }
  for (const n of ['Ann', 'Realm Walker', 'Shapeshifter', 'Sharper', 'Keystone', 'Lakeisha']) {
    check(join(n), `name "${n}" allowed`);
  }
}

{
  // One player per home terrain; placement order with 3- and 1-cottage peoples.
  srv.terminate();
  const ids = ['Ann', 'Bob', 'Cat', 'Dan'].map((n) => act({ type: 'join', name: n }).json.playerId);
  act({ type: 'start', playerId: ids[0] });
  check(ok(act({ type: 'chooseFaction', playerId: ids[0], faction: 'riftmages' })), 'Riftmages chosen');
  check(!ok(act({ type: 'chooseFaction', playerId: ids[1], faction: 'ashtitans' })), 'second Wasteland people refused');
  check(ok(act({ type: 'chooseFaction', playerId: ids[1], faction: 'sandriders' })), 'Sandriders chosen');
  check(ok(act({ type: 'chooseFaction', playerId: ids[2], faction: 'hearthfolk' })), 'Hearthfolk chosen');
  check(ok(act({ type: 'chooseFaction', playerId: ids[3], faction: 'mirewardens' })), 'Mirewardens chosen');
  const [r, sr, hf, mw] = ids;
  check(JSON.stringify(game().setupOrder) === JSON.stringify([sr, hf, mw, mw, hf, sr, sr, r]), 'Sandriders place a third Cottage, then Riftmages their only one');
  placeAll();
  check(P(r).built.cottage === 1 && P(sr).built.cottage === 3 && P(hf).built.cottage === 2, 'starting Cottage counts');
  check(P(mw).sages >= 1, 'Mirewardens start with a Sage');
}

{
  // Random deal never puts two peoples on one terrain.
  let clash = false;
  for (let i = 0; i < 30; i++) {
    srv.terminate();
    const ids = ['Ann', 'Bob', 'Cat', 'Dan', 'Eve'].map((n) => act({ type: 'join', name: n }).json.playerId);
    act({ type: 'setRandom', playerId: ids[0], on: true });
    act({ type: 'start', playerId: ids[0] });
    const homes = game().players.map((p) => RS.FACTIONS[p.faction].home);
    if (new Set(homes).size !== homes.length) clash = true;
  }
  check(!clash, 'random deal gives every player a different terrain');
}

{
  // Structure costs and income follow each faction's own tables.
  const F = RS.FACTIONS;
  check(F.bridgewrights.costs.cottage.coins === 1 && F.bridgewrights.costs.market.coins === 4 && F.bridgewrights.costs.marketNear.coins === 2, 'Bridgewrights build cheaply');
  check(F.shoalkin.costs.cottage.workers === 2 && F.shoalkin.costs.market.coins === 8 && F.shoalkin.costs.oracle.workers === 5, 'Shoalkin build dearly');
  check(F.riftmages.costs.citadel.coins === 4 && F.skyweavers.costs.citadel.coins === 10 && F.mirewardens.costs.oracle.coins === 10, 'Citadel and Oracle prices vary');
  check(RS.FACTION_IDS.every((id) => F[id].costs.marketNear.coins * 2 === F[id].costs.market.coins), 'a Market next to a rival costs half the Coins');

  const [a, b] = newTable(['Ann', 'Bob'], ['bridgewrights', 'shoalkin']);
  placeAll();
  const pa = P(a), pb = P(b);
  const setBuilt = (p, built) => { p.built = { cottage: 0, market: 0, shrine: 0, citadel: 0, oracle: 0, ...built }; p.blessings = []; };
  setBuilt(pa, {});
  check(srv.nextIncome(pa).workers === 0, 'Bridgewrights have no base Worker');
  setBuilt(pa, { cottage: 3, shrine: 2 });
  let inc = srv.nextIncome(pa);
  check(inc.workers === 2 && inc.sages === 1 && inc.mana === 5, 'Bridgewrights: 3rd Cottage pays nothing; 2nd Shrine pays 5 mana');
  setBuilt(pb, { cottage: 8, market: 4, citadel: 1, oracle: 1 });
  inc = srv.nextIncome(pb);
  check(inc.workers === 9 && inc.coins === 9 && inc.mana === 8 + 4 && inc.sages === 2, 'Shoalkin income: 9 Workers, 9 Coins, 12 mana, 2 Sages');
  setBuilt(pb, { market: 3, citadel: 1 });
  pb.faction = 'mirebrewers';
  inc = srv.nextIncome(pb);
  check(inc.workers === 1 && inc.coins === 7 + 6 && inc.mana === 3, 'Mirebrewers: richer Markets, Citadel pays 6 Coins and no mana');
  pb.faction = 'shoalkin';

  // Upgrading charges the faction's price.
  setBuilt(pa, { cottage: 2 });
  const h = Object.keys(game().buildings).map(Number).find((x) => game().buildings[x].owner === a);
  const near = TOPO.hexes[h].nb.some((n) => game().buildings[n] && game().buildings[n].owner !== a);
  giveTurn(a);
  pa.workers = 5; pa.coins = 10;
  check(ok(act({ type: 'upgrade', playerId: a, hex: h, to: 'market' })), 'Bridgewrights build a Market');
  check(pa.workers === 4 && pa.coins === 10 - (near ? 2 : 4), 'and pay 1 Worker and 2 or 4 Coins');
}

{
  // Digging and Sailing follow each faction's track.
  const [a, b] = newTable(['Ann', 'Bob'], ['hearthfolk', 'tidecallers']);
  placeAll();
  const pa = P(a), pb = P(b);
  giveTurn(a);
  pa.workers = 5; pa.coins = 5; pa.sages = 1;
  check(ok(act({ type: 'digging', playerId: a })), 'Hearthfolk improve Digging');
  check(pa.workers === 3 && pa.coins === 4 && pa.sages === 0, 'Hearthfolk Digging costs 2 Workers, 1 Coin, 1 Sage');
  giveTurn(b);
  pb.sages = 1; pb.coins = 4;
  const vp = pb.vp;
  check(ok(act({ type: 'sailing', playerId: b })) && pb.sailing === 2 && pb.vp === vp + 2, 'Tidecallers reach Sailing 2 for 2 points');
  check(RS.FACTIONS.tidecallers.sailingVp[5] === 5 && RS.FACTIONS.hearthfolk.sailingVp[3] === 4, 'Sailing points per level');
}
{
  const [a, b] = newTable(['Ann', 'Bob'], ['skyweavers', 'deepdelvers']);
  placeAll();
  const pa = P(a), pb = P(b);
  giveTurn(a);
  pa.workers = 10; pa.coins = 20; pa.sages = 5;
  check(!ok(act({ type: 'sailing', playerId: a })), 'Skyweavers have no Sailing');
  check(ok(act({ type: 'digging', playerId: a })), 'Skyweavers improve Digging once');
  giveTurn(a);
  check(!ok(act({ type: 'digging', playerId: a })), 'but not twice');
  const sailBoon = Object.keys(RS.BOON).find((id) => RS.BOON[id].sailing);
  pa.boon = sailBoon; pb.boon = sailBoon;
  check(srv.sailingOf(pa) === 0 && srv.sailingOf(pb) === 0, 'a Sailing boon does nothing without Sailing');
}

{
  // Boons pay out at once when taken and are never part of income.
  const [a, b] = newTable(['Ann', 'Bob'], ['hearthfolk', 'mirewardens']);
  placeAll();
  const g = game();
  const pa = P(a);
  g.boons = [{ id: 'b3', coins: 2 }, { id: 'b2', coins: 0 }];
  pa.boon = 'b1'; P(b).boon = 'b9';
  const inc = srv.nextIncome(pa);
  check(inc.sages === 0 && inc.coins === 0, 'the boon you hold is not in next income');
  giveTurn(a);
  const coins = pa.coins;
  check(ok(act({ type: 'pass', playerId: a, boon: 'b3' })), 'pass and take the +6 Coins boon');
  check(pa.coins === coins + 6 + 2, 'the +6 Coins (and the Coins piled on it) are paid at once');
  check(srv.nextIncome(pa).coins === 0, 'the new boon is not in next income either');
  game().round = RS.ROUNDS;
  check(srv.nextIncome(pa) === null, 'no next income in the last round');
  pa.boon = 'b4'; // taken on passing in round 5, so it applies to round 6
  check(srv.sailingOf(pa) === pa.sailing + 1, 'the Sailing boon works in round 6 too');
}

{
  // Ashtitans: always 2 shovels to Wasteland. Mirewardens: Sages, +2 points a step.
  const [a, b] = newTable(['Ann', 'Bob'], ['ashtitans', 'mirewardens']);
  const chain = landChain(3);
  const far = TOPO.land.filter((h) => !chain.some((c) => c === h || TOPO.hexes[c].nb.includes(h)));
  const g = handSetup([a, b], { [a]: [chain[0], far[0]], [b]: [far[10], far[20]] });
  g.terrain[chain[1]] = 'desert'; // 1 step from Wasteland normally
  giveTurn(a);
  const pa = P(a);
  pa.workers = 20; pa.coins = 20;
  check(ok(act({ type: 'transform', playerId: a, hex: chain[1], target: 'wasteland', build: false })), 'Ashtitans transform');
  check(pa.workers === 20 - 2 * 3, 'Ashtitans paid for 2 shovels on a 1-step change');

  giveTurn(b);
  const pb = P(b);
  const spot = landNb(far[10]).find((n) => !g.buildings[n]);
  g.terrain[spot] = 'forest'; // 2 steps from Swamp
  pb.sages = 1; pb.workers = 10;
  check(!ok(act({ type: 'transform', playerId: b, hex: spot, target: 'swamp', build: false })), 'Mirewardens need a Sage per step');
  pb.sages = 2;
  const vp = pb.vp;
  check(ok(act({ type: 'transform', playerId: b, hex: spot, target: 'swamp', build: false })), 'Mirewardens transform with Sages');
  check(pb.sages === 0 && pb.workers === 10 && pb.vp === vp + 4, 'paid 2 Sages and scored 4 points');
  check(!ok(act({ type: 'digging', playerId: b })), 'Mirewardens cannot improve Digging');
}

{
  // Deepdelvers tunnel; Hearthfolk score per shovel.
  const [a, b] = newTable(['Ann', 'Bob'], ['deepdelvers', 'hearthfolk']);
  const chain = landChain(3);
  const far = TOPO.land.filter((h) => !chain.some((c) => c === h || TOPO.hexes[c].nb.includes(h) || TOPO.hexes[h].nb.some((n) => TOPO.hexes[c].nb.includes(n))));
  const g = handSetup([a, b], { [a]: [chain[0], far[0]], [b]: [far[10], far[20]] });
  giveTurn(a);
  const pa = P(a);
  check(srv.skipSet(pa).has(chain[2]), 'a space two steps away is in tunnelling reach');
  g.terrain[chain[2]] = 'mountains';
  pa.workers = 10; pa.coins = 10;
  const vp = pa.vp;
  check(ok(act({ type: 'transform', playerId: a, hex: chain[2], target: 'mountains', build: true })), 'Deepdelvers tunnel and build');
  check(pa.workers === 10 - 1 - 2 && pa.vp >= vp + 4, 'tunnel costs 2 more Workers and scores 4');
  giveTurn(a);
  pa.sages = 3; pa.coins = 20;
  const noSail = act({ type: 'sailing', playerId: a });
  check(!ok(noSail) && /no Sailing/.test(noSail.json.error), 'Deepdelvers have no Sailing');

  giveTurn(b);
  const pb = P(b);
  const spot = landNb(far[10]).find((n) => !g.buildings[n]);
  g.terrain[spot] = 'lakes'; // 2 steps from Plains
  pb.workers = 10;
  const vb = pb.vp;
  check(ok(act({ type: 'transform', playerId: b, hex: spot, target: 'plains', build: false })), 'Hearthfolk transform');
  check(pb.vp === vb + 2, 'Hearthfolk score 1 point per shovel');
}

{
  // Bridgewrights: bridge for 2 Workers, any number of times.
  const [a, b] = newTable(['Ann', 'Bob'], ['bridgewrights', 'grovekin']);
  const used = new Set();
  const g = game();
  const homesA = [];
  for (const br of TOPO.bridges) {
    if (homesA.length >= 2) break;
    if (used.has(br.a) || used.has(br.b)) continue;
    homesA.push(br.a); used.add(br.a); used.add(br.b);
  }
  const far = TOPO.land.filter((h) => !homesA.some((x) => x === h || TOPO.hexes[x].nb.includes(h)));
  handSetup([a, b], { [a]: homesA, [b]: [far[30], far[40]] });
  giveTurn(a);
  const pa = P(a);
  pa.workers = 10;
  const mySpots = TOPO.bridges.filter((br) => homesA.includes(br.a) || homesA.includes(br.b));
  check(ok(act({ type: 'wrightBridge', playerId: a, spot: mySpots[0].id })), 'Bridgewrights build a bridge for Workers');
  check(pa.workers === 8 && g.bridges[mySpots[0].id] === a, 'paid 2 Workers');
  giveTurn(b);
  const nb = act({ type: 'wrightBridge', playerId: b, spot: mySpots[1].id });
  check(!ok(nb) && /Only the Bridgewrights/.test(nb.json.error), 'others cannot build bridges with Workers');
}

{
  // Chanters: an opponent taking mana advances them on a track of their choice.
  const [a, b] = newTable(['Ann', 'Bob'], ['chanters', 'thornweavers']);
  const chain = landChain(2);
  const far = TOPO.land.filter((h) => !chain.some((c) => c === h || TOPO.hexes[c].nb.includes(h)));
  const g = handSetup([a, b], { [a]: [chain[0], far[0]], [b]: [chain[1], far[20]] });
  giveTurn(a);
  const pa = P(a), pb = P(b);
  pa.workers = 10; pa.coins = 20; pb.mana = [5, 7, 0];
  check(ok(act({ type: 'upgrade', playerId: a, hex: chain[0], to: 'market' })), 'Chanters build next to an opponent');
  const d = g.pending.find((x) => x.kind === 'spirit');
  check(d && d.pid === a, 'free mana taken → Chanters choose a Spirit track');
  const before = pa.spirit.gale;
  check(ok(act({ type: 'pickSpirit', playerId: a, spirit: 'gale' })), 'Chanters pick a track');
  check(pa.spirit.gale === before + 1 && !g.pending.length, 'advanced 1 on Gale');

  // Thornweavers: Wild ride and +5 per town are checked by the random games; a declined offer gives nothing.
  giveTurn(a);
  pa.workers = 10; pa.coins = 20; pb.vp = 30;
  g.buildings[chain[1]].type = 'market'; pb.built.cottage--; pb.built.market++;
  check(ok(act({ type: 'upgrade', playerId: a, hex: chain[0], to: 'shrine' })), 'Chanters build again');
  const leech = g.pending.find((x) => x.kind === 'leech');
  check(leech && leech.pid === b, 'opponent is offered mana for points');
  check(ok(act({ type: 'leech', playerId: b, accept: false })), 'opponent declines');
  check(!g.pending.some((x) => x.kind === 'spirit'), 'nobody took mana → no Devotion');
}

{
  // Riftmages: two Blessings per Shrine; the Rift gives a double turn.
  const [a, b] = newTable(['Ann', 'Bob'], ['riftmages', 'shoalkin']);
  const far = TOPO.land;
  const g = handSetup([a, b], { [a]: [far[0]], [b]: [far[50], far[60]] });
  giveTurn(a);
  const pa = P(a);
  g.buildings[far[0]].type = 'market'; pa.built.cottage--; pa.built.market++;
  pa.workers = 20; pa.coins = 30;
  check(ok(act({ type: 'upgrade', playerId: a, hex: far[0], to: 'shrine' })), 'Riftmages build a Shrine');
  check(g.pending.filter((x) => x.kind === 'blessing' && x.pid === a).length === 2, 'two Blessings to choose');
  check(ok(act({ type: 'pickBlessing', playerId: a, id: 'f9' })) && ok(act({ type: 'pickBlessing', playerId: a, id: 'f10' })), 'both Blessings taken');
  check(pa.blessings.length === 2, 'Riftmages hold 2 Blessings');

  // Double turn.
  g.buildings[far[0]].type = 'citadel'; pa.built.shrine--; pa.built.citadel++;
  giveTurn(a);
  pa.sages = 3; pa.coins = 30;
  check(ok(act({ type: 'special', playerId: a, which: 'citadel' })), 'Riftmages open a Rift');
  check(g.order[g.turn] === a, 'still Riftmages’ turn after the Rift');
  check(ok(act({ type: 'sendSage', playerId: a, spirit: 'flame', spot: 'return' })), 'first action');
  check(g.order[g.turn] === a, 'still Riftmages’ turn after the first action');
  check(ok(act({ type: 'sendSage', playerId: a, spirit: 'tide', spot: 'return' })), 'second action');
  check(g.order[g.turn] === b, 'turn moves on after the second action');
}

{
  // Hearthfolk citadel: 3 free shovels, may build once. Shoalkin: free Market.
  const [a, b] = newTable(['Ann', 'Bob'], ['hearthfolk', 'shoalkin']);
  const chain = landChain(3);
  const far = TOPO.land.filter((h) => !chain.some((c) => c === h || TOPO.hexes[c].nb.includes(h)));
  const g = handSetup([a, b], { [a]: [chain[0], far[0]], [b]: [far[30], far[40]] });
  giveTurn(a);
  const pa = P(a);
  g.buildings[chain[0]].type = 'market'; pa.built.cottage--; pa.built.market++;
  pa.workers = 20; pa.coins = 30;
  check(ok(act({ type: 'upgrade', playerId: a, hex: chain[0], to: 'citadel' })), 'Hearthfolk build their Citadel');
  const d = g.pending.find((x) => x.kind === 'shovels');
  check(d && d.count === 3 && d.build, '3 free shovels with a build');
  g.terrain[chain[1]] = 'swamp'; // 1 step
  const vp = pa.vp;
  check(ok(act({ type: 'transform', playerId: a, hex: chain[1], target: 'plains', source: 'pending', build: true })), 'transform and build with Citadel shovels');
  check(g.buildings[chain[1]] && pa.vp >= vp + 1, 'Cottage built, shovel scored');
  g.terrain[chain[2]] = 'swamp';
  check(!ok(act({ type: 'transform', playerId: a, hex: chain[2], target: 'plains', source: 'pending', build: true })), 'only one Cottage with these shovels');
  check(ok(act({ type: 'transform', playerId: a, hex: chain[2], target: 'plains', source: 'pending' })), 'second space transformed');

  const pb = P(b);
  g.buildings[far[30]].type = 'citadel'; pb.built.cottage--; pb.built.citadel++;
  giveTurn(b);
  const coins = pb.coins;
  check(ok(act({ type: 'special', playerId: b, which: 'citadel', hex: far[40] })), 'Shoalkin Bustle');
  check(g.buildings[far[40]].type === 'market' && pb.coins === coins, 'free Market');
}

{
  // Mirebrewers trade points and Coins.
  const [a, b] = newTable(['Ann', 'Bob'], ['mirebrewers', 'tidecallers']);
  placeAll();
  const g = game();
  const cur = g.order[g.turn];
  const p = P(cur);
  if (p.faction === 'mirebrewers') {
    const vp = p.vp, c = p.coins;
    check(ok(act({ type: 'convert', playerId: cur, kind: 'vp2coin' })), 'point → Coin');
    check(ok(act({ type: 'convert', playerId: cur, kind: 'coins2vp' })), '2 Coins → point');
    check(p.vp === vp && p.coins === c - 1, 'trades applied');
  } else {
    check(!ok(act({ type: 'convert', playerId: cur, kind: 'vp2coin' })), 'others cannot trade points');
  }
}

{
  // Tidecallers found a Town across one river space.
  const [a, b] = newTable(['Ann', 'Bob'], ['tidecallers', 'grovekin']);
  // Find a river hex with land neighbours on two sides that are not adjacent.
  let found = null;
  for (const r of TOPO.hexes.filter((h) => h.river)) {
    const land = r.nb.filter((n) => !TOPO.hexes[n].river);
    for (const x of land) for (const y of land) {
      if (x < y && !TOPO.hexes[x].nb.includes(y)) {
        const xs = landNb(x).filter((n) => !TOPO.hexes[n].nb.includes(y) && n !== y && !landNb(y).includes(n));
        const ys = landNb(y).filter((n) => !TOPO.hexes[n].nb.includes(x) && n !== x && !xs.includes(n) && !xs.some((m) => TOPO.hexes[m].nb.includes(n)));
        if (xs.length && ys.length && !found) found = { r: r.id, x, y, x2: xs[0], y2: ys[0] };
      }
    }
  }
  check(!!found, 'found a river to cross');
  if (found) {
    const far = TOPO.land.filter((h) => ![found.x, found.y, found.x2, found.y2].some((c) => c === h || TOPO.hexes[c].nb.includes(h)));
    const g = handSetup([a, b], { [a]: [found.x, found.x2, found.y, found.y2], [b]: [far[0], far[5]] });
    const pa = P(a);
    // Two groups of 2: values 1+1 each. Make them Markets → 2+2+2+1 = 7 needs 4 structures.
    for (const h of [found.x, found.x2, found.y]) { g.buildings[h].type = 'market'; pa.built.cottage--; pa.built.market++; }
    pa.built.cottage--; delete g.buildings[found.y2];
    giveTurn(a);
    pa.workers = 10; pa.coins = 10;
    g.terrain[found.y2] = 'lakes';
    check(ok(act({ type: 'transform', playerId: a, hex: found.y2, target: 'lakes', build: true })), 'Tidecallers build the fourth structure');
    // Any river space touching both groups may be the one that joins them.
    const via = Object.keys(g.riverTowns).map(Number).find((r) => g.riverTowns[r] === a);
    const touches = (grp) => via !== undefined && grp.some((h) => TOPO.hexes[via].nb.includes(h));
    check(pa.towns === 1 && touches([found.x, found.x2]) && touches([found.y, found.y2]), 'Town founded across the river');
  }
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
  for (const spot of TOPO.bridges.map((b) => b.id)) out.push({ type: 'wrightBridge', spot });
  for (const h of TOPO.land) if (g.terrain[h] === 'forest') out.push({ type: 'special', which: 'citadel', hex: h });
  for (const [h, b] of Object.entries(g.buildings)) if (b.owner === p.id && b.type === 'cottage') out.push({ type: 'special', which: 'citadel', hex: +h });
  for (const h of srv.skipSet(p)) if (!g.buildings[h]) out.push({ type: 'transform', hex: h, target: home, build: true });
  for (const h of TOPO.land) if (!g.buildings[h]) out.push({ type: 'special', which: 'citadel', hex: h, build: true });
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
      const tries2 = reach.filter((h) => RS.shovelsNeeded(p.faction, g.terrain[h], home) <= item.count && g.terrain[h] !== home);
      out = tries2.length && Math.random() < 0.8
        ? act({ type: 'transform', playerId: p.id, hex: pick(tries2), target: home, source: 'pending', build: !!item.build && Math.random() < 0.5 })
        : act({ type: 'skipShovels', playerId: p.id });
      if (!ok(out) && item.build) out = act({ type: 'transform', playerId: p.id, hex: pick(tries2), target: home, source: 'pending' });
      if (!ok(out)) out = act({ type: 'skipShovels', playerId: p.id });
    } else if (item.kind === 'spirit') {
      const opts = RS.SPIRIT_IDS.filter((s) => p.spirit[s] < 9);
      out = act({ type: 'pickSpirit', playerId: p.id, spirit: pick(opts.length ? opts : RS.SPIRIT_IDS) });
      if (!ok(out)) for (const s of RS.SPIRIT_IDS) { out = act({ type: 'pickSpirit', playerId: p.id, spirit: s }); if (ok(out)) break; }
    } else if (item.kind === 'ordain') {
      out = act({ type: 'ordain', playerId: p.id, n: 0 });
      for (let n = item.max; n > 0; n--) { const o = act({ type: 'ordain', playerId: p.id, n }); if (ok(o)) { out = o; break; } }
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
    if (Math.random() < 0.2) act({ type: 'convert', playerId: pid, kind: pick(['mana2coin', 'mana2worker', 'burn', 'mana2sage', 'vp2coin', 'coins2vp']) });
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
const factionsSeen = new Set();
for (let i = 0; i < 60; i++) {
  const c = randomGame(2 + (i % 4));
  if (c) for (const k of Object.keys(c)) allCounts[k] = (allCounts[k] || 0) + c[k];
  const g = game();
  g.players.forEach((p) => factionsSeen.add(p.faction));
  seen.town += g.players.reduce((s, p) => s + p.towns, 0);
  seen.blessing += g.players.reduce((s, p) => s + p.blessings.length, 0);
  seen.track10 += g.players.reduce((s, p) => s + RS.SPIRIT_IDS.filter((x) => p.spirit[x] === 10).length, 0);
  seen.bridges += Object.keys(g.bridges).length;
  seen.endShovels += g.log.filter((l) => /free shovel/.test(l.message)).length;
}
console.log('action types exercised:', Object.keys(allCounts).sort().join(', '));
console.log('across 60 games:', JSON.stringify(seen));
check(factionsSeen.size === RS.FACTION_IDS.length, `every faction played in the random games (${factionsSeen.size})`);
check(seen.town > 0 && seen.blessing > 0 && seen.bridges > 0, 'random games found towns, took blessings and built bridges');

console.log(`\n${passes} passed, ${failures} failed`);
if (failures) process.exit(1);
