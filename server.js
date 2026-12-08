'use strict';

// One server for every game. Start it once, open it in a browser, and pick a
// game from the menu. Each game lives under its own path (/dreidel/, /rps/, …)
// with its own independent room; whoever joins a game first is its admin.

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || '0.0.0.0';
const MENU_DIR = path.join(__dirname, 'menu');

// Order here is the order shown on the menu.
const GAMES = [
  { id: 'dreidel', name: 'Dreidel', emoji: '🕎', players: '2–8', blurb: 'Spin the dreidel, win the pot. Last one with gelt wins.' },
  { id: 'cards', name: 'Card Table', emoji: '🃏', players: '1–10', blurb: 'A shared 52-card deck with private hands and a table pile.' },
  { id: 'spyfall', name: 'Spyfall', emoji: '🕵️', players: '3–8', blurb: 'Everyone shares a location — except the secret spy.' },
  { id: 'bananagrams', name: 'Bananagrams', emoji: '🍌', players: '2–8', blurb: 'Race to build your own crossword. Peel! Dump! Bananas!' },
  { id: 'rps', name: 'Rock Paper Scissors', emoji: '✊', players: '2–12', blurb: 'Simultaneous secret throws, first to the target score.' },
  { id: 'catan', name: 'Settlers', emoji: '🎲', players: '2–4', blurb: 'Roads, settlements, the robber — first to 10 points.' },
  { id: 'teq', name: 'That Escalated Quickly', emoji: '📈', players: '3–10', blurb: 'Co-op: sort everyone by their secret number.' },
  { id: 'carcassonne', name: 'Carcassonne', emoji: '🏰', players: '2–5', blurb: 'Lay tiles, claim roads and cities with your meeples.' },
  { id: 'battleship', name: 'Battleship', emoji: '🚢', players: '2', blurb: 'Hide your fleet, call your shots, sink theirs.' },
  { id: 'wavelength', name: 'Wavelength', emoji: '🎯', players: '2–12', blurb: 'Read the psychic’s mind and turn the dial.' },
  { id: 'liarsdice', name: "Liar's Dice", emoji: '🤥', players: '2–12', blurb: 'Hidden dice, bold bids. Call the liar — or get caught.' },
  { id: 'mafia', name: 'Mafia', emoji: '🔫', players: '7', blurb: 'The app moderates: secret roles, day votes, night kills.' },
  { id: 'realmshapers', name: 'Realmshapers', emoji: '🌋', players: '2–5', blurb: 'Terraform the valley, grow your people, climb the Spirit tracks.' },
];

// Load every game's request handler (each game module no longer listens on
// its own port when required — it just exports handleRequest + summary).
const handlers = new Map();
for (const g of GAMES) {
  handlers.set(g.id, require(path.join(__dirname, g.id, 'server.js')));
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
  res.end(JSON.stringify(obj));
}

// GET /api/games?<gameId>=<playerId>&… → menu info + live status of each room.
// The browser passes the player ids it has saved so we can tell it which games
// it's already sitting in and where it is the admin.
function listGames(url) {
  return GAMES.map((g) => {
    const viewerId = url.searchParams.get(g.id) || null;
    const mod = handlers.get(g.id);
    let status = null;
    try {
      status = mod.summary(viewerId);
      if (mod.undo) {
        status.undo = mod.undo.status(viewerId);
        // An open undo vote waits on everyone who hasn't answered: ping them.
        if (mod.undo.awaitingVote(viewerId)) status.myTurn = true;
      }
    } catch (e) { console.error(e); }
    return { ...g, status };
  });
}

function serveMenu(req, res, pathname) {
  const file = pathname === '/' ? 'index.html' : pathname === '/favicon.ico' ? 'favicon.svg' : pathname.slice(1);
  const filePath = path.join(MENU_DIR, path.normalize(file));
  if (!filePath.startsWith(MENU_DIR + path.sep)) { res.writeHead(403).end('Forbidden'); return; }
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/games' && req.method === 'GET') {
    sendJson(res, 200, { games: listGames(url) });
    return;
  }

  // POST /api/terminate {game, playerId} → the game's admin ends it for everyone.
  if (pathname === '/api/terminate' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch { sendJson(res, 400, { error: 'Invalid JSON.' }); return; }
      const mod = handlers.get(parsed.game);
      if (!mod) { sendJson(res, 404, { error: 'Unknown game.' }); return; }
      if (!parsed.playerId || !mod.summary(String(parsed.playerId)).isAdmin) {
        sendJson(res, 403, { error: 'Only the admin can end this game.' });
        return;
      }
      mod.terminate();
      console.log(`  ⏹  ${parsed.game} was ended by its admin.`);
      sendJson(res, 200, { ok: true });
    });
    return;
  }

  // POST /api/undo {game, playerId, action} → ask for, vote on or withdraw an
  // undo of the last move (action: request | approve | decline | cancel).
  // It goes through only when every other player in the game approves.
  if (pathname === '/api/undo' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; if (body.length > 1e4) req.destroy(); });
    req.on('end', () => {
      let parsed;
      try { parsed = JSON.parse(body || '{}'); } catch { sendJson(res, 400, { error: 'Invalid JSON.' }); return; }
      const mod = handlers.get(parsed.game);
      if (!mod || !mod.undo) { sendJson(res, 404, { error: 'Unknown game.' }); return; }
      const out = mod.undo.act(parsed.playerId ? String(parsed.playerId) : null, String(parsed.action || ''));
      sendJson(res, out.status, out.json);
    });
    return;
  }

  // /<game> or /<game>/… → hand off to that game with the prefix stripped.
  const m = pathname.match(/^\/([a-z]+)(\/.*)?$/);
  if (m && handlers.has(m[1])) {
    if (!m[2]) {
      // Trailing slash matters: game pages use relative URLs (api/action, style.css).
      res.writeHead(301, { Location: `/${m[1]}/${url.search}` }).end();
      return;
    }
    req.url = m[2] + url.search;
    handlers.get(m[1]).handleRequest(req, res);
    return;
  }

  if (req.method === 'GET') { serveMenu(req, res, pathname); return; }
  res.writeHead(405).end('Method not allowed');
});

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
    console.log('\n  🎉  LAN Party Games server running!\n');
    console.log('  On this computer:   http://localhost:' + PORT);
    for (const addr of lanAddresses()) console.log('  On your LAN:         http://' + addr + ':' + PORT);
    console.log('\n  Everyone opens a LAN address and picks a game from the menu.');
    console.log('  Whoever joins a game first becomes its admin.');
    console.log('  Press Ctrl+C to stop.\n');
  });
}

module.exports = { server, GAMES };
