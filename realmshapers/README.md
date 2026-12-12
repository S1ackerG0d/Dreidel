# 🌋 Realmshapers

A terraforming and engine-building game for **2–5 players**, played over six
rounds. Each player leads one of 14 peoples, two for each home terrain. You reshape the
river valley to suit them, build and upgrade structures, cycle power through
three pools and climb four Spirit tracks. Most points at the end wins.

## Setup

1. The admin starts the game, optionally with **Deal factions at random**.
   Otherwise players pick a people in seat order. Only one people per home
   terrain can be in a game.
2. In seat order and then back again, everyone places **two starting
   Cottages** on their home terrain. The Sandriders then place a third, and
   the Riftmages place their only one last.
3. In reverse seat order, everyone takes a starting **boon**.
   There are players + 3 boons on offer.

The board is the same every game: a fixed river valley of 9 rows with 11 land
spaces of each of the 7 types (`MAP_ROWS` in `public/data.js`). Six of the
eight round goals are drawn at random.

## A round

1. **Income.** Workers from Cottages, Coins and power from Markets, Sages from
   Shrines and the Oracle, plus whatever your blessings and Citadel give.
2. **Actions.** Take turns doing one action each until everyone has passed.
3. **Spirit rewards.** The round goal pays out for each player's progress on
   its Spirit track. This doesn't happen in round 6.

### Actions

| Action | Cost |
|---|---|
| **Transform & build.** Change a reachable space toward your home terrain, then optionally build a Cottage on it | 1 shovel per step around the terrain cycle (max 3). A shovel costs 3/2/1 Workers depending on your Digging. A Cottage is 1 Worker + 2 Coins for most peoples |
| **Upgrade** a Cottage to a Market | 2 Workers + 6 Coins (3 Coins if an opponent is directly next to it) |
| **Upgrade** a Market to a Shrine (+ a Blessing) or your Citadel (unlocks your people's special ability) | Shrine 2 Workers + 5 Coins; Citadel depends on your people |
| **Upgrade** a Shrine to the Oracle (+ a Blessing) | depends on your people |
| **Sailing +1** (points = new level + 1) | 1 Sage + 4 Coins |
| **Digging +1** (+6 points) | 2 Workers + 5 Coins + 1 Sage |
| **Send a Sage** to a Spirit track: +3 or +2 (it stays there), or +1 (it comes back) | 1 Sage |
| **Power action** (each one only once per round): bridge (3), Sage (3), 2 Workers (4), 7 Coins (4), 1 free shovel (4), 2 free shovels (6) | power from pool III |
| **Special action** from a boon, a blessing or your Citadel | — |
| **Pass.** Return your boon and take a new one with any Coins piled on it. The first to pass starts next round | — |

**Boons.** You take a boon when you pass, and it applies to the following
round; your starting boon applies to round 1. The Workers, Coins, Sages or
power on it are paid the moment you take it. Its Sailing bonus or special
action works during that following round, and its "on passing" points are
scored when you pass at the end of it. A Sailing bonus does nothing for peoples without Sailing.

**Conversions** are free on your turn:
- 5 power → Sage
- 3 power → Worker
- 1 power → Coin
- Sage → Worker
- Worker → Coin
- **Burn**: destroy one token in pool II to move another one to pool III

**Reach.** You can only transform or build on a space that is:
- next to one of your structures,
- joined to one by your bridge, or
- across the river by boat, crossing no more river spaces than your Sailing level.

**Power pools.** Gaining power moves tokens from pool I to II first, then from II
to III. Spending sends tokens from III back to I.

**Building next to others.** When a structure is built or upgraded, each
neighbouring player may take power equal to the value of their own structures
next to it. Values: Cottage 1, Market or Shrine 2, Citadel or Oracle 3. Taking
it costs that amount minus one in points. Free offers are taken automatically;
everyone else is asked.

**Towns.** You found a Town when 4 of your structures are directly connected
and their values total at least 7. If one of them is the Oracle, 3 structures
are enough. Founding a Town gives you a charter (points plus a reward) and a
key. Space 10 of a Spirit track needs a key, and only one player can stand
there.

## End of the game

After round 6 comes the final scoring:
- **Spirit tracks:** 8/4/2 points to the leaders of each track.
- **Largest network:** 18/12/6 points for the most structures connected
  directly, by bridge or by sailing.
- **Leftovers:** 1 point per 3 Coins. Leftover resources and power count as
  Coins.

Ties split the points, rounded down.

## The peoples

| People | Home | Ability | Citadel |
|---|---|---|---|
| Hearthfolk | Plains | +1 point for every shovel used; improving Digging costs only 1 Coin (plus 2 Workers and 1 Sage) | 3 free shovels at once; may build a Cottage on one of those spaces |
| Chanters | Plains | When an opponent takes power from your building, +1 on a Spirit track of your choice (once per building) | +7 points at once |
| Mirebrewers | Swamp | Trade 1 point → 1 Coin or 2 Coins → 1 point, any number of times on your turn | +12 power at once; then +2 power per shovel used |
| Mirewardens | Swamp | Transform with Sages instead of Workers (1 per step, +2 points per step); no Digging upgrades; start with 1 Sage | Trade up to 3 Workers for Sages at once |
| Tidecallers | Lakes | A Town may join structures across one river space; Sailing starts at 1, max 5 (levels 2–5 score 2, 3, 4, 5 points) | +1 Sailing for free at once |
| Shoalkin | Lakes | +3 Workers per Town founded | Bustle: upgrade a Cottage to a Market for free once per round |
| Grovekin | Forest | — | A Blessing at once; +2 on a Spirit track once per round |
| Thornweavers | Forest | +5 points per Town founded | Wild ride: a free Cottage on any empty Forest once per round |
| Bridgewrights | Mountains | Build a Bridge for 2 Workers as an action, any number of times | On passing, +3 points per Bridge joining two of your structures |
| Deepdelvers | Mountains | Tunnel one space further for 2 more Workers (+4 points); tunnel reach counts for the network; no Sailing | Tunnelling costs 1 Worker |
| Riftmages | Wasteland | One starting Cottage, placed last (start with 4 Workers); 2 Blessings per Shrine/Oracle | Rift: a double turn once per round |
| Ashtitans | Wasteland | Turning a space into Wasteland always takes exactly 2 shovels (a lone free shovel is lost) | Stomp: 2 free shovels to Wasteland (and build) once per round |
| Skyweavers | Desert | Ride one space further for 1 more Sage (+4 points); ride reach counts for the network; no Sailing; Digging improves only once | Rides may cross 2 spaces |
| Sandriders | Desert | 3 starting Cottages | Dust storm: turn a neighbouring space into Desert for free (and build) once per round |

Most peoples start with 3 Workers, 15 Coins, no Sages and 12 power (5 in pool I, 7 in pool II),
plus a few steps on the Spirit tracks. These start differently:

| People | Workers | Coins | Sages | Power (I / II) |
|---|---|---|---|---|
| Hearthfolk | 3 | 15 | 0 | 3 / 9 |
| Mirewardens | 1 | 15 | 1 | 5 / 7 |
| Tidecallers | 3 | 15 | 0 | 3 / 9 |
| Shoalkin | 8 | 20 | 0 | 3 / 9 |
| Bridgewrights | 2 | 10 | 0 | 3 / 9 |
| Riftmages | 4 | 15 | 0 | 5 / 7 |
| Skyweavers | 3 | 15 | 0 | 7 / 5 |
| Sandriders | 2 | 15 | 0 | 5 / 7 |

### Structure costs and income

Standard costs: Cottage 1 Worker + 2 Coins; Market 2 Workers + 6 Coins (3 Coins next to an
opponent's structure); Shrine 2 Workers + 5 Coins; Citadel and Oracle 4 Workers + 6 Coins each.

Standard income each round: 1 Worker, plus 1 Worker per Cottage (the 8th pays nothing);
2 Coins per Market, with 1, 1, 2, 2 power for the 1st to 4th; 1 Sage per Shrine and for the Oracle;
2 power for the Citadel.

These peoples differ (a Market next to an opponent always costs half the Coins shown):

| People | Costs that differ | Income that differs |
|---|---|---|
| Grovekin | Oracle 4W 8C | — |
| Mirebrewers | — | Markets 2, 2, 3, 4 Coins and 1 power each; Citadel 6 Coins (no power) |
| Mirewardens | Oracle 4W 10C | Oracle 2 Sages |
| Hearthfolk | Citadel 4W 8C | — |
| Chanters | Citadel 4W 8C, Oracle 4W 8C | — |
| Bridgewrights | Cottage 1W 1C, Market 1W 4C, Shrine 1W 4C, Citadel 3W 6C, Oracle 3W 6C | No base Worker; Cottages 1, 1, 0, 1, 1, 0, 1, 1 Workers; Shrines 1 Sage, 5 power, 1 Sage |
| Deepdelvers | — | Markets 3, 2, 2, 3 Coins |
| Tidecallers | Oracle 4W 8C | Citadel 4 power |
| Shoalkin | Cottage 2W 3C, Market 3W 8C, Shrine 3W 6C, Citadel 5W 8C, Oracle 5W 8C | Base 2 Workers; Markets 2, 2, 2, 3 Coins and 2 power each; Citadel 4 power; Oracle 2 Sages |
| Riftmages | Citadel 4W 4C, Oracle 4W 8C | Citadel 2 Workers (no power) |
| Ashtitans | — | Citadel 4 power |
| Skyweavers | Citadel 4W 10C | Citadel 1 Sage (no power) |
| Sandriders | Citadel 4W 8C | Markets 2, 2, 3, 4 Coins and 1 power each |

## Files

- `public/data.js` — terrains, peoples, tiles and the map. Shared by the
  server and the browser.
- `server.js` — the game rules and the room.
- `public/client.js` — the board and controls.
- `test/server.test.js` — rule checks (including every people's abilities)
  plus 60 random full games
  (`npm test`).
- `test/screenshot.js` — a browser smoke test that writes `shot-*.png`.
  It doesn't run in CI.
