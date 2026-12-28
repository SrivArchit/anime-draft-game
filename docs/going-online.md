# Before the game goes online

Tick these off before the game gets a public address. The technical notes about hosting are in `docs/game-rules.md`, under "Notes for Phase 7 (deployment)".

- [ ] **Only our own page may connect.** Today a page on any website can open a connection to the game server. That is harmless for now: the game uses no cookies, so such a page can't act for a player. Add a setting with the game's public address, and refuse connections from other pages. Browsers don't apply CORS to WebSockets, so the server has to check the `Origin` header itself. Leave it off in `npm run dev:phone`, whose Cloudflare address changes every time.
- [ ] **Limits for each address, once the host is chosen.** The game limits messages, new rooms and join attempts. It doesn't limit how many connections one address opens, how often its players reconnect, or how many requests it sends to the three HTTP endpoints. See what the host can do, or a service in front of it such as Cloudflare, and add only the rest to the game.
- [ ] **New pictures for Milim and Ino.**
