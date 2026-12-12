'use strict';

/* global RS */
const $ = (id) => document.getElementById(id);
const TOPO = RS.buildTopology();
const HEX = TOPO.hexes;
const STORE = 'realmshapers_player_id';

let playerId = localStorage.getItem(STORE);
let state = null;
let evt = null;

// Local UI state.
let sel = null;        // selected hex id
let mode = null;       // null | { kind: 'shovel', source } | { kind: 'bridge', via } | { kind: 'storm' } | { kind: 'wildride' } | { kind: 'bustle' }
let spiritPick = null; // null | { which } — choosing a track for a special action
let passing = false;   // choosing a boon to pass with
const openPanels = new Set(); // data-keep ids of <details> the player opened (kept across re-renders)

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------
async function action(type, extra = {}) {
  const res = await fetch('api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, playerId, ...extra }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) return { error: json.error || 'Something went wrong.' };
  return json;
}
async function act(type, extra, keepUi) {
  const r = await action(type, extra);
  $('play-error').textContent = r.error || '';
  // The action is done, so leave any half-finished mode; the space panel
  // stays open (it just shows what's there now) until the player closes it.
  if (!r.error && !keepUi) { mode = null; spiritPick = null; passing = false; }
  // The server pushes the new state over SSE before it answers this request,
  // so that render may still have shown the old mode (e.g. "pick a bridge
  // spot"); draw again now that the mode is cleared.
  if (state) render();
  return r;
}

function connect() {
  if (!playerId) return;
  if (evt) evt.close();
  evt = new EventSource('api/events?playerId=' + encodeURIComponent(playerId));
  evt.onmessage = (e) => { state = JSON.parse(e.data); setConn(true); render(); };
  evt.onerror = () => setConn(false);
}
function setConn(on) {
  const el = $('connection');
  el.textContent = on ? 'Connected' : 'Reconnecting…';
  el.className = 'status ' + (on ? 'online' : 'offline');
}

async function join() {
  const name = $('name-input').value.trim();
  if (!name) { $('join-error').textContent = 'Please enter a name.'; return; }
  $('join-btn').disabled = true;
  const r = await action('join', { name });
  $('join-btn').disabled = false;
  if (r.error) { $('join-error').textContent = r.error; return; }
  playerId = r.playerId;
  localStorage.setItem(STORE, playerId);
  connect();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const me = () => state && state.players.find((p) => p.id === playerId);
const pById = (id) => state.players.find((p) => p.id === id);
const fac = (p) => RS.FACTIONS[p.faction];
const tName = (t) => RS.TERRAIN[t].name;
const colorOf = (id) => (pById(id) && pById(id).color) || '#888';

function costStr(c) {
  const parts = [];
  if (c.workers) parts.push(`${c.workers}👷`);
  if (c.coins) parts.push(`${c.coins}🪙`);
  if (c.sages) parts.push(`${c.sages}🧙`);
  return parts.join(' ') || 'free';
}
function canPay(p, c) {
  return p.workers >= (c.workers || 0) && p.coins >= (c.coins || 0) && p.sages >= (c.sages || 0);
}
function rewardStr(r) {
  const parts = [];
  if (r.workers) parts.push(`${r.workers}👷`);
  if (r.coins) parts.push(`${r.coins}🪙`);
  if (r.sages) parts.push(`${r.sages}🧙`);
  if (r.mana) parts.push(`${r.mana} power`);
  if (r.shovels) parts.push(`${r.shovels}⛏`);
  return parts.join(' ');
}
const goalWhat = { cottage: 'Cottage built', market: 'Market built', great: 'Citadel / Oracle built', shovel: 'shovel used', town: 'Town founded' };

const inPlay = () => state && state.phase === 'play';
const myTurn = () => inPlay() && state.currentId === playerId && !state.pending.length;
function myDecision() {
  if (!inPlay()) return null;
  const d = state.pending.find((x) => x.kind !== 'leech');
  return d && d.pid === playerId ? d : null;
}
const myLeech = () => inPlay() && state.pending.find((x) => x.kind === 'leech' && x.pid === playerId);

// ---------------------------------------------------------------------------
// Top-level render
// ---------------------------------------------------------------------------
function render() {
  const known = state && state.players.some((p) => p.id === playerId);
  if (playerId && state && !known) {
    localStorage.removeItem(STORE);
    playerId = null;
    if (evt) evt.close();
  }
  const showJoin = !playerId || !known;
  const ph = state ? state.phase : null;
  $('join-screen').classList.toggle('hidden', !showJoin);
  $('lobby-screen').classList.toggle('hidden', showJoin || ph !== 'lobby');
  $('factions-screen').classList.toggle('hidden', showJoin || ph !== 'factions');
  const board = !showJoin && ['placement', 'boons', 'play', 'gameover'].includes(ph);
  $('game-screen').classList.toggle('hidden', !board);
  document.body.classList.toggle('in-game', board);
  if (!state || showJoin) return;
  if (ph === 'lobby') renderLobby();
  if (ph === 'factions') renderFactions();
  if (board) renderGame();
}

function renderLobby() {
  const host = playerId === state.hostId;
  $('host-lobby').classList.toggle('hidden', !host);
  $('wait-host').classList.toggle('hidden', host);
  $('start-btn').disabled = state.players.length < 2;
  $('random-check').checked = !!state.randomFactions;
  $('lobby-players').innerHTML = state.players.map((p) =>
    `<li>${esc(p.name)}${p.id === state.hostId ? ' <span class="tag">admin</span>' : ''}${p.id === playerId ? ' <span class="tag you">you</span>' : ''}</li>`).join('');
}

// The faction's rules text, as shown when picking — reused in the in-game card.
function factionDetails(f) {
  const sp = Object.entries(f.spirits || {}).map(([s, n]) => `${RS.SPIRIT[s].glyph}${n}`).join(' ') || '—';
  return `<p class="fblurb">${esc(f.blurb)}</p>
    <p>${esc(f.ability)}</p>
    <p>${esc(f.citadelText)}</p>
    <p class="sub">Start: ${f.start.workers}👷 ${f.start.coins}🪙${f.start.sages ? ` ${f.start.sages}🧙` : ''} · Power ${f.start.mana.join('/')} · ${f.cottages} Cottage${f.cottages === 1 ? '' : 's'} · Spirits ${sp} · Sailing ${f.sailingMax ? `${f.sailing} (max ${f.sailingMax})` : 'none'}</p>
    <p class="sub">Costs: ${RS.BUILDING_IDS.map((b) => `${RS.BUILDINGS[b].glyph} ${costStr(f.costs[b])}${b === 'market' ? ` (${costStr(f.costs.marketNear)} next to a rival)` : ''}`).join(' · ')}</p>`;
}

function factionCard(f, taken, canPick) {
  const t = RS.TERRAIN[f.home];
  return `<div class="faction ${taken ? 'taken' : ''}" style="--fc:${f.color}">
    <div class="fhead"><span class="fdot"></span><b>${f.name}</b> <span class="sub">${t.glyph} ${t.name}</span></div>
    ${factionDetails(f)}
    ${incomeHtml(null, f)}
    ${taken ? `<p class="taken-by">Taken by ${esc(taken)}</p>` : canPick ? `<button data-faction="${f.id}" class="primary">Choose ${f.name}</button>` : ''}
  </div>`;
}

function renderFactions() {
  const chooser = pById(state.setupOrder[0]);
  const mine = chooser && chooser.id === playerId;
  $('factions-title').textContent = mine ? 'Choose your people' : `${chooser ? chooser.name : '…'} is choosing a people…`;
  $('faction-grid').innerHTML = RS.FACTION_IDS.map((id) => {
    const f = RS.FACTIONS[id];
    const owner = state.players.find((p) => p.faction === id);
    const rival = !owner && state.players.find((p) => p.faction && RS.FACTIONS[p.faction].home === f.home);
    const taken = owner ? owner.name : rival ? `${rival.name} (${RS.FACTIONS[rival.faction].name} hold ${RS.TERRAIN[f.home].name})` : null;
    return factionCard(f, taken, mine);
  }).join('');
}

function renderGame() {
  renderBanner();
  renderBoard();
  renderHexPanel();
  renderSpirits();
  renderMe();
  renderSupply();
  renderPlayers();
  renderLog();
}

// ---------------------------------------------------------------------------
// Banner: what's going on / what you need to do
// ---------------------------------------------------------------------------
function renderBanner() {
  const ph = state.phase;
  const p = me();
  let h = '';
  if (ph === 'placement') {
    const who = pById(state.setupOrder[0]);
    h = who.id === playerId
      ? `<b>Place a starting Cottage</b> on any empty <b>${tName(fac(p).home)}</b> space (highlighted).`
      : `Waiting for ${esc(who.name)} to place a starting Cottage…`;
  } else if (ph === 'boons') {
    const who = pById(state.setupOrder[0]);
    h = who.id === playerId
      ? `<b>Choose your starting boon:</b><div class="tiles">${state.boons.map((b) => boonTile(b, true, 'startBoon')).join('')}</div>`
      : `Waiting for ${esc(who.name)} to choose a starting boon…`;
  } else if (ph === 'gameover') {
    h = finalHtml();
  } else if (ph === 'play') {
    const goal = RS.GOAL[state.goals[state.round - 1]];
    h += `<div class="round">Round <b>${state.round}</b>/6 · goal: <b>${goal.vp} pts per ${goalWhat[goal.build]}</b></div>`;
    const leech = myLeech();
    const dec = myDecision();
    if (leech) {
      h += `<div class="prompt"><b>${esc(leech.from)}</b> built next to you. Take <b>${leech.amount} power</b> for <b>${leech.cost} point${leech.cost === 1 ? '' : 's'}</b>?
        <button data-leech="1" class="primary">Take power</button> <button data-leech="0" class="ghost">Decline</button></div>`;
    }
    if (dec && dec.kind === 'blessing') {
      h += `<div class="prompt"><b>Choose a Blessing:</b><div class="tiles">${RS.BLESSINGS.map((b) => blessingTile(b, true)).join('')}</div></div>`;
    } else if (dec && dec.kind === 'charter') {
      h += `<div class="prompt"><b>You founded a Town! Choose a charter:</b><div class="tiles">${RS.CHARTERS.map((c) => charterTile(c, true)).join('')}</div></div>`;
    } else if (dec && dec.kind === 'shovels') {
      const from = { spirit: 'from your Spirit progress', citadel: 'from your Citadel', leftover: 'left over' }[dec.source] || '';
      h += `<div class="prompt">You have <b>${dec.count} free shovel${dec.count === 1 ? '' : 's'}</b> ${from}: tap a highlighted space to transform it${dec.build ? ' (you may build a Cottage on one of them)' : ' (no building)'}. <button data-skip-shovels class="ghost">Don't use</button></div>`;
    } else if (dec && dec.kind === 'spirit') {
      h += `<div class="prompt"><b>${esc(dec.why)}:</b> advance ${dec.steps} on a Spirit track — ${RS.SPIRITS.map((s) => `<button class="primary" data-pick-spirit="${s.id}">${s.glyph} ${s.name}</button>`).join(' ')}</div>`;
    } else if (dec && dec.kind === 'ordain') {
      const max = Math.min(dec.max, p.workers, RS.MAX_SAGES - p.sagesSpent - p.sages);
      h += `<div class="prompt"><b>Ordination:</b> trade Workers for Sages (1 for 1) — ${Array.from({ length: max + 1 }, (_, n) => `<button class="${n ? 'primary' : 'ghost'}" data-ordain="${n}">${n}</button>`).join(' ')}</div>`;
    } else if (!leech) {
      const waits = state.waiting.filter((id) => id !== playerId).map((id) => pById(id).name);
      if (state.pending.length) {
        const d = state.pending.find((x) => x.kind !== 'leech');
        const what = d ? { blessing: 'choose a Blessing', charter: 'choose a Town charter', shovels: 'place free shovels', spirit: 'choose a Spirit track', ordain: 'ordain Sages' }[d.kind] : 'answer a power offer';
        h += `<div class="wait">Waiting for ${esc(waits.join(', '))} to ${what}…</div>`;
      } else if (myTurn()) {
        const rift = state.extra && state.extra.pid === playerId;
        h += `<div class="yourturn">🔔 <b>Your turn</b> — ${rift ? `<b>double turn</b>: ${state.extra.left + 1} action${state.extra.left ? 's' : ''} left` : 'take one action'} (conversions are free).</div>`;
      } else {
        const cur = pById(state.currentId);
        h += `<div class="wait">${cur ? esc(cur.name) + '’s turn' : ''}${p && p.passed ? ' · you have passed' : ''}</div>`;
      }
    }
  }
  $('banner').innerHTML = h;
}

function finalHtml() {
  const f = state.final;
  const rows = state.players.slice().sort((a, b) => f.rows[b.id].total - f.rows[a.id].total);
  const win = f.winners.map((id) => pById(id).name).join(' & ');
  let h = `<h2>🏁 ${esc(win)} win${f.winners.length > 1 ? '' : 's'}!</h2><div class="table-wrap"><table class="final"><tr><th>Player</th><th>Before</th>${RS.SPIRITS.map((s) => `<th>${s.glyph}</th>`).join('')}<th>Area</th><th>Leftovers</th><th>Total</th></tr>`;
  for (const p of rows) {
    const r = f.rows[p.id];
    h += `<tr><td><span class="dot" style="background:${p.color}"></span>${esc(p.name)} <span class="sub">${fac(p).name}</span></td><td>${r.before}</td>${RS.SPIRIT_IDS.map((s) => `<td>${r.spirits[s] || ''}</td>`).join('')}<td>${r.area} <span class="sub">(${r.areaSize})</span></td><td>${r.resources}</td><td><b>${r.total}</b></td></tr>`;
  }
  h += '</table></div>';
  if (playerId === state.hostId) h += '<button id="again-btn" class="primary">Back to lobby</button>';
  return h;
}

// ---------------------------------------------------------------------------
// Board
// ---------------------------------------------------------------------------
function hexPoints(x, y, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    pts.push(`${(x + r * Math.cos(a)).toFixed(1)},${(y + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

function buildingSvg(type, x, y, color) {
  const st = `fill="${color}" stroke="#1d1a16" stroke-width="1.6" stroke-linejoin="round"`;
  const halo = 'stroke="#fff" stroke-width="5" stroke-linejoin="round" fill="none" opacity=".85"';
  let shape = '';
  if (type === 'cottage') shape = `<polygon points="${x - 8},${y + 8} ${x + 8},${y + 8} ${x + 8},${y - 1} ${x},${y - 9} ${x - 8},${y - 1}" `;
  if (type === 'market') shape = `<polygon points="${x - 12},${y + 9} ${x + 12},${y + 9} ${x + 12},${y - 2} ${x + 4},${y - 2} ${x + 4},${y - 5} ${x - 4},${y - 12} ${x - 12},${y - 5}" `;
  if (type === 'shrine') shape = `<circle cx="${x}" cy="${y}" r="10" `;
  if (type === 'citadel') shape = `<polygon points="${x - 13},${y + 10} ${x + 13},${y + 10} ${x + 13},${y - 10} ${x + 7},${y - 10} ${x + 7},${y - 5} ${x + 2},${y - 5} ${x + 2},${y - 10} ${x - 2},${y - 10} ${x - 2},${y - 5} ${x - 7},${y - 5} ${x - 7},${y - 10} ${x - 13},${y - 10}" `;
  if (type === 'oracle') shape = `<path d="M ${x - 11} ${y + 10} L ${x - 11} ${y - 1} A 11 11 0 0 1 ${x + 11} ${y - 1} L ${x + 11} ${y + 10} Z" `;
  return shape + halo + ' />' + shape + st + ' />';
}

function clickableHexes() {
  const out = new Set();
  const p = me();
  if (!p) return out;
  if (state.phase === 'placement' && state.setupOrder[0] === playerId) {
    for (const h of TOPO.land) if (state.terrain[h] === fac(p).home && !state.buildings[h]) out.add(h);
    return out;
  }
  if (!inPlay() || !state.you) return out;
  const dec = myDecision();
  const empty = (h) => !state.buildings[h];
  if (dec && dec.kind === 'shovels') {
    for (const h of state.you.reach) if (empty(h) && RS.shovelsNeeded(p.faction, state.terrain[h], fac(p).home) > 0) out.add(h);
    return out;
  }
  if (!myTurn()) return out;
  if (mode && mode.kind === 'bridge') return out;
  if (mode && mode.kind === 'storm') { for (const h of state.you.direct) if (empty(h) && state.terrain[h] !== 'desert') out.add(h); return out; }
  if (mode && mode.kind === 'wildride') { for (const h of TOPO.land) if (empty(h) && state.terrain[h] === 'forest') out.add(h); return out; }
  if (mode && mode.kind === 'bustle') { for (const [h, b] of Object.entries(state.buildings)) if (b.owner === playerId && b.type === 'cottage') out.add(+h); return out; }
  if (mode && mode.source === 'stomp') { for (const h of state.you.reach) if (empty(h) && state.terrain[h] !== fac(p).home) out.add(h); return out; }
  for (const h of state.you.reach) if (empty(h)) out.add(h);
  for (const h of state.you.skip) if (empty(h)) out.add(h);
  if (!mode) for (const [h, b] of Object.entries(state.buildings)) if (b.owner === playerId && b.type !== 'citadel' && b.type !== 'oracle') out.add(+h);
  return out;
}

function renderBoard() {
  const svg = $('board');
  svg.setAttribute('viewBox', `0 0 ${TOPO.width} ${TOPO.height}`);
  const click = clickableHexes();
  const R = TOPO.radius;
  let s = '';
  for (const h of HEX) {
    const fill = h.river ? RS.RIVER_COLOR : RS.TERRAIN[state.terrain[h.id]].color;
    s += `<polygon points="${hexPoints(h.x, h.y, R)}" fill="${fill}" class="hex ${h.river ? 'river' : 'land'}" />`;
  }
  // Bridges.
  for (const b of TOPO.bridges) {
    const owner = state.bridges[b.id];
    if (!owner) continue;
    const A = HEX[b.a], B = HEX[b.b];
    s += `<line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}" stroke="#2b1d10" stroke-width="10" stroke-linecap="round" />`;
    s += `<line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}" stroke="${colorOf(owner)}" stroke-width="6" stroke-linecap="round" />`;
  }
  for (const h of HEX) {
    if (h.river) {
      if (state.riverTowns && state.riverTowns[h.id]) s += `<text x="${h.x}" y="${h.y + 6}" class="townmark" style="font-size:20px">★</text>`;
      continue;
    }
    const b = state.buildings[h.id];
    if (!b) {
      s += `<text x="${h.x}" y="${h.y + 5}" class="glyph">${RS.TERRAIN[state.terrain[h.id]].glyph}</text>`;
      s += `<text x="${h.x}" y="${h.y + 21}" class="coord">${h.label}</text>`;
    } else {
      s += buildingSvg(b.type, h.x, h.y + 2, colorOf(b.owner));
      if (state.town[h.id]) s += `<text x="${h.x + 15}" y="${h.y - 12}" class="townmark">★</text>`;
    }
  }
  // Clickable overlays.
  for (const h of click) {
    const H = HEX[h];
    s += `<polygon points="${hexPoints(H.x, H.y, R - 2.5)}" class="hl${sel === h ? ' sel' : ''}" data-hex="${h}" />`;
  }
  if (sel != null && !click.has(sel)) {
    const H = HEX[sel];
    s += `<polygon points="${hexPoints(H.x, H.y, R - 2.5)}" class="hl sel" data-hex="${sel}" />`;
  }
  if (myTurn() && mode && mode.kind === 'bridge') {
    for (const id of state.you.bridgeSpots) {
      const b = TOPO.bridges.find((x) => x.id === id);
      const A = HEX[b.a], B = HEX[b.b];
      s += `<line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}" class="bridge-opt" data-bridge="${id}" />`;
    }
  }
  svg.innerHTML = s;

  $('terrain-legend').innerHTML = RS.TERRAINS.map((t, i) =>
    `<span><i style="background:${t.color}"></i>${t.glyph} ${t.name}</span>${i < 6 ? '<span class="arrow">↔</span>' : ''}`).join('') +
    ' <span class="sub">(the cycle wraps: Desert ↔ Plains) · ★ = Town</span>';
}

// ---------------------------------------------------------------------------
// Hex panel: options for the selected space
// ---------------------------------------------------------------------------
function freeShovels() {
  if (!mode || mode.kind !== 'shovel') return 0;
  return { shovel1: 1, shovel2: 2, boon: 1, stomp: 2 }[mode.source] || 0;
}

function hexOptions(h) {
  const p = me();
  const opts = [];
  const home = fac(p).home;
  const cur = state.terrain[h];
  const b = state.buildings[h];
  const dec = myDecision();

  if (state.phase === 'placement') {
    opts.push({ label: `Place starting Cottage`, send: ['placeInitial', { hex: h }] });
    return opts;
  }
  if (dec && dec.kind === 'shovels') {
    for (const t of RS.TERRAIN_IDS) {
      const k = RS.shovelsNeeded(p.faction, cur, t);
      if (k === 0 || k > dec.count) continue;
      if (t === home && dec.build) {
        opts.push({ label: `Transform to ${tName(t)} & build Cottage`, cost: `${k} free ⛏ · ${costStr(fac(p).costs.cottage)}`, primary: true, disabled: !canPay(p, fac(p).costs.cottage) || p.built.cottage >= RS.BUILDINGS.cottage.max, send: ['transform', { hex: h, target: t, source: 'pending', build: true }] });
      }
      opts.push({ label: `Transform to ${RS.TERRAIN[t].glyph} ${tName(t)}`, cost: `${k} free ⛏`, primary: t === home, send: ['transform', { hex: h, target: t, source: 'pending' }] });
    }
    return opts;
  }
  if (!myTurn()) return opts;

  if (b) {
    if (b.owner !== playerId) return opts;
    if (mode && mode.kind === 'bustle') {
      opts.push({ label: 'Bustle: upgrade to Market for free', cost: 'free', primary: true, send: ['special', { which: 'citadel', hex: h }] });
      return opts;
    }
    for (const [to, from] of Object.entries(RS.UPGRADES)) {
      if (from !== b.type) continue;
      const cost = to === 'market' && state.you.marketNear[h] ? fac(p).costs.marketNear : fac(p).costs[to];
      const left = RS.BUILDINGS[to].max - p.built[to];
      opts.push({
        label: `Upgrade to ${RS.BUILDINGS[to].name}`, cost: costStr(cost), primary: true,
        disabled: !canPay(p, cost) || left <= 0, note: left <= 0 ? 'none left' : '',
        send: ['upgrade', { hex: h, to }],
      });
    }
    return opts;
  }

  if (mode && mode.kind === 'storm') {
    opts.push({ label: 'Dust storm → Desert + build Cottage', cost: costStr(fac(p).costs.cottage), primary: true, disabled: !canPay(p, fac(p).costs.cottage), send: ['special', { which: 'citadel', hex: h, build: true }] });
    opts.push({ label: 'Dust storm → Desert only', cost: 'free', send: ['special', { which: 'citadel', hex: h, build: false }] });
    return opts;
  }
  if (mode && mode.kind === 'wildride') {
    opts.push({ label: 'Wild ride: build a free Cottage', cost: 'free', primary: true, disabled: p.built.cottage >= RS.BUILDINGS.cottage.max, send: ['special', { which: 'citadel', hex: h }] });
    return opts;
  }

  const free = freeShovels();
  const src = mode && mode.kind === 'shovel' ? mode.source : null;
  const sendFor = (extra) => {
    if (src === 'shovel1' || src === 'shovel2') return ['manaAction', { id: src, ...extra }];
    if (src === 'boon') return ['special', { which: 'boonShovel', ...extra }];
    if (src === 'stomp') return ['special', { which: 'citadel', ...extra }];
    return ['transform', extra];
  };
  // Tunnelling / sky riding to a space beyond normal reach costs extra.
  const skip = state.you.skip.includes(h) && !state.you.reach.includes(h);
  const skipExtra = skip ? RS.skipCost(p.faction, p.built.citadel > 0) : {};
  const priestly = p.faction === 'mirewardens';
  const add = (a, b) => ({ workers: (a.workers || 0) + (b.workers || 0), coins: (a.coins || 0) + (b.coins || 0), sages: (a.sages || 0) + (b.sages || 0) });
  const shovelCost = (k) => {
    const bought = Math.max(0, k - free);
    const used = Math.min(free, k);
    const c = priestly ? { sages: bought } : { workers: bought * p.digRate };
    return { cost: add(c, skipExtra), txt: `${k}⛏${used ? ` (${used} free)` : ''}${skip ? ` · ${p.faction === 'deepdelvers' ? 'tunnel' : 'sky ride'} +${RS.SKIP_VP} pts` : ''}` };
  };
  const cottageLeft = p.built.cottage < RS.BUILDINGS.cottage.max;

  if (cur === home) {
    if (!free) {
      const c = add(fac(p).costs.cottage, skipExtra);
      opts.push({ label: 'Build a Cottage', cost: costStr(c) + (skip ? ` · +${RS.SKIP_VP} pts` : ''), primary: true, disabled: !canPay(p, c) || !cottageLeft, send: ['transform', { hex: h, target: home, build: true }] });
    }
  } else {
    const k = RS.shovelsNeeded(p.faction, cur, home);
    const sc = shovelCost(k);
    const withBuild = add(sc.cost, fac(p).costs.cottage);
    opts.push({ label: `Transform to ${tName(home)} & build Cottage`, cost: `${sc.txt} · ${costStr(withBuild)}`, primary: true, disabled: !canPay(p, withBuild) || !cottageLeft, send: sendFor({ hex: h, target: home, build: true }) });
    opts.push({ label: `Transform to ${tName(home)} only`, cost: `${sc.txt} · ${costStr(sc.cost)}`, disabled: !canPay(p, sc.cost), send: sendFor({ hex: h, target: home, build: false }) });
  }
  if (src === 'stomp') return opts.filter((o) => o.send[1].target === home);
  for (const t of RS.TERRAIN_IDS) {
    if (t === cur || t === home) continue;
    const k = RS.shovelsNeeded(p.faction, cur, t);
    const sc = shovelCost(k);
    opts.push({ label: `Transform to ${RS.TERRAIN[t].glyph} ${tName(t)}`, cost: `${sc.txt} · ${costStr(sc.cost)}`, other: true, disabled: !canPay(p, sc.cost), send: sendFor({ hex: h, target: t, build: false }) });
  }
  return opts;
}

function renderHexPanel() {
  const panel = $('hex-panel');
  if (sel == null || !state.terrain[sel]) { panel.classList.add('hidden'); return; }
  const opts = hexOptions(sel);
  const H = HEX[sel];
  const b = state.buildings[sel];
  let head = `<b>${H.label}</b> · ${RS.TERRAIN[state.terrain[sel]].glyph} ${tName(state.terrain[sel])}`;
  if (b) head += ` · ${RS.BUILDINGS[b.type].name} of ${esc(pById(b.owner).name)}${state.town[sel] ? ' (Town)' : ''}`;
  if (mode) head += ` · <span class="sub">${modeText()}</span>`;
  const btn = (o, i) => `<button data-opt="${i}" class="${o.primary ? 'primary' : 'ghost'}" ${o.disabled ? 'disabled' : ''}>${o.label}${o.cost ? ` <span class="cost">${o.cost}</span>` : ''}${o.note ? ` <span class="cost">${o.note}</span>` : ''}</button>`;
  const main = opts.map((o, i) => (o.other ? '' : btn(o, i))).join('');
  const other = opts.map((o, i) => (o.other ? btn(o, i) : '')).join('');
  panel.innerHTML = `<div class="hp-head">${head} <button class="x" data-close>✕</button></div>
    <div class="opts">${main || (opts.length ? '' : '<span class="sub">Nothing you can do here right now.</span>')}</div>
    ${other ? `<details data-keep="hex-other" ${openPanels.has('hex-other') ? 'open' : ''}><summary>Transform to another terrain (to block or prepare)</summary><div class="opts">${other}</div></details>` : ''}`;
  panel.classList.remove('hidden');
  panel._opts = opts;
}

function modeText() {
  if (!mode) return '';
  if (mode.kind === 'shovel') return { shovel1: 'Power action: 1 free shovel', shovel2: 'Power action: 2 free shovels', boon: 'Boon: 1 free shovel', stomp: 'Stomp: 2 free shovels to Wasteland' }[mode.source];
  if (mode.kind === 'bridge') return mode.via === 'workers' ? 'Bridge for 2 Workers: pick a highlighted bridge spot' : 'Power action: pick a highlighted bridge spot';
  if (mode.kind === 'storm') return 'Dust storm: pick a space next to your structures';
  if (mode.kind === 'wildride') return 'Wild ride: pick any empty Forest';
  if (mode.kind === 'bustle') return 'Bustle: pick one of your Cottages';
  return '';
}

// ---------------------------------------------------------------------------
// Spirit tracks
// ---------------------------------------------------------------------------
function renderSpirits() {
  const p = me();
  const canSend = myTurn() && p && p.sages > 0;
  let h = '';
  for (const s of RS.SPIRITS) {
    h += `<div class="track" style="--sc:${s.color}"><div class="thead">${s.glyph} ${s.name}</div>`;
    for (let v = 10; v >= 0; v--) {
      const here = state.players.filter((x) => x.spirit && x.spirit[s.id] === v);
      const mark = RS.SPIRIT_MANA[v] ? `<span class="tm">+${RS.SPIRIT_MANA[v]}${v === 10 ? '🔑' : ''}</span>` : '';
      h += `<div class="tcell${v === 10 ? ' top' : ''}"><span class="tv">${v}</span>${mark}<span class="tdots">${here.map((x) => `<i class="dot" title="${esc(x.name)}" style="background:${x.color}"></i>`).join('')}</span></div>`;
    }
    h += '<div class="spots">';
    state.spiritSpots[s.id].forEach((owner, i) => {
      const steps = RS.SAGE_SPOTS[i];
      if (owner) h += `<span class="spot full" style="background:${colorOf(owner)}" title="${esc(pById(owner).name)}">${steps}</span>`;
      else h += `<button class="spot" ${canSend ? '' : 'disabled'} data-sage="${s.id}" data-spot="${i}" title="Send a Sage here: +${steps}">+${steps}</button>`;
    });
    h += `<button class="spot ret" ${canSend ? '' : 'disabled'} data-sage="${s.id}" data-spot="return" title="+1 step, the Sage comes back">+1↩</button>`;
    h += '</div>';
    if (spiritPick) h += `<button class="primary pickspirit" data-pickspirit="${s.id}">Choose ${s.name}</button>`;
    h += '</div>';
  }
  $('spirits').innerHTML = h;
}

// ---------------------------------------------------------------------------
// My panel: resources, actions, conversions
// ---------------------------------------------------------------------------
function manaHtml(m) {
  return `<span class="pools"><span class="pool">I <b>${m[0]}</b></span><span class="pool">II <b>${m[1]}</b></span><span class="pool p3">III <b>${m[2]}</b></span></span>`;
}

// Next round's income (boons pay out when taken, so they aren't part of it).
function incomeText(p) {
  const inc = p.income;
  if (!inc) return 'No more income (last round)';
  return `Next income: ${inc.workers}👷 ${inc.coins}🪙 ${inc.sages}🧙 ${inc.mana} power`;
}

// How round income is worked out: what each copy of a structure adds (the
// ones you have built are highlighted), plus Blessings, adding up to the
// "Next income" line.
const RES_GLYPH = { workers: '👷', coins: '🪙', sages: '🧙' };
function resStr(r, sign = '') {
  const parts = Object.entries(r).filter(([, v]) => v)
    .map(([k, v]) => (k === 'mana' ? `${sign}<span class="mn">${v}</span>` : `${sign}${v}${RES_GLYPH[k]}`));
  return parts.join(' ') || `${sign}0`;
}
// p is the player in game; null on the faction picker, where the highlighted
// boxes are the starting Cottages instead.
function incomeHtml(p, f) {
  const total = { workers: 0, coins: 0, sages: 0, mana: 0 };
  const add = (r) => { for (const [k, v] of Object.entries(r)) total[k] += v; };
  const rows = RS.BUILDING_IDS.map((type) => {
    const table = f.income[type] || {};
    const len = Math.max(0, ...Object.values(table).map((l) => l.length));
    const built = p ? p.built[type] || 0 : type === 'cottage' ? f.cottages : 0;
    const at = (i) => Object.fromEntries(Object.entries(table).map(([k, l]) => [k, l[Math.min(i, l.length - 1)]]));
    const base = at(0);
    const now = at(built);
    add(now);
    const steps = [];
    if (Object.values(base).some((v) => v)) steps.push(`<span class="ic base">base ${resStr(base)}</span>`);
    for (let i = 1; i < len; i++) {
      const prev = at(i - 1), cur = at(i);
      const step = Object.fromEntries(Object.keys(cur).map((k) => [k, cur[k] - prev[k]]));
      steps.push(`<span class="ic ${i <= built ? 'have' : ''}" title="${ordinal(i)} ${RS.BUILDINGS[type].name}">${resStr(step, '+')}</span>`);
    }
    const B = RS.BUILDINGS[type];
    if (!p) return `<div class="incrow"><span class="incname">${B.glyph} ${B.name}</span><span class="incsteps">${steps.join('')}</span></div>`;
    return `<div class="incrow"><span class="incname">${B.glyph} ${B.name} <span class="sub">${built}/${B.max}</span></span>
      <span class="incsteps">${steps.join('')}</span><span class="incnow">= ${resStr(now)}</span></div>`;
  }).join('');
  if (!p) {
    return `<p class="mt"><b>Income</b> <span class="sub">— each box is what one more of that structure adds per round; highlighted: your starting Cottages.</span></p>
      ${rows}<p class="sub">Starting income: <b>${resStr(total)}</b> per round.</p>`;
  }
  const blessed = p.blessings.filter((b) => RS.BLESSING[b].income);
  blessed.forEach((b) => add(RS.BLESSING[b].income));
  const bl = blessed.length ? `<div class="incrow"><span class="incname">✨ Blessings</span><span class="incsteps"></span><span class="incnow">= ${resStr(blessed.reduce((r, b) => { for (const [k, v] of Object.entries(RS.BLESSING[b].income)) r[k] = (r[k] || 0) + v; return r; }, {}))}</span></div>` : '';
  return `<p class="mt"><b>Income</b> <span class="sub">— collected at the start of rounds 2–6. Each box is what one more of that structure adds; the ones you have built are highlighted.</span></p>
    ${rows}${bl}
    <p class="sub">Total: <b>${resStr(total)}</b> per round (power is added to your pools). Boons pay when you take them, not as income.</p>`;
}
const ordinal = (n) => n + ({ 1: 'st', 2: 'nd', 3: 'rd' }[n] || 'th');

function renderMe() {
  const p = me();
  const card = $('me-card');
  // Shown from the moment you have a people, also while others place or pick
  // boons and after the game; only the action buttons depend on your turn.
  if (!p || !p.faction) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const f = fac(p);
  const turn = myTurn();
  let h = `<h2><span class="dot big" style="background:${p.color}"></span> ${f.name} <span class="vp">${p.vp} pts</span></h2>
    <div class="res"><span>👷 <b>${p.workers}</b></span><span>🪙 <b>${p.coins}</b></span><span>🧙 <b>${p.sages}</b><span class="sub">/${RS.MAX_SAGES - p.sagesSpent}</span></span> ${manaHtml(p.mana)}</div>
    <div class="sub">${incomeText(p)} · Sailing ${p.sailingNow} · Shovel = ${p.digRate}👷 · Bridges ${p.bridgesLeft} · Keys ${p.keys}</div>
    <div class="stock">${RS.BUILDING_IDS.map((b) => `<span title="${RS.BUILDINGS[b].name}s left">${RS.BUILDINGS[b].glyph} ${RS.BUILDINGS[b].max - p.built[b]}</span>`).join('')}</div>`;

  if (turn) {
    if (mode) {
      h += `<div class="modebar">${modeText()} <button class="ghost" data-cancel>Cancel</button></div>`;
    } else if (spiritPick) {
      h += `<div class="modebar">Pick a Spirit track (buttons under the tracks) <button class="ghost" data-cancel>Cancel</button></div>`;
    } else if (passing) {
      const last = state.round >= RS.ROUNDS;
      h += `<div class="modebar">${last ? 'Pass for the rest of the game?' : 'Pick a boon for next round:'} <button class="ghost" data-cancel>Cancel</button></div>`;
      h += last ? '<button class="primary" data-pass-final>Pass</button>' : `<div class="tiles">${state.boons.map((b) => boonTile(b, true, 'pass')).join('')}</div>`;
    } else {
      h += '<p class="hint">Tap a highlighted space to build, transform or upgrade — or:</p><div class="acts">';
      const sailMax = f.sailingMax;
      if (sailMax) h += `<button data-act="sailing" ${p.sailing >= sailMax || !canPay(p, RS.COSTS.sailing) ? 'disabled' : ''}>⛵ Sailing ${p.sailing}→${p.sailing + 1} <span class="cost">${costStr(RS.COSTS.sailing)} · +${f.sailingVp[p.sailing + 1] ?? 0} pts</span></button>`;
      if (f.diggingMax) h += `<button data-act="digging" ${p.digging >= f.diggingMax || !canPay(p, f.diggingCost) ? 'disabled' : ''}>⛏ Digging (shovel ${p.digRate}→${RS.DIG_RATES[p.digging + 1] || '–'}👷) <span class="cost">${costStr(f.diggingCost)} · +6 pts</span></button>`;
      if (p.faction === 'bridgewrights') h += `<button data-wright-bridge ${p.bridgesLeft <= 0 || p.workers < 2 ? 'disabled' : ''}>🌉 Bridge <span class="cost">2👷</span></button>`;
      const boon = p.boon && RS.BOON[p.boon];
      if (boon && boon.action === 'shovel') h += `<button data-mode="boon" ${p.used.boon ? 'disabled' : ''}>📜 Boon: 1 free shovel</button>`;
      if (boon && boon.action === 'spirit') h += `<button data-spirit-special="boonSpirit" ${p.used.boon ? 'disabled' : ''}>📜 Boon: +1 Spirit</button>`;
      if (p.blessings.some((b) => RS.BLESSING[b].action === 'spirit')) h += `<button data-spirit-special="blessSpirit" ${p.used.blessing ? 'disabled' : ''}>✨ Blessing: +1 Spirit</button>`;
      if (p.built.citadel && f.citadelAction) {
        const used = p.used.citadel ? 'disabled' : '';
        const name = { kindle: 'Communion (+2 Spirit)', stomp: 'Stomp (2 free shovels)', bustle: 'Bustle (free Market)', wildride: 'Wild ride (free Cottage)', rift: 'Rift (double turn)', duststorm: 'Dust storm' }[f.citadelAction];
        h += `<button data-citadel="${f.citadelAction}" ${used}>🏰 ${name}</button>`;
      }
      h += '<button data-act="pass" class="pass">✋ Pass…</button></div>';
      h += `<div class="conv"><span class="sub">Free conversions:</span>
        <button class="mini" data-conv="mana2sage" ${p.mana[2] < 5 ? 'disabled' : ''}>5 power→🧙</button>
        <button class="mini" data-conv="mana2worker" ${p.mana[2] < 3 ? 'disabled' : ''}>3 power→👷</button>
        <button class="mini" data-conv="mana2coin" ${p.mana[2] < 1 ? 'disabled' : ''}>1 power→🪙</button>
        <button class="mini" data-conv="sage2worker" ${p.sages < 1 ? 'disabled' : ''}>🧙→👷</button>
        <button class="mini" data-conv="worker2coin" ${p.workers < 1 ? 'disabled' : ''}>👷→🪙</button>
        <button class="mini" data-conv="burn" ${p.mana[1] < 2 ? 'disabled' : ''} title="Remove 1 token from pool II and move 1 from II to III">🔥 Burn 1</button>
        ${p.faction === 'mirebrewers' ? `<button class="mini" data-conv="vp2coin" ${p.vp < 1 ? 'disabled' : ''}>1 pt→🪙</button>
        <button class="mini" data-conv="coins2vp" ${p.coins < 2 ? 'disabled' : ''}>2🪙→1 pt</button>` : ''}</div>`;
    }
  }
  const bl = p.blessings.map((b) => `<span class="chip">✨ ${RS.BLESSING[b].text}</span>`).join('');
  const boonNow = p.boon ? `<span class="chip">📜 ${RS.BOON[p.boon].text}</span>` : '';
  const home = RS.TERRAIN[f.home];
  h += `<details class="mt" data-keep="faction" ${openPanels.has('faction') ? 'open' : ''}><summary>📖 Your people: ${f.name} <span class="sub">${home.glyph} ${home.name}</span></summary>
    <div class="faction mine" style="--fc:${f.color}">${factionDetails(f)}${incomeHtml(p, f)}</div></details>`;
  if (boonNow || bl) h += `<details class="mt" data-keep="boon" ${openPanels.has('boon') ? 'open' : ''}><summary>Your boon &amp; blessings</summary>${boonNow}${bl}</details>`;
  card.innerHTML = h;
}

// ---------------------------------------------------------------------------
// Shared supply: goals, mana actions, boons, blessings, charters
// ---------------------------------------------------------------------------
function boonTile(b, clickable, kind) {
  const t = RS.BOON[b.id];
  const coins = b.coins ? `<span class="coins">+${b.coins}🪙</span>` : '';
  return clickable
    ? `<button class="tile boon" data-boon="${b.id}" data-kind="${kind}">📜 ${t.text}${coins}</button>`
    : `<div class="tile boon">📜 ${t.text}${coins}</div>`;
}
function blessingTile(b, choose) {
  const left = state.blessings[b.id] || 0;
  const p = me();
  const own = p && p.blessings && p.blessings.includes(b.id);
  const txt = `${RS.SPIRIT[b.spirit].glyph} ${b.text} <span class="sub">×${left}</span>`;
  if (choose) return `<button class="tile" data-blessing="${b.id}" ${!left || own ? 'disabled' : ''}>${txt}</button>`;
  return `<div class="tile ${left ? '' : 'gone'}">${txt}</div>`;
}
function charterTile(c, choose) {
  const left = state.charters[c.id] || 0;
  const txt = `🏘️ ${c.text} <span class="sub">×${left}</span>`;
  if (choose) return `<button class="tile" data-charter="${c.id}" ${!left ? 'disabled' : ''}>${txt}</button>`;
  return `<div class="tile ${left ? '' : 'gone'}">${txt}</div>`;
}

function renderSupply() {
  $('goals').innerHTML = state.goals.map((id, i) => {
    const g = RS.GOAL[id];
    const cls = i + 1 === state.round ? 'now' : i + 1 < state.round ? 'done' : '';
    const end = i === 5 ? '<span class="sub">no end bonus</span>' : `<span class="sub">end: every ${g.per} ${RS.SPIRIT[g.spirit].glyph} → ${rewardStr(g.reward)}</span>`;
    return `<li class="${cls}"><b>${g.vp} pts</b> per ${goalWhat[g.build]} · ${end}</li>`;
  }).join('');

  const p = me();
  const turn = myTurn() && !mode && !passing && !spiritPick;
  $('mana-actions').innerHTML = RS.MANA_ACTIONS.map((a) => {
    const taken = state.manaTaken[a.id];
    const dis = !turn || taken || !p || p.mana[2] < a.cost;
    return `<button class="mact ${taken ? 'taken' : ''}" data-mana="${a.id}" ${dis ? 'disabled' : ''}><span class="mcost">${a.cost}</span> ${a.text}${taken ? ' <span class="sub">(taken)</span>' : ''}</button>`;
  }).join('');
  $('boons').innerHTML = state.boons.map((b) => boonTile(b, false)).join('') || '<span class="sub">none</span>';
  $('blessings').innerHTML = RS.BLESSINGS.map((b) => blessingTile(b, false)).join('');
  $('charters').innerHTML = RS.CHARTERS.map((c) => charterTile(c, false)).join('');
}

// ---------------------------------------------------------------------------
// Players & log
// ---------------------------------------------------------------------------
function renderPlayers() {
  const order = (state.order && state.order.length ? state.order : state.players.map((p) => p.id));
  $('players').innerHTML = order.map((id) => {
    const p = pById(id);
    if (!p.faction) return '';
    const f = fac(p);
    const cur = state.currentId === id || state.waiting.includes(id);
    const tags = [
      p.id === state.hostId ? '<span class="tag">admin</span>' : '',
      p.id === playerId ? '<span class="tag you">you</span>' : '',
      p.passed ? '<span class="tag passed">passed</span>' : '',
      !p.connected ? '<span class="tag off">offline</span>' : '',
    ].join('');
    const built = RS.BUILDING_IDS.map((b) => (p.built[b] ? `${RS.BUILDINGS[b].glyph}${p.built[b]}` : '')).filter(Boolean).join(' ');
    return `<div class="pl ${cur ? 'cur' : ''}" style="--fc:${p.color}">
      <div class="pl-head"><span class="dot big" style="background:${p.color}"></span><b>${esc(p.name)}</b> <span class="sub">${f.name}</span> ${tags}<span class="vp">${p.vp}</span></div>
      <div class="pl-body">👷${p.workers} 🪙${p.coins} 🧙${p.sages} ${manaHtml(p.mana)} · ⛵${p.sailingNow} ⛏${p.digRate}👷 · 🌉${p.bridgesLeft} · 🏘️${p.towns}</div>
      <div class="pl-body">${built}${p.boon ? ` · 📜 ${RS.BOON[p.boon].text}` : ''}</div>
      ${p.blessings.length ? `<div class="pl-body sub">✨ ${p.blessings.map((b) => RS.BLESSING[b].text).join(' · ')}</div>` : ''}
    </div>`;
  }).join('');
}

function renderLog() {
  $('log').innerHTML = state.log.slice().reverse().map((l) => `<li>${esc(l.message)}</li>`).join('');
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------
// Remember which collapsible panels are open: the card is redrawn on every update.
document.addEventListener('toggle', (e) => {
  const k = e.target.dataset && e.target.dataset.keep;
  if (!k) return;
  if (e.target.open) openPanels.add(k); else openPanels.delete(k);
}, true);

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-hex],[data-bridge],[data-opt],[data-close],[data-faction],[data-leech],[data-skip-shovels],[data-blessing],[data-charter],[data-boon],[data-sage],[data-act],[data-mode],[data-spirit-special],[data-pickspirit],[data-citadel],[data-cancel],[data-conv],[data-mana],[data-pass-final],[data-pick-spirit],[data-ordain],[data-wright-bridge],#again-btn');
  if (!t || t.disabled) return;
  const d = t.dataset;

  if (d.hex !== undefined) {
    const h = Number(d.hex);
    if (state.phase === 'placement') { await act('placeInitial', { hex: h }); return; }
    sel = sel === h ? null : h;
    render();
    return;
  }
  if (d.bridge) {
    if (mode && mode.via === 'workers') await act('wrightBridge', { spot: d.bridge });
    else await act('manaAction', { id: 'bridge', spot: d.bridge });
    return;
  }
  if (d.opt !== undefined) {
    const o = $('hex-panel')._opts[Number(d.opt)];
    if (o && o.send) await act(o.send[0], o.send[1]);
    return;
  }
  if (d.close !== undefined) { sel = null; render(); return; }
  if (d.faction) { await action('chooseFaction', { faction: d.faction }); return; }
  if (d.leech !== undefined) { await act('leech', { accept: d.leech === '1' }, true); return; }
  if (d.skipShovels !== undefined) { await act('skipShovels', {}); return; }
  if (d.pickSpirit) { await act('pickSpirit', { spirit: d.pickSpirit }, true); return; }
  if (d.ordain !== undefined) { await act('ordain', { n: Number(d.ordain) }, true); return; }
  if (d.wrightBridge !== undefined) { mode = { kind: 'bridge', via: 'workers' }; sel = null; render(); return; }
  if (d.blessing) { await act('pickBlessing', { id: d.blessing }, true); return; }
  if (d.charter) { await act('pickCharter', { id: d.charter }, true); return; }
  if (d.boon) {
    if (d.kind === 'startBoon') await act('startBoon', { boon: d.boon });
    else if (d.kind === 'pass') await act('pass', { boon: d.boon });
    return;
  }
  if (d.passFinal !== undefined) { await act('pass', {}); return; }
  if (d.sage) {
    await act('sendSage', { spirit: d.sage, spot: d.spot === 'return' ? 'return' : Number(d.spot) });
    return;
  }
  if (d.act === 'sailing' || d.act === 'digging') { await act(d.act, {}); return; }
  if (d.act === 'pass') { passing = true; sel = null; mode = null; render(); return; }
  if (d.mode) { mode = { kind: 'shovel', source: d.mode }; sel = null; render(); return; }
  if (d.spiritSpecial) { spiritPick = { which: d.spiritSpecial }; sel = null; render(); return; }
  if (d.pickspirit) { await act('special', { which: spiritPick.which, spirit: d.pickspirit }); return; }
  if (d.citadel) {
    const c = d.citadel;
    if (c === 'rift') await act('special', { which: 'citadel' });
    else if (c === 'kindle') { spiritPick = { which: 'citadel' }; render(); }
    else if (c === 'stomp') { mode = { kind: 'shovel', source: 'stomp' }; sel = null; render(); }
    else if (c === 'bustle') { mode = { kind: 'bustle' }; sel = null; render(); }
    else if (c === 'wildride') { mode = { kind: 'wildride' }; sel = null; render(); }
    else if (c === 'duststorm') { mode = { kind: 'storm' }; sel = null; render(); }
    return;
  }
  if (d.cancel !== undefined) { mode = null; spiritPick = null; passing = false; sel = null; $('play-error').textContent = ''; render(); return; }
  if (d.conv) { await act('convert', { kind: d.conv }, true); return; }
  if (d.mana) {
    const id = d.mana;
    if (id === 'bridge') { mode = { kind: 'bridge', via: 'mana' }; sel = null; render(); }
    else if (id === 'shovel1' || id === 'shovel2') { mode = { kind: 'shovel', source: id }; sel = null; render(); }
    else await act('manaAction', { id });
    return;
  }
  if (t.id === 'again-btn') { await action('newGame'); }
});

$('join-btn').addEventListener('click', join);
$('name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
$('start-btn').addEventListener('click', () => action('start').then((r) => { if (r.error) alert(r.error); }));
$('random-check').addEventListener('change', (e) => action('setRandom', { on: e.target.checked }));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { mode = null; spiritPick = null; passing = false; sel = null; if (state) render(); }
});

$('rules-text').innerHTML = `
<p><b>Goal:</b> most points after 6 rounds. Everyone starts with 20.</p>
<p><b>Terrain.</b> Each people lives on one home terrain and can only build there. Two peoples share each terrain, but only one of them can be in a game. Terrains form a 7-step cycle
(${RS.TERRAINS.map((t) => t.name).join(' → ')} → back to ${RS.TERRAINS[0].name}); changing a space costs one
<b>shovel</b> per step (at most 3). Shovels cost Workers (3, improvable to 2 and 1 with Digging).</p>
<p><b>Reach.</b> You may only transform or build next to your own structures — or across the river with
<b>Sailing</b> (crossing up to that many river spaces) or a <b>Bridge</b>.</p>
<p><b>Structures.</b> Cottage (1👷 2🪙) → Market (2👷 6🪙, only 3🪙 if an opponent is next door) → Shrine (2👷 5🪙, gives a Blessing)
or Citadel (unlocks your people's special ability); a Shrine can become the Oracle (another Blessing). Cottages give Workers, Markets Coins and power,
Shrines and the Oracle give Sages.</p>
<p><b>Power</b> flows through three pools: gaining moves tokens I→II, then II→III; you can only spend from III (back to I).
<b>Burning</b> destroys a token in II to move another to III. When someone builds next to you, you may take power equal to your
adjacent structures' value (Cottage 1, Market/Shrine 2, Citadel/Oracle 3), paying that minus one in points.</p>
<p><b>Spirit tracks.</b> Sages advance you 3 or 2 (and stay) or 1 (and return). Passing 3/5/7/10 gives power. Space 10 needs a Town key,
and only one player can reach it. End of game: 8/4/2 points for the leaders of each track.</p>
<p><b>Towns.</b> 4 connected structures worth at least 7 total found a Town (3 if one is the Oracle): take a charter (points + reward) and a key.</p>
<p><b>Each round</b> you take one action per turn until you pass; the first to pass starts next round. Passing returns your boon and takes a new one.
Round goals give points during the round and Spirit rewards at its end.
End of game: largest connected network scores 18/12/6, and every 3 Coins of leftovers (resources convert to Coins) is a point.</p>`;

connect();
render();
