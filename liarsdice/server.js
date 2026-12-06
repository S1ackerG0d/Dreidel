'use strict';

// Liar's Dice — everyone rolls a hidden cup of dice, then players take turns
// bidding on how many of a face are on the whole table. Raise the bid, call
// "Liar!" on the last one, or (with the Spot On rule) claim it's exactly right.
// Lose a challenge, lose a die; the last player with dice wins.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { checkName } = require('../names');
const { createUndo, inPlace } = require('../undo');

// Player names: no duplicates, and nothing that could be mistaken for part of
// the game (see ../names.js — case, spacing and punctuation are ignored).
const NAME_RULES = {
  game: "Liar's Dice",
  // The calls, and the dice faces (a name like "Fives" reads as a bid).
  words: ['Liar', 'Liars', 'Spot On', 'Wild', 'Ones', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes'],
  exact: ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Bid', 'Dice', 'Die', 'Cup', 'Spot'],
};

const PORT = Number(process.env.PORT) || 3700;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_PLAYERS = 12;

// ---------------------------------------------------------------------------
// Game state (single shared room)
// ---------------------------------------------------------------------------
const game = {
  phase: 'lobby', // 'lobby' | 'bidding' | 'reveal' | 'gameover'
  players: [], // { id, name, connected, diceCount, dice: number[] }
  hostId: null,
  settings: { startDice: 5, wildOnes: true, spotOn: false },
  round: 0,
  turnId: null, // whose turn it is to bid / call
  bids: [], // this round's bids, oldest first: { playerId, qty, face }
  result: null, // last challenge: { kind, callerId, bidderId, qty, face, actual, correct, losers, text }
  nextStarterId: null, // who opens the next round
  winnerId: null,
  log: [],
};
const INITIAL_GAME = structuredClone(game);

const clients = new Map();

function addLog(message) {
  game.log.push({ t: Date.now(), message });
  if (game.log.length > 80) game.log.shift();
}
const findPlayer = (id) => game.players.find((p) => p.id === id);
const activePlayers = () => game.players.filter((p) => p.diceCount > 0);
const totalDice = () => activePlayers().reduce((n, p) => n + p.diceCount, 0);
const bidText = (qty, face) => `${qty} × ${face}${qty === 1 ? '' : 's'}`;

// Next player (in seat order) after `id` who still has dice. `id` itself must
// still be in the players list. Returns null if nobody else has dice.
function nextActiveAfter(id) {
  const n = game.players.length;
  const start = game.players.findIndex((p) => p.id === id);
  for (let k = 1; k <= n; k++) {
    const p = game.players[(start + k) % n];
    if (p.id !== id && p.diceCount > 0) return p.id;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Bidding rules
// ---------------------------------------------------------------------------
// With Wild Ones on, 1s count as every face — until somebody bids on 1s.
// From that bid to the end of the round, 1s are just an ordinary face.
const onesWild = () => game.settings.wildOnes && !game.bids.some((b) => b.face === 1);

// Smallest quantity you may bid on `face`, given the previous bid and whether
// 1s are still wild.
//  - Normal: raise the quantity, or keep it and raise the face.
//  - While 1s are wild, a bid on 1s is worth double, so switching to 1s needs
//    only half the quantity (rounded up). That bid ends wild 1s for the
//    round, and normal raises apply from then on.
function minQty(prev, face, wild) {
  if (!prev) return 1;
  if (wild && face === 1) return Math.ceil(prev.qty / 2);
  return face > prev.face ? prev.qty : prev.qty + 1;
}

// How many dice on the table show `face` (1s count too while they're wild,
// unless the bid is on 1s themselves).
function countFace(face) {
  const wild = onesWild() && face !== 1;
  let n = 0;
  for (const p of activePlayers()) {
    for (const d of p.dice) if (d === face || (wild && d === 1)) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Round flow
// ---------------------------------------------------------------------------
function rollDice() {
  for (const p of game.players) {
    p.dice = Array.from({ length: p.diceCount }, () => crypto.randomInt(1, 7)).sort((a, b) => a - b);
  }
}

function startRound(starterId) {
  game.round += 1;
  rollDice();
  game.bids = [];
  game.result = null;
  game.nextStarterId = null;
  game.turnId = starterId;
  game.phase = 'bidding';
  const starter = findPlayer(starterId);
  addLog(`Round ${game.round}: everyone rolls ${totalDice()} dice. ${starter.name} opens the bidding.`);
}

function startMatch() {
  if (game.players.length < 2) return 'Need at least 2 players.';
  for (const p of game.players) { p.diceCount = game.settings.startDice; p.dice = []; }
  game.round = 0;
  game.winnerId = null;
  const rules = [game.settings.wildOnes && 'Wild Ones', game.settings.spotOn && 'Spot On'].filter(Boolean);
  addLog(`Game started — ${game.settings.startDice} dice each${rules.length ? ', with ' + rules.join(' and ') : ''}.`);
  startRound(game.players[crypto.randomInt(game.players.length)].id);
  return null;
}

// Take dice away, end the round, and work out who starts the next one.
function settle({ kind, caller, bidder, last, actual, correct, winner, losers, text }) {
  for (const p of losers) p.diceCount = Math.max(0, p.diceCount - 1);
  game.result = {
    kind,
    callerId: caller.id,
    bidderId: bidder.id,
    qty: last.qty,
    face: last.face,
    actual,
    correct,
    onesWild: onesWild(),
    winnerId: winner.id,
    losers: losers.map((p) => p.id),
    text,
  };
  game.turnId = null;
  addLog(text);
  for (const p of losers) if (p.diceCount === 0) addLog(`${p.name} is out of dice!`);

  const left = activePlayers();
  if (left.length <= 1) {
    game.phase = 'gameover';
    game.winnerId = left[0] ? left[0].id : null;
    if (left[0]) addLog(`🏆 ${left[0].name} wins!`);
    return;
  }
  // The winner of the challenge opens the next round; winners never lose a
  // die, but fall back to the next player with dice just in case.
  game.nextStarterId = winner.diceCount > 0 ? winner.id : nextActiveAfter(winner.id);
  game.phase = 'reveal';
}

function callLiar(caller) {
  const last = game.bids[game.bids.length - 1];
  const bidder = findPlayer(last.playerId);
  const actual = countFace(last.face);
  const bidHolds = actual >= last.qty;
  const loser = bidHolds ? caller : bidder;
  const winner = bidHolds ? bidder : caller;
  settle({
    kind: 'liar',
    caller,
    bidder,
    last,
    actual,
    correct: !bidHolds,
    winner,
    losers: [loser],
    text: `${caller.name} called Liar on ${bidder.name}'s ${bidText(last.qty, last.face)} — there were ${actual}. ` +
      `${loser.name} loses a die.`,
  });
}

function callSpotOn(caller) {
  const last = game.bids[game.bids.length - 1];
  const bidder = findPlayer(last.playerId);
  const actual = countFace(last.face);
  const exact = actual === last.qty;
  const losers = exact ? activePlayers().filter((p) => p !== caller) : [caller];
  settle({
    kind: 'spot',
    caller,
    bidder,
    last,
    actual,
    correct: exact,
    winner: exact ? caller : bidder,
    losers,
    text: `${caller.name} called Spot On for ${bidder.name}'s ${bidText(last.qty, last.face)} — there were ${actual}. ` +
      (exact ? 'Spot on! Everyone else loses a die.' : `Wrong — ${caller.name} loses a die.`),
  });
}

function resetToLobby() {
  game.phase = 'lobby';
  game.round = 0;
  game.turnId = null;
  game.bids = [];
  game.result = null;
  game.nextStarterId = null;
  game.winnerId = null;
  for (const p of game.players) { p.diceCount = 0; p.dice = []; }
}

// A player leaves mid-game: drop them, and if that breaks the current round,
// re-roll it so nobody bids on dice that are no longer on the table.
function removePlayer(idx) {
  const p = game.players[idx];
  const wasActive = p.diceCount > 0;
  const after = nextActiveAfter(p.id); // decide before they vanish from the seats
  game.players.splice(idx, 1);
  clients.delete(p.id);
  addLog(`${p.name} left.`);
  if (game.hostId === p.id) game.hostId = game.players[0]?.id ?? null;
  if (game.phase === 'lobby') return;

  if (game.players.length < 2 && game.phase !== 'gameover') {
    resetToLobby();
    addLog('Not enough players — back to the lobby.');
    return;
  }
  if (game.phase === 'gameover' || !wasActive) return;

  const left = activePlayers();
  if (left.length === 1) {
    game.phase = 'gameover';
    game.winnerId = left[0].id;
    game.turnId = null;
    addLog(`🏆 ${left[0].name} wins — last player with dice!`);
    return;
  }
  if (game.phase === 'bidding') {
    const starter = game.turnId === p.id ? after : game.turnId;
    addLog('The round is re-rolled.');
    game.round -= 1;
    startRound(starter);
  } else if (game.phase === 'reveal' && game.nextStarterId === p.id) {
    game.nextStarterId = after;
  }
}

// Who may press "Next round": the player(s) who lost a die this round (after a
// successful Spot On that's everyone but the caller) — even though the winner
// opens it. If they've all left, the next opener rolls on instead so the game
// never gets stuck.
function nextRollers() {
  if (game.phase !== 'reveal' || !game.result) return [];
  const losers = game.result.losers.filter((id) => findPlayer(id));
  return losers.length ? losers : [game.nextStarterId];
}

// ---------------------------------------------------------------------------
// Per-player view: you only ever see your own dice — until a challenge
// reveals every cup.
// ---------------------------------------------------------------------------
function stateFor(viewerId) {
  const showAll = game.phase === 'reveal' || (game.phase === 'gameover' && !!game.result);
  return {
    phase: game.phase,
    hostId: game.hostId,
    settings: game.settings,
    round: game.round,
    turnId: game.turnId,
    bids: game.bids,
    onesWild: onesWild(),
    result: game.result,
    nextStarterId: game.nextStarterId,
    nextRollers: nextRollers(),
    winnerId: game.winnerId,
    totalDice: totalDice(),
    players: game.players.map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      diceCount: p.diceCount,
      dice: showAll || p.id === viewerId ? p.dice : null,
    })),
    log: game.log.slice(-25),
  };
}

function broadcast() {
  for (const [pid, res] of clients.entries()) {
    res.write(`data: ${JSON.stringify(stateFor(pid))}\n\n`);
  }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
const ok = () => ({ status: 200, json: { ok: true } });
const bad = (error, status = 400) => ({ status, json: { error } });

function handleAction(body) {
  const { type } = body;
  const me = findPlayer(body.playerId);
  const isHost = !!me && body.playerId === game.hostId;

  switch (type) {
    case 'join': {
      const checked = checkName(body.name, { ...NAME_RULES, taken: game.players.map((p) => p.name) });
      if (checked.error) return bad(checked.error);
      const name = checked.name;
      if (game.phase !== 'lobby') return bad('A game is in progress — wait for it to finish.');
      if (game.players.length >= MAX_PLAYERS) return bad(`Room is full (${MAX_PLAYERS} players max).`);
      const id = crypto.randomUUID();
      game.players.push({ id, name, connected: false, diceCount: 0, dice: [] });
      if (!game.hostId) game.hostId = id;
      addLog(`${name} joined.`);
      broadcast();
      return { status: 200, json: { playerId: id } };
    }

    case 'settings': {
      if (!isHost) return bad('Only the admin can change the rules.', 403);
      if (game.phase !== 'lobby') return bad('Rules can only change in the lobby.');
      const s = game.settings;
      if (body.startDice !== undefined) s.startDice = Math.max(1, Math.min(10, Math.round(Number(body.startDice)) || 5));
      if (body.wildOnes !== undefined) s.wildOnes = !!body.wildOnes;
      if (body.spotOn !== undefined) s.spotOn = !!body.spotOn;
      broadcast();
      return ok();
    }

    case 'start': {
      if (!isHost) return bad('Only the admin can start.', 403);
      if (game.phase !== 'lobby') return bad('The game has already started.');
      const err = startMatch();
      if (err) return bad(err);
      broadcast();
      return ok();
    }

    case 'bid': {
      if (game.phase !== 'bidding') return bad('Nobody is bidding right now.');
      if (!me || game.turnId !== me.id) return bad('It isn’t your turn.');
      const qty = Number(body.qty);
      const face = Number(body.face);
      if (!Number.isInteger(face) || face < 1 || face > 6) return bad('Pick a face from 1 to 6.');
      if (!Number.isInteger(qty) || qty < 1) return bad('Bid at least one die.');
      if (qty > totalDice()) return bad(`There are only ${totalDice()} dice on the table.`);
      const prev = game.bids[game.bids.length - 1];
      const wasWild = onesWild();
      const min = minQty(prev, face, wasWild);
      if (qty < min) return bad(`To bid on ${face}s you need at least ${min}.`);
      game.bids.push({ playerId: me.id, qty, face });
      addLog(`${me.name} bids ${bidText(qty, face)}.`);
      if (wasWild && face === 1) addLog('1s have been bid — they’re no longer wild this round.');
      game.turnId = nextActiveAfter(me.id);
      broadcast();
      return ok();
    }

    case 'liar':
    case 'spotOn': {
      if (game.phase !== 'bidding') return bad('Nobody is bidding right now.');
      if (!me || game.turnId !== me.id) return bad('It isn’t your turn.');
      if (!game.bids.length) return bad('There’s no bid to challenge yet — open the bidding.');
      if (type === 'spotOn') {
        if (!game.settings.spotOn) return bad('Spot On is turned off for this game.');
        callSpotOn(me);
      } else {
        callLiar(me);
      }
      broadcast();
      return ok();
    }

    case 'nextRound': {
      if (game.phase !== 'reveal') return bad('The round isn’t over.');
      if (!nextRollers().includes(body.playerId)) {
        return bad('Only the player who lost a die rolls on to the next round.', 403);
      }
      startRound(game.nextStarterId);
      broadcast();
      return ok();
    }

    case 'toLobby': {
      if (!isHost) return bad('Only the admin can reset.', 403);
      resetToLobby();
      addLog('Back to the lobby.');
      broadcast();
      return ok();
    }

    case 'leave': {
      const idx = game.players.findIndex((p) => p.id === body.playerId);
      if (idx !== -1) {
        removePlayer(idx);
        broadcast();
      }
      return ok();
    }

    default:
      return bad('Unknown action.');
  }
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

function handleSSE(req, res, playerId) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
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
    if (!playerId) {
      res.writeHead(400).end('playerId required');
      return;
    }
    handleSSE(req, res, playerId);
    return;
  }

  if (url.pathname === '/api/action' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1e5) req.destroy();
    });
    req.on('end', () => {
      let parsed;
      try {
        parsed = JSON.parse(body || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid JSON.' }));
        return;
      }
      const { status, json } = undo.handle(parsed, handleAction);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    });
    return;
  }

  if (req.method === 'GET') {
    serveStatic(req, res);
    return;
  }
  res.writeHead(405).end('Method not allowed');
}

const server = http.createServer(handleRequest);

function lanAddresses() {
  const addrs = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) {
      if (iface.family === 'IPv4' && !iface.internal) addrs.push(iface.address);
    }
  }
  return addrs;
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log("\n  🎲  Liar's Dice server running!\n");
    console.log('  On this computer:   http://localhost:' + PORT);
    for (const addr of lanAddresses()) console.log('  On your LAN:         http://' + addr + ':' + PORT);
    console.log('\n  Share a LAN address with players on the same network.');
    console.log('  Press Ctrl+C to stop.\n');
  });
}

// Undo by unanimous consent (see ../undo.js): every move is an undo point.
const undo = createUndo({
  ...inPlace(game),
  players: () => game.players,
  clients,
  broadcast,
  log: addLog,
  labels: { liar: 'call of “Liar!”', spotOn: 'call of “Spot on!”' },
});

// Admin "terminate": wipe the room back to empty (everyone loses their seat;
// the next person to join becomes admin) and tell every open page it ended.
function terminate() {
  undo.clear();
  for (const k of Object.keys(game)) delete game[k];
  Object.assign(game, structuredClone(INITIAL_GAME));
  for (const res of clients.values()) {
    try { res.write('event: terminated\ndata: {}\n\n'); res.end(); } catch {}
  }
  clients.clear();
}

// Lightweight status for the main menu (no secrets: never exposes player ids).
// Is the game waiting on this player? Bidding in turn, then whoever lost a
// die rolls on to the next round.
function isMyTurn(id) {
  if (game.phase === 'bidding') return game.turnId === id;
  return game.phase === 'reveal' && nextRollers().includes(id);
}

function summary(viewerId) {
  const players = game.players || [];
  const admin = players.find((p) => p.id === game.hostId);
  return {
    phase: game.phase,
    players: players.length,
    connected: players.filter((p) => p.connected).length,
    admin: admin ? admin.name : null,
    joined: !!viewerId && players.some((p) => p.id === viewerId),
    isAdmin: !!viewerId && game.hostId === viewerId,
    myTurn: !!viewerId && isMyTurn(viewerId),
  };
}

module.exports = { handleRequest, summary, terminate, undo, handleAction, getGame: () => game, stateFor, minQty };
