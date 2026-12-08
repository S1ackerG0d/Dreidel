'use strict';

// Visual smoke test (not run in CI): starts the LAN server, seats three
// browsers, plays through setup and a few turns by clicking the real UI, and
// screenshots each stage. Fails on any page error.
//   node realmshapers/test/screenshot.js

const { spawn } = require('child_process');
const path = require('path');
const { chromium } = require('playwright');

const PORT = 3811;
const URL = `http://localhost:${PORT}/realmshapers/`;
const OUT = process.env.SHOT_DIR || path.join(__dirname);

(async () => {
  const server = spawn('node', [path.join(__dirname, '..', '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) } });
  await new Promise((r) => setTimeout(r, 700));
  const browser = await chromium.launch();
  const pages = [];
  try {
    for (const name of ['Ann', 'Bob', 'Cat']) {
      const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => { console.error(`PAGE ERROR (${name}):`, e.message); process.exitCode = 1; });
      page.on('console', (m) => { if (m.type() === 'error') console.error(`CONSOLE (${name}):`, m.text()); });
      await page.goto(URL);
      await page.fill('#name-input', name);
      await page.click('#join-btn');
      await page.waitForSelector('#lobby-screen:not(.hidden)');
      pages.push({ name, page });
    }
    const [ann] = pages;
    await ann.page.screenshot({ path: path.join(OUT, 'shot-lobby.png') });
    await ann.page.click('#start-btn');

    // Faction choice: each picks the first free faction.
    for (const { page } of pages) {
      await page.waitForSelector('#faction-grid button[data-faction]');
      if (page === ann.page) await page.screenshot({ path: path.join(OUT, 'shot-factions.png'), fullPage: true });
      await page.click('#faction-grid button[data-faction]');
      await page.waitForTimeout(150);
    }

    const api = async (page) => page.evaluate(() => state);
    const whoseSetup = async () => {
      const s = await api(ann.page);
      return pages.find((p) => s.players.find((x) => x.id === s.setupOrder[0]).name === p.name);
    };

    // Placement: click a highlighted hex (2 per player, snake order).
    for (let i = 0; i < 6; i++) {
      await ann.page.waitForTimeout(150);
      const p = await whoseSetup();
      await p.page.waitForSelector('#board .hl');
      const hexes = await p.page.$$('#board .hl');
      await hexes[(i * 3 + 1) % hexes.length].dispatchEvent('click');
    }
    // Starting boons (reverse order).
    for (let i = 0; i < 3; i++) {
      await ann.page.waitForTimeout(150);
      const p = await whoseSetup();
      await p.page.waitForSelector('#banner button[data-boon]');
      await p.page.click('#banner button[data-boon]');
    }
    await ann.page.waitForTimeout(250);
    await ann.page.screenshot({ path: path.join(OUT, 'shot-round1.png'), fullPage: true });

    // A few turns through the UI.
    const current = async () => {
      const s = await api(ann.page);
      return pages.find((p) => s.players.find((x) => x.id === s.currentId).name === p.name);
    };
    const answerPrompts = async () => {
      for (const { page } of pages) {
        const leech = await page.$('#banner button[data-leech="1"]');
        if (leech) { await leech.click(); await page.waitForTimeout(100); }
        const bless = await page.$('#banner button[data-blessing]:not([disabled])');
        if (bless) { await bless.click(); await page.waitForTimeout(100); }
      }
    };

    // Turn 1: build — transform a reachable space and build a Cottage.
    let p = await current();
    await p.page.click('#board .hl:not(.sel)');
    await p.page.waitForSelector('#hex-panel:not(.hidden)');
    await p.page.screenshot({ path: path.join(OUT, 'shot-hexpanel.png'), fullPage: true });
    const opt = await p.page.$('#hex-panel button.primary:not([disabled])');
    if (opt) await opt.click(); else await p.page.click('#hex-panel [data-close]');
    await p.page.waitForTimeout(200);
    await answerPrompts();

    // Turn 2: a mana action (7 coins) if possible, else pass.
    p = await current();
    const coinsBtn = await p.page.$('#mana-actions button[data-mana="coins"]:not([disabled])');
    if (coinsBtn) await coinsBtn.click();
    else { await p.page.click('button[data-act="pass"]'); await p.page.click('#me-card button[data-boon]'); }
    await p.page.waitForTimeout(200);

    // Turn 3: upgrade a cottage to a market.
    p = await current();
    const s = await api(p.page);
    const mine = Object.entries(s.buildings).find(([, b]) => b.owner === s.currentId);
    await p.page.evaluate((h) => { sel = Number(h); render(); }, mine[0]);
    const up = await p.page.$('#hex-panel button.primary:not([disabled])');
    if (up) await up.click();
    await p.page.waitForTimeout(200);
    await answerPrompts();
    await p.page.waitForTimeout(200);

    // Everyone passes to reach round 2.
    for (let i = 0; i < 3; i++) {
      await answerPrompts();
      p = await current();
      await p.page.click('button[data-act="pass"]');
      await p.page.click('#me-card button[data-boon]');
      await p.page.waitForTimeout(200);
    }
    await answerPrompts();
    for (const { name, page } of pages) {
      await page.waitForTimeout(150);
      await page.screenshot({ path: path.join(OUT, `shot-round2-${name}.png`), fullPage: true });
    }
    const st = await api(ann.page);
    console.log('round now', st.round, '— log tail:\n  ' + st.log.slice(-8).map((l) => l.message).join('\n  '));
    if (st.round !== 2) { console.error('expected round 2'); process.exitCode = 1; }

    // Fast-forward: everyone passes (answering any prompts) until the game ends.
    const ids = Object.fromEntries(await Promise.all(pages.map(async (x) => [x.name, await x.page.evaluate(() => playerId)])));
    const post = (body) => ann.page.evaluate((b) => fetch('api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) => r.json()), body);
    for (let guard = 0; guard < 200; guard++) {
      const s2 = await api(ann.page);
      if (s2.phase === 'gameover') break;
      const d = s2.pending.find((x) => x.kind !== 'leech') || s2.pending[0];
      if (d) {
        if (d.kind === 'leech') await post({ type: 'leech', playerId: d.pid, accept: true });
        else if (d.kind === 'shovels') await post({ type: 'skipShovels', playerId: d.pid });
        else if (d.kind === 'blessing') await post({ type: 'pickBlessing', playerId: d.pid, id: Object.keys(s2.blessings).find((k) => s2.blessings[k]) });
        else if (d.kind === 'charter') await post({ type: 'pickCharter', playerId: d.pid, id: Object.keys(s2.charters).find((k) => s2.charters[k]) });
      } else {
        await post({ type: 'pass', playerId: s2.currentId, boon: s2.boons[0] && s2.boons[0].id });
      }
      await ann.page.waitForTimeout(30);
    }
    await ann.page.waitForTimeout(300);
    await ann.page.screenshot({ path: path.join(OUT, 'shot-final.png') });
    if ((await api(ann.page)).phase !== 'gameover') { console.error('expected game over'); process.exitCode = 1; }
    void ids;

    // Mobile view.
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
    const m = await mctx.newPage();
    await m.goto(URL);
    await m.evaluate((id) => localStorage.setItem('realmshapers_player_id', id), st.players[0].id);
    await m.goto(URL);
    await m.waitForTimeout(500);
    await m.screenshot({ path: path.join(OUT, 'shot-mobile.png'), fullPage: true });
  } finally {
    await browser.close();
    server.kill();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
