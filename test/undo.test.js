'use strict';

// Undo by unanimous consent, end to end through the real server: actions go to
// /<game>/api/action, votes to /api/undo, and status comes from /api/games.

const { server, GAMES } = require('../server.js');

let failures = 0;
function check(cond, msg) {
  if (cond) console.log('ok - ' + msg);
  else { failures++; console.error('FAIL - ' + msg); }
}

let base = '';
async function post(path, body) {
  const res = await fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const act = (game, type, playerId, extra = {}) => post(`/${game}/api/action`, { type, playerId, ...extra });
const undo = (game, playerId, action) => post('/api/undo', { game, playerId, action });
async function status(game, playerId) {
  const res = await fetch(`${base}/api/games?${game}=${encodeURIComponent(playerId)}`);
  return (await res.json()).games.find((g) => g.id === game).status;
}
async function join(game, names) {
  const ids = [];
  for (const name of names) {
    const r = await act(game, 'join', null, { name });
    if (!r.json.playerId) throw new Error(`${game}: could not join ${name}: ${r.json.error}`);
    ids.push(r.json.playerId);
  }
  return ids;
}
const NAMES = ['Ann', 'Bob', 'Cat', 'Dan', 'Eve', 'Fay', 'Gus'];
const mod = (id) => require(`../${id}/server.js`);

async function dreidel() {
  const G = 'dreidel';
  const [a, b, c] = await join(G, ['Ann', 'Bob', 'Cat']);
  check((await status(G, a)).undo.next === null, 'nothing to undo before any move');
  await act(G, 'start', a);
  const before = await status(G, b);
  check(before.undo.next === 'start (Ann)', 'starting the game is the latest move');

  // Ann spins; everyone sees an undo for it.
  const s0 = (await act(G, 'spin', a)).json.state;
  check((await status(G, c)).undo.next === 'spin (Ann)', 'the spin is the move an undo takes back');
  check(s0.currentPlayerId === b, 'turn passed to Bob');

  // A vote pauses the game until it's settled.
  check((await undo(G, b, 'request')).status === 200, 'Bob asks to undo Ann’s spin');
  check((await undo(G, a, 'request')).status === 409, 'only one undo vote at a time');
  check((await act(G, 'spin', b)).status === 409, 'moves are refused while the vote is open');
  let st = await status(G, a);
  check(st.undo.pending && st.undo.pending.role === 'voter' && st.undo.pending.requester === 'Bob', 'Ann is asked to vote');
  check(st.myTurn === true, 'an open vote pings the players it waits on');
  check((await status(G, b)).undo.pending.role === 'requester', 'Bob sees his own request');
  check((await undo(G, b, 'approve')).status === 400, 'the requester cannot vote on their own undo');

  // Ann approves, Cat declines → nothing changes.
  await undo(G, a, 'approve');
  st = await status(G, c);
  check(st.undo.pending.approved.join() === 'Ann' && st.undo.pending.waiting.join() === 'Cat', 'tally shows who approved and who is pending');
  check((await status(G, a)).undo.pending.role === 'approved', 'Ann sees she already approved');
  await undo(G, c, 'decline');
  st = await status(G, a);
  check(!st.undo.pending && st.undo.last.outcome === 'declined' && /Cat declined/.test(st.undo.last.text), 'one “no” rejects the undo');
  check(st.undo.next === 'spin (Ann)', 'a declined undo leaves the move in place');

  // Withdrawn request.
  await undo(G, c, 'request');
  check((await undo(G, a, 'cancel')).status === 403, 'only the requester can withdraw');
  await undo(G, c, 'cancel');
  check((await status(G, a)).undo.last.outcome === 'cancelled', 'the requester can withdraw');

  // Unanimous → the spin is taken back.
  await undo(G, c, 'request');
  await undo(G, a, 'approve');
  await undo(G, b, 'approve');
  st = await status(G, a);
  check(st.undo.last.outcome === 'approved', 'everyone agreed → undo approved');
  check(st.undo.next === 'start (Ann)', 'the next undo would take back the start');
  check((await act(G, 'spin', b)).status === 400, 'it is Ann’s turn again, not Bob’s');
  const again = await act(G, 'spin', a);
  check(again.status === 200 && again.json.state.log.some((l) => /Undid the last move — spin \(Ann\)/.test(l.message)), 'Ann spins again; the log notes the undo');

  // Not for outsiders.
  check((await undo(G, 'nobody', 'request')).status === 403, 'strangers cannot request an undo');
  check((await status(G, 'nobody')).undo === null, 'strangers get no undo status');

  // Admin ending the game wipes the history.
  await post('/api/terminate', { game: G, playerId: a });
  check((await undo(G, a, 'request')).status === 403, 'after End game there is nothing to vote on');
}

async function rosterChanges() {
  const G = 'rps';
  const [a, b] = await join(G, ['Ann', 'Bob']);
  await act(G, 'setTarget', a, { value: 7 });
  check((await status(G, a)).undo.next !== null, 'a lobby setting is undoable');
  await undo(G, a, 'request');
  const [c] = await join(G, ['Cat']);
  let st = await status(G, a);
  check(!st.undo.pending && st.undo.last.outcome === 'cancelled', 'a new player cancels the open vote');
  check(st.undo.next === null, '…and clears the history');
  await act(G, 'start', a);
  await act(G, 'leave', c);
  check((await status(G, a)).undo.next === null, 'a player leaving clears the history');
  void b;
  await post('/api/terminate', { game: G, playerId: a });
}

async function solo() {
  const G = 'cards';
  const [a] = await join(G, ['Ann']);
  await act(G, 'start', a);
  await act(G, 'deal', a, { count: 3 });
  const st = await status(G, a);
  check(st.undo.soloUndo && st.undo.next, 'a lone player may undo without a vote');
  const before = st.undo.steps;
  await undo(G, a, 'request');
  const after = await status(G, a);
  check(after.undo.last.outcome === 'approved' && after.undo.steps === before - 1, 'solo undo applies at once');
  await act(G, 'sortHand', a);
  check((await status(G, a)).undo.steps === before - 1, 'cosmetic actions are not undo points');
  await post('/api/terminate', { game: G, playerId: a });
}

async function carcassonne() {
  const G = 'carcassonne';
  const [a, b] = await join(G, ['Ann', 'Bob']);
  let s = (await act(G, 'start', a)).json.state;
  const [x, y] = s.legalCells[0];
  s = (await act(G, 'place', a, { x, y })).json.state;
  if (s.placed) s = (await act(G, 'skip', a)).json.state;
  check(s.board.length === 2 && s.currentPlayerId === b, 'Ann laid a tile');
  await act(G, 'rotate', b);
  check((await status(G, a)).undo.next !== 'rotate (Bob)', 'turning the tile in hand is not an undo point');
  while ((await status(G, a)).undo.next !== 'start (Ann)') {
    await undo(G, a, 'request');
    await undo(G, b, 'approve');
  }
  const room = mod(G).getRoom();
  check(room.game.board.size === 1 && room.players[room.game.current].id === a, 'undo takes the tile back');
  check(typeof room.game.legalCells === 'function', 'the restored engine still works');
  const [x2, y2] = room.game.legalCells(room.game.drawn.type, room.game.drawn.rot)[0];
  check((await act(G, 'place', a, { x: x2, y: y2 })).status === 200, 'Ann can lay a tile again');
  await post('/api/terminate', { game: G, playerId: a });
}

async function catan() {
  const G = 'catan';
  const [a, b] = await join(G, ['Ann', 'Bob']);
  await act(G, 'start', a);
  const g = mod(G).getGame();
  const cur = g.players[g.turnIndex].id;
  const other = cur === a ? b : a;
  const vertexId = Object.keys(mod(G).TOPO.vertexById)[0];
  const r = await act(G, 'placeSettlement', cur, { vertexId });
  check(r.status === 200, 'Catan: first settlement placed');
  if (r.status === 200) {
    check((await status(G, a)).undo.next.startsWith('starting settlement'), 'Catan labels the move');
    await undo(G, other, 'request');
    await undo(G, cur, 'approve');
    const g2 = mod(G).getGame();
    check(g2.setup.expect === 'settlement' && g2 !== g, 'the settlement is taken back');
  }
  await post('/api/terminate', { game: G, playerId: a });
}

// Every game: snapshot after starting, then undo the start back to the lobby.
async function everyGame() {
  const counts = { mafia: 7, spyfall: 3, teq: 3, battleship: 2 };
  for (const { id } of GAMES) {
    const ids = await join(id, NAMES.slice(0, counts[id] || 3));
    const r = await act(id, 'start', ids[0]);
    if (r.status !== 200) { check(false, `${id}: start failed: ${r.json.error}`); continue; }
    const before = (await status(id, ids[0])).phase;
    await undo(id, ids[1], 'request');
    for (const p of ids.slice(2).concat(ids[0])) await undo(id, p, 'approve');
    const st = await status(id, ids[0]);
    check(st.undo.last && st.undo.last.outcome === 'approved' && st.phase === 'lobby' && before !== 'lobby',
      `${id}: undoing the start goes back to the lobby`);
    await post('/api/terminate', { game: id, playerId: ids[0] });
  }
}

server.listen(0, '127.0.0.1', async () => {
  base = `http://127.0.0.1:${server.address().port}`;
  try {
    await dreidel();
    await rosterChanges();
    await solo();
    await carcassonne();
    await catan();
    await everyGame();
  } catch (e) {
    failures++;
    console.error(e);
  }
  server.close();
  if (failures) { console.error(`\n${failures} undo check(s) failed`); process.exit(1); }
  console.log('\nAll undo checks passed.');
  process.exit(0);
});
