'use strict';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'liarsdice_player_id';

let playerId = localStorage.getItem(STORAGE_KEY);
let state = null;
let evtSource = null;

// The bid being composed on your turn.
let sel = { qty: 1, face: 2 };
let selKey = null; // resets the picker when a new turn starts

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
  playerId = result.playerId;
  localStorage.setItem(STORAGE_KEY, playerId);
  connectEvents();
}

// ---------------------------------------------------------------------------
// Rules (mirrors the server)
// ---------------------------------------------------------------------------
// `wild`: 1s are still wild this round (Wild Ones on and nobody has bid 1s).
function minQty(prev, face, wild) {
  if (!prev) return 1;
  if (wild && face === 1) return Math.ceil(prev.qty / 2);
  return face > prev.face ? prev.qty : prev.qty + 1;
}
// Whether 1s were wild for the round being shown (the result keeps its own
// snapshot so the reveal highlights match how the call was counted).
const onesWild = () => (state.result ? state.result.onesWild : state.onesWild);
const counts = (d, face) => d === face || (onesWild() && face !== 1 && d === 1);
const lastBid = () => state.bids[state.bids.length - 1] || null;

// ---------------------------------------------------------------------------
// Rendering helpers
// ---------------------------------------------------------------------------
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const PIPS = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
// A die drawn with pips. face=null draws a hidden (face-down) die.
function die(face, cls = '') {
  if (!face) return `<span class="die hidden-die ${cls}">?</span>`;
  const on = PIPS[face];
  let pips = '';
  for (let i = 0; i < 9; i++) pips += `<i class="${on.includes(i) ? 'pip' : ''}"></i>`;
  const wild = face === 1 && state && onesWild() ? ' wild' : '';
  return `<span class="die${wild} ${cls}" title="${face}">${pips}</span>`;
}

const nameOf = (id) => {
  const p = state.players.find((x) => x.id === id);
  return p ? p.name : 'Someone';
};

function playerTags(p) {
  const tags = [];
  if (p.id === state.hostId) tags.push('<span class="tag host">admin</span>');
  if (p.id === playerId) tags.push('<span class="tag you">you</span>');
  if (!p.connected) tags.push('<span class="tag offline">offline</span>');
  return tags.join(' ');
}

function bidHtml(b) {
  return `<span class="bid-qty">${b.qty}</span><span class="bid-x">×</span>${die(b.face, 'mid')}`;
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
  const phase = state && state.phase;
  const playing = !showJoin && (phase === 'bidding' || phase === 'reveal');

  $('join-screen').classList.toggle('hidden', !showJoin);
  $('lobby-screen').classList.toggle('hidden', showJoin || phase !== 'lobby');
  $('play-screen').classList.toggle('hidden', !playing);
  $('over-screen').classList.toggle('hidden', showJoin || phase !== 'gameover');
  $('leave-btn').classList.toggle('hidden', showJoin);

  if (!state || showJoin) return;
  if (phase === 'lobby') renderLobby();
  else if (playing) renderPlay();
  else renderOver();
}

function renderLobby() {
  const isHost = playerId === state.hostId;
  const s = state.settings;
  for (const id of ['dice-input', 'wild-toggle', 'spot-toggle']) $(id).disabled = !isHost;
  if (document.activeElement !== $('dice-input')) $('dice-input').value = s.startDice;
  $('wild-toggle').checked = s.wildOnes;
  $('spot-toggle').checked = s.spotOn;
  $('rules-note').textContent = isHost ? 'You’re the admin — set the rules, then start.' : 'Only the admin can change the rules.';

  $('start-btn').classList.toggle('hidden', !isHost);
  $('start-btn').disabled = state.players.length < 2;
  $('wait-host').classList.toggle('hidden', isHost);
  $('wait-host').textContent = state.players.length < 2
    ? 'Waiting for at least one more player…'
    : 'Waiting for the admin to start…';
  if (isHost && state.players.length < 2) {
    $('wait-host').classList.remove('hidden');
    $('wait-host').textContent = 'Need at least 2 players to start.';
  }
  $('lobby-players').innerHTML = state.players
    .map((p) => `<li><span class="left"><span class="pname">${escapeHtml(p.name)}</span> ${playerTags(p)}</span></li>`)
    .join('');
}

function ruleChips() {
  const s = state.settings;
  return [
    `<span class="chip">${s.startDice} dice each</span>`,
    `<span class="chip ${s.wildOnes ? 'on' : 'off'}">Wild Ones ${s.wildOnes ? 'on' : 'off'}</span>`,
    s.wildOnes && !onesWild() ? '<span class="chip off">1s bid — not wild this round</span>' : '',
    `<span class="chip ${s.spotOn ? 'on' : 'off'}">Spot On ${s.spotOn ? 'on' : 'off'}</span>`,
  ].join('');
}

function renderPlay() {
  const me = state.players.find((p) => p.id === playerId);
  const bidding = state.phase === 'bidding';
  const reveal = state.phase === 'reveal';
  const myTurn = bidding && state.turnId === playerId;
  const last = lastBid();
  const r = state.result;

  $('round-label').textContent = `Round ${state.round} · ${state.totalDice} dice on the table`;
  $('rule-chips').innerHTML = ruleChips();

  // Current bid / whose turn
  $('bid-card').classList.toggle('hidden', reveal);
  $('bid-card').classList.toggle('your-turn', myTurn);
  $('current-bid').innerHTML = last
    ? `${bidHtml(last)}<span class="by">by ${escapeHtml(nameOf(last.playerId))}</span>`
    : '<span class="no-bid">No bids yet</span>';
  if (bidding) {
    $('turn-hint').textContent = myTurn
      ? (last ? 'Your turn — raise the bid or call it.' : 'Your turn — open the bidding.')
      : `Waiting for ${nameOf(state.turnId)}…`;
  }

  // Result after a challenge
  $('result-card').classList.toggle('hidden', !reveal || !r);
  if (reveal && r) {
    const lostMe = r.losers.includes(playerId);
    const headline = r.kind === 'spot'
      ? (r.correct ? '🎯 Spot on!' : '❌ Not spot on')
      : (r.correct ? '🤥 Liar caught!' : '✅ The bid was good');
    $('result-headline').textContent = headline;
    $('result-card').classList.toggle('lost', lostMe);
    $('result-text').innerHTML =
      `${escapeHtml(nameOf(r.callerId))} called <b>${r.kind === 'spot' ? 'Spot On' : 'Liar'}</b> on ` +
      `${escapeHtml(nameOf(r.bidderId))}'s bid of ${bidHtml(r)} — there ${r.actual === 1 ? 'was' : 'were'} ` +
      `<b class="actual">${r.actual}</b>.<br>` +
      (r.losers.length === 1
        ? `<b>${r.losers[0] === playerId ? 'You lose' : escapeHtml(nameOf(r.losers[0])) + ' loses'}</b> a die.`
        : `<b>Everyone else loses a die${lostMe ? ' — including you' : ''}.</b>`);
    const rollers = state.nextRollers || [];
    const canNext = rollers.includes(playerId);
    $('next-btn').classList.toggle('hidden', !canNext);
    const waitFor = rollers.length === 1 ? nameOf(rollers[0]) : 'one of the players who lost a die';
    const opens = state.nextStarterId === playerId ? 'You open' : nameOf(state.nextStarterId) + ' opens';
    $('next-hint').textContent = `${opens} the next round.` + (canNext ? '' : ` Waiting for ${waitFor} to roll…`);
  }

  // Your dice
  if (me.diceCount === 0 && bidding) {
    $('my-dice').innerHTML = '<span class="hint">You’re out of dice — watch the rest play it out.</span>';
  } else {
    $('my-dice').innerHTML = (me.dice || [])
      .map((d) => die(d, reveal && r && counts(d, r.face) ? 'match' : ''))
      .join('') || '<span class="hint">No dice.</span>';
  }

  // Your move
  $('action-card').classList.toggle('hidden', !myTurn);
  if (myTurn) renderPicker(me, last);

  // Table: everyone's cups
  $('table').innerHTML = state.players.map((p) => {
    const out = p.diceCount === 0 && !(reveal && r && r.losers.includes(p.id));
    let dice;
    if (p.dice && (reveal || p.id === playerId)) {
      dice = p.dice.map((d) => die(d, 'small' + (reveal && r && counts(d, r.face) ? ' match' : ''))).join('');
    } else {
      dice = Array.from({ length: p.diceCount }, () => die(null, 'small')).join('');
    }
    const turn = bidding && state.turnId === p.id ? '<span class="tag turn">bidding</span>' : '';
    const lost = reveal && r && r.losers.includes(p.id) ? '<span class="tag lost">−1 die</span>' : '';
    return `<li class="${out ? 'out' : ''} ${bidding && state.turnId === p.id ? 'turn' : ''}">
      <span class="left"><span class="pname">${escapeHtml(p.name)}</span> ${playerTags(p)} ${turn} ${lost}
        ${out ? '<span class="tag offline">out</span>' : ''}</span>
      <span class="cup">${dice}</span>
    </li>`;
  }).join('');

  // Bid history
  $('bid-history').innerHTML = state.bids.length
    ? state.bids.slice().reverse().map((b) =>
      `<li><span class="pname">${escapeHtml(nameOf(b.playerId))}</span> ${bidHtml(b)}</li>`).join('')
    : '<li class="hint">No bids yet this round.</li>';

  $('log').innerHTML = state.log.slice().reverse()
    .map((l) => `<li>${escapeHtml(l.message)}</li>`).join('');
}

function renderPicker(me, last) {
  const wild = state.onesWild;
  const key = state.round + ':' + state.bids.length;
  if (key !== selKey) {
    selKey = key;
    $('action-error').textContent = '';
    if (last) {
      sel = { face: last.face, qty: minQty(last, last.face, wild) };
    } else {
      // Open on the face you hold most of (1s help any face when wild).
      const tally = [0, 0, 0, 0, 0, 0, 0];
      for (const d of me.dice || []) tally[d]++;
      let best = 2;
      for (let f = 2; f <= 6; f++) if (tally[f] >= tally[best]) best = f;
      sel = { face: best, qty: 1 };
    }
  }
  const total = state.totalDice;
  const min = minQty(last, sel.face, wild);
  sel.qty = Math.max(1, Math.min(sel.qty, total));

  $('qty-val').textContent = sel.qty;
  $('qty-down').disabled = sel.qty <= Math.max(1, min);
  $('qty-up').disabled = sel.qty >= total;
  $('face-picker').innerHTML = [1, 2, 3, 4, 5, 6].map((f) => {
    const m = minQty(last, f, wild);
    return `<button class="face-btn ${f === sel.face ? 'sel' : ''}" data-face="${f}" ${m > total ? 'disabled' : ''}
      title="${m > total ? 'Can’t go higher on ' + f + 's' : 'At least ' + m}">${die(f, 'mid')}</button>`;
  }).join('');

  const valid = sel.qty >= min && sel.qty <= total;
  $('bid-btn').disabled = !valid;
  $('bid-btn').innerHTML = `Bid ${sel.qty} × ${sel.face}${sel.qty === 1 ? '' : 's'}`;
  $('liar-btn').disabled = !last;
  $('spot-btn').classList.toggle('hidden', !state.settings.spotOn);
  $('spot-btn').disabled = !last;

  let hint;
  if (min > total) hint = `You can’t bid on ${sel.face}s any higher — pick another face${last ? ' or call it' : ''}.`;
  else if (!valid) hint = `To bid on ${sel.face}s you need at least ${min}.`;
  else if (wild && sel.face === 1) hint = 'Bidding on 1s: only real 1s count, and 1s stop being wild for the rest of the round.';
  else if (wild) hint = `1s are wild — they count as ${sel.face}s too.`;
  else if (state.settings.wildOnes) hint = '1s have been bid, so they’re not wild this round.';
  else hint = '';
  $('bid-hint').textContent = hint;
}

function renderOver() {
  const isHost = playerId === state.hostId;
  const w = state.players.find((p) => p.id === state.winnerId);
  $('winner-text').textContent = w
    ? (w.id === playerId ? '🏆 You win!' : `🏆 ${w.name} wins!`)
    : 'Game over!';
  const r = state.result;
  $('final-result').textContent = r
    ? `Final call: ${nameOf(r.callerId)} called ${r.kind === 'spot' ? 'Spot On' : 'Liar'} on ` +
      `${r.qty} × ${r.face}${r.qty === 1 ? '' : 's'} — there ${r.actual === 1 ? 'was' : 'were'} ${r.actual}.`
    : '';
  $('again-btn').classList.toggle('hidden', !isHost);

  $('final-table').innerHTML = state.players.map((p) => {
    const dice = (p.dice || []).map((d) => die(d, 'small' + (r && counts(d, r.face) ? ' match' : ''))).join('');
    return `<li class="${p.id === state.winnerId ? 'winner' : ''}">
      <span class="left"><span class="pname">${escapeHtml(p.name)}</span> ${playerTags(p)}
        ${p.id === state.winnerId ? '<span class="tag turn">winner</span>' : ''}</span>
      <span class="cup">${dice}</span>
    </li>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Wire up
// ---------------------------------------------------------------------------
$('join-btn').addEventListener('click', doJoin);
$('name-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });

$('dice-input').addEventListener('change', (e) => action('settings', { startDice: Number(e.target.value) }));
$('wild-toggle').addEventListener('change', (e) => action('settings', { wildOnes: e.target.checked }));
$('spot-toggle').addEventListener('change', (e) => action('settings', { spotOn: e.target.checked }));
$('start-btn').addEventListener('click', () => action('start'));

$('qty-down').addEventListener('click', () => { sel.qty -= 1; render(); });
$('qty-up').addEventListener('click', () => { sel.qty += 1; render(); });
$('face-picker').addEventListener('click', (e) => {
  const btn = e.target.closest('.face-btn');
  if (!btn || btn.disabled) return;
  sel.face = Number(btn.dataset.face);
  sel.qty = Math.max(sel.qty, minQty(lastBid(), sel.face, state.onesWild));
  render();
});

async function play(type, extra) {
  $('action-error').textContent = '';
  const r = await action(type, extra);
  if (r.error) $('action-error').textContent = r.error;
}
$('bid-btn').addEventListener('click', () => play('bid', { qty: sel.qty, face: sel.face }));
$('liar-btn').addEventListener('click', () => play('liar'));
$('spot-btn').addEventListener('click', () => play('spotOn'));

$('next-btn').addEventListener('click', () => action('nextRound'));
$('again-btn').addEventListener('click', () => action('toLobby'));
$('leave-btn').addEventListener('click', () => {
  if (!confirm('Leave the game? You’ll lose your seat (and your dice).')) return;
  action('leave').finally(() => {
    localStorage.removeItem(STORAGE_KEY);
    location.reload();
  });
});

// Boot
if (playerId) connectEvents();
render();
