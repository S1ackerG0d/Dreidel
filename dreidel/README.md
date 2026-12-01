# 🕎 Dreidel — LAN Party Edition

> **One server for everything:** from the repo root run `npm start` (or `node server.js`), open the printed address, and pick Dreidel from the menu — it lives at `/dreidel/`. The first person to join becomes the game's **admin**. You can still run `node dreidel/server.js` to host only this game on its own port.

A multiplayer [dreidel](https://en.wikipedia.org/wiki/Dreidel) game you host on
your own Linux PC. Everyone on the same network joins from their phone or laptop
browser — no app installs, no internet required, **zero dependencies**.

## Requirements

- Node.js 18 or newer (`node --version` to check)
- All players on the same LAN / Wi-Fi as the host

## Run it

```bash
node dreidel/server.js
```



The server prints the addresses to share, for example:

```
  🕎  Dreidel game server running!

  On this computer:   http://localhost:3050
  On your LAN:         http://192.168.1.42:3050
```

Tell everyone on your network to open the **LAN address** in their browser.
The host opens it too, enters a name, and (as admin, if first) gets a **Start game** button.

### Change the port

```bash
PORT=8080 node dreidel/server.js
```

### Firewall note

If players can't connect, your firewall may be blocking the port. On most
distros:

```bash
sudo ufw allow 3050/tcp        # Ubuntu/Debian (ufw)
sudo firewall-cmd --add-port=3050/tcp   # Fedora/RHEL (firewalld)
```

## How to play

The dreidel has four Hebrew letters. On your turn you spin, and:

| Letter | Name  | Action               |
|--------|-------|----------------------|
| נ      | Nun   | Nothing happens      |
| ג      | Gimel | Take the whole pot   |
| ה      | Hey   | Take half the pot    |
| ש      | Shin  | Put one in the pot   |

- Everyone starts with the same amount of gelt (coins) — the host sets this in
  the lobby (default 10).
- Each round everyone antes one coin into the pot; whenever the pot empties,
  everyone antes again.
- Run out of gelt and you're out. **Last player with gelt wins.**

## Notes

- Up to 8 players. The first to join is the admin.
- The game runs as a single shared room — perfect for one table / party.
- An accidental refresh during a game keeps your seat (you'll reconnect
  automatically).
