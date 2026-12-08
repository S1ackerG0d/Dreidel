'use strict';

// Wildshapers — rules engine. Pure functions over a plain `room` object, so
// the whole game snapshots with structuredClone (undo) and tests can drive it
// without HTTP. server.js owns the room and the networking.
//
// The game in one paragraph: a hex valley of five terrains cut by rivers.
// Each player leads a people who can only live on their home terrain, so they
// spend workers to reshape the land next to their settlements, then build
// Huts (workers), upgrade them to Workshops (coins) and those to Towers
// (insight) or their one Citadel (a people-specific power). Insight buys Lore.
// Six rounds, each with an Omen that pays VP for one kind of deed; the biggest
// connected settlements score a bonus at the end.

const ROWS = 9;
const COLS = 13;
const ROUNDS = 6;

const TERRAINS = {
  meadow: { name: 'Meadow', hard: 1 },
  forest: { name: 'Forest', hard: 2 },
  marsh: { name: 'Marsh', hard: 2 },
  dunes: { name: 'Dunes', hard: 2 },
  peaks: { name: 'Peaks', hard: 3 },
};
const LAND = Object.keys(TERRAINS);
const RIVER = 'river';

const PEOPLES = {
  thornkin: {
    name: 'Thornkin', emoji: '🦔', home: 'forest',
    ability: 'Reshaping costs 1 fewer worker (minimum 1).',
    citadel: '+2 VP for every hex you reshape from now on.',
  },
  mirefolk: {
    name: 'Mirefolk', emoji: '🐸', home: 'marsh',
    ability: 'Cross up to 2 river hexes, for free.',
    citadel: '+2 insight every round.',
  },
  sandstriders: {
    name: 'Sandstriders', emoji: '🦎', home: 'dunes',
    ability: '+1 coin every time you build a Hut.',
    citadel: 'Huts cost no coins.',
  },
  peakwardens: {
    name: 'Peakwardens', emoji: '🐐', home: 'peaks',
    ability: 'Towers cost 2 fewer coins.',
    citadel: '+4 VP per Tower you own at the end of the game.',
  },
  meadowkin: {
    name: 'Meadowkin', emoji: '🐇', home: 'meadow',
    ability: 'When someone builds next to you, take 1 extra coin.',
    citadel: '+5 VP at once, and +1 worker every round.',
  },
};

const BUILDINGS = {
  hut: { name: 'Hut', workers: 1, coins: 2, vp: 1, supply: 8, income: '+1 worker' },
  workshop: { name: 'Workshop', from: 'hut', workers: 2, coins: 4, vp: 2, supply: 4, income: '+2 coins' },
  tower: { name: 'Tower', from: 'workshop', workers: 2, coins: 6, vp: 4, supply: 3, income: '+1 insight' },
  citadel: { name: 'Citadel', from: 'workshop', workers: 3, coins: 7, vp: 5, supply: 1, income: '+2 coins, people power' },
};

const LORE = [
  { id: 'roots', name: 'Deep Roots', cost: 2, text: 'Reshaping costs 1 fewer worker (minimum 1).' },
  { id: 'guild', name: 'Guild Charter', cost: 2, text: '+2 coins every round.' },
  { id: 'hearth', name: 'Hearth Songs', cost: 2, text: '+1 worker every round.' },
  { id: 'ferries', name: 'Far Ferries', cost: 2, text: 'Cross up to 2 river hexes, for free.' },
  { id: 'stars', name: 'Star Charts', cost: 3, text: '+1 insight every round.' },
  { id: 'builders', name: 'Builders’ Pride', cost: 3, text: '+2 VP whenever you build a Hut.' },
  { id: 'merchants', name: 'Merchant Roads', cost: 3, text: '+3 VP whenever you build a Workshop.' },
  { id: 'grand', name: 'Grand Design', cost: 4, text: '8 VP at once.' },
];
const LORE_BY_ID = Object.fromEntries(LORE.map((l) => [l.id, l]));

const OMENS = {
  hut: { name: 'Omen of the Hearth', text: '+2 VP for each Hut you build.' },
  workshop: { name: 'Omen of the Anvil', text: '+3 VP for each Workshop you build.' },
  grand: { name: 'Omen of the Spire', text: '+5 VP for each Tower or Citadel you build.' },
  reshape: { name: 'Omen of the Spade', text: '+2 VP for each hex you reshape.' },
  lore: { name: 'Omen of the Owl', text: '+3 VP for each Lore you study.' },
  riverside: { name: 'Omen of the Tide', text: '+2 VP for each Hut you build next to a river.' },
  frontier: { name: 'Omen of the Border', text: '+3 VP for each Hut you build next to another player.' },
};

const TRADES = {
  buyWorker: { text: '3 coins → 1 worker', give: { coins: 3 }, get: { workers: 1 } },
  buyInsight: { text: '4 coins → 1 insight', give: { coins: 4 }, get: { insight: 1 } },
  sellWorker: { text: '1 worker → 1 coin', give: { workers: 1 }, get: { coins: 1 } },
  sellInsight: { text: '1 insight → 2 coins', give: { insight: 1 }, get: { coins: 2 } },
};

const NETWORK_BONUS = [12, 8, 4];
const START = { coins: 8, workers: 3, insight: 2 };
const FIRST_PASS_COINS = 2;

// ---------------------------------------------------------------------------
// Hex grid: odd rows are shifted half a hex to the right ("odd-r" offset).
// Cells are numbered row by row: index = row * COLS + col.
// ---------------------------------------------------------------------------
const rc = (i) => [Math.floor(i / COLS), i % COLS];
const idx = (r, c) => (r >= 0 && r < ROWS && c >= 0 && c < COLS ? r * COLS + c : -1);

const NEIGHBORS = [];
for (let i = 0; i < ROWS * COLS; i++) {
  const [r, c] = rc(i);
  const d = r % 2 === 0
    ? [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]]
    : [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];
  NEIGHBORS.push(d.map(([dr, dc]) => idx(r + dr, c + dc)).filter((n) => n >= 0));
}
const neighbors = (i) => NEIGHBORS[i];
// Hex centre in units of hex width (used to keep rivers flowing one way).
const center = (i) => { const [r, c] = rc(i); return [c + 0.5 * (r % 2), r * 0.866]; };

function shuffle(arr, rng = Math.random) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// A fresh valley: two rivers (one winding west→east, one north→south), then
// land dealt from an even bag of the five terrains so that, as far as
// possible, no two neighbouring hexes share a terrain.
function generateMap(rng = Math.random) {
  for (let attempt = 0; attempt < 500; attempt++) {
    const cells = new Array(ROWS * COLS).fill(null);
    // Rivers are walked hex to hex, so they are always one hex wide.
    const walk = (start, done, steps) => {
      let cur = start;
      cells[cur] = RIVER;
      while (!done(cur)) {
        const opts = steps(cur);
        cur = opts[Math.floor(rng() * opts.length)];
        cells[cur] = RIVER;
      }
    };
    // West → east: mostly straight east, sometimes drifting a row.
    walk(idx(2 + Math.floor(rng() * (ROWS - 4)), 0), (i) => rc(i)[1] === COLS - 1, (i) => {
      const [r, c] = rc(i);
      const east = idx(r, c + 1);
      const diag = neighbors(i).filter((n) => rc(n)[0] !== r && rc(n)[0] >= 1 && rc(n)[0] <= ROWS - 2 && center(n)[0] > center(i)[0]);
      return [east, east, ...diag];
    });
    // North → south: down-left or down-right each row.
    walk(idx(0, 3 + Math.floor(rng() * (COLS - 6))), (i) => rc(i)[0] === ROWS - 1, (i) => {
      const [r] = rc(i);
      const down = neighbors(i).filter((n) => rc(n)[0] === r + 1 && rc(n)[1] >= 2 && rc(n)[1] <= COLS - 3);
      return down.length ? down : neighbors(i).filter((n) => rc(n)[0] === r + 1);
    });
    // No lakes, and the rivers mustn't run side by side: allow at most one
    // trio of mutually touching river hexes (where they cross).
    let clumps = 0;
    cells.forEach((t, i) => {
      if (t !== RIVER) return;
      const wet = neighbors(i).filter((n) => cells[n] === RIVER);
      for (const x of wet) for (const y of wet) if (x < y && neighbors(x).includes(y)) clumps++;
    });
    if (clumps > 3 && attempt < 400) continue; // each trio is counted once from each corner
    const land = cells.map((t, i) => (t ? -1 : i)).filter((i) => i >= 0);
    const bag = [];
    for (let k = 0; k < land.length; k++) bag.push(LAND[k % LAND.length]);
    shuffle(bag, rng);
    for (const i of land) {
      const near = new Set(neighbors(i).map((n) => cells[n]));
      let pick = bag.findIndex((t) => !near.has(t));
      if (pick < 0) pick = 0;
      cells[i] = bag.splice(pick, 1)[0];
    }
    // Every people needs room to start: at least 9 hexes of each terrain.
    const counts = {};
    for (const t of cells) counts[t] = (counts[t] || 0) + 1;
    if (LAND.every((t) => counts[t] >= 9)) return cells;
  }
  throw new Error('Could not generate a map.');
}

// ---------------------------------------------------------------------------
// Room helpers
// ---------------------------------------------------------------------------
function freshGame(room, rng = Math.random) {
  room.map = generateMap(rng);
  room.buildings = {}; // cell index -> { owner, kind }
  room.round = 0;
  room.omens = shuffle(Object.keys(OMENS), rng).slice(0, ROUNDS);
  room.order = [];      // this round's turn order (player ids)
  room.turn = 0;        // index into order
  room.passOrder = [];
  room.setupQueue = [];
  room.standings = null;
  room.log = [];
  for (const p of room.players) {
    Object.assign(p, { ...START, vp: 0, lore: [], passed: false, reshaped: 0 });
  }
}

const player = (room, id) => room.players.find((p) => p.id === id);
const people = (p) => PEOPLES[p.people];
const hasLore = (p, id) => p.lore.includes(id);
const hasCitadel = (room, p) => count(room, p.id, 'citadel') > 0;

function count(room, ownerId, kind) {
  let n = 0;
  for (const b of Object.values(room.buildings)) if (b.owner === ownerId && (!kind || b.kind === kind)) n++;
  return n;
}

function addLog(room, text) {
  room.log.push(text);
  if (room.log.length > 200) room.log.splice(0, room.log.length - 200);
}

// Whose move is it? (setup: next hut placer; playing: current player.)
function currentId(room) {
  if (room.phase === 'setup') return room.setupQueue[0] || null;
  if (room.phase === 'playing') return room.order[room.turn] || null;
  return null;
}

function maxRiver(p) {
  return p.people === 'mirefolk' || hasLore(p, 'ferries') ? 2 : 1;
}
function freeFerry(p) {
  return p.people === 'mirefolk' || hasLore(p, 'ferries');
}

// Land hexes reachable from `from`: next door (0 river hexes crossed), or
// across a channel of up to `limit` river hexes. Map: cell -> rivers crossed.
function landWithin(room, from, limit) {
  const out = new Map();
  const seen = new Set([from]);
  let frontier = [from];
  for (let depth = 0; depth <= limit && frontier.length; depth++) {
    const next = [];
    for (const cell of frontier) {
      for (const n of neighbors(cell)) {
        if (seen.has(n)) continue;
        seen.add(n);
        if (room.map[n] === RIVER) next.push(n);
        else if (!out.has(n)) out.set(n, depth);
      }
    }
    frontier = next;
  }
  return out;
}

// Every empty land hex this player can expand to, with rivers crossed.
function reachable(room, p) {
  const limit = maxRiver(p);
  const out = new Map();
  for (const [cell, b] of Object.entries(room.buildings)) {
    if (b.owner !== p.id) continue;
    for (const [n, d] of landWithin(room, Number(cell), limit)) {
      if (room.buildings[n]) continue;
      if (!out.has(n) || out.get(n) > d) out.set(n, d);
    }
  }
  return out;
}

const reshapeWorkers = (p, terrain) => {
  let w = TERRAINS[terrain].hard;
  if (p.people === 'thornkin') w--;
  if (hasLore(p, 'roots')) w--;
  return Math.max(1, w);
};
const ferryCoins = (p, crossed) => (crossed > 0 && !freeFerry(p) ? 1 : 0);
const hutCoins = (room, p) => (p.people === 'sandstriders' && hasCitadel(room, p) ? 0 : BUILDINGS.hut.coins);

const opponentNextTo = (room, cell, ownerId) =>
  neighbors(cell).some((n) => room.buildings[n] && room.buildings[n].owner !== ownerId);

function upgradeCost(room, p, cell, kind) {
  const b = BUILDINGS[kind];
  let coins = b.coins;
  if (kind === 'workshop' && opponentNextTo(room, cell, p.id)) coins -= 1;
  if (kind === 'tower' && p.people === 'peakwardens') coins -= 2;
  return { workers: b.workers, coins };
}

const canPay = (p, cost) => p.workers >= (cost.workers || 0) && p.coins >= (cost.coins || 0) && p.insight >= (cost.insight || 0);
function pay(p, cost) {
  p.workers -= cost.workers || 0;
  p.coins -= cost.coins || 0;
  p.insight -= cost.insight || 0;
}
const costText = (cost) => [
  cost.workers ? `${cost.workers} worker${cost.workers === 1 ? '' : 's'}` : '',
  cost.coins ? `${cost.coins} coin${cost.coins === 1 ? '' : 's'}` : '',
  cost.insight ? `${cost.insight} insight` : '',
].filter(Boolean).join(' + ') || 'free';

function omen(room) {
  return room.round >= 1 ? room.omens[room.round - 1] : null;
}

// Award VP with a reason in the log.
function gain(room, p, vp, why) {
  if (!vp) return;
  p.vp += vp;
  addLog(room, `  ${p.name} +${vp} VP (${why}).`);
}

// Neighbours of a new or upgraded building each take a coin (once per action).
function payNeighbors(room, actor, cell) {
  const paid = new Set();
  for (const n of neighbors(cell)) {
    const b = room.buildings[n];
    if (!b || b.owner === actor.id || paid.has(b.owner)) continue;
    paid.add(b.owner);
    const q = player(room, b.owner);
    const coins = q.people === 'meadowkin' ? 2 : 1;
    q.coins += coins;
    addLog(room, `  ${q.name} takes ${coins} coin${coins === 1 ? '' : 's'} for being a neighbour.`);
  }
}

// VP and side effects for a freshly built hut at `cell`.
function afterHut(room, p, cell) {
  gain(room, p, BUILDINGS.hut.vp, 'Hut');
  if (hasLore(p, 'builders')) gain(room, p, 2, 'Builders’ Pride');
  if (p.people === 'sandstriders') { p.coins += 1; addLog(room, `  ${p.name} takes 1 coin (Sandstriders).`); }
  const o = omen(room);
  if (o === 'hut') gain(room, p, 2, 'Omen of the Hearth');
  if (o === 'riverside' && neighbors(cell).some((n) => room.map[n] === RIVER)) gain(room, p, 2, 'Omen of the Tide');
  if (o === 'frontier' && opponentNextTo(room, cell, p.id)) gain(room, p, 3, 'Omen of the Border');
  payNeighbors(room, p, cell);
}

function afterReshape(room, p) {
  p.reshaped++;
  if (omen(room) === 'reshape') gain(room, p, 2, 'Omen of the Spade');
  if (p.people === 'thornkin' && hasCitadel(room, p)) gain(room, p, 2, 'Thornkin Citadel');
}

// ---------------------------------------------------------------------------
// What the current player may do (drives the client's highlights and menus).
// ---------------------------------------------------------------------------
function options(room, id) {
  if (currentId(room) !== id) return null;
  const p = player(room, id);
  const home = people(p).home;
  const cells = {};
  const add = (cell, opt) => { (cells[cell] = cells[cell] || []).push({ ...opt, afford: canPay(p, opt.cost), costText: costText(opt.cost) }); };

  if (room.phase === 'setup') {
    room.map.forEach((t, i) => {
      if (t === home && !room.buildings[i]) add(i, { type: 'setupHut', label: 'Place a starting Hut', cost: {} });
    });
    return { cells, lore: [], trades: [] };
  }

  const hutsLeft = BUILDINGS.hut.supply - count(room, id, 'hut') > 0;
  for (const [cell, crossed] of reachable(room, p)) {
    const t = room.map[cell];
    const ferry = ferryCoins(p, crossed);
    if (t === home) {
      if (hutsLeft) add(cell, { type: 'build', label: 'Build a Hut', cost: { workers: 1, coins: hutCoins(room, p) + ferry } });
    } else {
      const w = reshapeWorkers(p, t);
      add(cell, { type: 'reshape', label: `Reshape to ${TERRAINS[home].name}`, cost: { workers: w, coins: ferry } });
      if (hutsLeft) {
        add(cell, { type: 'settle', label: `Reshape and build a Hut`, cost: { workers: w + 1, coins: ferry + hutCoins(room, p) } });
      }
    }
  }
  for (const [cellKey, b] of Object.entries(room.buildings)) {
    if (b.owner !== id) continue;
    const cell = Number(cellKey);
    for (const [kind, info] of Object.entries(BUILDINGS)) {
      if (info.from !== b.kind || count(room, id, kind) >= info.supply) continue;
      add(cell, { type: 'upgrade', to: kind, label: `Upgrade to ${info.name}`, cost: upgradeCost(room, p, cell, kind) });
    }
  }
  const lore = LORE.filter((l) => !hasLore(p, l.id)).map((l) => ({ id: l.id, afford: p.insight >= l.cost }));
  const trades = Object.entries(TRADES).map(([tid, t]) => ({ id: tid, afford: canPay(p, t.give) }));
  return { cells, lore, trades };
}

// ---------------------------------------------------------------------------
// Turn flow
// ---------------------------------------------------------------------------
function income(room, p) {
  const huts = count(room, p.id, 'hut');
  const shops = count(room, p.id, 'workshop');
  const towers = count(room, p.id, 'tower');
  const cit = hasCitadel(room, p);
  const got = {
    coins: 2 + 2 * shops + (cit ? 2 : 0) + (hasLore(p, 'guild') ? 2 : 0),
    workers: 1 + huts + (hasLore(p, 'hearth') ? 1 : 0) + (cit && p.people === 'meadowkin' ? 1 : 0),
    insight: towers + (hasLore(p, 'stars') ? 1 : 0) + (cit && p.people === 'mirefolk' ? 2 : 0),
  };
  p.coins += got.coins;
  p.workers += got.workers;
  p.insight += got.insight;
  return got;
}

function startRound(room, n, order) {
  room.round = n;
  room.order = order;
  room.turn = 0;
  room.passOrder = [];
  const o = OMENS[omen(room)];
  addLog(room, `— Round ${n} of ${ROUNDS} — ${o.name}: ${o.text}`);
  for (const id of order) {
    const p = player(room, id);
    p.passed = false;
    const got = income(room, p);
    addLog(room, `  ${p.name} collects ${got.coins} coins, ${got.workers} workers, ${got.insight} insight.`);
  }
}

function startPlay(room, rng = Math.random) {
  // Anyone who didn't choose a people gets one of the rest at random.
  const free = shuffle(Object.keys(PEOPLES).filter((k) => !room.players.some((p) => p.people === k)), rng);
  for (const p of room.players) if (!p.people) p.people = free.pop();
  freshGame(room, rng);
  const ids = room.players.map((p) => p.id);
  room.setupQueue = [...ids, ...[...ids].reverse()];
  room.phase = 'setup';
  addLog(room, 'A new valley! Everyone places two starting Huts on their home terrain (snake order).');
}

function advance(room) {
  const n = room.order.length;
  for (let k = 1; k <= n; k++) {
    const t = (room.turn + k) % n;
    if (!player(room, room.order[t]).passed) { room.turn = t; return; }
  }
  endRound(room);
}

function endRound(room) {
  if (room.round >= ROUNDS) { finalScoring(room); return; }
  startRound(room, room.round + 1, room.passOrder.slice());
}

// Largest group of a player's buildings linked by adjacency or a river
// crossing they could make.
function largestNetwork(room, p) {
  const mine = Object.entries(room.buildings).filter(([, b]) => b.owner === p.id).map(([c]) => Number(c));
  const set = new Set(mine);
  const seen = new Set();
  let best = 0;
  for (const start of mine) {
    if (seen.has(start)) continue;
    let size = 0;
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const c = stack.pop();
      size++;
      for (const n of landWithin(room, c, maxRiver(p)).keys()) {
        if (set.has(n) && !seen.has(n)) { seen.add(n); stack.push(n); }
      }
    }
    best = Math.max(best, size);
  }
  return best;
}

function finalScoring(room) {
  addLog(room, '— Final scoring —');
  const nets = room.players.map((p) => ({ p, size: largestNetwork(room, p) }));
  const sorted = nets.filter((x) => x.size > 0).sort((a, b) => b.size - a.size);
  const bonus = new Map();
  sorted.forEach((x, i) => {
    const rank = sorted.findIndex((y) => y.size === x.size); // ties share the better rank
    if (rank < NETWORK_BONUS.length) bonus.set(x.p.id, NETWORK_BONUS[rank]);
  });
  const rows = [];
  for (const { p, size } of nets) {
    const before = p.vp;
    gain(room, p, bonus.get(p.id) || 0, `largest settlement: ${size} buildings`);
    if (p.people === 'peakwardens' && hasCitadel(room, p)) {
      gain(room, p, 4 * count(room, p.id, 'tower'), 'Peakwardens Citadel');
    }
    const left = Math.floor((p.coins + p.workers + p.insight) / 3);
    gain(room, p, left, 'leftover goods, 1 VP per 3');
    rows.push({ id: p.id, name: p.name, color: p.color, people: p.people, vp: p.vp, network: size, endBonus: p.vp - before, coins: p.coins });
  }
  rows.sort((a, b) => b.vp - a.vp || b.coins - a.coins);
  room.standings = rows;
  room.phase = 'gameover';
  addLog(room, `🏆 ${rows[0].name} wins with ${rows[0].vp} VP!`);
}

// ---------------------------------------------------------------------------
// Moves. Each returns an error string, or null on success.
// ---------------------------------------------------------------------------
function cellArg(room, v) {
  const cell = Number(v);
  return Number.isInteger(cell) && cell >= 0 && cell < room.map.length ? cell : -1;
}

function setupHut(room, p, cellRaw) {
  if (room.phase !== 'setup') return 'Setup is over.';
  if (currentId(room) !== p.id) return 'Not your turn.';
  const cell = cellArg(room, cellRaw);
  if (cell < 0) return 'Pick a hex.';
  if (room.map[cell] !== people(p).home) return `Starting Huts go on ${TERRAINS[people(p).home].name}.`;
  if (room.buildings[cell]) return 'That hex is taken.';
  room.buildings[cell] = { owner: p.id, kind: 'hut' };
  addLog(room, `${p.name} places a starting Hut.`);
  room.setupQueue.shift();
  if (!room.setupQueue.length) {
    room.phase = 'playing';
    startRound(room, 1, room.players.map((q) => q.id));
  }
  return null;
}

function mainAction(room, p, body) {
  if (room.phase !== 'playing') return 'The game isn’t running.';
  if (currentId(room) !== p.id) return 'Not your turn.';
  const err = doMain(room, p, body);
  if (err) return err;
  advance(room);
  return null;
}

function doMain(room, p, body) {
  const home = people(p).home;
  switch (body.type) {
    case 'build':
    case 'reshape':
    case 'settle': {
      const cell = cellArg(room, body.cell);
      if (cell < 0) return 'Pick a hex.';
      const crossed = reachable(room, p).get(cell);
      if (crossed === undefined) {
        if (room.map[cell] === RIVER) return 'Nothing can be built on a river.';
        if (room.buildings[cell]) return 'That hex is taken.';
        return 'That hex is too far from your buildings.';
      }
      const t = room.map[cell];
      const reshape = body.type !== 'build';
      const build = body.type !== 'reshape';
      if (reshape && t === home) return 'That hex is already your home terrain.';
      if (!reshape && t !== home) return `You can only build on ${TERRAINS[home].name} — reshape it first.`;
      if (build && count(room, p.id, 'hut') >= BUILDINGS.hut.supply) return 'You have no Huts left.';
      const cost = {
        workers: (reshape ? reshapeWorkers(p, t) : 0) + (build ? 1 : 0),
        coins: ferryCoins(p, crossed) + (build ? hutCoins(room, p) : 0),
      };
      if (!canPay(p, cost)) return `You need ${costText(cost)}.`;
      pay(p, cost);
      if (reshape) {
        room.map[cell] = home;
        addLog(room, `${p.name} reshapes ${TERRAINS[t].name} into ${TERRAINS[home].name}${build ? ' and builds a Hut' : ''} (${costText(cost)}).`);
        afterReshape(room, p);
      } else {
        addLog(room, `${p.name} builds a Hut (${costText(cost)}).`);
      }
      if (build) {
        room.buildings[cell] = { owner: p.id, kind: 'hut' };
        afterHut(room, p, cell);
      }
      return null;
    }

    case 'upgrade': {
      const cell = cellArg(room, body.cell);
      const b = cell >= 0 && room.buildings[cell];
      if (!b || b.owner !== p.id) return 'Pick one of your buildings.';
      const info = BUILDINGS[body.to];
      if (!info || info.from !== b.kind) return `A ${BUILDINGS[b.kind].name} can’t become that.`;
      if (count(room, p.id, body.to) >= info.supply) return `You have no ${info.name}s left.`;
      const cost = upgradeCost(room, p, cell, body.to);
      if (!canPay(p, cost)) return `You need ${costText(cost)}.`;
      pay(p, cost);
      b.kind = body.to;
      addLog(room, `${p.name} upgrades a ${BUILDINGS[info.from].name} to a ${info.name} (${costText(cost)}).`);
      gain(room, p, info.vp, info.name);
      const o = omen(room);
      if (body.to === 'workshop') {
        if (hasLore(p, 'merchants')) gain(room, p, 3, 'Merchant Roads');
        if (o === 'workshop') gain(room, p, 3, 'Omen of the Anvil');
      } else if (o === 'grand') {
        gain(room, p, 5, 'Omen of the Spire');
      }
      if (body.to === 'citadel') {
        addLog(room, `  ${people(p).name} Citadel: ${people(p).citadel}`);
        if (p.people === 'meadowkin') gain(room, p, 5, 'Meadowkin Citadel');
      }
      payNeighbors(room, p, cell);
      return null;
    }

    case 'study': {
      const l = LORE_BY_ID[body.lore];
      if (!l) return 'Unknown Lore.';
      if (hasLore(p, l.id)) return 'You already know that Lore.';
      if (p.insight < l.cost) return `You need ${l.cost} insight.`;
      p.insight -= l.cost;
      p.lore.push(l.id);
      addLog(room, `${p.name} studies ${l.name}: ${l.text}`);
      if (l.id === 'grand') gain(room, p, 8, 'Grand Design');
      if (omen(room) === 'lore') gain(room, p, 3, 'Omen of the Owl');
      return null;
    }

    case 'pass': {
      p.passed = true;
      room.passOrder.push(p.id);
      if (room.passOrder.length === 1 && room.round < ROUNDS) {
        p.coins += FIRST_PASS_COINS;
        addLog(room, `${p.name} passes first: +${FIRST_PASS_COINS} coins, and goes first next round.`);
      } else {
        addLog(room, `${p.name} passes.`);
      }
      return null;
    }

    default:
      return 'Unknown action.';
  }
}

// Trades don't use up your turn.
function trade(room, p, kind) {
  if (room.phase !== 'playing') return 'The game isn’t running.';
  if (currentId(room) !== p.id) return 'Trade on your own turn.';
  const t = TRADES[kind];
  if (!t) return 'Unknown trade.';
  if (!canPay(p, t.give)) return `You need ${costText(t.give)}.`;
  pay(p, t.give);
  for (const [k, v] of Object.entries(t.get)) p[k] += v;
  addLog(room, `${p.name} trades ${t.text}.`);
  return null;
}

module.exports = {
  ROWS, COLS, ROUNDS, TERRAINS, LAND, RIVER, PEOPLES, BUILDINGS, LORE, OMENS, TRADES, NETWORK_BONUS, START,
  neighbors, generateMap, freshGame, startPlay, currentId, options, reachable, largestNetwork, count,
  setupHut, mainAction, trade, income, finalScoring, addLog, player,
};
