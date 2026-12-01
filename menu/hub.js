'use strict';
// Shared helper loaded by every game page when it's served from the main
// server. It (1) shows an "End game" button to that game's admin and (2) sends
// everyone back to the menu the moment the admin ends the game.
(function () {
  const gameId = location.pathname.split('/')[1];
  if (!gameId) return; // standalone mode — no menu to go back to
  const storageKey = gameId + '_player_id';
  const myId = () => { try { return localStorage.getItem(storageKey); } catch { return null; } };

  function backToMenu() {
    try { localStorage.removeItem(storageKey); } catch {}
    location.href = '/?ended=' + encodeURIComponent(gameId);
  }

  // Every game opens an EventSource for live state; listen on it for the
  // server's "terminated" event without touching each game's own code.
  const NativeES = window.EventSource;
  if (NativeES) {
    window.EventSource = function (url, opts) {
      const es = new NativeES(url, opts);
      es.addEventListener('terminated', backToMenu);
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

  function place() {
    const link = document.querySelector('.lan-menu-link');
    btn.style.left = (link ? link.getBoundingClientRect().right + 8 : 8) + 'px';
  }

  async function checkAdmin() {
    const id = myId();
    let isAdmin = false;
    if (id) {
      try {
        const res = await fetch('/api/games?' + new URLSearchParams({ [gameId]: id }), { cache: 'no-store' });
        const { games } = await res.json();
        const g = games.find((x) => x.id === gameId);
        isAdmin = !!(g && g.status && g.status.isAdmin);
      } catch {}
    }
    btn.style.display = isAdmin ? 'block' : 'none';
    if (isAdmin) place();
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.body.appendChild(btn);
    checkAdmin();
    setInterval(checkAdmin, 2000);
  });
})();
