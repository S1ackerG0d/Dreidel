# 🤥 Liar's Dice — LAN

> **One server for everything:** from the repo root run `npm start` (or `node server.js`), open the printed address, and pick this game from the menu — it lives at `/liarsdice/`. The first person to join becomes the game's **admin**. The standalone command below still works if you only want this one game on its own port.

The bluffing dice game for 2–12 players. Everyone's dice stay hidden under
their own "cup" (their screen); you only ever see your own until someone calls
a bluff.

**Zero dependencies** — just Node.js 18+.

## Run it standalone

```bash
node liarsdice/server.js        # from the repo root, port 3700
```

## How to play

1. Players join the lobby. The admin sets the rules — dice per player
   (default 5), **Wild Ones** and **Spot On** — and starts the game.
2. Every round, everyone rolls their dice in secret. A random player opens
   the first round.
3. On your turn you either:
   - **Bid** — a claim about the *whole table*, like "seven 4s" (at least
     seven dice, across everyone's cups, show a 4). Each bid must beat the
     last: a higher quantity, or the same quantity of a higher face.
   - **Call Liar!** — challenge the last bid. All dice are revealed. If there
     are fewer than bid, the bidder loses a die; otherwise the caller does.
   - **Call Spot on!** *(if enabled)* — see below.
4. After the reveal, the player who lost a die gets the **Next round** button
   (after a correct Spot On, any of the players who lost one), but the
   **winner of the challenge** opens the bidding: the bidder if their bid held,
   the caller if they caught a liar or called Spot On correctly (the bidder
   after a wrong Spot On). If the winner leaves, the next player with dice
   opens instead. Run out of dice and you're out; **the last player with dice
   wins**.

## Rule toggles

### Wild Ones

1s count as every face. "Five 4s" is satisfied by any mix of 4s and 1s —
**until someone bids on 1s**.

- Bids on 1s count only real 1s, so switching **to** 1s needs only **half**
  the quantity, rounded up (after "five 4s" you may bid "three 1s").
- Once anyone has bid on 1s, **1s stop being wild for the rest of the
  round**: every face counts only itself and normal raises apply (after
  "three 1s", "three 2s" is a valid bid). They're wild again next round.

With Wild Ones off, 1 is simply the lowest face.

### Spot On

Instead of bidding or calling Liar, you can claim the last bid is
**exactly** right. All dice are revealed: if the count matches exactly,
**every other player loses a die** and you open the next round; if it's off
in either direction, **you lose a die**.

## How it works

- Pure Node.js built-ins: an `http` server, Server-Sent Events for live state
  and a small JSON action endpoint.
- **State is sent per player:** other players' dice are never sent to your
  browser until a Liar / Spot On call reveals the round — opponents only see
  how many dice you have.
- If someone leaves mid-round, the round is re-rolled.
- `node liarsdice/test/server.test.js` plays rigged rounds through the game
  logic to check bidding order, Wild Ones, Spot On and elimination.
