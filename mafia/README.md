# 🔫 Mafia — LAN

> **One server for everything:** from the repo root run `npm start` (or `node server.js`), open the printed address, and pick this game from the menu — it lives at `/mafia/`. The first person to join is the game's **admin**. `node mafia/server.js` still runs it alone on port 4100.

The classic hidden-role party game, with the app as the **moderator**. All the
talking happens somewhere else — e.g. a set of Discord voice channels. The app
deals the roles, runs the day vote, collects the night actions of the Mafia,
Doctor and Cop, and announces what happened.

## Game modes

| Mode | Players | Roles | Starts |
|------|---------|-------|--------|
| Classic | exactly 7 | 2 Mafia, 1 Cop, 1 Doctor, 3 Villagers | Night 1 |

New modes are one entry in the `MODES` table at the top of `server.js`.

## Roles

- **Mafia** (team Mafia) — know each other. Each night all *living* Mafia must
  pick the **same** non-Mafia player to kill. They see each other's picks on
  screen and can change theirs until the night ends.
- **Cop** (Town) — each night investigates one other living player and
  immediately learns **Mafia / not Mafia**. One check per night, final. Their
  results stay listed on their role card.
- **Doctor** (Town) — each night protects one *other* living player (never
  themselves). If the Mafia target that player, nobody dies. Can change their
  choice until the night ends.
- **Villager** (Town) — no night power.

## How a game goes

1. Seven players join the lobby. The admin can toggle **“Reveal a player’s
   role when they die”** (on by default) and presses **Deal roles & start**.
2. **Night** (the game starts here: Night 1 → Day 1 → Night 2 → …) — the
   screen goes dark and everyone sees their own role. The Mafia, Doctor and Cop
   make their choices on their own screens; villagers just wait. The night ends
   automatically once every living night role has acted, and the app announces
   who (if anyone) was killed. Then the day starts.
3. **Day** — discuss on voice, then every living player votes for another
   living player. Votes are public and can be changed at any time. **Once
   everyone has voted and one player has the most votes**, that player is
   eliminated and night falls. If everyone has voted but the top spot is
   **tied, nothing happens** — the day goes on until someone changes their
   vote and breaks the tie.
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
