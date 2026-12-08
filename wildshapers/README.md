# 🌄 Wildshapers

An original hex-map strategy game for 2–5 players: each of you leads a people
who can only live on one kind of land, so you reshape the valley around your
settlements, build them up, and race for points over six rounds.

Open `/wildshapers/` from the main menu (or run `node wildshapers/server.js`
for a standalone server on port 3800).

## Setup

In the lobby, each player picks a **people** (anyone who doesn't gets a random
free one). A fresh valley is generated each game: 13 × 9 hexes of five terrains,
cut by two rivers. Each player places **two starting Huts** on their home
terrain, in snake order (1-2-3…3-2-1).

| People | Home | Ability | Citadel power |
|---|---|---|---|
| 🦔 Thornkin | Forest | Reshaping costs 1 fewer worker (min 1) | +2 VP for every hex reshaped from then on |
| 🐸 Mirefolk | Marsh | Cross up to 2 river hexes, free | +2 insight every round |
| 🦎 Sandstriders | Dunes | +1 coin per Hut built | Huts cost no coins |
| 🐐 Peakwardens | Peaks | Towers cost 2 fewer coins | +4 VP per Tower at game end |
| 🐇 Meadowkin | Meadow | +1 extra coin when someone builds next to you | +5 VP at once, +1 worker every round |

## Resources

🪙 **coins**, 👷 **workers** and 🔮 **insight**. Everyone starts with 8 / 3 / 2.

**Income** at the start of each round: 2 coins + 1 worker, plus +1 worker per
Hut, +2 coins per Workshop, +1 insight per Tower, +2 coins for a Citadel, plus
any Lore or Citadel bonuses.

## A round

Each round has an **Omen** (six of seven, shuffled, all visible from the
start) that pays extra VP for one kind of deed: building Huts, Workshops,
Towers/Citadels, reshaping, studying Lore, building by a river, or building
next to another player.

Players take turns, **one action each**, until everyone has passed:

- **Reshape** an empty hex next to one of your buildings into your home
  terrain. The cost in workers depends on what is there now: Meadow 1,
  Forest 2, Marsh 2, Dunes 2, Peaks 3. You can reach across **one river hex**
  for 1 extra coin.
- **Build a Hut** on reachable home terrain: 1 worker + 2 coins. Or
  **reshape and build** in a single action.
- **Upgrade** one of your buildings:
  - Hut → **Workshop**: 2 workers + 4 coins (1 coin less next to another player)
  - Workshop → **Tower**: 2 workers + 6 coins
  - Workshop → **Citadel** (one only): 3 workers + 7 coins, which unlocks your people's power
- **Study Lore** with insight. Each Lore is a one-time purchase per player:
  Deep Roots, Guild Charter, Hearth Songs, Far Ferries (2 🔮); Star Charts,
  Builders' Pride, Merchant Roads (3 🔮); Grand Design (4 🔮, 8 VP).
- **Pass.** The first player to pass gets 2 coins. Pass order is next round's
  turn order.

**Trades** are free and don't use up your turn: 3 coins → 1 worker,
4 coins → 1 insight, 1 worker → 1 coin, 1 insight → 2 coins.

Whenever someone builds or upgrades **next to** your buildings, you take
1 coin.

Supply limits per player: 8 Huts, 4 Workshops, 3 Towers, 1 Citadel. Upgrading
a building returns the old piece to your supply.

## Scoring

- Building: Hut 1, Workshop 2, Tower 4, Citadel 5 VP.
- The round's Omen, your Lore, and your Citadel power.
- **Game end** (after round 6): the players with the largest connected
  settlement (buildings linked by adjacency or a river crossing they could
  make) score **12 / 8 / 4** VP. Ties share the higher award. Leftover coins,
  workers and insight score 1 VP per 3.

Most VP wins. Ties go to the player with more coins.

## Files

- `engine.js` — the rules, as pure functions over the room state.
- `server.js` — room, SSE and HTTP plumbing, undo and name rules.
- `public/` — the browser client (SVG hex board).
- `test/server.test.js` — rule checks plus full 2–5 player games played by a
  random bot that only takes moves the server offers.
