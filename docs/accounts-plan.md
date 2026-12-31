# Accounts, XP and daily questions: the approved plan

Approved on 31 December 2026. It has three parts, each on its own branch from `main` once the one before is merged. Say go before each part.

| Part | Branch | State |
| --- | --- | --- |
| 1. Accounts | `accounts` | Done, and merged on 31 December 2026. How it works is in `docs/game-rules.md`, under "Accounts" |
| 2. XP, ranks and titles | `xp` | Done, and merged on 31 December 2026. How it works is in `docs/game-rules.md`, under "XP, ranks and titles" |
| 3. Daily questions | `daily` | Built, but not merged yet. The browser tests still have to run. How it works is in `docs/game-rules.md`, under "Daily questions" |

The repository is public. No secret, real rating or real weight may ever be committed, not even in a test.

## Rules for all parts

- Everything is behind `ACCOUNTS=on` in `.env`. Missing or anything else means off, and then the game works exactly as it did before, message for message.
- Guests can always play with only a room code. They get no XP.
- XP never changes the game or anyone's chances of winning.
- If the database can't be reached, guests can still play. Sign-in and the daily say "Try again", and XP from a finished match is added later.
- The final weights come from one line in `.env`. Without it, the game keeps the equal weights in `game.ts`. A test fails if that file ever holds anything but equal placeholders.

## Part 1: accounts

- **Two ways to sign in:** username with password, and Google. One account can have both. They are joined only from the profile page while signed in, never automatically.
- **Username:** the same rules as player names, unique by `usernameKey`. Signed-in players use it in rooms. It can't be changed for now. Sign-up has to say when a name is taken.
- **Password:** at least 8 characters, and very common ones are refused. Node's own scrypt with a salt for each account and OWASP's 32 MB setting (N = 2^15, r = 8, p = 3). At most two are worked out at once. Others wait in a short line, and when it is full the answer is "Try again in a moment", so a flood of sign-ins can't slow down running matches. A password is never logged.
- **Forgotten password:** a recovery code of 16 letters and digits is shown once, and only its hash is saved. It works once, sets a new password, signs out every device and gives a new code. A Google-only account gets one when it adds a password. A signed-in player can get a new code on the profile page, for the password. A script makes one for a friend who lost both.
- **Google:** the server checks the ID token with `google-auth-library` and saves only Google's account ID. The token also holds the email, name and photo, which are never read. The button shows only on the addresses listed in `.env`.
- **Staying signed in:** a random token in an `HttpOnly`, `SameSite=Lax` cookie, `Secure` everywhere except on localhost, with only its hash in the database. 30 days, extended with each visit. The socket reads the cookie when it connects, so the page reconnects after signing in or out.
- **Only our own page:** the `Origin` header must name the address that was called. This also works on links that change.
- **No sign-in over plain http**, except on localhost.
- **Limits:** wrong tries count for each account and address together, plus a much higher total for each account, so nobody can lock a friend out. Sign-ups and recovery tries are limited too. Right passwords have a limit as well, 20 in 10 minutes for each account, and only the newest 10 sign-ins of an account stay. An error never says whether the username or the password was wrong.
- **Profile page:** a picture (one of the game's characters that isn't hidden), the username, the ways to sign in, sign out everywhere, and delete my account, which removes everything about the player. The last way to sign in can't be removed. Deleting needs the password or Google again, and isn't possible while in a room. Old matches then say "Deleted player".
- **Rooms:** one account can't hold two seats in a room. Guests may use an account's name. If a guest in the room already has your name, the page says so. Returning to a match never waits for the account check. If the database fails while joining, the player can try again or play as a guest.

## Part 2: XP, ranks and titles

- **Who gets XP:** a player with at least one opponent, not a teammate, who was signed in with another account.
- **How much:** 20 XP for playing to the end, and 30 more for winning or sharing first place.
- **When:** when the results open. Straight after the last pick it would give away the winner before the vote or the Clash.
- **Daily limit:** only the first 10 matches a day against the same account count. With 3 or 4 players a match counts while at least one signed-in opponent is under 10 that day. A day starts at midnight India time.
- **If someone leaves:** those who stayed get XP only if at least half of their own slots are filled. The one who left gets none. Someone who leaves with a full build keeps their result, so they get XP.
- **Idle players:** no XP if the server placed more than half of their cards.
- **Once only:** each match gives an account XP once, also after a retry, a restart or with two tabs.
- **Levels:** level L needs 25 x L x (L - 1) XP in total: level 2 at 50, level 5 at 500, level 10 at 2,250, level 20 at 9,500 and level 50 at 61,250. There is no highest level.
- **Ranks by level:** 1 Rookie, 5 Challenger, 10 Rival, 15 Ace, 20 Captain, 30 Master, 40 Legend, 50 Mythic.
- **Matches and wins, for each mode:** they count every finished match, also against guests, because only the player sees them.
- **Titles** need a signed-in opponent, like XP, but also count after the tenth match of the day. A player chooses which one to show. Teammates share them.

| Title | How to earn it |
| --- | --- |
| Unlucky Genius | Win with very unlucky cards |
| Perfect Fit | Place your cards at 95%, or at 100% in a Mega draft |
| Broke Billionaire | Win a Bid war after having 0 coins with at least 3 rounds left (after round 7 of 10, or earlier) |
| No Mercy | Win a Clash with 2 or more of your own Neg diff rounds |
| Trash Collector | Win 5 Lowest score matches |
| By a Hair | Win by less than 1 point. Not in a Clash, and not in a draw |
| So Close | Lose 3 matches by less than 1 point each. Not in a Clash |
| Big Brain | Get all 5 daily questions right on 5 days, not necessarily in a row |

- **Where they show:** rank and title by the name in the lobby and on the results page, and "+50 XP" with the level bar on the results. The profile shows every title and how to earn it, plus matches and wins for each mode.
- **Messages:** `POST /api/account/title`. A message `xp_update` goes only to that player: the XP, the level bar and new titles, or why there was no XP. In `room_state` each player gets `rank` and `title`, null for guests, and never XP, level or account ID. With accounts off both fields are missing.
- **How XP stays right:**
  1. The account is tied to the seat when it is taken.
  2. The finished match is saved with the note "XP due".
  3. When the results open, one database transaction per account adds the XP, the titles and an `xpEvents` entry whose ID is the match plus the account. A second try finds it and adds nothing.
  4. Matches are handled one at a time, so two that end together can't pass the limit of 10.
  5. If saving fails, the server keeps trying, also after the room has closed. The page says the XP will come later.
  6. The note is removed once everyone has their XP. At start-up the server finishes any match that still has it.

## Part 3: daily questions

- They replace the solo draft. Delete `docs/daily-challenge-plan.md` and update the future scope.
- Each account gets 5 questions a day, such as "Who has more Speed, A or B?". Trash Bin needs its own wording. The day starts at midnight India time, by the server's clock. An unfinished daily ends then.
- The server picks them at random for each player with `crypto.randomInt`, and saves them with the right answers before it sends the first one.
- 1 easy (ratings at least 35 apart), 2 medium (20 to 34) and 2 hard (10 to 19), in a mixed order and without showing the difficulty. Five different attributes, ten different characters, no hidden characters.
- The next question is sent only after the current one is answered. Its 15 seconds run on the server, also after a reload or in a second tab. No answer in time counts as wrong. One try each.
- No message holds the answer before the player has answered. After that they see only right or wrong, never a number.
- 10 XP for each right answer, and 20 more for all 5.
- "This feels wrong" after each answer means "it should be the other way round". The server also counts how often players rank a character higher or lower than the sheet does. Both go into `npm run flags`, without any account, and never change a rating by themselves.
- Requests: `GET /api/daily`, and `POST /api/daily/next`, `/answer` and `/feels-wrong`.

## Collections

TTL means MongoDB deletes the entry by itself. Private fields never leave the server.

| Collection | The player can see | Private | Indexes |
| --- | --- | --- | --- |
| `accounts` | Username, picture, ways to sign in. Part 2: XP, titles, matches and wins for each mode | Account ID, `usernameKey`, password hash with salt and settings, recovery code hash, Google ID, title counters | `usernameKey` unique; Google ID unique where there is one |
| `signIns` | Nothing | Hash of the cookie's token, account ID, start, end | Account ID; TTL at the end |
| `xpEvents` (Part 2) | Nothing | Match + account as its ID, day, opponents, XP, new titles | Account ID + day; TTL 30 days |
| `dailies` (Part 3) | The open question, their answers, right or wrong | Day + account as its ID, right answers, difficulty, later questions, sending times | Account ID; TTL 30 days |
| `questionStats` (Part 3) | Nothing | Character + attribute as its ID, answers, ranked higher, ranked lower, should be higher, should be lower | Only its ID |
| `games`, new fields | Nothing | Part 1: each player's account ID. Part 2: "XP due", the round a Bid war side reached 0 coins | Part 2: "XP due", only where set |

## Tests against cheating

- **Fake cookies:** made up, changed, expired, signed out, from a deleted account, or the stored hash itself. All count as guests.
- **Other websites:** wrong, missing and look-alike `Origin` headers, and a page on another address in real Chrome.
- **Repeats and two tabs:** the same XP many times at once, a crash between saving the match and adding XP, a second seat, one question answered in two tabs, and a reload that mustn't restart the 15 seconds.
- **Guessing passwords:** many tries at once, forged addresses, and the same answer in about the same time for a wrong name and a wrong password.
- **Google:** expired or changed tokens, and tokens for another app.
- **Reading answers early:** the same daily twice with the right answers swapped. Every message before an answer must be identical.
- **Logs:** no password, code, cookie or Google ID, also after broken messages, because Node's error text quotes them.

Playing against your own second account can't be stopped. XP changes nothing in the game, so that is accepted.
