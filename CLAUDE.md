# Anime Attribute Draft

A real-time multiplayer game for 2 to 4 players, who build a character from single attributes of anime characters.

- **Four modes:** Normal, where each turn deals one random character and the active player takes one attribute from it, Team duel (2 against 2), Mega draft (30 open cards) and Bid war (secret bids for the first pick). The last two are 1 against 1 or 2 against 2.
- **Three ways to win,** in every mode: the highest weighted score, a Clash (attribute against attribute, most rounds won) or the lowest score.
- **Alone:** the Tower, a climb for one player, for guests too. After floor 10 it goes on with the bosses from the character sheet.
- **With accounts on:** XP, ranks, titles and five daily questions.

Read `docs/game-rules.md` before changing game behaviour. It holds the approved rules, the database schema and the event contract. If the code and the design disagree, ask me which is right.

Accounts, XP and daily questions follow `docs/accounts-plan.md`. All three parts are done.

## How to work with me

- Work in phases. Before a phase, show me the plan and the files you will touch, then wait for my approval.
- Challenge my decisions when you see something better, but never change an approved rule silently.
- Decide small things yourself and list them at the end. Ask me only if a rule is unclear or the game itself might be wrong.
- While building, run only the tests for what you changed. Run the full browser suite once before a merge.
- After a visual change, make the pictures of the changed screens again in `client/browser-test/screens/`.
- Never send, log or print ratings or weights, and never show anything from `.env`.
- I know basic JavaScript and I am learning TypeScript. Keep to simple types and explain new syntax briefly.
- Don't add libraries, services or future-scope features unless I ask.
- When a design decision changes, update `docs/game-rules.md` in the same change.

## Where the project stands

Everything in `docs/game-rules.md` is built, tested and merged into `main`, except what it lists under "Future scope". There is no phase in progress.

The game runs on a public host (Render, free plan). A push to `main` doesn't update the site: that happens only when I ask for it. `README.md` has the steps under "Put it online". Never change anything at the host or in the site's database without being asked. I keep the checklist for the site outside this repository, so ask me for it, and never put in a public file what isn't protected yet.

## Commands

- `npm run dev` starts the server on port 4000 and the page on http://localhost:5173
- `npm run build` builds the page into `client/dist`, with a compressed copy of each script and style sheet. The game server then serves it too
- `npm start` starts only the server, to try the built page at http://localhost:4000. The host runs `node server/src/index.ts` itself, because npm keeps the stop signal for itself
- `npm run dev:phone` starts the server and the built page on the same ports, for phones on the same Wi-Fi and, through a Cloudflare tunnel, for people far away. Restart it after a change. It opens the page only once the game server is ready, and the server prints a status line every minute, which `README.md` explains. Never let other devices open `npm run dev`: Vite then hands out the project's files, including the sheet with the ratings
- `npm run test:browser` plays the game in real Chrome, with files instead of Atlas. It runs 4 test files at a time, because more at once runs out of memory, and takes about 5 minutes. Run it once before a merge, and while building only the test files for what you changed, for example `cd client && node --test browser-test/rematch.test.ts`. A failed test leaves its error, window size and pictures in `client/browser-test/failures/`
- `npm run screens` takes a picture of every page at five sizes, with 8, 9 and 10 attributes. That is about 1,350 pictures at about 2 seconds each, so name the pages you need. Add `-- draft` for only the pages with that word in their name, `-- mega,settings` for several words, or `-- sky` for the sky without a page in front of it
- `npm run pictures:link` makes the tab's icon and the preview for shared links again. Run it after changing the colours, the moon or the card back
- `npm run fonts:kanji` makes the small kanji font again. Run it after changing a kanji
- `npm test` runs the tests with Node's built-in test runner. It may take up to 30 seconds
- `npm run typecheck` checks all three folders
- `npm run characters:check`, `characters:import` and `characters:sample` handle the character sheet
- With `-- --live` at the end, the `characters`, `accounts:recovery` and `flags` commands use the site's own database, `anime-draft-live`. Never run one with `--live` without being asked
- `npm run accounts:recovery -- NAME` makes a new recovery code for a player who lost theirs, in the real database. Never run it for a real account without being asked
- `npm run flags` writes `server/data/flags.csv`: the picks players said feel wrong, most-flagged first. With daily questions answered, it also writes `daily-questions.csv`: where players see it differently from the sheet. It never reads a rating

Run `npm test` and `npm run typecheck` before saying something is finished.

## Code rules

- Node 22.18+ runs the server's TypeScript directly, with no build step. Use `.ts` in import paths, and don't use enums or parameter properties.
- `shared/` holds the Zod schemas and types that both apps use. Define each event payload there once.
- `server/src/domain/` holds game rules as plain functions, with no sockets, database, clock or direct randomness. Pass the time and the random function in.
- `server/src/rooms/` holds live matches and timers. Socket handlers only check the request and call the room service.
- The client has no game rules. It draws `room_state` and sends requests.
- `client/src/room/` holds the connection, the session and the state. Pages and components import only `useRoom.ts` from it.
- `server/src/accounts/` holds the rules for signing in, and knows nothing about HTTP: that is `server/src/http/accounts.ts`. `client/src/account/` holds who is signed in, and pages and components import only `useAccount.ts` from it.
- `server/src/xp/` holds the rules for XP, ranks and titles, and gives each match's XP once. XP never changes the game.
- `server/src/daily/` holds the rules for the daily questions, and `server/src/http/daily.ts` their requests. `client/src/daily/` holds what the page knows of them, and pages and components import only `useDaily.ts` from it.
- `server/src/tower/` holds the rules for the Tower, and `server/src/http/tower.ts` their requests. It uses no room, no socket and no timer, and works with accounts off too. `client/src/tower/` holds the climb and the guest's key, and pages and components import only `useTower.ts` from it.
- Accounts are on only with `ACCOUNTS=on` in `.env`. With them off, no message, page or cookie may differ from before.
- Attributes and lobby options live only in `server/src/config/game.ts`. Its weights are equal placeholders: the repository is public, so the real ones come only from `ATTRIBUTE_WEIGHTS` in `.env`.

## UI design

`DESIGN.md` is the final visual design. `docs/game-rules.md` is the game rules, the database schema and the event contract. It used to be `docs/design.md`, which Windows mixed up with `DESIGN.md` because it ignores letter case. Never make a file with either name again.

- All UI work follows `DESIGN.md`, even if a design skill suggests something else.
- Use Hallmark only for audits.
- Never assume eight attributes. Every layout works for 8 to 10.
- The sky behind the pages is in `client/src/scene/`, and `moon.ts` there says where the moon stands on every page.
- Colours come only from `client/src/styles.css`, and how pictures are cut only from `client/src/components/pictureUrl.ts`.

## Rules that must never break

- **Ratings and weights never leave the server.** Build every payload by copying named fields, then check it with a strict Zod schema. Never send a database document, and never log ratings.
- **Error messages never include ratings or weights**, because the server logs the text of an error. MongoDB and Mongoose quote saved data in theirs, so for those log only the error's name and code, everywhere. Log every error through `errorText`.
- **Only one server holds the rooms.** With `HANDOVER=on`, a server loads matches only after `handover.take()`, saves them only through `handover.guard()`, and changes nothing after `endMatches`. A new way to change a match has to stop there too.
- **One function ends a turn.** Clicks and timeouts both call `completeTurn`, with no `await` between checking the turn and changing it. A stale `turnId` is rejected. A step of a Bid war ends the same way, only through `completeStep`, with a `stepId`.
- **What one side of a Bid war does in secret never goes in `room_state`**, which is the same for everyone: the bids, the slots, the suggestions and who the face-down card is. A side's own part goes in `side_state`, only to that side.
- **Identity comes from the secret token**, never from a username, room code, player ID or socket ID. Store only the token's SHA-256 hash.
- **A socket that closes starts a forfeit countdown only if it is still that player's current socket.** Otherwise a second tab forfeits someone who is online.
- **Never log what a player typed about an account**: no password, recovery code, cookie, token, hash or Google ID, and no error text that quotes a request. Google's library quotes the whole token in its errors, and Node quotes a broken message.
- **With accounts on, only our own page may act for a player.** Every change to an account and every connection to the game must pass the check in `server/src/accounts/ownPage.ts`.
- **XP is only added in three places**, each in one transaction with what it is for, so nothing counts twice: `xpService.ts` for a match, with its `xpEvents` entry, `dailyService.ts` for a daily question, with its answer, and `towerService.ts` for a cleared floor of the Tower, with the won fight. Only the player sees their XP and level: `room_state` has the rank and the title, never the account ID.
- **The right answer to a daily question never leaves the server before the player has answered**, and nothing they get before that may depend on it. Only `describeDaily` says what they may see.
- **Before a fight in the Tower, nothing that the page gets may depend on a rating**, except which part of the list an opponent comes from, and who is in a boss above floor 10. Only `describeTower` says what the player may see. Every move names its run and its step, so a second tab or a repeated request never counts twice.
- **Nobody may learn who the bosses above floor 10 are, or how many floors there are.** The page gets only the boss of the floor that the player stands on. Never write either in code, tests, docs, pictures or commit messages. Tests use made-up bosses.
- **The secret title's name is only in `SECRET_TITLE` in `.env`.** Never write, log or print it. Only `showTitles` in `server/src/xp/news.ts` puts it into a message, and only together with the title `secret`: to a player who has it, and to a room where they show it. `/api/config` never has it.
- **The privacy page tells the truth.** Whoever changes what is saved, for how long, or which service is used changes `client/src/pages/PrivacyPage.tsx` in the same commit.
- **Scores use whole numbers only**, so draws are exact.
- **The repository is public.** No secret, real rating or real weight may ever be committed, not even in a test or an example.
- **Never commit** `.env`, `server/data/characters.csv` or the pictures in `server/data/images/`, and never print the contents of the first two.
