'use strict';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'mafia_player_id';

let playerId = localStorage.getItem(STORAGE_KEY);
let state = null;
let evtSource = null;
let hideRole = localStorage.getItem('mafia_hide_role') === '1';

// ---------------------------------------------------------------------------
// Networking
// ---------------------------------------------------------------------------
async function action(type, extra = {}) {
  const res = await fetch('api/action', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, playerId, ...extra }),
  }).catch(() => null);
  if (!res) { alert('Could not reach the server.'); return { error: 'offline' }; }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (type !== 'join') alert(json.error || 'Something went wrong.');
    return { error: json.error || 'Something went wrong.' };
  }
  return json;
}

function connectEvents() {
  if (!playerId) return;
  if (evtSource) evtSource.close();
  evtSource = new EventSource('api/events?playerId=' + encodeURIComponent(playerId));
  evtSource.onmessage = (e) => {
    state = JSON.parse(e.data);
    setConnection(true);
    render();
  };
  evtSource.onerror = () => setConnection(false);
}

function setConnection(online) {
  const el = $('connection');
  el.textContent = online ? 'Connected' : 'Reconnecting…';
  el.className = 'status ' + (online ? 'online' : 'offline');
}

async function doJoin() {
  const name = $('name-input').value.trim();
  if (!name) { $('join-error').textContent = 'Please enter a name.'; return; }
  $('join-btn').disabled = true;
  const result = await action('join', { name });
  $('join-btn').disabled = false;
  if (result.error) { $('join-error').textContent = result.error; return; }
  $('join-error').textContent = '';
  playerId = result.playerId;
  localStorage.setItem(STORAGE_KEY, playerId);
  connectEvents();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const ROLE_EMOJI = { mafia: '🔫', cop: '🕵️', doctor: '🩺', villager: '🧑‍🌾' };
const player = (id) => state.players.find((p) => p.id === id);
const pname = (id) => (player(id) ? player(id).name : '?');
const roleName = (r) => (state.roles[r] ? state.roles[r].name : r);

function tags(p) {
  const t = [];
  if (p.id === state.hostId) t.push('<span class="tag host">admin</span>');
  if (p.id === playerId) t.push('<span class="tag you">you</span>');
  if (p.role) t.push(`<span class="tag role-${p.role}">${ROLE_EMOJI[p.role]} ${esc(roleName(p.role))}</span>`);
  if (!p.alive) t.push('<span class="tag dead">dead</span>');
  if (!p.connected) t.push('<span class="tag offline">offline</span>');
  return t.join('');
}

function roleSummary(roles) {
  return Object.entries(roles)
    .map(([r, n]) => `${n} ${roleName(r)}${n > 1 && r !== 'mafia' ? 's' : ''}`)
    .join(', ');
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------
function render() {
  const known = state && state.players.some((p) => p.id === playerId);
  if (playerId && state && !known) {
    localStorage.removeItem(STORAGE_KEY);
    playerId = null;
    if (evtSource) evtSource.close();
  }
  const showJoin = !playerId || !known;
  const inGame = state && !showJoin && state.phase !== 'lobby';
  $('join-screen').classList.toggle('hidden', !showJoin);
  $('lobby-screen').classList.toggle('hidden', !(state && !showJoin && state.phase === 'lobby'));
  $('game-screen').classList.toggle('hidden', !inGame);
  document.body.classList.toggle('night', !!(state && state.phase === 'night' && !showJoin));

  if (!state || showJoin) return;
  const isHost = playerId === state.hostId;
  if (state.phase === 'lobby') renderLobby(isHost);
  else renderGame(isHost);
}

function renderLobby(isHost) {
  const mode = state.modes.find((m) => m.id === state.mode);
  $('host-lobby').classList.toggle('hidden', !isHost);
  $('wait-host').classList.toggle('hidden', isHost);
  if (isHost) {
    const sel = $('mode-select');
    if (sel.options.length !== state.modes.length) {
      sel.innerHTML = state.modes.map((m) => `<option value="${m.id}">${esc(m.name)} (${m.players} players)</option>`).join('');
    }
    sel.value = state.mode;
    $('reveal-check').checked = state.revealOnDeath;
    $('start-btn').disabled = state.players.length !== mode.players;
  }
  $('mode-desc').innerHTML = `<strong>${esc(mode.name)}:</strong> ${mode.players} players — ${esc(roleSummary(mode.roles))}. ` +
    `Starts at ${mode.startPhase === 'night' ? 'night' : 'day'}. ${state.players.length}/${mode.players} joined.` +
    (state.revealOnDeath ? ' Roles are revealed on death.' : ' Roles stay hidden on death.');
  $('lobby-players').innerHTML = state.players.map((p) => `<li>
      <span><span class="pname">${esc(p.name)}</span>${tags(p)}</span>
      ${isHost && p.id !== playerId ? `<button class="small secondary" data-kick="${p.id}">Remove</button>` : ''}
    </li>`).join('');
}

function renderGame(isHost) {
  const { phase } = state;
  const banner = $('phase-banner');
  if (phase === 'day') banner.innerHTML = `☀️ Day ${state.day}`;
  else if (phase === 'night') banner.innerHTML = `🌙 Night ${state.nightNo}`;
  else banner.innerHTML = state.winner === 'town' ? '🏆 The Town wins!' : '🔫 The Mafia win!';
  banner.className = 'phase-banner ' + phase;

  const ann = $('announcement');
  ann.classList.toggle('hidden', !state.announcement);
  if (state.announcement) ann.textContent = '📣 ' + state.announcement.text;

  renderRoleCard();
  renderAction();
  renderOver();

  $('game-players').innerHTML = state.players.map((p) =>
    `<li class="${p.alive ? '' : 'is-dead'}"><span><span class="pname">${esc(p.name)}</span>${tags(p)}</span></li>`).join('');

  $('log').innerHTML = state.log.slice().reverse().map((l) => `<li>${esc(l.message)}</li>`).join('');

  $('host-game').classList.toggle('hidden', !isHost);
  $('again-btn').classList.toggle('hidden', phase !== 'over');
  $('lobby-btn').textContent = phase === 'over' ? 'Back to lobby' : 'Stop game & back to lobby';
}

function renderRoleCard() {
  const el = $('role-card');
  const you = state.you;
  if (!you) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const info = state.roles[you.role];
  el.className = `card role-card role-${you.role}${you.alive ? '' : ' dead'}`;

  let extra = '';
  if (you.role === 'mafia') {
    const mates = state.players.filter((p) => p.role === 'mafia' && p.id !== playerId);
    extra += `<p class="mates">Your fellow Mafia: <strong>${mates.map((p) => esc(p.name) + (p.alive ? '' : ' (dead)')).join(', ') || 'none'}</strong></p>`;
  }
  if (state.investigations && state.investigations.length) {
    extra += '<div class="label">Your investigations</div><ul class="investigations">' +
      state.investigations.map((i) => `<li>Night ${i.night}: <strong>${esc(i.name)}</strong> is ` +
        (i.isMafia ? '<span class="bad">MAFIA</span>' : '<span class="good">not Mafia</span>') + '</li>').join('') + '</ul>';
  }

  const body = hideRole
    ? '<div class="big">🂠 Role hidden</div>'
    : `<div class="label">Your role</div>
       <div class="big">${ROLE_EMOJI[you.role]} ${esc(info.name)}</div>
       <div class="team">Team ${info.team === 'mafia' ? 'Mafia' : 'Town'}</div>
       <p class="hint">${esc(info.blurb)}</p>${extra}`;
  el.innerHTML = `${body}
    ${you.alive ? '' : '<p class="dead-note">💀 You have been eliminated. Stay quiet on voice chat.</p>'}
    <button class="small secondary" id="toggle-role">${hideRole ? 'Show my role' : 'Hide my role'}</button>`;
}

// Buttons for choosing a player. `picks` maps targetId -> label(s) shown on it.
function targetButtons(targets, { act, selected, notes = {}, disabled = false }) {
  if (!targets.length) return '<p class="hint">No valid targets.</p>';
  return '<div class="targets">' + targets.map((p) => `
    <button class="target ${selected === p.id ? 'selected' : ''}" data-act="${act}" data-target="${p.id}" ${disabled ? 'disabled' : ''}>
      <span class="tname">${esc(p.name)}</span>
      ${notes[p.id] ? `<span class="tnote">${notes[p.id]}</span>` : ''}
    </button>`).join('') + '</div>';
}

function renderAction() {
  const el = $('action-card');
  const you = state.you;
  const living = state.players.filter((p) => p.alive);
  let html = '';

  if (state.phase === 'day') {
    const v = state.vote;
    const voters = {};
    for (const [voter, target] of Object.entries(v.votes)) (voters[target] = voters[target] || []).push(pname(voter));
    const notes = {};
    for (const p of living) {
      const n = v.tally[p.id] || 0;
      if (n) notes[p.id] = `<b>${n}</b> — ${voters[p.id].map(esc).join(', ')}`;
    }
    const mine = v.votes[playerId] || null;
    html = `<h2>Vote to eliminate</h2>
      <p class="hint">${v.votesIn} / ${v.votesNeeded} living players have voted. Once everyone has voted and one player
      has the most votes, they are eliminated and night falls. You can change your vote until then.</p>`;
    if (v.tied) {
      html += `<p class="tie">⚖️ Everyone has voted, but ${v.tied.map((id) => esc(pname(id))).join(' and ')} are tied.
        Nothing happens until someone changes their vote to break the tie.</p>`;
    }
    if (you && you.alive) {
      html += targetButtons(living.filter((p) => p.id !== playerId), { act: 'vote', selected: mine, notes });
      if (notes[playerId]) html += `<p class="hint">Votes against you: ${notes[playerId]}</p>`;
      if (mine) html += '<div class="field"><button class="small secondary" data-act="unvote">Take back my vote</button></div>';
    } else {
      html += targetButtons(living, { act: 'none', notes, disabled: true });
    }
  } else if (state.phase === 'night') {
    const n = state.night;
    if (!n) {
      html = '<h2>🌙 Night</h2><p class="hint">The living are asleep. Waiting for the night to end…</p>';
    } else if (n.task === 'mafia') {
      const notes = {};
      for (const [m, t] of Object.entries(n.picks)) {
        const who = m === playerId ? 'you' : esc(pname(m));
        notes[t] = notes[t] ? notes[t] + ', ' + who : '← ' + who;
      }
      const targets = living.filter((p) => p.role !== 'mafia');
      html = `<h2>🔫 Choose tonight’s kill</h2>
        <p class="hint">Every living member of the Mafia must pick the <strong>same</strong> player.
        You can see each other’s picks and change yours until the night ends.</p>
        ${targetButtons(targets, { act: 'night', selected: n.picks[playerId], notes })}
        <p class="status-line">${n.locked ? '✅ Target agreed — waiting for the rest of the night…' : 'Not agreed yet.'}</p>`;
    } else if (n.task === 'doctor') {
      html = `<h2>🩺 Choose who to protect</h2>
        <p class="hint">If the Mafia target this player tonight, they survive. You cannot protect yourself.
        You can change your choice until the night ends.</p>
        ${targetButtons(living.filter((p) => p.id !== playerId), { act: 'night', selected: n.pick })}
        ${n.pick ? `<p class="status-line">✅ Protecting ${esc(pname(n.pick))} — waiting for the rest of the night…</p>` : ''}`;
    } else if (n.task === 'cop') {
      const last = state.investigations && state.investigations.find((i) => i.night === state.nightNo);
      html = `<h2>🕵️ Choose who to investigate</h2>
        <p class="hint">You’ll learn right away whether they are Mafia. This choice is final.</p>
        ${targetButtons(living.filter((p) => p.id !== playerId), { act: 'night', selected: n.pick, disabled: !!n.pick })}
        ${last ? `<p class="result ${last.isMafia ? 'bad' : 'good'}">${esc(last.name)} is ${last.isMafia ? 'MAFIA' : 'not Mafia'}.</p>
          <p class="status-line">Waiting for the rest of the night…</p>` : ''}`;
    } else {
      html = `<h2>🌙 Close your eyes</h2>
        <p class="hint">You have no night action. The Mafia, Doctor and Cop are making their moves — the night ends
        automatically once they are done.</p>`;
    }
  }
  el.classList.toggle('hidden', !html);
  el.innerHTML = html;
}

function renderOver() {
  const el = $('over-card');
  if (state.phase !== 'over') { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  const book = (state.nightBook || []).map((b) => `<li><strong>Night ${b.night}:</strong>
      Mafia went for ${b.mafia ? esc(b.mafia) : 'nobody'} · Doctor protected ${b.doctor ? esc(b.doctor) : 'nobody'} ·
      Cop checked ${b.cop ? esc(b.cop) : 'nobody'}</li>`).join('');
  el.innerHTML = `<h2>${state.winner === 'town' ? '🏆 Town victory' : '🔫 Mafia victory'}</h2>
    <p class="hint">Every role is now revealed in the player list below.</p>
    ${book ? `<div class="label">What happened at night</div><ul class="investigations">${book}</ul>` : ''}`;
}

// ---------------------------------------------------------------------------
// Wire up
// ---------------------------------------------------------------------------
$('join-btn').addEventListener('click', doJoin);
$('name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
$('mode-select').addEventListener('change', (e) => action('setMode', { mode: e.target.value }));
$('reveal-check').addEventListener('change', (e) => action('setReveal', { on: e.target.checked }));
$('start-btn').addEventListener('click', () => action('start'));
$('again-btn').addEventListener('click', () => action('start'));
$('leave-btn').addEventListener('click', () => {
  if (confirm('Leave the game?')) action('leave');
});
$('lobby-btn').addEventListener('click', () => {
  if (state.phase === 'over' || confirm('Stop the game for everyone and return to the lobby?')) action('toLobby');
});
$('lobby-players').addEventListener('click', (e) => {
  const b = e.target.closest('[data-kick]');
  if (b && confirm('Remove this player from the lobby?')) action('kick', { targetId: b.dataset.kick });
});
$('role-card').addEventListener('click', (e) => {
  if (!e.target.closest('#toggle-role')) return;
  hideRole = !hideRole;
  try { localStorage.setItem('mafia_hide_role', hideRole ? '1' : '0'); } catch {}
  render();
});
$('action-card').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  const name = b.dataset.target ? pname(b.dataset.target) : '';
  if (act === 'vote') action('vote', { targetId: b.dataset.target });
  else if (act === 'unvote') action('unvote');
  else if (act === 'night') {
    if (state.night.task === 'cop' && !confirm(`Investigate ${name}? You only get one check tonight.`)) return;
    action('nightAction', { targetId: b.dataset.target });
  }
});

if (playerId) connectEvents();
render();
