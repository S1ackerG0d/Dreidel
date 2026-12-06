'use strict';
// Shared helper loaded by every game page (and by the menu, with data-menu).
// On a game page it (1) shows an "End game" button to that game's admin and
// (2) sends everyone back to the menu the moment the admin ends the game.
// Everywhere it (3) pings you when it's your turn in any game you've joined:
// a chime, a buzz on phones, a 🔔 in the tab title, a system notification if
// you allowed them, and — on a game page — a banner linking to other games
// that are waiting on you. The 🔔 button next to "← All games" mutes it.
(function () {
  const script = document.currentScript;
  const onMenu = !!(script && script.hasAttribute('data-menu'));
  const gameId = onMenu ? null : location.pathname.split('/')[1];
  if (!onMenu && !gameId) return; // standalone mode — no menu to go back to
  const storageKey = gameId + '_player_id';
  const myId = () => { try { return localStorage.getItem(storageKey); } catch { return null; } };

  // ---------------------------------------------------------------------------
  // Turn pings
  // ---------------------------------------------------------------------------
  const SOUND_KEY = 'lan_turn_sound';
  const PINGED_KEY = 'lan_turn_pinged'; // per tab, so hopping between pages doesn't re-ping
  const soundOn = () => { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } };

  let audio = null;
  function audioCtx() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!audio) audio = new AC();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    return audio;
  }
  // Browsers only allow sound after the page has been interacted with.
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
    window.addEventListener(ev, () => audioCtx(), { capture: true, passive: true });
  }

  function chime() {
    const ctx = audio;
    if (!ctx || ctx.state !== 'running') return;
    const t0 = ctx.currentTime;
    [[880, 0], [1320, 0.14]].forEach(([freq, at]) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.45);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + 0.5);
    });
  }

  function notify(g) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!document.hidden) return;
    try {
      const n = new Notification(`${g.emoji} Your turn!`, { body: g.name, tag: 'lan-turn-' + g.id });
      n.onclick = () => { window.focus(); if (g.id !== gameId) location.href = '/' + g.id + '/'; n.close(); };
    } catch {}
  }

  function readPinged() {
    try { return new Set(JSON.parse(sessionStorage.getItem(PINGED_KEY) || '[]')); } catch { return new Set(); }
  }
  function writePinged(set) {
    try { sessionStorage.setItem(PINGED_KEY, JSON.stringify([...set])); } catch {}
  }

  const baseTitle = document.title;
  let titleNow = baseTitle;
  function setTitle(t) {
    if (t === titleNow) return;
    titleNow = t;
    document.title = t;
  }

  let banner = null;
  function showBanner(others) {
    if (onMenu) return; // the menu shows a "Your turn!" pill on the card instead
    if (!banner) {
      banner = document.createElement('div');
      banner.style.cssText = 'position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:1000;' +
        'display:flex;flex-direction:column;gap:6px;align-items:center;pointer-events:none;';
      document.body.appendChild(banner);
    }
    banner.innerHTML = '';
    for (const g of others) {
      const a = document.createElement('a');
      a.href = '/' + g.id + '/';
      a.textContent = `🔔 Your turn in ${g.emoji} ${g.name} →`;
      a.style.cssText = 'pointer-events:auto;padding:8px 16px;border-radius:999px;background:#f5c542;color:#1a1a1a;' +
        'font:600 14px/1.2 system-ui,sans-serif;text-decoration:none;box-shadow:0 4px 14px rgba(0,0,0,.35);';
      banner.appendChild(a);
    }
  }

  // Called with the /api/games list every time it's refreshed.
  function turnUpdate(games) {
    const up = games.filter((g) => g.status && g.status.myTurn);
    const pinged = readPinged();
    for (const g of games) if (!(g.status && g.status.myTurn)) pinged.delete(g.id);
    const fresh = up.filter((g) => !pinged.has(g.id));
    for (const g of fresh) pinged.add(g.id);
    writePinged(pinged);

    if (fresh.length && soundOn()) {
      chime();
      if (navigator.vibrate) { try { navigator.vibrate([120, 80, 120]); } catch {} }
      fresh.forEach(notify);
    }

    const here = !onMenu && up.some((g) => g.id === gameId);
    if (here) setTitle('🔔 Your turn! · ' + baseTitle);
    else if (up.length) setTitle(`🔔 Your turn in ${up.map((g) => g.name).join(', ')} · ${baseTitle}`);
    else setTitle(baseTitle);

    showBanner(up.filter((g) => g.id !== gameId));
  }

  // Every player id this browser holds, keyed by game.
  function savedIds() {
    const q = new URLSearchParams();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const m = /^([a-z]+)_player_id$/.exec(localStorage.key(i) || '');
        if (m) q.set(m[1], localStorage.getItem(m[0]));
      }
    } catch {}
    return q;
  }

  // 🔔 / 🔕 toggle, next to "← All games" (or in the menu's header).
  const bell = document.createElement('button');
  bell.type = 'button';
  function paintBell() {
    bell.textContent = (soundOn() ? '🔔' : '🔕') + (onMenu ? (soundOn() ? ' Turn pings on' : ' Turn pings muted') : '');
    bell.title = soundOn() ? 'Turn pings are on — click to mute' : 'Turn pings are muted — click to turn on';
    bell.setAttribute('aria-label', bell.title);
  }
  bell.addEventListener('click', () => {
    const on = !soundOn();
    try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch {}
    paintBell();
    if (on) {
      audioCtx();
      setTimeout(chime, 50); // a sample so you know what to listen for
      if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().catch(() => {});
      }
    }
  });
  paintBell();

  window.LanHub = { turnUpdate, bell };
  if (onMenu) return; // the menu polls /api/games itself and calls turnUpdate

  // ---------------------------------------------------------------------------
  // Game page: End game button + live status polling
  // ---------------------------------------------------------------------------
  function backToMenu() {
    try { localStorage.removeItem(storageKey); } catch {}
    location.href = '/?ended=' + encodeURIComponent(gameId);
  }

  // Every game opens an EventSource for live state; listen on it for the
  // server's "terminated" event without touching each game's own code, and
  // re-check turns as soon as the game's state changes.
  const NativeES = window.EventSource;
  if (NativeES) {
    window.EventSource = function (url, opts) {
      const es = new NativeES(url, opts);
      es.addEventListener('terminated', backToMenu);
      es.addEventListener('message', () => schedulePoll());
      return es;
    };
    window.EventSource.prototype = NativeES.prototype;
  }

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = '⏹ End game';
  btn.title = 'End this game for everyone and send them back to the menu';
  btn.style.cssText = 'position:fixed;top:8px;z-index:1000;display:none;padding:6px 12px;border:0;border-radius:999px;' +
    'background:#c0392b;color:#fff;font:600 13px/1.2 system-ui,sans-serif;cursor:pointer;';
  btn.addEventListener('click', async () => {
    if (!confirm('End this game for everyone? All players lose their seats and go back to the menu.')) return;
    btn.disabled = true;
    try {
      const res = await fetch('/api/terminate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ game: gameId, playerId: myId() }),
      });
      if (res.ok) { backToMenu(); return; }
      const j = await res.json().catch(() => ({}));
      alert(j.error || 'Could not end the game.');
    } catch { alert('Could not reach the server.'); }
    btn.disabled = false;
  });

  bell.style.cssText = 'position:fixed;top:8px;z-index:1000;padding:4px 8px;border:0;border-radius:999px;' +
    'background:rgba(0,0,0,.55);color:#fff;font:15px/1.2 system-ui,sans-serif;cursor:pointer;';

  function place() {
    const link = document.querySelector('.lan-menu-link');
    const left = link ? link.getBoundingClientRect().right + 8 : 8;
    bell.style.left = left + 'px';
    btn.style.left = (bell.getBoundingClientRect().right + 8) + 'px';
  }

  async function poll() {
    try {
      const res = await fetch('/api/games?' + savedIds(), { cache: 'no-store' });
      const { games } = await res.json();
      const g = games.find((x) => x.id === gameId);
      const isAdmin = !!(myId() && g && g.status && g.status.isAdmin);
      btn.style.display = isAdmin ? 'block' : 'none';
      place();
      turnUpdate(games);
    } catch {}
  }

  let pollTimer = null;
  function schedulePoll() {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, 150);
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.body.appendChild(bell);
    document.body.appendChild(btn);
    place();
    poll();
    setInterval(poll, 2000);
  });
})();
