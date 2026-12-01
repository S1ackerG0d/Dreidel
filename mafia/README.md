# 🔫 Mafia — LAN

> **One server for everything:** from the repo root run `npm start` (or `node server.js`), open the printed address, and pick this game from the menu — it lives at `/mafia/`. The first person to join is the game's **admin**. `node mafia/server.js` still runs it alone on port 4100.

The classic hidden-role party game, with the app as the **moderator**. All the
talking happens somewhere else — e.g. a set of Discord voice channels. The app
deals the roles, runs the day vote, collects the night actions of the Mafia,
Doctor and Cop, and announces what happened.

## Game modes

| Mode | Players | Roles | Starts |
|------|---------|-------|--------|
| Classic | exactly 7 | 2 Mafia, 1 Cop, 1 Doctor, 3 Villagers | Day 1 |

New modes are one entry in the `MODES` table at the top of `server.js`.

## Roles

- **Mafia** (team Mafia) — know each other. Each night all *living* Mafia must
  pick the **same** non-Mafia player to kill. They see each other's picks on
  screen and can change theirs until the night ends.
- **Cop** (Town) — each night investigates one other living player and
  immediately learns **Mafia / not Mafia**. One check per night, final. Their
  results stay listed on their role card.
- **Doctor** (Town) — each night protects one living player (themselves
  allowed). If the Mafia target that player, nobody dies. Can change their
  choice until the night ends.
- **Villager** (Town) — no night power.

## How a game goes

1. Seven players join the lobby. The admin can toggle **“Reveal a player’s
   role when they die”** (on by default) and presses **Deal roles & start**.
2. **Day** — everyone sees their own role. Discuss on voice, then every living
   player votes for another living player. Votes are public and can be changed
   until the last vote is in. **The moment everyone has voted, the day ends**
   and the player with the most votes is eliminated. A tie for most votes
   eliminates nobody.
3. **Night** — the screen goes dark. The Mafia, Doctor and Cop make their
   choices on their own screens; villagers just wait. The night ends
   automatically once every living night role has acted, and the app announces
   who (if anyone) was killed. Then the next day starts.
4. **Winning** — the **Town** wins when every Mafia member is dead. The
   **Mafia** win as soon as they equal or outnumber the Town. At game over every
   role is revealed, along with a “what happened at night” summary.

The admin can **Play again** (re-deal with the same seven players), go **Back
to lobby**, or stop a game early. Dead players stay on the page but can't vote
or act — they should keep quiet on voice chat.

## Fairness

State is sent per player: nobody's data stream contains roles, night picks or
investigation results they aren't allowed to know, so peeking at the network
tab doesn't help. Roles are dealt with a CSPRNG.

## Tests

```bash
node mafia/test/server.test.js
```
