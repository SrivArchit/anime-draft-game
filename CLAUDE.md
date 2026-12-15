# Anime Attribute Draft

A real-time multiplayer game. 2 to 4 players take turns. Each turn shows one random anime character, and the active player takes one attribute from it to build their own profile. The highest weighted score wins.

Read `docs/design.md` before changing game behaviour. It holds the approved rules, the database schema and the event contract. If the code and the design disagree, ask me which is right.

## How to work with me

- Work in phases. Before a phase, show me the plan and the files you will touch, then wait for my approval.
- Challenge my decisions when you see something better, but never change an approved rule silently.
- If a rule is unclear, ask before coding it.
- I know basic JavaScript and I am learning TypeScript. Keep to simple types and explain new syntax briefly.
- Don't add libraries, services or future-scope features unless I ask.
- When a design decision changes, update `docs/design.md` in the same change.

## Phases

1. Requirements: done
2. Architecture: done
3. Project setup: works with the real MongoDB Atlas. Cloudinary is set up in `.env` but not tested yet
4. Backend game: **in progress**. Steps 1 to 7 are done, step 8 (full matches) is next
5. Frontend screens
6. Testing
7. Deployment

## Commands

- `npm run dev` starts the server on port 4000 and the page on http://localhost:5173
- `npm test` runs the tests with Node's built-in test runner
- `npm run typecheck` checks all three folders
- `npm run characters:check`, `characters:import` and `characters:sample` handle the character sheet

Run `npm test` and `npm run typecheck` before saying something is finished.

## Code rules

- Node 22.18+ runs the server's TypeScript directly, with no build step. Use `.ts` in import paths, and don't use enums or parameter properties.
- `shared/` holds the Zod schemas and types that both apps use. Define each event payload there once.
- `server/src/domain/` holds game rules as plain functions, with no sockets, database, clock or direct randomness. Pass the time and the random function in.
- `server/src/rooms/` holds live matches and timers. Socket handlers only check the request and call the room service.
- The client has no game rules. It draws `room_state` and sends requests.
- Attributes, weights and lobby options live only in `server/src/config/game.ts`.

## UI design

`DESIGN.md` is the locked visual design. `docs/design.md` is the game rules.

- All UI work follows `DESIGN.md`, even if a design skill suggests something else.
- Use Hallmark only for audits.
- Don't start any UI work until Phase 4 is finished.

## Rules that must never break

- **Ratings and weights never leave the server.** Build every payload by copying named fields, then check it with a strict Zod schema. Never send a database document, and never log ratings.
- **One function ends a turn.** Clicks and timeouts both call `completeTurn`, with no `await` between checking the turn and changing it. A stale `turnId` is rejected.
- **Identity comes from the secret token**, never from a username, room code, player ID or socket ID. Store only the token's SHA-256 hash.
- **A socket that closes starts a forfeit countdown only if it is still that player's current socket.** Otherwise a second tab forfeits someone who is online.
- **Scores use whole numbers only**, so draws are exact.
- **Never commit** `.env` or `server/data/characters.csv`, and never print their contents.

## Phase 4 order

Finish and test each step before starting the next:

1. Game rules in `domain/`: turns, picks, random auto-pick, pause, forfeit, walkover, scoring, best and weakest pick
2. A randomised test that plays thousands of matches with repeated requests, late timers, disconnects and leaves. No turn may take two picks, and every match must end.
3. Shared schemas for every event, error code and `room_state`
4. Rooms: create, join, settings, start, leave, host transfer, expiry
5. Timers, identity and reconnection
6. Saving after each turn, and recovery after a restart
7. Rate limits
8. Full 2, 3 and 4-player matches over real sockets with the real rate limits, not the higher test ones, including a check that no message contains a rating or weight
