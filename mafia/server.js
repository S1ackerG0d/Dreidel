'use strict';

// Mafia — the app is the moderator. All talking happens elsewhere (Discord
// voice channels); this server deals roles, runs the day vote, collects the
// night actions of the Mafia, Doctor and Cop, and announces what happened.

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { checkName } = require('../names');
const { createUndo, inPlace } = require('../undo');

const PORT = Number(process.env.PORT) || 4100;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------------------------------------------------------------------------
// Roles and game modes
// ---------------------------------------------------------------------------
const ROLES = {
  mafia: { name: 'Mafia', team: 'mafia', blurb: 'Each night, agree with your fellow Mafia on one player to kill. By day, blend in.' },
  cop: { name: 'Cop', team: 'town', blurb: 'Each night, investigate one player and learn whether they are Mafia.' },
  doctor: { name: 'Doctor', team: 'town', blurb: 'Each night, choose one other player to protect from the Mafia. You cannot protect yourself.' },
  villager: { name: 'Villager', team: 'town', blurb: 'You have no night power. Use your vote by day to find the Mafia.' },
};

// Player names: no duplicates, and nothing that could be mistaken for part of
// the game (see ../names.js — case, spacing and punctuation are ignored).
const NAME_RULES = {
  game: 'Mafia',
  // Roles (yours could be read as a claim) and the vote options.
  words: [...Object.values(ROLES).map((r) => r.name), 'Mafioso', 'Town', 'Townsperson',
    'Detective', 'Godfather', 'Dead'],
  exact: ['Doc', 'Skip', 'Abstain', 'No vote', 'Alive', 'Killed'],
};

// Only one mode for now. Add more here; the lobby lists them automatically.
const MODES = {
  classic: {
    name: 'Classic',
    players: 7,
    roles: { cop: 1, doctor: 1, mafia: 2, villager: 3 },
    startPhase: 'night',
  },
};
const MAX_PLAYERS = Math.max(...Object.values(MODES).map((m) => m.players));

// ---------------------------------------------------------------------------
// Game state (single shared room)
// ---------------------------------------------------------------------------
const game = {
  phase: 'lobby', // 'lobby' | 'day' | 'night' | 'over'
  mode: 'classic',
  revealOnDeath: true,
  players: [], // { id, name, connected, role, alive, diedOn }
  hostId: null,
  day: 0, // how many days have begun
  nightNo: 0, // how many nights have begun
  votes: {}, // day: voterId -> targetId
  night: null, // { mafia: {mafiaId: targetId}, doctor: targetId|null, cop: targetId|null }
  investigations: [], // cop's private results: { night, targetId, isMafia }
  announcement: null, // the last thing the moderator announced: { kind, text }
  winner: null, // 'town' | 'mafia'
  log: [],
  nightBook: [], // what really happened each night — revealed at game over
};
const INITIAL_GAME = structuredClone(game);

const clients = new Map(); // playerId -> SSE response

function addLog(message) {
  game.log.push({ t: Date.now(), message });
  if (game.log.length > 80) game.log.shift();
}

const findPlayer = (id) => game.players.find((p) => p.id === id);
const alive = () => game.players.filter((p) => p.alive);
const aliveWith = (role) => alive().filter((p) => p.role === role);
const nameOf = (id) => findPlayer(id)?.name ?? '?';

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function deathText(p) {
  if (!game.revealOnDeath) return '';
  if (p.role === 'mafia') return ' They were Mafia.';
  if (p.role === 'villager') return ' They were a Villager.';
  return ` They were the ${ROLES[p.role].name}.`;
}

// ---------------------------------------------------------------------------
// Per-player view. Secrets (roles, night picks, cop results) only go to the
// players who are allowed to know them.
// ---------------------------------------------------------------------------
function stateFor(viewerId) {
  const viewer = findPlayer(viewerId);
  const inGame = game.phase !== 'lobby';
  const over = game.phase === 'over';
  const me = inGame && viewer ? viewer : null;
  const iAmMafia = !!(me && me.role === 'mafia');

  const players = game.players.map((p) => {
    let role;
    if (over || (me && p.id === me.id)) role = p.role;
    else if (iAmMafia && p.role === 'mafia') role = 'mafia'; // mafia know each other
    else if (inGame && !p.alive && game.revealOnDeath) role = p.role;
    return {
      id: p.id,
      name: p.name,
      connected: p.connected,
      alive: inGame ? p.alive : true,
      role,
    };
  });

  // Day vote: public (who voted for whom), like a show of hands.
  let vote = null;
  if (game.phase === 'day') {
    const tally = {};
    for (const t of Object.values(game.votes)) tally[t] = (tally[t] || 0) + 1;
    vote = {
      votes: { ...game.votes },
      tally,
      votesIn: Object.keys(game.votes).length,
      votesNeeded: alive().length,
      tied: dayLeaders().length > 1 ? dayLeaders() : null, // everyone voted, but no single leader
    };
  }

  // Night: only show a player their own task (and mafia their team's picks).
  let night = null;
  if (game.phase === 'night' && me && me.alive) {
    const n = game.night;
    if (me.role === 'mafia') {
      night = { task: 'mafia', picks: { ...n.mafia }, locked: mafiaTarget() !== null };
    } else if (me.role === 'doctor') {
      night = { task: 'doctor', pick: n.doctor };
    } else if (me.role === 'cop') {
      night = { task: 'cop', pick: n.cop };
    } else {
      night = { task: 'sleep' };
    }
  }

  return {
    phase: game.phase,
    hostId: game.hostId,
    mode: game.mode,
    modes: Object.entries(MODES).map(([id, m]) => ({ id, name: m.name, players: m.players, roles: m.roles, startPhase: m.startPhase })),
    roles: ROLES,
    revealOnDeath: game.revealOnDeath,
    maxPlayers: MAX_PLAYERS,
    day: game.day,
    nightNo: game.nightNo,
    you: me ? { role: me.role, alive: me.alive } : null,
    players,
    vote,
    night,
    investigations: me && me.role === 'cop'
      ? game.investigations.map((i) => ({ ...i, name: nameOf(i.targetId) }))
      : null,
    announcement: game.announcement,
    winner: game.winner,
    nightBook: over ? game.nightBook : null,
    log: game.log.slice(-30),
  };
}

function broadcast() {
  for (const [pid, res] of clients.entries()) {
    res.write(`data: ${JSON.stringify(stateFor(pid))}\n\n`);
  }
}

// ---------------------------------------------------------------------------
// Game flow
// ---------------------------------------------------------------------------
function startGame() {
  const mode = MODES[game.mode];
  if (game.players.length !== mode.players) {
    return { error: `${mode.name} needs exactly ${mode.players} players (you have ${game.players.length}).` };
  }
  const deck = [];
  for (const [role, count] of Object.entries(mode.roles)) for (let i = 0; i < count; i++) deck.push(role);
  shuffle(deck);
  game.players.forEach((p, i) => { p.role = deck[i]; p.alive = true; p.diedOn = null; });

  game.day = 0;
  game.nightNo = 0;
  game.votes = {};
  game.night = null;
  game.investigations = [];
  game.nightBook = [];
  game.winner = null;
  game.log = [];
  addLog(`A ${mode.name} game began with ${game.players.length} players.`);
  let first;
  if (mode.startPhase === 'night') {
    beginNight();
    first = 'Night 1 falls: the Mafia, Doctor and Cop make their moves.';
  } else {
    beginDay();
    first = 'Day 1 begins: discuss, then everyone votes for who to eliminate.';
  }
  game.announcement = { kind: 'start', text: `Roles have been dealt — check your card. ${first}` };
  return {};
}

// Mafia win once they match the town; town wins when no mafia are left.
function checkWinner() {
  const mafia = aliveWith('mafia').length;
  const town = alive().length - mafia;
  if (mafia === 0) return 'town';
  if (mafia >= town) return 'mafia';
  return null;
}

function endIfWon(prefix) {
  const winner = checkWinner();
  if (!winner) return false;
  game.winner = winner;
  game.phase = 'over';
  const text = winner === 'town'
    ? 'Every member of the Mafia has been eliminated. The Town wins!'
    : 'The Mafia now equal the Town. The Mafia win!';
  game.announcement = { kind: 'over', text: (prefix ? prefix + ' ' : '') + text };
  addLog(text);
  return true;
}

function kill(p) {
  p.alive = false;
  p.diedOn = game.phase === 'night' ? `night ${game.nightNo}` : `day ${game.day}`;
}

function beginDay() {
  game.day += 1;
  game.phase = 'day';
  game.votes = {};
  addLog(`Day ${game.day} begins.`);
}

// Once every living player has voted: the player(s) with the most votes.
// Empty while votes are still missing.
function dayLeaders() {
  if (game.phase !== 'day' || Object.keys(game.votes).length < alive().length) return [];
  const tally = {};
  for (const t of Object.values(game.votes)) tally[t] = (tally[t] || 0) + 1;
  const top = Math.max(...Object.values(tally));
  return Object.keys(tally).filter((id) => tally[id] === top);
}

// Called after every vote. Only a full vote with a single leader ends the day;
// a tie changes nothing — players keep changing votes until it's broken.
function maybeResolveDay() {
  const leaders = dayLeaders();
  if (leaders.length === 0) return;
  if (leaders.length > 1) {
    addLog(`Day ${game.day}: everyone has voted but ${leaders.map(nameOf).join(' and ')} are tied — someone must change their vote.`);
    return;
  }
  const tally = {};
  for (const t of Object.values(game.votes)) tally[t] = (tally[t] || 0) + 1;
  const top = tally[leaders[0]];
  const summary = Object.entries(tally)
    .sort((a, b) => b[1] - a[1])
    .map(([id, n]) => `${nameOf(id)} ${n}`)
    .join(', ');
  addLog(`Day ${game.day} votes — ${summary}.`);

  const p = findPlayer(leaders[0]);
  kill(p);
  const text = `Day ${game.day}: the town voted out ${p.name} (${top} vote${top === 1 ? '' : 's'}).${deathText(p)}`;
  addLog(text);
  game.votes = {};
  if (endIfWon(text)) return;
  game.announcement = { kind: 'dayResult', text: text + ' Night falls…' };
  beginNight();
}

function beginNight() {
  game.phase = 'night';
  game.nightNo += 1;
  game.night = { mafia: {}, doctor: null, cop: null };
  addLog(`Night ${game.nightNo} falls.`);
}

// The mafia's agreed target, or null while they disagree / haven't all picked.
function mafiaTarget() {
  const living = aliveWith('mafia');
  const picks = living.map((m) => game.night.mafia[m.id]);
  if (picks.length === 0 || picks.some((t) => !t)) return null;
  return picks.every((t) => t === picks[0]) ? picks[0] : null;
}

function nightComplete() {
  const n = game.night;
  if (aliveWith('mafia').length && mafiaTarget() === null) return false;
  if (aliveWith('doctor').length && !n.doctor) return false;
  if (aliveWith('cop').length && !n.cop) return false;
  return true;
}

function resolveNight() {
  const n = game.night;
  const targetId = mafiaTarget();
  const night = game.nightNo;
  let text;
  if (targetId && targetId !== n.doctor) {
    const p = findPlayer(targetId);
    kill(p);
    text = `Night ${night}: ${p.name} was killed by the Mafia.${deathText(p)}`;
  } else {
    text = `Night ${night}: nobody died.`;
  }
  // Kept secret until the game ends, then shown as the "night book".
  game.nightBook.push({
    night,
    mafia: targetId ? nameOf(targetId) : null,
    doctor: n.doctor ? nameOf(n.doctor) : null,
    cop: n.cop ? nameOf(n.cop) : null,
  });
  game.night = null;
  addLog(text);
  if (endIfWon(text)) return;
  beginDay();
  game.announcement = { kind: 'nightResult', text: `${text} Day ${game.day} begins — discuss, then vote.` };
}

function resetToLobby() {
  game.phase = 'lobby';
  game.day = 0;
  game.nightNo = 0;
  game.votes = {};
  game.night = null;
  game.investigations = [];
  game.announcement = null;
  game.winner = null;
  game.nightBook = [];
  for (const p of game.players) { p.role = null; p.alive = true; p.diedOn = null; }
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------
const ok = () => ({ status: 200, json: { ok: true } });
const bad = (error, status = 400) => ({ status, json: { error } });

function handleAction(body) {
  const { type } = body;
  const actor = findPlayer(body.playerId);
  const isHost = !!actor && actor.id === game.hostId;

  switch (type) {
    case 'join': {
      const checked = checkName(body.name, { ...NAME_RULES, taken: game.players.map((p) => p.name) });
      if (checked.error) return bad(checked.error);
      const name = checked.name;
      if (game.phase !== 'lobby') return bad('A game is in progress — wait for it to finish.');
      if (game.players.length >= MAX_PLAYERS) return bad(`The room is full (${MAX_PLAYERS} players).`);
      const id = crypto.randomUUID();
      game.players.push({ id, name, connected: false, role: null, alive: true, diedOn: null });
      if (!game.hostId) game.hostId = id;
      addLog(`${name} joined.`);
      broadcast();
      return { status: 200, json: { playerId: id } };
    }

    case 'setMode': {
      if (!isHost) return bad('Only the admin can change settings.', 403);
      if (game.phase !== 'lobby') return bad('Settings can only change in the lobby.');
      if (!MODES[body.mode]) return bad('Unknown game mode.');
      game.mode = body.mode;
      broadcast();
      return ok();
    }

    case 'setReveal': {
      if (!isHost) return bad('Only the admin can change settings.', 403);
      if (game.phase !== 'lobby') return bad('Settings can only change in the lobby.');
      game.revealOnDeath = body.on === true;
      broadcast();
      return ok();
    }

    case 'start': {
      if (!isHost) return bad('Only the admin can start the game.', 403);
      if (game.phase !== 'lobby' && game.phase !== 'over') return bad('A game is already running.');
      const r = startGame();
      if (r.error) return bad(r.error);
      broadcast();
      return ok();
    }

    case 'vote': {
      if (game.phase !== 'day') return bad('You can only vote during the day.');
      if (!actor || !actor.alive) return bad('Only living players can vote.');
      const target = findPlayer(body.targetId);
      if (!target || !target.alive) return bad('Pick a living player.');
      if (target.id === actor.id) return bad('You cannot vote for yourself.');
      game.votes[actor.id] = target.id;
      maybeResolveDay();
      broadcast();
      return ok();
    }

    case 'unvote': {
      if (game.phase !== 'day') return bad('You can only vote during the day.');
      if (actor) delete game.votes[actor.id];
      broadcast();
      return ok();
    }

    case 'nightAction': {
      if (game.phase !== 'night') return bad('It is not night.');
      if (!actor || !actor.alive) return bad('Only living players act at night.');
      const target = findPlayer(body.targetId);
      if (!target || !target.alive) return bad('Pick a living player.');
      const n = game.night;
      if (actor.role === 'mafia') {
        if (target.role === 'mafia') return bad('The Mafia cannot target one of their own.');
        n.mafia[actor.id] = target.id;
      } else if (actor.role === 'doctor') {
        if (target.id === actor.id) return bad('The Doctor cannot protect themselves.');
        n.doctor = target.id;
      } else if (actor.role === 'cop') {
        if (n.cop) return bad('You have already investigated someone tonight.');
        if (target.id === actor.id) return bad('You cannot investigate yourself.');
        n.cop = target.id;
        game.investigations.push({ night: game.nightNo, targetId: target.id, isMafia: target.role === 'mafia' });
      } else {
        return bad('You have no night action.');
      }
      if (nightComplete()) resolveNight();
      broadcast();
      return ok();
    }

    case 'toLobby': {
      if (!isHost) return bad('Only the admin can return to the lobby.', 403);
      if (game.phase !== 'lobby') {
        const aborted = game.phase !== 'over';
        resetToLobby();
        addLog(aborted ? 'The admin stopped the game.' : 'Back to the lobby.');
      }
      broadcast();
      return ok();
    }

    case 'kick': {
      if (!isHost) return bad('Only the admin can remove players.', 403);
      if (game.phase !== 'lobby') return bad('Players can only be removed in the lobby.');
      return removePlayer(body.targetId);
    }

    case 'leave': {
      if (game.phase !== 'lobby' && game.phase !== 'over') {
        return bad('You can’t leave mid-game — ask the admin to stop the game first.');
      }
      return removePlayer(body.playerId);
    }

    default:
      return bad('Unknown action.');
  }
}

function removePlayer(id) {
  const idx = game.players.findIndex((p) => p.id === id);
  if (idx === -1) return ok();
  const [removed] = game.players.splice(idx, 1);
  const res = clients.get(id);
  clients.delete(id);
  if (res) { try { res.write(`data: ${JSON.stringify(stateFor(null))}\n\n`); } catch {} }
  if (game.phase === 'over') resetToLobby();
  addLog(`${removed.name} left.`);
  if (game.hostId === removed.id) game.hostId = game.players[0]?.id ?? null;
  broadcast();
  return ok();
}

// ---------------------------------------------------------------------------
// HTTP server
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
  if (!filePath.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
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
    if (p && !clients.has(playerId)) p.connected = false;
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
      const { status, json } = undo.handle(parsed, handleAction);
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(json));
    });
    return;
  }

  if (req.method === 'GET') { serveStatic(req, res); return; }
  res.writeHead(405).end('Method not allowed');
}

const server = http.createServer(handleRequest);

function lanAddresses() {
  const addrs = [];
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces || []) if (iface.family === 'IPv4' && !iface.internal) addrs.push(iface.address);
  }
  return addrs;
}

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log('\n  🔫  Mafia server running!\n');
    console.log('  On this computer:   http://localhost:' + PORT);
    for (const addr of lanAddresses()) console.log('  On your LAN:         http://' + addr + ':' + PORT);
    console.log('\n  Press Ctrl+C to stop.\n');
  });
}

// Undo by unanimous consent (see ../undo.js): every move is an undo point.
const undo = createUndo({
  ...inPlace(game),
  players: () => game.players,
  clients,
  broadcast,
  log: addLog,
  // Night actions are secret: never say who acted.
  labels: { nightAction: () => 'a night action' },
});

// Admin "terminate": wipe the room back to empty and tell every open page.
function terminate() {
  undo.clear();
  for (const k of Object.keys(game)) delete game[k];
  Object.assign(game, structuredClone(INITIAL_GAME));
  for (const res of clients.values()) {
    try { res.write('event: terminated\ndata: {}\n\n'); res.end(); } catch {}
  }
  clients.clear();
}

// Lightweight status for the main menu (no secrets, no player ids).
// Is the game waiting on this player? Every living player votes by day; at
// night the Mafia (until they agree), Doctor and Cop each pick a target.
function isMyTurn(id) {
  const p = findPlayer(id);
  if (!p || !p.alive) return false;
  if (game.phase === 'day') return !(id in game.votes);
  if (game.phase !== 'night' || !game.night) return false;
  const n = game.night;
  if (p.role === 'mafia') return !n.mafia[id] || mafiaTarget() === null; // still disagreeing
  if (p.role === 'doctor') return n.doctor == null;
  if (p.role === 'cop') return n.cop == null;
  return false;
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

module.exports = { handleRequest, summary, terminate, undo, handleAction, getGame: () => game, stateFor, MODES };
