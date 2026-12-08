'use strict';

// Wildshapers browser client: joins the room, renders the server's state
// (SVG hex board, sidebar, overlays) and sends actions. Every rule is checked
// on the server; the moves offered here come from state.options.

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'wildshapers_player_id';

let playerId = localStorage.getItem(STORAGE_KEY);
let state = null;
let evtSource = null;
let dismissedGameOver = false;
let selected = null; // cell whose move menu is open

const TERRAIN_COLORS = {
  meadow: '#c7d56f',
  forest: '#3d7a3c',
  marsh: '#5e8c7e',
  dunes: '#e3b96d',
  peaks: '#9b948d',
  river: '#3f86c4',
};
const TERRAIN_GLYPHS = { meadow: '🌾', forest: '🌲', marsh: '🪷', dunes: '🏜️', peaks: '⛰️', river: '' };

// ---- networking ---------------------------------------------------------------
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

async function act(type, extra) {
  closeMenu();
  const r = await action(type, extra);
  $('error').textContent = r.error || '';
  return r;
}

function connectEvents() {
  if (!playerId) return;
  if (evtSource) evtSource.close();
  evtSource = new EventSource('api/events?playerId=' + encodeURIComponent(playerId));
  evtSource.onmessage = (e) => {
    state = JSON.parse(e.data);
    setConnection(true);
    onState();
  };
  evtSource.onerror = () => setConnection(false);
}

function setConnection(online) {
  const el = $('connection');
  el.textContent = online ? 'Connected' : 'Reconnecting…';
  el.className = 'status ' + (online ? 'online' : 'offline');
}

// ---- helpers --------------------------------------------------------------------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const me = () => (state && state.players.find((p) => p.id === playerId)) || null;
const isHost = () => !!state && state.hostId === playerId;
const pById = (id) => state.players.find((p) => p.id === id);
const R = () => state.rules;
const myTurn = () => !!state && state.currentPlayerId === playerId;

// ---- state ------------------------------------------------------------------------
function onState() {
  const known = !!me();
  $('join').classList.toggle('hidden', known);
  $('lobby').classList.toggle('hidden', !known || state.phase !== 'lobby');
  if (state.phase !== 'gameover') dismissedGameOver = false;
  $('gameover').classList.toggle('hidden', !known || state.phase !== 'gameover' || dismissedGameOver);
  if (!state.options || !state.options.cells[selected]) closeMenu();

  if (state.phase === 'lobby') renderLobby();
  if (state.phase === 'gameover') renderGameOver();
  renderSidebar();
  renderBoard();
}

// ---- lobby --------------------------------------------------------------------------
function renderLobby() {
  $('lobby-share').textContent = location.origin + location.pathname;
  $('lobby-players').innerHTML = state.players.map((p) => {
    const ppl = p.people ? R().peoples[p.people] : null;
    return `<div class="player"><span class="dot" style="background:${p.color}"></span>` +
      `<span>${esc(p.name)}</span><span class="tag">${ppl ? ppl.emoji + ' ' + ppl.name : 'no people yet'}` +
      `${p.id === state.hostId ? ' · admin' : ''}${p.id === playerId ? ' · you' : ''}</span>` +
      `<span class="conn ${p.connected ? '' : 'off'}">●</span></div>`;
  }).join('');

  $('peoples').innerHTML = Object.entries(R().peoples).map(([k, ppl]) => {
    const owner = state.players.find((p) => p.people === k);
    const mine = owner && owner.id === playerId;
    const cls = mine ? 'mine' : owner ? 'taken' : '';
    return `<div class="people ${cls}" data-people="${k}">` +
      `<div class="head">${ppl.emoji} ${ppl.name}<span class="who">${owner ? esc(owner.name) : ''}</span></div>` +
      `<div><span class="swatch" style="display:inline-block;vertical-align:middle;background:${TERRAIN_COLORS[ppl.home]}"></span> ` +
      `Home: ${R().terrains[ppl.home].name}</div>` +
      `<div><b>Ability:</b> ${esc(ppl.ability)}</div>` +
      `<div><b>Citadel:</b> ${esc(ppl.citadel)}</div></div>`;
  }).join('');
  for (const el of document.querySelectorAll('.people')) {
    el.onclick = async () => {
      const k = el.dataset.people;
      const mine = me() && me().people === k;
      const r = await action('pickPeople', { people: mine ? null : k });
      $('lobby-wait').textContent = r.error || '';
    };
  }

  $('lobby-start').classList.toggle('hidden', !isHost());
  if (!isHost()) {
    const host = pById(state.hostId);
    $('lobby-wait').textContent = `Waiting for ${host ? host.name : 'the admin'} to start…`;
  } else if (state.players.length < 2) {
    $('lobby-wait').textContent = 'Waiting for at least one more player…';
  } else {
    $('lobby-wait').textContent = '';
  }
}

// ---- game over ----------------------------------------------------------------------
function renderGameOver() {
  const rows = state.standings || [];
  $('final-standings').innerHTML = '<table class="standings"><tr><th></th><th>Player</th><th class="num">Largest</th><th class="num">End bonus</th><th class="num">VP</th></tr>' +
    rows.map((r, i) => `<tr><td>${i === 0 ? '🏆' : i + 1}</td>` +
      `<td><span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${r.color}"></span> ` +
      `${esc(r.name)} <small>${R().peoples[r.people].emoji}</small></td>` +
      `<td class="num">${r.network}</td><td class="num">+${r.endBonus}</td><td class="num"><b>${r.vp}</b></td></tr>`).join('') +
    '</table>';
  $('btn-again').classList.toggle('hidden', !isHost());
  $('gameover-wait').textContent = isHost() ? '' : 'The admin can take everyone back to the lobby.';
}

// ---- sidebar ------------------------------------------------------------------------
function renderSidebar() {
  const playing = state.phase === 'setup' || state.phase === 'playing';
  const rules = R();

  // Round + omen
  if (state.phase === 'setup') {
    $('round').innerHTML = `<b>Setup</b> — starting Huts (${state.setupLeft} to place)`;
  } else if (state.round) {
    const o = rules.omens[state.omens[state.round - 1]];
    $('round').innerHTML = `<b>Round ${state.round} of ${rules.rounds}</b><br>${o.name}: ${esc(o.text)}`;
  } else {
    $('round').innerHTML = '';
  }

  // Hint
  const cur = state.currentPlayerId && pById(state.currentPlayerId);
  const hint = $('hint');
  hint.className = '';
  if (state.phase === 'setup') {
    if (myTurn()) {
      hint.className = 'mine';
      hint.textContent = `Your turn: tap a ${rules.terrains[rules.peoples[me().people].home].name} hex to place a starting Hut.`;
    } else hint.textContent = cur ? `${cur.name} is placing a starting Hut…` : '';
  } else if (state.phase === 'playing') {
    if (myTurn()) {
      hint.className = 'mine';
      hint.textContent = 'Your turn: tap a highlighted hex to reshape, build or upgrade — or study Lore, or pass. Trades are free.';
    } else hint.textContent = cur ? `Waiting for ${cur.name}…` : '';
  } else if (state.phase === 'gameover') {
    hint.textContent = 'Game over.';
  } else hint.textContent = '';

  // Players, in turn order
  const order = state.phase === 'playing' ? state.order : state.players.map((p) => p.id);
  $('players').innerHTML = !playing && state.phase !== 'gameover' ? '' : order.map((id) => {
    const p = pById(id);
    if (!p) return '';
    const ppl = rules.peoples[p.people];
    const b = p.built;
    const lore = p.lore.map((l) => rules.lore.find((x) => x.id === l).name).join(', ');
    const passIdx = state.passOrder.indexOf(p.id);
    return `<div class="pcard ${p.id === state.currentPlayerId ? 'current' : ''} ${p.passed ? 'passed' : ''}" style="border-left-color:${p.color}">` +
      `<div class="top">${ppl.emoji} <b>${esc(p.name)}</b> <span class="dim">${ppl.name}</span>` +
      `${p.connected ? '' : ' <span class="conn off" title="disconnected">●</span>'}<span class="vp">${p.vp} VP</span></div>` +
      `<div class="res"><span title="coins">🪙 ${p.coins}</span><span title="workers">👷 ${p.workers}</span><span title="insight">🔮 ${p.insight}</span>` +
      `<span class="dim" title="largest connected settlement">🔗 ${p.network}</span></div>` +
      `<div class="dim">Hut ${b.hut} · Workshop ${b.workshop} · Tower ${b.tower} · Citadel ${b.citadel}</div>` +
      (lore ? `<div class="dim">📜 ${esc(lore)}</div>` : '') +
      (p.passed ? `<div class="dim">Passed (${passIdx + 1}${['st', 'nd', 'rd'][passIdx] || 'th'})</div>` : '') +
      (p.id === playerId ? `<div class="dim" style="margin-top:4px"><b>Ability:</b> ${esc(ppl.ability)}<br><b>Citadel:</b> ${esc(ppl.citadel)}</div>` : '') +
      '</div>';
  }).join('');

  // Actions on my turn
  const opts = state.phase === 'playing' && myTurn() ? state.options : null;
  $('actions').classList.toggle('hidden', !opts);
  if (opts) {
    $('lore').innerHTML = opts.lore.map((l) => {
      const info = rules.lore.find((x) => x.id === l.id);
      return `<button data-lore="${l.id}" ${l.afford ? '' : 'disabled'}><b>${esc(info.name)}</b> · ${info.cost} 🔮<br>${esc(info.text)}</button>`;
    }).join('') || '<div class="dim">You know every Lore.</div>';
    for (const btn of $('lore').querySelectorAll('button')) btn.onclick = () => act('study', { lore: btn.dataset.lore });
    $('trades').innerHTML = opts.trades.map((t) =>
      `<button data-trade="${t.id}" ${t.afford ? '' : 'disabled'}>${esc(rules.trades[t.id].text)}</button>`).join('');
    for (const btn of $('trades').querySelectorAll('button')) btn.onclick = () => act('trade', { trade: btn.dataset.trade });
  }

  // Omens list
  $('omens').innerHTML = (state.omens || []).map((k, i) => {
    const o = rules.omens[k];
    const cls = i + 1 === state.round ? 'now' : i + 1 < state.round ? 'done' : '';
    return `<li class="${cls}">${o.name} — ${esc(o.text)}</li>`;
  }).join('');

  renderRules();

  $('log').innerHTML = (state.log || []).map(esc).join('\n');
  $('log').scrollTop = $('log').scrollHeight;
  $('btn-new').classList.toggle('hidden', !(isHost() && state.phase !== 'lobby'));
}

let rulesDrawn = false;
function renderRules() {
  if (rulesDrawn) return;
  rulesDrawn = true;
  const r = R();
  const b = r.buildings;
  const terr = Object.values(r.terrains).map((t) => `${t.name} ${t.hard}`).join(', ');
  $('rules').innerHTML = `
    <ul>
      <li>${r.rounds} rounds. Each round you collect income, then take turns doing <b>one action</b> until everyone passes. The first to pass gets 2 coins; pass order is next round's turn order.</li>
      <li><b>Reshape</b> an empty hex next to your buildings into your home terrain. It costs workers depending on what's there now (${terr}). You may reach across one river hex for 1 extra coin.</li>
      <li><b>Build a Hut</b> on your home terrain next to your buildings (${b.hut.workers} worker + ${b.hut.coins} coins), or reshape <i>and</i> build in one action.</li>
      <li><b>Upgrade</b>: Hut → Workshop (${b.workshop.workers}w + ${b.workshop.coins}c, 1 coin less next to another player) → Tower (${b.tower.workers}w + ${b.tower.coins}c) or your one Citadel (${b.citadel.workers}w + ${b.citadel.coins}c), which unlocks your people's power.</li>
      <li><b>Income</b>: 2 coins + 1 worker, plus Hut +1 worker each, Workshop +2 coins, Tower +1 insight, Citadel +2 coins.</li>
      <li><b>VP</b> for building: Hut ${b.hut.vp}, Workshop ${b.workshop.vp}, Tower ${b.tower.vp}, Citadel ${b.citadel.vp}, plus the round's Omen and your Lore.</li>
      <li>When someone builds or upgrades next to you, you take 1 coin.</li>
      <li><b>Study Lore</b> with insight for lasting perks. <b>Trades</b> are free and don't use your turn.</li>
      <li><b>Game end</b>: the largest connected settlements score ${r.networkBonus.join(' / ')} VP; leftover coins, workers and insight score 1 VP per 3.</li>
    </ul>`;
}

// ---- board ----------------------------------------------------------------------------
const SIZE = 30;
const W = Math.sqrt(3) * SIZE;
function center(i) {
  const cols = R().cols;
  const r = Math.floor(i / cols);
  const c = i % cols;
  return [W * (c + 0.5 * (r % 2)) + W / 2 + 4, 1.5 * SIZE * r + SIZE + 4];
}
function hexPoints(x, y, s = SIZE) {
  const pts = [];
  for (let k = 0; k < 6; k++) {
    const a = Math.PI / 180 * (60 * k - 30);
    pts.push(`${(x + s * Math.cos(a)).toFixed(1)},${(y + s * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

const SHAPES = {
  hut: 'M-9,4 L-9,-3 L0,-11 L9,-3 L9,4 Z',
  workshop: 'M-13,7 L-13,-4 L-4,-12 L5,-4 L5,-9 L9,-9 L9,-1 L13,2 L13,7 Z',
  tower: 'M-7,10 L-7,-8 L0,-17 L7,-8 L7,10 Z',
  citadel: 'M-14,10 L-14,-8 L-10,-8 L-10,-4 L-6,-4 L-6,-14 L-2,-14 L-2,-10 L2,-10 L2,-14 L6,-14 L6,-4 L10,-4 L10,-8 L14,-8 L14,10 Z',
};

function renderBoard() {
  const svg = $('board');
  if (!state.map) { svg.innerHTML = ''; $('legend').innerHTML = ''; return; }
  const { rows, cols } = R();
  const width = W * (cols + 0.5) + 8;
  const height = 1.5 * SIZE * (rows - 1) + 2 * SIZE + 8;
  svg.setAttribute('viewBox', `0 0 ${width.toFixed(0)} ${height.toFixed(0)}`);
  const opts = (myTurn() && state.options) ? state.options.cells : {};
  let html = '';
  state.map.forEach((t, i) => {
    const [x, y] = center(i);
    const o = opts[i];
    const cls = ['cell'];
    if (o) cls.push('opt');
    if (o && !o.some((m) => m.afford)) cls.push('poor');
    if (selected === i) cls.push('sel');
    html += `<g class="${cls.join(' ')}" data-cell="${i}">` +
      `<polygon class="hex" points="${hexPoints(x, y)}" fill="${TERRAIN_COLORS[t]}"/>`;
    const b = state.buildings[i];
    if (b) {
      const owner = pById(b.owner);
      const stroke = owner && owner.color.toLowerCase() === '#26262b' ? '#ddd' : '#111';
      html += `<path class="bld" transform="translate(${x.toFixed(1)},${(y + 3).toFixed(1)})" d="${SHAPES[b.kind]}" ` +
        `fill="${owner ? owner.color : '#888'}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"><title>${owner ? esc(owner.name) : ''} — ${R().buildings[b.kind].name}</title></path>`;
    } else if (TERRAIN_GLYPHS[t]) {
      html += `<text class="glyph" x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle">${TERRAIN_GLYPHS[t]}</text>`;
    }
    if (o) html += `<polygon class="ring" points="${hexPoints(x, y, SIZE - 4)}"/>`;
    html += '</g>';
  });
  svg.innerHTML = html;

  $('legend').innerHTML = Object.entries(R().terrains).map(([k, t]) => {
    const who = state.players.filter((p) => p.people && R().peoples[p.people].home === k).map((p) => esc(p.name)).join(', ');
    return `<span><i style="background:${TERRAIN_COLORS[k]}"></i>${t.name} (${t.hard})${who ? ' — ' + who : ''}</span>`;
  }).join('') + `<span><i style="background:${TERRAIN_COLORS.river}"></i>River</span>`;
}

$('board').addEventListener('click', (e) => {
  const g = e.target.closest('.cell');
  if (!g || !state || !myTurn() || !state.options) { closeMenu(); return; }
  const cell = Number(g.dataset.cell);
  const list = state.options.cells[cell];
  if (!list) { closeMenu(); return; }
  if (state.phase === 'setup') { act('setupHut', { cell }); return; }
  openMenu(cell, list, e);
});

function openMenu(cell, list, e) {
  selected = cell;
  const t = R().terrains[state.map[cell]];
  const menu = $('menu');
  const b = state.buildings[cell];
  menu.innerHTML = `<div class="title">${b ? 'Your ' + R().buildings[b.kind].name : t.name + ' hex'}</div>` +
    list.map((o, k) => `<button data-k="${k}" ${o.afford ? '' : 'disabled'}>${esc(o.label)}<small>${esc(o.costText)}${o.afford ? '' : ' — can’t afford'}</small></button>`).join('') +
    '<button class="secondary" data-k="-1">Cancel</button>';
  for (const btn of menu.querySelectorAll('button')) {
    btn.onclick = (ev) => {
      ev.stopPropagation();
      const o = list[Number(btn.dataset.k)];
      if (!o) { closeMenu(); return; }
      act(o.type, { cell, to: o.to });
    };
  }
  menu.classList.remove('hidden');
  const wrap = $('board-wrap').getBoundingClientRect();
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  const x = Math.min(Math.max(4, e.clientX - wrap.left + 10), wrap.width - mw - 4);
  const y = Math.min(Math.max(4, e.clientY - wrap.top + 10), wrap.height - mh - 4);
  menu.style.left = x + 'px';
  menu.style.top = y + 'px';
  renderBoard();
}

function closeMenu() {
  if (selected === null && $('menu').classList.contains('hidden')) return;
  selected = null;
  $('menu').classList.add('hidden');
  if (state) renderBoard();
}

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

// ---- buttons ------------------------------------------------------------------------
$('btn-pass').onclick = () => {
  if (confirm('Pass for the rest of this round?')) act('pass');
};
$('lobby-start').onclick = async () => {
  const r = await action('start');
  if (r.error) $('lobby-wait').textContent = r.error;
};
$('btn-new').onclick = () => {
  if (confirm('Abandon this game and take everyone back to the lobby?')) act('newGame');
};
$('btn-again').onclick = () => act('newGame');
$('btn-view-board').onclick = () => { dismissedGameOver = true; $('gameover').classList.add('hidden'); };

async function doJoin() {
  const name = $('name-input').value.trim();
  if (!name) { $('join-error').textContent = 'Please enter a name.'; return; }
  $('join-btn').disabled = true;
  const result = await action('join', { name });
  $('join-btn').disabled = false;
  if (result.error) { $('join-error').textContent = result.error; return; }
  playerId = result.playerId;
  localStorage.setItem(STORAGE_KEY, playerId);
  connectEvents();
}
$('join-btn').onclick = doJoin;
$('name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });

// ---- boot ----------------------------------------------------------------------------
if (playerId) connectEvents(); // the join dialog shows if the server forgot us
else $('join').classList.remove('hidden');
