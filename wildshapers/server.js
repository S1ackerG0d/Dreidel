'use strict';

// Wildshapers — LAN edition. An original hex-terraforming game: reshape the
// valley to your people's home terrain, build and upgrade, study Lore, and
// chase each round's Omen. Rules live in engine.js; this file is the room,
// SSE and HTTP plumbing, the same shape as every other game here.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { checkName } = require('../names');
const { createUndo } = require('../undo');
const E = require('./engine');

const PORT = Number(process.env.PORT) || 3800;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_PLAYERS = Object.keys(E.PEOPLES).length;

const COLORS = [
  { color: '#d6403a', name: 'Red' },
  { color: '#2f5fd0', name: 'Blue' },
  { color: '#f2f2ee', name: 'White' },
  { color: '#8a3fc2', name: 'Purple' },
  { color: '#26262b', name: 'Black' },
];

// Player names: no duplicates, and nothing that could be mistaken for part of
// the game (see ../names.js — case, spacing and punctuation are ignored).
const NAME_RULES = {
  game: 'Wildshapers',
  words: [
    ...COLORS.map((c) => c.name), 'Wildshapers',
    ...Object.values(E.PEOPLES).map((p) => p.name),
    ...Object.values(E.TERRAINS).map((t) => t.name), 'River',
    ...Object.values(E.BUILDINGS).map((b) => b.name),
    'Omen', 'Lore',
  ],
  exact: ['Coin', 'Coins', 'Worker', 'Workers', 'Insight', 'VP', 'Hex'],
};

// The rules, sent with every state so the client can describe everything.
const RULES = {
  rows: E.ROWS, cols: E.COLS, rounds: E.ROUNDS,
  terrains: E.TERRAINS, peoples: E.PEOPLES, buildings: E.BUILDINGS,
  lore: E.LORE, omens: E.OMENS, trades: E.TRADES, networkBonus: E.NETWORK_BONUS,
};

// ---------------------------------------------------------------------------
// Room state (single shared room)
// ---------------------------------------------------------------------------
let room = freshRoom();

function freshRoom() {
  return {
    phase: 'lobby', // 'lobby' | 'setup' | 'playing' | 'gameover'
    players: [],    // { id, name, color, colorName, connected, people, coins, workers, insight, vp, lore, passed }
    hostId: null,
    map: null,
    buildings: {},
    round: 0,
    omens: [],
    order: [],
    turn: 0,
    passOrder: [],
    setupQueue: [],
    standings: null,
    log: [],
  };
}

const clients = new Map(); // playerId -> SSE response
const findPlayer = (id) => room.players.find((p) => p.id === id);

// ---------------------------------------------------------------------------
// Per-viewer state. Everything is public; the only per-viewer part is the
// list of moves open to you on your turn.
// ---------------------------------------------------------------------------
function stateFor(viewerId) {
  const inGame = room.phase !== 'lobby';
  return {
    phase: room.phase,
    hostId: room.hostId,
    youId: viewerId,
    rules: RULES,
    players: room.players.map((p) => ({
      id: p.id, name: p.name, color: p.color, colorName: p.colorName, connected: p.connected,
      people: p.people || null,
      ...(inGame ? {
        coins: p.coins, workers: p.workers, insight: p.insight, vp: p.vp, lore: p.lore, passed: p.passed,
        built: Object.fromEntries(Object.keys(E.BUILDINGS).map((k) => [k, E.count(room, p.id, k)])),
        network: E.largestNetwork(room, p),
      } : {}),
    })),
    map: room.map,
    buildings: room.buildings,
    round: room.round,
    omens: room.omens,
    order: room.order,
    passOrder: room.passOrder,
    currentPlayerId: E.currentId(room),
    setupLeft: room.setupQueue.length,
    options: inGame ? E.options(room, viewerId) : null,
    standings: room.standings,
    log: room.log.slice(-60),
  };
}

function broadcast() {
  for (const [pid, res] of clients) {
    res.write(`data: ${JSON.stringify(stateFor(pid))}\n\n`);
  }
}

// ---------------------------------------------------------------------------
// Action dispatch
// ---------------------------------------------------------------------------
const err = (status, error) => ({ status, json: { error } });

function recolor() {
  room.players.forEach((p, i) => { p.color = COLORS[i].color; p.colorName = COLORS[i].name; });
}

function handleAction(body) {
  const { type, playerId } = body || {};

  if (type === 'join') {
    const checked = checkName(body.name, { ...NAME_RULES, taken: room.players.map((p) => p.name), maxLen: 16 });
    if (checked.error) return err(400, checked.error);
    if (room.phase !== 'lobby') return err(400, 'Game already in progress.');
    if (room.players.length >= MAX_PLAYERS) return err(400, `Game is full (${MAX_PLAYERS} players max).`);
    const id = crypto.randomUUID();
    const c = COLORS[room.players.length];
    room.players.push({ id, name: checked.name, color: c.color, colorName: c.name, connected: false, people: null });
    if (!room.hostId) room.hostId = id;
    broadcast();
    return { status: 200, json: { playerId: id, state: stateFor(id) } };
  }

  const p = findPlayer(playerId);
  if (!p) {
    if (type === 'leave') return { status: 200, json: { ok: true } };
    return err(400, 'Unknown player.');
  }
  const isHost = playerId === room.hostId;
  let problem = null;

  switch (type) {
    case 'pickPeople': {
      if (room.phase !== 'lobby') return err(400, 'Peoples are chosen in the lobby.');
      const k = body.people == null ? null : String(body.people);
      if (k !== null && !E.PEOPLES[k]) return err(400, 'Unknown people.');
      if (k && room.players.some((q) => q.people === k && q.id !== p.id)) return err(400, 'Someone already leads that people.');
      p.people = k;
      break;
    }

    case 'start':
      if (!isHost) return err(403, 'Only the admin can start the game.');
      if (room.phase !== 'lobby') return err(400, 'Already started.');
      if (room.players.length < 2) return err(400, 'Need at least 2 players.');
      E.startPlay(room);
      break;

    case 'newGame':
      if (!isHost) return err(403, 'Only the admin can return to the lobby.');
      if (room.phase === 'lobby') return err(400, 'Already in the lobby.');
      { const keep = room.players.map((q) => ({ id: q.id, name: q.name, color: q.color, colorName: q.colorName, connected: q.connected, people: q.people }));
        const host = room.hostId;
        room = freshRoom();
        room.players = keep;
        room.hostId = host; }
      break;

    case 'setupHut':
      problem = E.setupHut(room, p, body.cell);
      break;

    case 'build':
    case 'reshape':
    case 'settle':
    case 'upgrade':
    case 'study':
    case 'pass':
      problem = E.mainAction(room, p, body);
      break;

    case 'trade':
      problem = E.trade(room, p, String(body.trade));
      break;

    case 'leave': {
      if (room.phase === 'lobby') {
        room.players = room.players.filter((q) => q.id !== p.id);
        recolor();
        clients.delete(p.id);
        if (room.hostId === p.id) room.hostId = room.players[0] ? room.players[0].id : null;
      }
      broadcast();
      return { status: 200, json: { ok: true } };
    }

    default:
      return err(400, 'Unknown action.');
  }

  if (problem) return err(400, problem);
  broadcast();
  return { status: 200, json: { state: stateFor(playerId) } };
}

// ---------------------------------------------------------------------------
// HTTP + SSE plumbing
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function serveStatic(req, res) {
  let urlPath = decodeURIComponent(req.url.split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(urlPath));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
  fs.readFile(filePath, (fsErr, data) => {
    if (fsErr) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

function handleSSE(req, res, playerId) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  res.write('retry: 2000\n\n');
  const p = findPlayer(playerId);
  if (p) p.connected = true;
  clients.set(playerId, res);
  res.write(`data: ${JSON.stringify(stateFor(playerId))}\n\n`);
  broadcast();
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 20000);
  req.on('close', () => {
    clearInterval(keepAlive);
    if (clients.get(playerId) === res) clients.delete(playerId);
    const q = findPlayer(playerId);
    if (q) q.connected = false;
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
      try { out = undo.handle(parsed, handleAction); } catch (e) { console.error(e); out = err(500, 'Server error.'); }
      res.writeHead(out.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.json));
    });
    return;
  }
  if (req.method === 'GET') { serveStatic(req, res); return; }
  res.writeHead(405).end('Method not allowed');
}

const server = http.createServer(handleRequest);

// Undo by unanimous consent (see ../undo.js). The room is plain data, so a
// structured clone is a complete snapshot.
const undo = createUndo({
  snapshot: () => structuredClone(room),
  restore: (snap) => { room = snap; },
  players: () => room.players,
  clients,
  broadcast,
  log: (message) => E.addLog(room, message),
  labels: {
    pickPeople: (b, a) => `people choice (${a ? a.name : '?'})`,
    setupHut: (b, a) => `starting Hut (${a ? a.name : '?'})`,
    settle: (b, a) => `reshape and build (${a ? a.name : '?'})`,
    study: (b, a) => `Lore study (${a ? a.name : '?'})`,
  },
});

// Admin "terminate": wipe the room back to empty.
function terminate() {
  undo.clear();
  room = freshRoom();
  for (const res of clients.values()) {
    try { res.write('event: terminated\ndata: {}\n\n'); res.end(); } catch {}
  }
  clients.clear();
}

function summary(viewerId) {
  const admin = room.players.find((p) => p.id === room.hostId);
  return {
    phase: room.phase === 'setup' ? 'playing' : room.phase,
    players: room.players.length,
    connected: room.players.filter((p) => p.connected).length,
    admin: admin ? admin.name : null,
    joined: !!viewerId && room.players.some((p) => p.id === viewerId),
    isAdmin: !!viewerId && room.hostId === viewerId,
    myTurn: !!viewerId && E.currentId(room) === viewerId,
  };
}

function lanAddresses() {
  const addrs = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) if (iface.family === 'IPv4' && !iface.internal) addrs.push(iface.address);
  }
  return addrs;
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log('\n  🌄  Wildshapers — LAN edition server running!\n');
    console.log('  On this computer:   http://localhost:' + PORT);
    for (const addr of lanAddresses()) console.log('  On your LAN:         http://' + addr + ':' + PORT);
    console.log('\n  Press Ctrl+C to stop.\n');
  });
}

module.exports = {
  handleRequest, summary, terminate, handleAction, stateFor, undo,
  getRoom: () => room,
};
