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

### Undo

Every game has an **↶ Undo** button at the top-left of the game page (next to
the 🔔). Tap it to ask the table to take back the **last move** — whoever made
it — and the button tells you which move that is (e.g. `spin (Ann)`).

- **Everyone else has to agree.** Every other player in the game gets a prompt
  (and a turn ping) to **Allow** or **Decline**. The undo happens only once all
  of them allow it; a single decline rejects it, and you can withdraw your
  request while it's open. If you're the only player, it just happens.
- **The game pauses while a vote is open** — moves are refused until it's
  settled, so nobody can play on top of a move that's about to be taken back.
- An approved undo puts the game back exactly as it was before that move
  (anything random — a spin, a roll, a draw — will be re-rolled when the move is
  made again) and notes it in the game log. Ask again to go further back, up to
  30 moves.
- History is cleared whenever someone **joins or leaves**, and when the admin
  ends the game, so an undo never brings back or removes a seat.
- Purely cosmetic actions (turning the Carcassonne tile in your hand, sorting
  your cards, rearranging your own Bananagrams tiles) aren't undo points.
- Secret moves stay secret: a Mafia night action is shown only as "a night
  action", never with who made it.

### Player names

Names are checked when you join a game:

- **No duplicates.** Two players in the same game can't share a name. Case,
  accents, spaces and punctuation are ignored, so `Bob`, `bob` and `B.O.B.`
  all count as the same name.
- **No names that could be confused with the game.** Each game blocks its own
  terms. For example, Settlers blocks the player colours (`Red`, `Orange`,
  `White`, `Blue`), `Catan`, the resources and the `Robber`. Battleship blocks
  ship names and grid squares like `B7`, Spyfall blocks every location, and
  Realmshapers blocks its peoples, terrains, Spirit tracks, buildings and
  player colours.
  Most terms are blocked anywhere in the name, so `Red Ryan` is refused
  but `Fred` is fine.
- **Never allowed in any game:** names that are just a number, and UI words
  like `Admin`, `Host`, `Player`, `Everyone`, `You` or `Me`.

The shared filter is in `names.js`, and each game's own list is the
`NAME_RULES` block near the top of its `server.js`.

### Turn pings

When a game is waiting on you — your spin, your bid, your vote, your night
action, an answer only you can give — you get pinged: a chime, a buzz on
phones, and a 🔔 in the tab title. This works for **every game you've
joined, not just the one on screen**: a banner at the bottom of the game page
links you to other games waiting on you ("🔔 Your turn in 🎲 Settlers →"), and
the menu marks those games with a pulsing **Your turn!** pill. Tap the 🔔 next
to **← All games** (or on the menu) to mute or unmute it. Turning it on also
asks to allow system notifications, which only work when the server is opened
as `localhost`, because browsers block them on plain-HTTP LAN addresses.
Browsers also only play sound after you've clicked or tapped the page once.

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
| 🌋 Realmshapers — terraform the valley, upgrade your buildings, cycle mana, climb the Spirit tracks | `/realmshapers/` | 2–5 | [`realmshapers/README.md`](realmshapers/README.md) |

## How it fits together

- `server.js` — the one server. Serves the menu (`menu/index.html`) at `/`,
  reports each room's status at `/api/games`, and hands `/<game>/…` requests to
  that game's module. `POST /api/terminate` lets a game's admin end it.
- `menu/hub.js` — loaded by every game page (and the menu); adds the admin's
  End game button, sends players back to the menu when their game is ended,
  pings players when it's their turn in any game, and draws the Undo button
  and vote prompt.
- `undo.js` — undo by unanimous consent, shared by every game: snapshots the
  game before each action and restores one when every other player approves.
  `POST /api/undo` (request / approve / decline / cancel) drives it, and each
  game's undo status rides along in `/api/games`.
- `<game>/server.js` — each game's logic. It exports `handleRequest`,
  `summary`, `terminate` and `undo`; run directly (`node rps/server.js`) it still works standalone on
  its own port.
- `<game>/public/` — each game's browser client. It uses relative URLs, so it
  works both under `/<game>/` and standalone.

### Adding a game

Put it in its own folder with a `server.js` that exports `handleRequest(req,
res)`, `summary(viewerId)` and `terminate()` (copy any existing game, including the `NAME_RULES` its join check uses; `summary`
reports `myTurn` when the game is waiting on that player, which drives the
turn pings), create its `undo` with `createUndo` from `undo.js`, route its
actions through `undo.handle(parsed, handleAction)` and export it, give
its client relative URLs, load `/hub.js` before its own scripts, and add an entry to the `GAMES` list in the root `server.js`.
