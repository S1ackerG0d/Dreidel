# 🎉 LAN Party Games

Self-hosted multiplayer party games for your own Linux PC. Everyone on the same
network joins from their phone or laptop browser — no app installs, no internet
required, **zero dependencies**.

## Run it

Start **one** server from the repo root — every game is served from it:

```bash
npm start
```

(or `node server.js`). It prints the addresses to share:

```
  🎉  LAN Party Games server running!

  On this computer:   http://localhost:4000
  On your LAN:         http://192.168.1.42:4000
```

Everyone opens the LAN address and lands on the **main menu**. Pick a game to
join it; the **← All games** button in the top-left corner of every game takes
you back to the menu. Your seat is kept while you're away, so you can hop back
in (or check on another game) at any time.

### Admins

Each game has its own independent room. **Whoever joins a game first becomes
its admin** — the admin changes the settings, starts the game, and resets it.
If the admin leaves the game, the next player in the list takes over.

The admin can also **end the game** with the red **⏹ End game** button, at the
top of the game page or on that game's card in the menu. This wipes the room:
everyone loses their seat and is sent back to the menu with a "was ended by
its admin" notice. The game is then empty again, and the next person to join
becomes its new admin. The menu
shows, for every game, whether it's empty, in the lobby or in progress, how
many players are in it, who the admin is, and whether *you* are in it / its
admin.

### Requirements

- Node.js 18 or newer (`node --version` to check)
- All players on the same LAN / Wi-Fi as the host machine

### Change the port

```bash
PORT=8080 node server.js
```

### Firewall note

If players can't connect, your firewall may be blocking the port:

```bash
sudo ufw allow 4000/tcp        # Ubuntu/Debian (ufw)
```

```bash
sudo firewall-cmd --add-port=4000/tcp   # Fedora/RHEL (firewalld)
```

## The games

| Game | Path | Players | Rules |
|------|------|---------|-------|
| 🕎 Dreidel | `/dreidel/` | 2–8 | [`dreidel/README.md`](dreidel/README.md) |
| 🃏 Card Table — shared 52-card deck, private hands, table pile | `/cards/` | 1–10 | [`cards/README.md`](cards/README.md) |
| 🕵️ Spyfall — everyone shares a location except the spy | `/spyfall/` | 3–8 | [`spyfall/README.md`](spyfall/README.md) |
| 🍌 Bananagrams — tile-rush word game | `/bananagrams/` | 2–8 | [`bananagrams/README.md`](bananagrams/README.md) |
| ✊ Rock Paper Scissors — secret throws, round-robin scoring | `/rps/` | 2–12 | [`rps/README.md`](rps/README.md) |
| 🎲 Settlers — Catan base game, plus the “Catan for Two” variant | `/catan/` | 2–4 | [`catan/README.md`](catan/README.md) |
| 📈 That Escalated Quickly — co-op number sorting | `/teq/` | 3–10 | [`teq/README.md`](teq/README.md) |
| 🏰 Carcassonne — full 72-tile set with farmers | `/carcassonne/` | 2–5 | [`carcassonne/README.md`](carcassonne/README.md) |
| 🚢 Battleship — two-player naval duel | `/battleship/` | 2 | [`battleship/README.md`](battleship/README.md) |
| 🎯 Wavelength — the psychic clue wheel | `/wavelength/` | 2–12 | [`wavelength/README.md`](wavelength/README.md) |
| 🤥 Liar's Dice — bluff about the dice under everyone's cups, with Wild Ones and Spot On toggles | `/liarsdice/` | 2–12 | [`liarsdice/README.md`](liarsdice/README.md) |
| 🔫 Mafia — the app is the moderator (talk happens on Discord) | `/mafia/` | 7 | [`mafia/README.md`](mafia/README.md) |

## How it fits together

- `server.js` — the one server. Serves the menu (`menu/index.html`) at `/`,
  reports each room's status at `/api/games`, and hands `/<game>/…` requests to
  that game's module. `POST /api/terminate` lets a game's admin end it.
- `menu/hub.js` — loaded by every game page; adds the admin's End game button
  and sends players back to the menu when their game is ended.
- `<game>/server.js` — each game's logic. It exports `handleRequest`,
  `summary` and `terminate`; run directly (`node rps/server.js`) it still works standalone on
  its own port.
- `<game>/public/` — each game's browser client. It uses relative URLs, so it
  works both under `/<game>/` and standalone.

### Adding a game

Put it in its own folder with a `server.js` that exports `handleRequest(req,
res)`, `summary(viewerId)` and `terminate()` (copy any existing game), give
its client relative URLs, load `/hub.js` before its own scripts, and add an entry to the `GAMES` list in the root `server.js`.
