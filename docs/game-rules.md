# Anime Attribute Draft: game rules and technical design

Last updated 1 January 2027.

The game runs on one Node.js server that holds every live match in memory, decides every rule, and saves each match to MongoDB after every turn. Clients send requests and draw what the server sends back.

## Decisions

Six rules are confirmed. They describe Normal, the first mode. A Team duel, a Mega draft and a Bid war change some of them: see [Modes](#modes).

1. Players take turns one at a time, in seat order.
2. When a turn times out, the server picks a random unfilled attribute.
3. A disconnected player has 10 seconds to return, then forfeits.
4. Ratings use one universal scale across all anime.
5. Results show each player's best and weakest pick, without numbers.
6. The host can start once two players have joined, even if the lobby has more seats.

Those rules leave eight cases open. All eight answers below are approved, and this design follows them.

| # | Open case | Proposed rule | Why | Approval |
| --- | --- | --- | --- | --- |
| 1 | Only one player is left | They win by walkover, even if their profile is full. If nobody is left, the match is abandoned with no winner. | Quitting a 2-player game must not deny the opponent a win. | Approved |
| 2 | The active player disconnects | The turn timer pauses, at most once per turn. | Stops a player stalling by disconnecting again and again. | Approved |
| 3 | A player with a full profile disconnects | They keep their place in the ranking. | They have no turns left, so nobody is waiting for them. | Approved |
| 4 | A player clicks Leave | They forfeit at once, with no grace period. If their profile is already full, they keep their place, as in case 3. | Leaving is deliberate, but a full player should not do better by closing the tab instead. | Approved |
| 5 | The host disconnects | Host moves after the 10 seconds, not immediately. | Otherwise a host loses the role by refreshing the page. | Approved |
| 6 | The server restarts mid-match | Every player gets one 60-second window to return. | With 10 seconds, each deploy would forfeit everyone. | Approved |
| 7 | Attribute weights | Hidden, like ratings. Players are told only that some attributes count more than others. | Keeps scoring a surprise. In a simulation with similar weights, hiding them barely changed how often the better player won. | Approved |
| 8 | What "best pick" means | The pick furthest above the pool average for that attribute, times its weight. | Using the raw contribution would nearly always name the heaviest attribute. | Approved |

### Attributes

The attributes come from the columns of the character sheet. "What to rate" keeps every character rated the same way. Players see the short description, because it has to fit on a small card, and one kanji as decoration.

| Attribute | Key | Kanji | What players see | What to rate |
| --- | --- | --- | --- | --- |
| Strength | `strength` | 力 | Raw physical power | Raw physical power |
| Speed | `speed` | 速 | How fast they travel | Movement speed: how fast the character travels |
| Durability | `durability` | 耐 | How much they can take | How much damage they can take and keep going |
| Combat Skills | `combatSkills` | 武 | Fighting technique | Hand-to-hand and weapon technique, without special powers |
| Abilities | `abilities` | 技 | Special techniques | Power and range of their special techniques |
| Support | `support` | 援 | Healing and teamwork | Healing, emotional support, boosting allies' power, and teamwork |
| Trash Bin | `trashBin` | 敗 | How often they lose | How often they lose. For now a high rating adds to the score, like every other attribute. |
| IQ | `iq` | 知 | Knowledge and planning | Knowledge, planning and deduction outside a fight |
| Battle IQ | `battleIq` | 戦 | Tactics in a fight | Tactics and adapting during a fight |
| Aura | `aura` | 気 | Charisma and presence | Charisma and presence. A hero who fills the room is near 100, and one nobody notices is 10 to 20. |

The repository is public, so `server/src/config/game.ts` holds only equal placeholder weights. The final ones come from `ATTRIBUTE_WEIGHTS` in `.env`, which is never committed. Without that line, all attributes count the same. At start-up the server says which of the two it uses, never the numbers.

The count and weights live in one config file, so changing them touches no game code. A new attribute also needs a column in the character sheet, with a rating for every character. The kanji and the short label, such as STR, aren't part of a match, so they are never saved and aren't in `room_state`. The short label is 2 or 3 capitals, and stands in for the name above the vote's pictures on a phone.

## Architecture

Every change to a match goes through the room service, whether it starts from a click, a timer or a lost connection.

```mermaid
flowchart LR
  browser[Browser] -- requests + session token --> handlers[Socket handlers]
  handlers --> service[Room service]
  timers[Timers] --> service
  service <--> rules[Game rules: pure functions]
  service <--> rooms[Live rooms in memory]
  service --> view[Public view: allowed fields only]
  view -- room_state after every change --> browser
  service <-- load at startup, save after each turn --> mongo[(MongoDB)]
  cloudinary[Cloudinary images] --> browser
```

The game rules are plain functions with no sockets, database or clock inside them. That lets the tests play whole matches in milliseconds.

### Choices and trade-offs

| Choice | Why | What it costs, or what was rejected |
| --- | --- | --- |
| Live matches in memory, MongoDB as the backup | A turn completes in one step, with no database wait in the middle | Limits you to one server process. Reading and writing MongoDB on every action would need atomic updates instead. |
| All characters loaded at startup | Starting a game needs no query, so two fast clicks on Start cannot race | Rating edits need a server restart |
| One full `room_state` after every change | Refresh, reconnect and normal play all use the same path | About 17 KB for the largest update, and 200 to 800 KB per player for a full 4-player match, depending on the mode. Separate small events are lighter, but missing one leaves a screen wrong. |
| Broadcast first, then save | Players never wait for the database | A crash can lose the latest turn, which is then replayed |
| Zod checks every incoming payload | Mongoose alone let `{"$ne": null}` through as a query in testing | One added library, the only one the running app needs beyond your stack |
| No Nginx, no Redis | The host handles HTTPS and WebSockets, and one process needs no shared store | Add Redis only when one process is no longer enough |
| TypeScript in both apps | The server and browser share one definition of every payload, so a wrong field name is caught before the app runs | New syntax to learn. Keep to basic types. Types disappear when the code runs, so Zod still checks real input. |

### Frontend

- **Routes:** `/` for landing, create and join, `/profile` for a signed-in player's own account, `/daily` for their daily questions, `/tower` for a climb alone, and `/room/:code` for everything else. The room page shows the lobby, draft or results based on `status`.
- **State:** one room store in `client/src/room/` holds the latest `room_state`, the session and the connection status. No Redux is needed. Pages and components use only `useRoom.ts` from that folder, so their look can change without touching the connection. `client/src/account/` holds who is signed in the same way, and they use only `useAccount.ts` from it. So do `client/src/daily/` with the daily questions and `useDaily.ts`, and `client/src/tower/` with the climb and `useTower.ts`. A test checks all four.
- **Addresses:** the store's data decides which page shows, not the address. An invite link only fills in the room code. A tab that is already in a room stays there, and the page offers to leave it for the other one.
- **Rules:** none. The server sends the list of available attributes, so the client never works it out.
- **Countdown:** starts from the `remainingMs` in each update and is only a display. When it shows 0, the pick buttons stay active until the next `room_state` arrives, because the server still accepts picks during the hidden 1.5-second buffer.
- **Images:** each one loads when its character appears, then stays cached. The page asks Cloudinary for two crops of it: 480 x 640 for cards, and 400 x 400 for small cells. At 40 KB per image, a match downloads 1.6 MB at most. Preloading a 300-character pool would cost every player about 12 MB.

## Game lifecycle

A room has six states, and only the server moves it between them.

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> in_progress: host starts
  lobby --> closed: empty, or idle 30 min
  in_progress --> voting: all profiles full, 2 or more players left, in a mode with a vote
  in_progress --> clash: all profiles full, 2 or more sides left, won by a Clash
  in_progress --> finished: one player or team left, or all full with no vote or Clash
  voting --> finished: everyone who hasn't left voted, or 30 seconds
  clash --> finished: the last round, or everyone here pressed Skip
  in_progress --> abandoned: nobody left
  finished --> in_progress: host starts a rematch
  finished --> closed: 10 minutes after the last change
  abandoned --> closed: after 10 minutes
  closed --> [*]
```

1. **Create.** The host sends a username. The server makes a 6-character room code, a player ID and a secret session token. Room codes leave out 0, O, 1, I and L, because they look alike.
2. **Join.** Friends enter the code and a username. Each gets their own ID and token. Seats follow joining order. When someone leaves the lobby, everyone behind them moves up one seat, so there are no gaps.
3. **Configure.** The host sets the mode, how to win, the seat count, the turn timer and the anime categories. Everyone sees each change. In a Team duel, and in a Mega draft or a Bid war of 2 against 2, players choose their team.
4. **Start.** The server checks the mode's players, which for Normal is at least two connected players, and the mode's number of eligible characters in the chosen categories: 10, or 30 for a Mega draft or a Bid war. Someone who is reconnecting is included, with a fresh 10 seconds to return before they forfeit. It then locks the settings and freezes a copy of the attributes and weights.
5. **Draft.** The server deals the next character from the match's deck, shows it to everyone and starts the timer. The active player picks, or the server picks for them. In Normal, seat 0 goes first, then the next seat with an unfilled profile. A Mega draft deals nothing: 30 cards lie open, everyone looks at them for 15 seconds, and then each player chooses one on their turn. See [Mega draft](#mega-draft). A Bid war has rounds instead of turns: both sides bid at once for the first pick of two cards. See [Bid war](#bid-war).
6. **Finish.** When every remaining player has a full profile, the server calculates scores and ranks the players, but keeps them back.
7. **Vote or Clash.** Everyone guesses who won, for up to 30 seconds, and then the results are shown. A walkover skips this, and so do a Team duel, a Mega draft and a Bid war. See [Friends' vote](#friends-vote). A match won by a Clash has no vote: its attributes fight one round at a time instead, and then the results are shown. See [Clash](#clash).
8. **Rematch.** After a finished match, players can press Play again, and the host can start a new match in the same room. See [Rematch](#rematch).
9. **Close.** The room stays open for 10 minutes so players can refresh the results and get ready for a rematch. The 10 minutes count from the last of these: the match ending, the vote or the Clash ending, a Play again, an undo, or a change to the next match. A lobby closes at once when it is empty, or after 30 minutes with no join, leave or settings change. The server checks once a minute, so closing can come up to a minute late. The saved match stays in MongoDB for 30 days.

### The deck

In Normal and a Team duel, characters come from a deck, one per turn. A Mega draft has no deck. It lays out 30 open cards instead: see [Mega draft](#mega-draft). A Bid war deals two cards from the deck in every round, and never a character twice, because it needs 30 characters and deals 20.

- **The first deck:** when the match starts, the server puts every character in the chosen categories into the deck once. It shuffles them with Fisher–Yates and `crypto.randomInt`, so every character has the same chance on every turn, whichever anime it comes from.
- **No repeats while it lasts:** a character comes back only after the whole deck has been dealt.
- **The next deck:** the server then shuffles all of them again. Its first 5 are never any of the last 5 dealt, so a character can't come straight back. A group under 10 keeps away half its size, rounded down. The lobby needs at least 10 characters, so only tests have such small groups.
- **A rematch:** its first deck is the whole group shuffled again, including the characters of the last match. Its first 5 are never any of the last 5 dealt, as with every next deck. After a Mega draft, the last 5 cards taken count as the last 5 dealt.
- **A turn with no pick:** a character shown on a turn that ends without a pick, because its player forfeited, still counts as dealt.
- **Private:** the deck's order would tell players what comes next, so it never leaves the server. `room_state` names only the current character and the picks already made.
- **Saved with the match:** a restart deals the same characters in the same order. A character taken out of the game while the server was down is skipped, and one added joins the next deck. A match saved before decks existed starts a new one.

Until 23 December 2026, each turn drew independently from the whole group, so a character could come up two or three times in one match.

### Friends' vote

After the last pick, everyone guesses who won before the scores are shown. It is only a guess: the scores alone decide who wins.

- **When:** after a match played to the end, if at least 2 players haven't forfeited. A walkover, an abandoned match, or a match with only one player left who hasn't forfeited goes straight to the results.
- **The page:** "Who do you think won?" shows every team's picks, with the moon as the 30-second timer. A forfeited player's team is shown faded and can't be voted for.
- **One vote each:** every player who hasn't forfeited sends `cast_vote { choiceId }` with the `playerId` of the team they think won. Their own team is allowed. A new vote replaces the old one until the vote ends. Not voting is allowed.
- **Secret ballots:** everyone sees who has voted, never for whom. `room_state` lists only the IDs of the players who voted. The page remembers its own vote in `sessionStorage`, as it does its flags.
- **The end:** when every player who hasn't left has voted, or after 30 seconds.
  - A player who lost the connection may come back, so the vote waits for them until the 30 seconds run out.
  - A player shown as offline doesn't hold it up: one who pressed Leave, or who dropped with a full profile before the last pick.
  - Until 25 December 2026 it waited only for connected players.
- **Nothing about the result before it ends:** while it is open, `room_state` has no scores, ranks, winners, or best and weakest picks, and no win, lose or tie sound plays. The schema refuses a `room_state` that is `voting` and has results.
- **No forfeits:** all picks are made, so a player who leaves or loses the connection keeps their result. One who leaves shows as offline at once. One who drops shows as reconnecting, and the 2-minute hold of the results page starts. See the table in [Rematch](#rematch).
- **The result:** each score tile shows how many votes that team got. The sentence goes by the team or teams with the most votes. In a draw, every winner counts as having won.
  - "The vote got it right." All of them won.
  - "The vote got it wrong." None of them won.
  - "Split vote." A winner shares the most votes with a player who didn't win.
  - "Nobody voted."
  - One function, `findVerdict` in `server/src/domain/vote.ts`, decides this. The sample pages for the screenshots use it too.
  - Until 25 December 2026 it counted every vote instead: right if more votes went to a winner than to the others.
- **Votes never change the score,** the ranks or anything saved about the picks.
- **A reload** shows the vote again, with the time left and the page's own vote.
- **A server restart** keeps the votes cast so far, and the vote gets 30 seconds again. Everyone in the ranking is then returning, so it waits for all of them, and ends early only once every one of them has voted.
- **Rematches:** each match has its own vote. Play again appears only once the vote is over.
- **Refused during the vote:** Play again and Start rematch get `GAME_NOT_ACTIVE`, and flags `NOT_ON_RESULTS`, because there are no results yet.
- **Requests:** `cast_vote` counts towards the limit of 10 events per second.
- **Sounds:** a friend's vote plays `friend-pick`, once for each friend. Changing a vote plays nothing, and the player's own vote is only its button click. The music stays at the match level until the results.

### Emoji reactions

During a match, in every mode, and on its vote, Clash and results, a player can send one of six emoji: 😂 😱 🔥 💀 👏 😭. Never in the lobby, and there is no text chat.

- **Who sees it:** everyone in the room, beside the sender's name, for about 3 seconds. A new one replaces the sender's last.
- **Who can send:** a player still in the room. Someone who forfeited or left gets `NOT_IN_ROOM`, and the lobby `GAME_NOT_ACTIVE`.
- **How often:** one every 2 seconds per player, checked by the server. Too soon gets `RATE_LIMITED`. Each request also counts towards the limit of 10 events per second.
- **Only the six:** the list is `reactions` in `server/src/config/game.ts`, and `/api/config` sends it. Anything else gets `INVALID_PAYLOAD`. The server sends its own copy of the emoji, never what the browser sent.
- **Nothing is saved:** not in the match, not in the log, and not sent again after a reload or a restart. A reaction changes nothing in the room, so no `room_state` goes out. After a restart everyone can send at once.
- **Hiding:** each player can hide other players' emoji for themselves. Their own still show. The browser remembers it.
- **No sound.**

### Rematch

After a finished match, the results page offers a rematch in the same room. A match played to the end offers it once the vote is over. An abandoned match offers none, because nobody is left in it.

- **Play again:** every player still in the room has a Play again button, which sends `set_rematch_ready { ready: true }`. Everyone sees who is ready at once. I’m not ready sends `ready: false` and undoes it. A player who forfeited has already left the room.
- **The next match:** it starts with the same room code, names, mode, anime and turn length. Only the host can change the anime and turn length, with `update_lobby_settings` and the lobby's checks, and sometimes the mode (below). The seat count can't change, because the rematch has only the players who are ready. A Mega draft and a Bid war are the exceptions: see [Mega draft](#mega-draft). Everyone on the results page sees the next match's settings, updated live.
- **The next match's mode:** `rematch.modes` lists the modes the host can choose now, the next match's own first. A mode with fixed seats needs exactly that many players still here, and any other mode is always open. So the host can change a Team duel to Normal at any time, also with all 4 still there, and Normal to a Team duel only when exactly 4 are here. A Mega draft and a Bid war need 2 or 4 players still here. Anything else gets `INVALID_SETTINGS`. Normal keeps 4 seats. If someone comes back after the host made the next match 1 against 1, the host can still change everything else, and a mode without fixed seats has a place for everyone again. The finished match keeps its own mode. The page names the next match's mode only when it differs: "Next match: Normal, 15-second turns, all anime".
- **The next match's players:** the server keeps a lineup of the players still here, in the next match's order and with its teams. "Still here" means in the ranking and not gone: a player who is reconnecting keeps their place. It starts as the finished match's players, in their order and teams. A player who leaves or runs out of time is taken out. One who comes back is added again: without teams in their old place in the order, with teams at the end of the team that has room. When the host changes the mode, the lineup goes back to the finished match's order, and a Team duel makes its teams as the lobby does. The room's own list of players stays as the finished match had it, so that match never changes.
- **Start rematch:** only the host can start it, and only once they are ready themselves. It counts the players who are ready and connected right now, and needs at least 2, including the host. A ready player who is reconnecting is left out, the same as one who isn't ready. It also needs the mode's number of characters in the chosen anime: 10, or 30 for a Mega draft or a Bid war.
- **Who plays:** only those players, in the lineup's order without gaps. In Normal that is their old seat order, and in a Team duel the next match's teams. Everyone else's seat is freed. Their page gets `session_ended` with `REMATCH_STARTED`, keeps showing the results with "The rematch started without you.", and offers Make a new room. Their token no longer works in this room.
- **Pressed twice:** starting has no `await`, so a second click finds the new match running and gets `GAME_ALREADY_STARTED`. Only one match starts.
- **Fewer than 2 players left:** the page says "Nobody else is here for a rematch." and offers Make a new room.
- **The deck:** see [The deck](#the-deck). Characters from the last match can come up again. A Mega draft lays out 30 fresh cards.
- **A new saved match:** the rematch gets a new game ID and its own document, with `matchNumber` one higher. The finished match's document is written first, exactly as it ended, and never changes again.
- **Requests:** `set_rematch_ready` and `start_rematch` count towards the same limit of 10 events per second as every other event.
- **Sounds:** the rematch plays `match-start` like any match. The music goes on without starting again.

On the results page a player has more time to come back than during a match, because nobody is waiting for their turn:

| Situation on the results page | What the server does |
| --- | --- |
| A player drops | Holds their place for a rematch for 2 minutes. Their ready mark stays. |
| They return within 2 minutes | Nothing has changed for them |
| The 2 minutes run out | They lose their place for a rematch and their ready mark, and everyone gets `player_left`. They stay in the ranking. |
| A player leaves | The same, at once |
| The host drops | After 10 seconds the role moves to the connected player with the lowest seat. The old host keeps their place for the 2 minutes. If they return within the 10 seconds, they stay host. |
| The host leaves | The role moves at once. If nobody else is connected, it goes to the first player who comes back. |
| The server restarts | Everyone gets 2 minutes to return, and the host 10 seconds to keep the role. The ready marks and the next match's settings, players and teams are saved, so they come back too. |

During a match the 10 seconds stay as they are.

## Modes

The host chooses how to play in the lobby. Normal is the default, then come Team duel, Mega draft and Bid war. Every rule that differs between modes is in that mode's own file, so a mode's rules are in one place:

- `server/src/domain/modes/normal.ts`: Normal
- `server/src/domain/modes/teamDuel.ts`: Team duel
- `server/src/domain/modes/megaDraft.ts`: Mega draft
- `server/src/domain/modes/bidWar.ts`: Bid war. Its rounds, bids and coins are in `server/src/domain/bidWar.ts`.
- `server/src/domain/modes/sides.ts`: the rules that a Team duel, and a Mega draft or a Bid war of 2 against 2 share: how teams take turns, end and are ranked
- `server/src/domain/modes/index.ts`: the list of modes, in the order the lobby shows them
- `server/src/domain/modes/types.ts`: the list of rules that every mode fills in

The rest of the game asks the match's mode whenever these differ. Everything else is the same in every mode: the timer, the 10 seconds to return, the score formula, flags and the rematch.

### The list of rules

| Rule | Normal | Team duel | Mega draft | Bid war |
| --- | --- | --- | --- | --- |
| Name and description in the lobby | "2 to 4 players. Each builds their own character." | "2 against 2. Each team builds one character, and teammates take turns." | "30 cards lie open. 1 against 1 or 2 against 2." | "Bid in secret for the first pick." |
| Seats | The host chooses 2, 3 or 4 | Always 4 | The host chooses 1 against 1 (2 seats) or 2 against 2 (4 seats), never 3 | As in a Mega draft |
| Players a match needs | At least 2 connected | Exactly 4 connected, 2 on each team | Every seat filled by a connected player, 2 on each team in 2 against 2 | As in a Mega draft |
| Characters a match needs | 10 in the chosen anime | 10 | 30 | 30 |
| Turn length when the host chooses the mode | Stays as it was | Stays as it was | 20 seconds. The host can change it. | 15 seconds, for every step of a round. The host can change it. |
| Teams | None. Each player builds their own character. | Two teams of 2, and each team builds one character | None in 1 against 1. Two teams of 2 in 2 against 2. | As in a Mega draft |
| How a player gets a card | Dealt one at a time, from the match's deck | Dealt one at a time, from the match's deck | Chosen from 30 open cards, after 15 seconds to look at them | In every round two cards are dealt, one open and one face-down. Each side gets one, and the higher bid picks first. |
| A newcomer's team | None | Team 1 if it has a free seat, otherwise Team 2 | None in 1 against 1. As in a Team duel in 2 against 2. | As in a Mega draft |
| Who plays next | The next seat with something left to fill | See [Team duel](#team-duel) | See [Mega draft](#mega-draft) | Both sides at once. In a team, the players take turns by round. |
| Suggestions | None | The picker's teammate may suggest a free attribute | In 2 against 2, the picker's teammate may suggest an open card | In 2 against 2, the teammate may suggest a bid, a card or an attribute. Only their own side sees it. |
| When time runs out | A random free attribute of the player's build | The teammate's suggestion, or a random free attribute of the team's build if there is none | The teammate's suggested card, or a random open card, goes into a random free attribute | The last amount set is the bid. The card and the attribute are the teammate's suggestion, or random without one. |
| When the match ends | Every player left has a full profile, one player is left (walkover), or nobody (abandoned) | Both teams' builds are full, one team is left (walkover), or nobody (abandoned) | As in Normal in 1 against 1, and as in a Team duel in 2 against 2 | As in a Mega draft |
| Results | Each player ranked by score | Each team ranked by its build's score | As in Normal in 1 against 1, and as in a Team duel in 2 against 2 | As in a Mega draft |
| Vote | Yes | No. The results come straight after the last pick. | No | As in a Mega draft |
| [Luck or skill?](#luck-or-skill) on the results page | How well each player placed their cards, and how lucky the cards were | The same for each team | Only the placing, because players choose their cards | As in a Mega draft |
| The next match may change to it on the results page | Always | When exactly 4 players are still here | When 2 or 4 players are still here | As in a Mega draft |

"How a player gets a card" has two values: dealt one at a time from a deck, or chosen from open cards. A mode with open cards also says how many lie open, and how long everyone looks at them before the first turn.

### Team duel

- **The lobby:** the host switches the mode to Team duel. It always has 4 seats, and the host can't change that. Seats 1 and 2 are Team 1, and seats 3 and 4 Team 2. Switching the mode arranges everyone this way again. A newcomer takes Team 1's free seat first, then Team 2's.
- **Switching teams:** until the match starts, any player can send `switch_team { wants: true }`, in the lobby and, for the next match, on the results page. If the other team has a free seat, they move there at once, after whoever is already in it. If it is full, they show as "Wants to switch", and swap places as soon as a player on the other team asks too. Each then takes the other's place in their new team's order. With two waiting on one team, the one in the lower seat swaps first. `wants: false` stops waiting. When a seat on the other team is freed, a player waiting for it takes it. Switching the mode clears every wait.
- **Starting:** only with 4 connected players, 2 on each team. Otherwise `start_game` returns `TEAMS_NOT_READY`.
- **The order of play:** Team 1's first player, Team 2's first, Team 1's second, Team 2's second, then round again. A team's first player is the one in the lower seat. So with 10 attributes there are 20 turns, and each player places 5 cards. With 9, each team's first player places one card more.
- **A pick:** the card goes into any free attribute of the team's build. A slot that a teammate filled is taken for both.
- **Suggestions:** while a player picks, their teammate can tap a free attribute of the team's build to suggest it, with `suggest_attribute`. Tapping another changes it, and tapping it again takes it back. Only the picker's teammate can suggest, and only while they are still playing. Everyone sees the suggestion, the other team too. The picker decides, and may take any free attribute. Each new turn starts without a suggestion. It is saved with the turn, so a reload or a restart keeps it. A teammate who forfeits takes it with them.
- **Time runs out:** the server takes the teammate's suggestion. With no suggestion, it fills a random free attribute of the team's build.
- **Leaving:** the 10 seconds to return stay as they are. A player who forfeits keeps their picks in the team's build, and their teammate takes all the team's remaining turns. If they forfeit on their own turn, the turn goes to the teammate with a new card. If both players of a team forfeit, the other team wins by walkover, with no scores. If the only players left on that team are reconnecting, the walkover waits for one of them to return.
- **Results:** the same score formula, on the team's 10 picks. The higher score wins, and equal scores are a draw. Teammates share their team's rank, score, and best and weakest pick. A player who forfeited is listed without a rank and doesn't win, even if their team does. The page shows both teams, their players and who placed each card, and never a rating.
- **No vote:** the results come straight after the last pick.
- **Flags** work as in Normal, on any card of either team. Teammates hear the same win, lose or tie sound.
- **Rematch:** the next match starts with the same teams. Until it starts, players can switch teams on the results page, as in the lobby. Everyone sees the next match's teams and who waits to switch, while the results keep the teams that played. Switching keeps a player's ready mark. A player who leaves frees their place, and someone waiting to switch takes it. One who comes back joins the team that has room. The rematch needs all 4 players ready and connected, otherwise `start_rematch` returns `TEAMS_NOT_READY`. The host can change the next match to Normal at any time. With fewer than 4 left, the page says "A Team duel rematch needs all 4 players.", tells the host "You can change it to Normal.", and offers Make a new room. Team 1 starts every match.
- **Saved on the results page:** the next match's lineup, with its teams and who waits to switch, so a reload or a restart keeps it.
- **Saved:** the mode, each player's team and who placed each pick, so a reload or a restart loses nothing.

### Mega draft

30 cards lie open, and two sides choose from the same cards until each build is full. It is 1 against 1, or 2 against 2 in two teams. The score decides, with no vote.

- **The lobby:** the host switches the mode to Mega draft and chooses 1 against 1 (2 seats) or 2 against 2 (4 seats), never 3. Switching keeps 2 or 4 seats and turns 3 into 4, so a new lobby's 4 seats start as 2 against 2. Choosing it sets 20-second turns, because choosing from 30 cards takes longer. The host can change that. 2 against 2 shows the two teams with switching, as in a Team duel. 1 against 1 has two plain seats and no teams, because a random side starts anyway.
- **Starting:** every seat needs a connected player, 2 on each team in 2 against 2, and the chosen anime need at least 30 characters. Otherwise `start_game` returns `NOT_ENOUGH_PLAYERS`, `TEAMS_NOT_READY` or `POOL_TOO_SMALL`. With too few characters, the lobby says "Mega draft needs at least 30 characters. Tick more anime."
- **The 30 cards:** a fair draw from the chosen anime, with the deck's Fisher–Yates shuffle and `crypto.randomInt`, so every character has the same chance. They are shown in order of anime, then name, so they are easy to find. Only these 30 ever reach the browser, with no ratings. A taken card stays in its place, faded and marked with who took it. There is no deck.
- **Who starts:** completely random. A random side starts, and in 2 against 2 a random teammate goes first in each team. The server decides this when the match starts and saves it as the order of play.
- **The order of play:** then the sides take turns, and teammates take turns, as in a Team duel: the side with fewer picks plays next. In 1 against 1 the two players take turns. With 10 attributes there are 20 turns, so each player places 10 cards in 1 against 1, and 5 in 2 against 2.
- **The look:** for 15 seconds before the first turn, everyone sees the cards and who starts: "You start.", "Kabir starts.", "Your team starts: Rin goes first." or "Team 2 starts: Kabir goes first.". The moon counts down. Cards can be opened large, but nobody can take one yet: there is no turn, so `take_card` returns `GAME_NOT_ACTIVE`. `room_state.look` has the time left and who starts.
- **A turn:** the picker sends `take_card { turnId, characterId, attributeKey }`. It goes through `completeTurn` like every pick, and the card goes straight into that free attribute of the player's build, or of the team's. A card that isn't open or is already taken gets `CARD_NOT_OPEN`. No card is dealt, so `turn.character` is null, and `select_attribute` gets `CARD_NOT_OPEN` too.
- **Suggestions, in 2 against 2:** while a player picks, their teammate can suggest one of the free cards with `suggest_card { turnId, characterId }`, change it, or take it back with `characterId: null`. Everyone sees it, the other team too. The picker decides, and may take any free card. Each new turn starts without one. It is saved with the turn. A teammate who forfeits takes it with them. `suggest_attribute` gets `NOT_TEAM_DUEL` in a Mega draft.
- **Time runs out:** the server takes the teammate's suggested card, or a random free card, and puts it into a random free attribute.
- **Leaving:** as in Normal in 1 against 1, and as in a Team duel in 2 against 2. A player has 10 seconds to return. One who forfeits keeps their picks, and their teammate takes the side's remaining turns. A side that everyone has left loses by walkover, with no scores. During the look the 10 seconds run as usual, and if the first player is still away when it ends, their turn starts paused.
- **Results:** straight after the last pick, with no vote. 1 against 1 ranks the two players by score, as Normal does, and equal scores are a draw. 2 against 2 ranks the teams as a Team duel does, and shows who placed each card. Best and weakest pick and flags work as in every mode.
- **Rematch:** 30 fresh cards, drawn fairly from the whole pool again, and a new random start. The last match's cards can come back. In 2 against 2, players can switch teams on the results page, as in a Team duel. Every seat needs a player who is ready and connected, otherwise `start_rematch` returns `NOT_ENOUGH_PLAYERS` or `TEAMS_NOT_READY`.
  - The host can change the next match to Normal at any time, to a Team duel when exactly 4 are here, and to a Mega draft when 2 or 4 are here. Choosing Mega draft makes it 1 against 1 with 2 here, and 2 against 2 with 4.
  - If only 2 of a 2 against 2 are left, the page says "A Mega draft rematch needs all 4 players.", and tells the host "You can make it 1 against 1." That sends `maxPlayers: 2`, the only seat change allowed on the results page: it must equal the players here. With 3 left, it tells the host "You can change it to Normal."
- **Saved:** the 30 open cards, when the look ends, the order of play, who placed each pick, and a suggested card with its turn, so a reload or a restart loses nothing. A restart during the look gives it 15 seconds again. A card taken out of the game while the server was down leaves the grid, unless someone already took it. If fewer free cards are left than picks still to make, the match can't be loaded and is abandoned.

### Bid war

In every round two cards appear, one open and one face-down. Both sides bid coins in secret for who picks first. It is 1 against 1, or 2 against 2 in two teams. All three ways to win work as in the other modes, and there is no vote.

- **The lobby and starting:** as in a Mega draft: 1 against 1 or 2 against 2, never 3, every seat filled, and at least 30 characters in the chosen anime. Choosing it sets 15-second turns, which is the time for each step of a round. The host can change that.
- **Rounds:** one per attribute, so 8 to 10. Each deals two characters from the deck, so 10 rounds show 20 different ones.
- **Coins:** each side starts with 100 (`bidWarSettings` in `server/src/config/game.ts`). Everyone sees both sides' coins. Coins left at the end are worth nothing, and the page says so in the bidding of the first and the last round.

Each round has three steps, and each step has the full turn time:

1. **Bid.** Both sides set a whole amount at the same time, from 0 up to the coins they have. They can change it until they lock it in, and locking in is final. The step ends once both have locked in. If the time runs out, the last amount set counts, or 0 if none was set. The other side sees only whether you have locked in.
2. **Pick.** Both bids show. The higher bid pays its coins and picks first: the open card or the face-down one. The other side pays nothing and gets the other card. Equal bids are decided by the server with a coin flip, and the winner of the flip picks first and pays.
3. **Place.** The face-down card has turned over for everyone. Both sides place their card at the same time in one of their own free attributes. Nobody sees where the other side placed until both have, so waiting gives no advantage.

- **The hint:** the face-down card names its anime. It counts only the characters it could still be, which are those that haven't appeared in this match. In the first two rounds of a rematch that also leaves out the last 5 dealt before it, because the deck keeps them away from its start, and players know which ones they were. If fewer than 5 of an anime are left, it shows "?" instead, because the anime would give the card away. If all the anime shown as "?" have fewer than 5 left together, the next smallest anime shows "?" too.
- **No coins left:** a side with 0 coins is locked in at 0 at once, and the page says "No coins left", so nobody waits for them. The other side can then win every round for 1 coin. That is meant: it makes overspending risky. If neither side has coins, there is no bid step, and a coin flip decides who picks first.
- **The last round:** each side has one free attribute left, so there is nothing to choose. After the pick everyone sees both cards for 3 seconds, and the server places them. This look has no hidden extra time.
- **Teams:** the two players share the coins and the build, and take turns by round. The one whose round it is bids, picks and places. If one forfeits, the other plays every round.
- **Suggestions, in 2 against 2:** the teammate can suggest an amount, a card or an attribute with `suggest_choice`, change it, or take it back. Unlike in a Mega draft, only their own side sees it, because a suggested bid would tell the other side too much. Each step starts without one.
- **Time runs out:** the card and the attribute are the teammate's suggestion, or random without one. A suggested bid never counts by itself.
- **Leaving:** a player has 10 seconds to return, as in every mode. The clock stops only if the step still waits for them, and once per side in each step. A teammate who takes over a step gets its full time, and the amount already set stays. A side that everyone has left loses by walkover, and the face-down card is never shown.
- **Results, flags and rematch:** as in a Mega draft. A rematch starts with new cards and full coins.
- **Nothing gives away a rating:** the page never suggests an amount or says how good a card is.
- **Saved:** the round with its two cards, coins, bids and suggestions, so a reload or a restart loses nothing. After a restart the step has its full time again. If too few characters are left for the remaining rounds, the match is abandoned.

#### What stays on the server

`room_state` is the same for everyone, so nothing secret is in it. What a side has set goes in its own message, `side_state`, only to the players of that side.

| Secret | Who may see it, and when |
| --- | --- |
| Who the face-down card is | Nobody, until it turns over after the pick. Until then `room_state` has only the hint: no ID, name, title or picture link. The page doesn't load its picture early. |
| The amount a side has set or locked in | Its own side at once, everyone when both have locked in |
| Where a side places its card | Its own side at once, everyone when both have placed |
| A suggestion | Its own side only |

Setting an amount or suggesting something sends the other side no message, and `room_state`'s `version` doesn't go up. Otherwise they could count the changes. The tests play the same match twice, once with a different face-down character and once with different bids, and every message the other side gets before the reveal must be the same. They also reconnect and restart in the middle of the bidding.

### Adding a mode

1. Write its file in `server/src/domain/modes/`, filling in every rule of `types.ts`.
2. Add it to the list in `modes/index.ts`, and its key to `modeKeySchema` in `shared/src/room.ts`.
3. Describe it here, with its column in the table above.

The lobby lists it by itself, from `/api/config`, and the results page offers it for the next match by the seat rule above, from `rematchModes` in `modes/index.ts`. A mode that needs something new also adds it to the list of rules, as Mega draft added open cards.

## How to win

The host chooses how a match is won, in the lobby under the mode, and for a rematch in the Next match window. It is separate from the mode, and any way of winning works in every mode: a mode decides who plays, who goes next and when the match ends, and the way of winning decides who won from the finished builds. Highest score is the default. Each way's rules are in one place:

- `server/src/domain/winRules/highestScore.ts`: Highest score
- `server/src/domain/winRules/clash.ts`: Clash. Its rounds are in `server/src/domain/clash.ts`.
- `server/src/domain/winRules/lowestScore.ts`: Lowest score
- `server/src/domain/winRules/index.ts`: the list, in the order the lobby shows it. The first is the default.
- `server/src/domain/winRules/types.ts`: the list of rules that every way of winning fills in

| Rule | Highest score | Clash | Lowest score |
| --- | --- | --- | --- |
| Name and description in the lobby | "The highest score wins." | "After the last pick, the attributes fight one by one. Most rounds won wins." | "The worst build wins: the lowest score wins." |
| Notice | None | "Clash after the last pick." in bold at the start of the status line on every turn. Not on the results, because the Clash has just shown it | "Lowest score wins." in bold at the start of the status line on every turn, in the vote and on the results |
| Who wins | The highest score. Equal scores are a draw. | Most rounds won. Equal rounds go to the higher score, and equal scores too are a draw. | The lowest score. Equal scores are a draw. |
| Ranks | Highest first: 1, 1, 3 | Most rounds first, then the higher score: 1, 1, 3 | Lowest first: 1, 1, 3 |
| Best pick | The pick that raised the score most compared with the pool | As in Highest score | The pick that lowered the score most |
| Weakest pick | The pick that lowered it most | As in Highest score | The pick that raised it most |
| [Luck or skill?](#luck-or-skill) | The best placing is the highest possible score, and strong cards are lucky | As in Highest score | The best placing is the lowest possible score, and weak cards are lucky |
| The friends' vote, in a mode that has one | Yes | No. The Clash shows who won. | Yes. It asks for the team that scored lowest. |

- **The score** is worked out the same way in every way of winning. Only the comparison changes.
- **Sounds** follow the rank, so in Lowest score the lowest score hears the win sound. A walkover and an abandoned match are the same in every way of winning.
- **Highest score stays exactly as the game was** before there were ways to win. `server/test/domain/winRules.test.ts` plays 2,400 random matches in every mode and compares their results with a copy of the old ranking code, and the Normal and Team duel baselines still send the same messages, apart from the new setting.
- **Saved:** with the match's settings and the next match's, as `howToWin`. A match saved before there were ways to win loads as Highest score.
- **The results page** names it in the Next match line unless it is Highest score: "Next match: Lowest score, 15-second turns, all anime".

### Clash

After the last pick of a match played to the end, the attributes fight one by one before the results.

- **Rounds:** one per attribute, so 8 to 10. Each round shows every side's character for that attribute for 2 seconds, then who got the point, how close it was and the points so far for 2 more. The times are `clashTiming` in `server/src/config/game.ts`.
- **Sides:** every player still in the match, or in a Team duel, and a Mega draft or a Bid war of 2 against 2, every team with a player still in it. A team's picks all count, also those of a player who forfeited. In Normal, a forfeited player doesn't take part.
- **Who gets the point:** the side whose character has the highest rating for that attribute. With 3 or 4 sides the best of them all gets it. When the best rating is shared, nobody does. In Trash Bin a high rating means the character loses often, so the more useless character wins the round, and the page says so: "The more useless character wins this round."
- **How close it was:** a label from the gap between the best rating and the next best. The gaps stay on the server, and only the label is sent.

  | Gap | Label | Phrase |
  | --- | --- | --- |
  | 35 or more | Neg diff | Not even close |
  | 20 to 34 | Low diff | Easy win |
  | 10 to 19 | Mid diff | Solid win |
  | 4 to 9 | High diff | Tough fight |
  | 1 to 3 | Extreme diff | Close call |
  | 0 | Dead even | No point |

- **Who wins the match:** most rounds won. Equal rounds go to the higher score, and an equal score too is a draw. The score and the best and weakest pick are worked out as in Highest score.
- **The order of the rounds:** the server chooses it at the end of the match, so that the result stays open as long as possible. Only who got each point matters: it tries every distinct order of those outcomes and finds the round after which one side leads and nobody can catch up or draw level. Equal rounds are decided by the score, which nobody sees yet, so they count as open. Among the orders decided latest it chooses one at random, then shuffles the rounds with the same outcome into their places. A fixed pattern would let players guess what comes next. With 10 rounds and 4 sides that is at most 113,400 orders, a few milliseconds.
- **Skip:** any player still in the match can press it, and can't undo it. Everyone sees "2 of 3 want to skip." Once every connected player still in the match has pressed it, the results open at once. Someone away doesn't hold it up.
- **Leaving:** the match is over, so nobody can forfeit during a Clash. Who leaves or drops keeps their result and still takes part, and the 2-minute seat hold of the results page starts here, as in the vote.
- **A walkover has no Clash**, and neither does an abandoned match.
- **Reload:** the page gets the round on show, with its time left.
- **Server restart:** the round on show starts again from its look, with the points so far and who pressed Skip. Everyone gets the 2 minutes of the results page to return.
- **Nothing early:** `room_state` has only the rounds already fought and the round on show, whose winner and label come only after its look. Never a later round, and not even the next attribute, because the order says something. The results, the scores and the rounds won come only once it is over. The leak tests check every message for this, and play the same match twice with ratings that give every round the same winner and label but different gaps: everything before the results must be the same.
- **Saved:** the rounds in the order they are fought, as `clashRounds`, each side's `roundsWon` in the results, and the Clash while it runs, as `clash`. A match saved before there was a Clash has none of them, and reads as having no rounds.
- **Sounds:** the card sound at each look. When a side gets the point, you hear the pick sound if it is yours, and the friend's pick sound if not. A round nobody wins is silent, and a Neg diff adds the time-up sound. The win, lose and tie sounds come with the results, as always. The theme stays at its match level.
- **Flags:** a flag on a pick after a Clash also saves what it was up against and the label of its round. See [flags](#flags).

### Adding a way to win

1. Write its file in `server/src/domain/winRules/`, filling in every rule of `types.ts`.
2. Add it to the list in `winRules/index.ts`, and its key to `winRuleKeySchema` in `shared/src/room.ts`.
3. Describe it here, with its column in the table above.

The lobby lists it by itself, from `/api/config`, in the lobby and in the Next match window.

## Turns, timer and concurrency

Clicks and timeouts both end a turn through one function, `completeTurn`, and only the first call for a turn can succeed. A Bid war has steps instead of turns: see [Steps of a Bid war](#steps-of-a-bid-war).

Each turn has a `turnId`, a number that goes up by one every turn. Every pick and every timer carries the `turnId` it was made for.

```js
completeTurn(room, { turnId, playerId, attributeKey, source })
// 1. Same pick already recorded?          -> ok (a repeated request is harmless)
// 2. Match not in progress?               -> GAME_NOT_ACTIVE
// 3. turnId is not the current turn?      -> TURN_ENDED
// 4. Manual pick from another player?     -> NOT_YOUR_TURN
// 5. Automatic: paused or not yet due?    -> TURN_NOT_DUE (the server's timer only)
//               otherwise choose a random unfilled attribute
//    Manual: attribute unknown?           -> UNKNOWN_ATTRIBUTE
//            attribute already filled?    -> ATTRIBUTE_FILLED
//            Mega draft: card not open?   -> CARD_NOT_OPEN
//    Automatic in a Mega draft: the suggested card, or a random free one
// 6. Record the pick, start the next turn or finish the match
// 7. version + 1, broadcast room_state, queue a save
```

The repeated pick is checked first because the last pick of a match also ends it. Otherwise, sending that pick twice would return `GAME_NOT_ACTIVE`.

Steps 1 to 6 are game rules. The room service does step 7.

Two codes are internal. They only answer the server's own timers and are never sent to players:

- `TURN_NOT_DUE`: a turn timer fired while the turn was paused or before its deadline.
- `GRACE_NOT_OVER`: a reconnect timer fired before the player's 10 seconds were over.

In both cases nothing changes. If the turn or countdown is still running, the room service sets the timer again.

### Why there is no mutex

Node.js runs a function to its end before starting another. Two picks can only race if the function stops at an `await` between checking and writing. `completeTurn` has no `await`, so it needs no lock.

A small per-room queue is still useful for saving. It allows one MongoDB write at a time and always writes the newest state. If you later run several servers, replace step 3 with an atomic MongoDB update that matches on `turnId`.

| Problem | What prevents it |
| --- | --- |
| Two picks in one turn | The second call has an old `turnId` |
| A click and the timeout together | Whichever runs first moves to the next `turnId` |
| An old timer firing late | It carries an old `turnId`, so it is ignored. A resumed turn keeps its `turnId`, so a timer from before the pause is stopped by the deadline check in step 5. |
| The same request sent twice | Step 1 returns ok without changing anything |
| A pick queued while offline, then sent on reconnect | It carries an old `turnId`, unless the turn is still open |

These rules were run as a throwaway model through 60,000 random matches with repeated requests, late timers, disconnects and leaves. No turn took two picks, no attribute was filled twice, and every match ended.

`server/test/rooms/soak.test.ts` does the same with the real rooms, timers and saves, in every mode and with every way to win. It adds wrong requests, second tabs, saves that fail, rematches and restarts at any moment. Every state must fit its strict schema, a refused request may change nothing, and at the end no room, timer or memory may be left. `npm test` plays 90 tables. `SOAK_TABLES=1200` plays over a thousand matches in about a minute.

### Steps of a Bid war

`completeStep` in `server/src/domain/bidWar.ts` is the only way a step ends, for clicks and timeouts alike. It has no `await`, for the same reason. Each step has a `stepId` that goes up by one with every step, and every request and timer carries the one it was made for.

```js
completeStep(match, { source, stepId, playerId, choice })
// 1. Same choice already made?            -> ok (a repeated request is harmless)
// 2. Match not in progress, or no round?  -> GAME_NOT_ACTIVE
// 3. stepId is not the current step?      -> TURN_ENDED
// 4. Manual, not this player's round, or the other side picks?  -> NOT_YOUR_TURN
//            already locked in?           -> ALREADY_LOCKED
//            more coins than the side has? -> BID_TOO_HIGH
//            attribute unknown or filled? -> UNKNOWN_ATTRIBUTE, ATTRIBUTE_FILLED
//    Automatic: paused or not yet due?    -> TURN_NOT_DUE
//               otherwise choose for every side that hasn't
// 5. Once both sides are done, start the next step or the next round, or finish the match
```

If only one side is done, the step goes on and everyone sees that this side is ready.

### Timer rules

- The server sets the deadline to the chosen 10, 15 or 20 seconds plus 1.5 seconds. The extra time covers network delay and the character reveal, and players never see it.
- The server sends `remainingMs` once per update, not every second. It leaves out the 1.5-second buffer and never goes below 0, so a 15-second turn starts at 15,000. The other countdowns also never show more than their whole time, in case the computer sets its clock back.
- When the active player disconnects, the server stores the remaining time and stops the timer. It continues from there when they return.
- Each room has one timer, set for its next deadline: the end of the turn or of a 10-second countdown. Every change replaces it, and it is cleared when the match ends or the room closes.
- If a turn and a countdown end at the same millisecond, the turn goes first. Its auto-pick may fill that player's last attribute and save their place.
- A timer that fires early is set again. A timer that is due but changes nothing is treated as an error, because setting it again would loop.
- A turn can pause once. After a second disconnect in the same turn, the timer keeps running. A turn that starts paused has used its one pause.
- The longest match is 14.3 minutes: 4 players, 10 attributes, 20-second turns. One full pause in every turn would stretch that to 21 minutes.
- In a Bid war every step has a deadline like a turn. Each side can pause a step once, and only while the step waits for them. The clock goes on once nobody holds it. The look at the last cards is 3 seconds, without the extra 1.5. The longest Bid war without pauses is 8 minutes with 15-second turns, and 10.4 with 20.

## Disconnects, forfeits and restarts

A lost player has 10 seconds to return, and nobody else loses a turn or a pick while they are away.

| Situation | What the server does |
| --- | --- |
| Active player drops | Marks them reconnecting, pauses the turn and starts the 10 seconds |
| Waiting player drops | Marks them reconnecting and starts the 10 seconds. The current turn carries on. |
| A turn reaches a player who is reconnecting | Starts the turn already paused |
| They return in time | Restores their seat and picks. A paused turn continues with the time it had left. |
| The 10 seconds run out | Marks them forfeited. If it was their turn, the turn ends with no pick and the next seat plays. |
| A forfeited player tries to return | Refuses with `FORFEITED`, for this match only |
| A player with a full profile drops or leaves | Shows them as offline, with no countdown. They stay in the ranking. |
| A player drops on the results page | Holds their place for a rematch for 2 minutes. See [Rematch](#rematch). |
| A player drops or leaves during the vote | The same as on the results page: no forfeit, and their result stays. The vote waits for one who dropped. See [Friends' vote](#friends-vote). |
| An auto-pick fills the last attribute of a reconnecting player | Cancels their countdown and shows them as offline. They stay in the ranking. |
| One player is left and connected | They win by walkover |
| One player is left, offline with a full profile | They win by walkover at once. They have no countdown to wait for. |
| One player is left but also reconnecting | Waits for their 10 seconds. They win if they return, and the match is abandoned if not. |
| A player drops during a Mega draft's look at the cards | Their 10 seconds run as usual. If the first player is still away when the look ends, their turn starts paused. |
| A player drops in a Bid war | Their 10 seconds run. The step pauses only if it still waits for them, and once per side. |
| A player drops in the lobby | Keeps their seat and name for 10 seconds, then frees them |

### Detecting a drop

Socket.IO's default heartbeat can take 45 seconds to notice a lost signal, which would make the 10-second rule meaningless. Set `pingInterval` and `pingTimeout` to 5,000 ms each. In a local test, a silent drop was then noticed in 6 to 9 seconds. Closing or refreshing a tab is noticed at once.

Set the client's `reconnectionDelayMax` to 2,000 ms as well. The default lets it wait 5 seconds between attempts, which wastes half the window.

### Host transfer

The host role matters in the lobby and on the results page, where the host changes the next match and starts the rematch. Settings lock while a match is played. When a host leaves or runs out of time, the role moves to the connected player with the lowest seat number. During a match, forfeited players are skipped. If nobody is left, the role stays where it was. In a lobby where everyone else is reconnecting, the lowest remaining seat gets the role. On the results page, the role moves once the host has been away for 10 seconds, though they keep their place for 2 minutes. Nothing else in the room changes.

### When something goes wrong

If a pick, a leave, a lost connection or a timer throws an error while changing a match, the server logs it and closes that room. Its players get `session_ended` with `ROOM_CLOSED`. The match may be half-changed, so trying again isn't safe, and doing nothing could leave it frozen. Other rooms are not affected.

### Server restart

1. On shutdown, the server stops taking requests and saves every match before it exits. It waits 10 seconds at most, and tries a failed save again after 1, 2 and 4 seconds. Closing the connections starts no countdowns.
2. On startup, it loads matches still in progress that were saved in the last 10 minutes, and finished matches whose results page had a change in the last 10 minutes, so their results and rematch stay open. Older live matches are marked abandoned. Abandoned matches are not loaded. A room that played a rematch has a document for each match, and only its newest comes back.
3. Each loaded live match starts paused, and every player who still has attributes to fill gets 60 seconds to return. On a finished match's results page, everyone gets 2 minutes, and the host 10 seconds to keep the role. A vote that was still open gets 30 seconds again, with the votes cast so far. A Mega draft still in its look at the cards gets the 15 seconds again. A Bid war's step waits for the players it needs, then has its full time again, with the bids already set or locked in.
4. When the active player returns, their turn restarts with full time. It has used its one pause.

A match is abandoned for one of three reasons. Everyone in it forfeited, an error closed its room, or a restart couldn't bring it back because it was too old, unreadable or short of characters. So abandoned doesn't always mean that the players left.

The order at startup matters. A server that takes connections before loading the matches would answer `session_ended`, and the returning page would delete its session.

- **Port:** it opens only after MongoDB is connected and the characters and matches are loaded. Until then pages keep trying to connect.
- **MongoDB can't be reached:** the server tries again every 5 seconds with the port closed. A failed query for matches counts as this too, never as "there are no matches". A missing or invalid `MONGODB_URI` stops the server at once.
- **Characters:** the match deals from its saved deck and the current characters in its categories, but keeps its saved `poolTotals` and `poolSize`. If fewer than 10 characters are left, the server logs it and marks the match abandoned. In a Mega draft, an open card taken out of the game leaves the grid unless someone took it, and the match is abandoned if fewer free cards are left than picks to make. A Bid war is abandoned if its deck has too few characters for the rounds left.
- **A match that can't be read:** the server logs it and marks it abandoned. The others still load.
- **A server that keeps crashing:** loading a match doesn't save it. If nobody returns, it still counts as too old 10 minutes after its last real change.

Tests run a real server process with a file in place of MongoDB. Only a test entry file can choose that. The real server has no setting for it. Windows ends a process at once on SIGTERM, so the test for a clean shutdown calls the shutdown function directly.

Lobbies are not saved, so a restart closes them and the host creates a new room.

### An update at the host

A host like Render starts the new server while the old one still runs, and stops the old one about a minute after the new one's port is open. Without a rule, both would play their own copy of every match. So with `HANDOVER=on`, only one server at a time holds the rooms. The two never talk to each other, only to the database. `server/src/handover.ts` has the rules, and `config/game.ts` the times.

1. The new server connects, loads the characters and then asks for the rooms, twice a second. Its port is still closed.
2. The holder says every 2 seconds that it is still here, and sees the question then. It stops its rooms, closes the connections, refuses new ones, saves every match and lets go. The connections end as if the network was gone, so the pages keep trying by themselves.
3. The new server gets the rooms, loads the matches as after a [restart](#server-restart) and opens its port. Everyone has the usual 60 seconds to return.
4. The old server goes on answering pages, because the host restarts one that doesn't. It takes no player, and changes no account and no daily question. It still takes a move in [the Tower](#the-tower), because the database lets each one count only once. If no new server is open for 3 minutes, it ends itself, and the host starts it again.

- **A crash:** a holder that has said nothing for 8 seconds loses the rooms to the next server that asks. After a clean stop nobody has to wait.
- **A server that was only frozen:** when it wakes up, it finds that another one has the rooms. It ends its matches and writes nothing more. Before a save, it asks the database first if its last word was more than 3 seconds ago.
- **While the database is away,** the matches go on. Nobody can take the rooms then either.
- **XP** can't be given twice, because each match gives an account one event.
- **Without the setting** nothing of this happens, and there is no such document.

## Player identity and reconnection

A secret token proves who a player is. A username, room code or player ID alone never does.

| Identifier | Who sees it | Lifetime |
| --- | --- | --- |
| `playerId` | Everyone in the room | The whole match |
| `token`, 32 random bytes | Only that player's browser. The server keeps a SHA-256 hash. | The whole match |
| `socket.id` | Server only | One connection |

### Where the browser keeps the token

Use `sessionStorage`.

| Option | For | Against |
| --- | --- | --- |
| `sessionStorage` | Survives a refresh. Each tab is its own player, so you can test four players in one browser. | Lost when the tab closes. Readable by injected scripts. |
| `localStorage` | Survives closing the tab | Tabs share it, so a second tab takes over the first player |
| HttpOnly cookie | Injected scripts cannot read it | Tabs share it, and browsers may block it if the site and API use different domains |

The script risk is small here. React escapes usernames by default, and a stolen token only controls one guest in one match.

### Reconnect steps

1. The browser connects and sends `{ roomCode, playerId, token }` in the Socket.IO `auth` field.
2. The server hashes the token and compares it with the stored hash in constant time.
3. If it matches, the server links the new `socket.id` to the player and cancels their 10-second timer.
4. The server sends the full `room_state`, and the page redraws from it.

If the server can't let a player back in, it sends `session_ended` with a reason:

| Reason | When |
| --- | --- |
| `FORFEITED` | The token is right, but the player forfeited this match |
| `REMATCH_STARTED` | A rematch started without this player. Their page keeps showing the results. |
| `INVALID_SESSION` | Anything else, such as a closed room, a wrong token or a lobby seat that was freed |

A missing room and a wrong token get the same answer on purpose. Otherwise a script could look for room codes by reconnecting, without the limit on joining. For `INVALID_SESSION` the page says: "We couldn't find your seat. The room may have closed."

`ROOM_CLOSED` is only for players who are connected when their room closes.

The connection stays open, so the player can create or join a room on it.

The page deletes its saved session after any `session_ended`, and after `leave_room` succeeds. Otherwise two tabs could keep replacing each other, or a player who left could be put back in the room.

The server would still let a player with a full profile return after clicking Leave, because they kept their place. In practice they can't, because their page has deleted the token. So during a match, Leave asks for confirmation and says that you can't come back.

Three details are easy to miss:

- **Two tabs:** the newest connection wins, and the older one gets `session_ended`. When that old socket closes, the server must check that it is still the player's current socket. Otherwise it starts a forfeit countdown for someone who is online.
- **Fresh credentials:** pass `auth` as a function. Socket.IO then reads the saved token again on every reconnect.
- **Version reset:** the client ignores older `room_state` versions, but must accept the first one after every connect. A restarted server may be one version behind.

## Accounts

Players can sign in, but never have to: a name and a room code are enough to play. Accounts are on only with `ACCOUNTS=on` in `.env`. Missing or anything else means off, and then the game works exactly as it did before, message for message: no cookie, no `/api/account`, and nothing in `/api/config` or on the page that mentions them. [XP, ranks and titles](#xp-ranks-and-titles) and the [daily questions](#daily-questions) have sections of their own. The plan they came from is in `docs/accounts-plan.md`.

An account has a username with a password, or Google, or both. The two are joined only on the profile page while signed in, never automatically, not even when the names are the same.

### Usernames, passwords and the recovery code

- **Username:** the same rules as a player's name, and no two accounts share one, compared in the simplified form. It can't be changed. Sign-up has to say when a name is taken, so that is the one place that tells which names exist. Such an answer counts towards the limits, so nobody can go through a long list.
- **Password:** 8 to 128 characters, and spaces count. Refused as too easy to guess: very common ones, also with only digits or signs behind them, the player's own name, and one or two characters repeated.
- **How it is saved:** Node's own scrypt with OWASP's setting for 32 MB (N = 2^15, r = 8, p = 3) and 16 random bytes of salt for each account. The setting is saved with it, so it can be made stronger later.
- **The line:** one check takes about half a second of a whole processor core, and up to 3 seconds on the small free host. So one runs at a time and four more wait, and a full line still fits into the 20 seconds that the page waits. After that the answer is "Try again in a moment". Node works them out beside the game, not in between, so a flood of sign-ins can't slow down running matches.
- **Recovery code:** 16 letters and digits, such as `K7MP-Q2AB-W4XY-Z9CD`, shown once at sign-up. Only its SHA-256 hash is saved. It works once: it sets a new password, signs out every device, disconnects Google and gives a new code. Whoever knew the old password could have connected a Google account of their own. An account made with Google gets its code with its first password. A signed-in player who lost the code gets a new one on the profile page, for the password. The old one then stops working, and nobody is signed out. `npm run accounts:recovery -- NAME` makes a new one for a friend who lost both.
- **No hints:** a wrong name and a wrong password get the same answer after the same time, and so do a wrong name and a wrong code.
- **A new password** signs out every other device. The recovery code stays the same. Someone who knew the old password could have got a code of their own with it, so the page then suggests a new one. With Google connected, it also says to disconnect it if the player didn't connect it.

### Staying signed in

- **The cookie** holds 32 random bytes and nothing else. The database has only their SHA-256 hash. `HttpOnly`: no script on the page can read it. `SameSite=Lax`: requests from other websites go without it. Over https it is also `Secure` and called `__Host-anime-draft`, which no other address can set. Browsers accept that only over https, so at `localhost` it is called `anime-draft-local`.
- **How long:** 30 days after the last visit. A visit makes it longer at most once a day, so not every visit writes to the database.
- **How many:** only the newest 10 sign-ins of an account stay. An eleventh signs out the oldest one.
- **The game's connection** reads the cookie once, when the page connects. So the page connects again after signing in or out. In a room that waits until the player has left it, because a seat has its own token.
- **The page remembers** the name, the picture and the ways to sign in in `localStorage`, only to show them at once the next time. That proves nothing, and signing out removes it.

### Only our own page

- **Why:** a browser sends the cookie whichever page asks for something. But it also says which page that was, in the `Origin` header, and a page can't change that.
- **The check:** every change to an account, and every connection to the game, must name the very address that was called, which is the `Host` header. No address has to be set up, so it also works on links that change. It is on only while accounts are, because without them there is no cookie to protect.
- **No passwords over plain http:** the server refuses every sign-in there, except on this computer itself, such as at `http://localhost:5173`. The page says why. Guests can still play there.

### Google

- **The server checks Google's ID token** with `google-auth-library`: the signature, that it was made for this game, who made it, and its times. The token also holds the player's email, name and photo. The server reads only the account ID, and saves nothing else.
- **The first time,** the player chooses a username. An account that already exists is never joined, whatever its name.
- **A new way in needs proof.** Being signed in isn't enough, because anyone could sit at that device. Connecting Google asks for the password, and counts only while that password is still the one that was checked. The first password of an account made with Google asks Google again, and the answer must be for the Google account that is connected.
- **The button** shows only on the addresses in `GOOGLE_ADDRESSES`, because Google refuses it everywhere else. There it is the main way in: the sign-in window opens with it, and the username and password are one link away.
- **Google's script** loads only when a window with the button opens, so a player who never signs in never reaches Google. Once it has loaded, it also sets a small cookie of its own, `g_state`.
- **Its errors are never logged,** because the library quotes the whole token in them.

### Accounts in a room

- A signed-in player enters with the account's name, whatever the message says. A page that shows no account says `asGuest`, so that a cookie from another tab never names the player.
- One account can't hold two seats in one room. A second tab can still join as a guest.
- Guests may use an account's name. If a guest in the room already has yours, the page says so, and you can play as a guest under another name.
- Returning to a match never waits for the account check, so a slow database costs nobody a seat. Creating or joining a room waits at most 4 seconds. Then the player can try again or play as a guest.
- `room_state` gives every signed-in player a rank, and a title if they show one. So it says who is signed in, but never their account ID, XP or level.

### Deleting an account

It needs the password or Google again, and the player can't be in a room. It removes the account with its XP and titles, every sign-in, what each match gave the player, their daily questions, their climb in the Tower, and the name and account ID in saved matches, which then say "Deleted player". Matches that others are still looking at change at once. The last way to sign in can't be taken away on its own.

## XP, ranks and titles

Signed-in players collect XP, in matches, with the [daily questions](#daily-questions) and in [the Tower](#the-tower). It changes nothing in the game, and nobody's chances of winning. Guests get none and hear nothing about it. The rules are in `server/src/xp/`, and their numbers in `xpSettings` in `server/src/config/game.ts`.

### XP

This is about matches.

- **How much:** 20 XP for playing to the end, and 30 more for winning or sharing first place.
- **Who:** a player with at least one opponent, not a teammate, who was signed in with another account. An opponent who left early still counts as one.
- **Someone left:** they get nothing. Those who stayed get XP if at least half of their own slots are filled, in a team the team's slots. Someone who leaves with a full build keeps their result, and gets XP.
- **Idle:** no XP for a player if the server placed more than half of the cards they had to place.
- **10 a day:** only the first 10 matches a day against the same account give XP. With several opponents, one who is under 10 is enough. Only matches that gave XP are counted. The day is the one the match ended on, and it starts at midnight India time.
- **When:** when the results open. Straight after the last pick it would give away the winner before the vote or the Clash. If everyone leaves during those, it comes when their time is up.

### Levels and ranks

Level L starts at 25 × L × (L − 1) XP: level 2 at 50, level 5 at 500, level 10 at 2,250, level 20 at 9,500 and level 50 at 61,250. There is no highest level.

| From level | 1 | 5 | 10 | 15 | 20 | 30 | 40 | 50 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Rank | Rookie | Challenger | Rival | Ace | Captain | Master | Legend | Mythic |

### Titles

| Title | How to earn it |
| --- | --- |
| Unlucky Genius | Win with very unlucky cards, by the label in "Luck or skill?" |
| Perfect Fit | Place your cards at 95%, or at 100% in a Mega draft, where players choose their cards |
| Broke Billionaire | Win a Bid war after having 0 coins with at least 3 rounds left: after round 7 of 10, or earlier |
| No Mercy | Win a Clash and at least 2 Neg diff rounds in it |
| Trash Collector | Win 5 matches with Lowest score |
| By a Hair | Win by less than 1 point. Not in a Clash, where rounds decide, and not in a draw |
| So Close | Lose 3 matches by less than 1 point each. Not in a Clash |
| Big Brain | Get all 5 daily questions right on 5 days, not necessarily in a row |
| Final Boss | Clear floor 10 of [the Tower](#the-tower) |

- **A secret title** comes for beating the last floor of [the Tower](#the-bosses-above-floor-10), once, and only to a signed-in player. Its name is only in `SECRET_TITLE` in `.env`, and its key is `secret`. Without that setting nobody gets it, also not later. Then a server whose sheet has bosses warns in its log when it starts.
- **Who learns the secret title's name:** a player who has it, in the Tower's news and on their profile, and everyone in a room where they show it. `/api/config` doesn't have it, and nobody else's profile says that there is one.
- A title from a match needs what XP needs: a signed-in opponent, half of the slots filled, and not idle. It also counts after the tenth match of the day.
- Teammates share a build, so they share its titles.
- A player chooses on the profile page which one shows, or none. A new one never shows by itself.
- For titles that take several matches, the page doesn't say how many are done. It would tell a player that a match was that close.

### Matches and wins

The profile counts matches and wins for each mode. Every finished match counts, also against guests, because only the player sees the numbers. For someone who left, it counts as a match without a win. A match that everyone left doesn't count.

### How XP stays right

1. The account is tied to the seat when it is taken, and saved with the match.
2. A finished match is saved with `xpDue: true`.
3. When the results open, one database transaction for each account adds the XP, the titles and the record, together with an entry in `xpEvents`. The entry's ID is the match plus the account. A second try finds it and adds nothing.
4. Matches are handled one at a time, so two that end together can't both be a player's tenth.
5. If the database doesn't answer, the page says "Your XP can’t be saved yet. It comes later." The server tries again after 1, 2, 4 and up to 30 seconds, also once the room has closed.
6. Then `xpDue` becomes false. At start-up, the server finishes every match that still has it.

Two titles need "Luck or skill?". If that isn't ready when the results open, the XP waits up to 1 second for it.

The daily questions add their XP in another way: see [How it stays right](#how-it-stays-right). So does [the Tower](#xp-and-the-record).

## Daily questions

Every signed-in player gets 5 questions a day, such as "Who has more Speed?", with two characters to choose from. They are at `/daily`, and only there while accounts are on. The rules are in `server/src/daily/`, and their numbers in `dailySettings` in `server/src/config/game.ts`.

### The questions

- **Drawn for each player:** the server picks them at random with `crypto.randomInt` when the player presses Start for the first time that day. It saves all five with their right answers before it sends the first one. The names and pictures are saved too, so importing a new sheet can't change a question halfway.
- **1 easy, 2 medium and 2 hard,** by how far apart the two ratings are: at least 35, 20 to 34, and 10 to 19. They come in a mixed order, and nobody hears which kind a question is.
- **Five different attributes and ten different characters.** Characters marked Hidden never appear.
- **Left or right** is a coin flip of its own, so the place of a character says nothing.
- **The words** come from the attribute: "Who has more Speed?" unless `question` in `config/game.ts` says it in another way. Trash Bin asks "Trash Bin: who loses more often?", because a high rating is no compliment there.
- **Too few characters:** if no five such questions can be found, the page says so.

### Answering

- **15 seconds each,** counted by the server from the moment it first sends the question. A reload or a second tab shows the same question with the time that is left. As in a match, 1.5 seconds more pass before an answer is too late.
- **One try.** Only the first answer counts. No answer in time counts as wrong.
- **One at a time:** the next question comes only after the current one is over, and when the player asks for it. So there is time to breathe in between.
- **What the player hears:** only right or wrong, never a number or how close it was. If the time ran out, the page doesn't say who was right.
- **XP:** 10 for each right answer, and 20 more for all 5. It comes at once, so a day that isn't finished keeps what it gave.
- **The day** starts at midnight India time, by the server's clock. Questions that aren't answered by then are gone. A page that was open gets the new day.

### "This feels wrong" about a question

After an answer, the player can say that it should be the other way round, and take it back. The server also counts how often players choose the character that the sheet rates lower. Both are counted for each character and attribute, without saying who answered, and neither ever changes a rating.

`npm run flags` writes them to `server/data/daily-questions.csv`, which git ignores, but only characters that players see differently: how many answers there were, how many players ranked the character higher or lower than the sheet, and how many said it should be higher or lower. A question without an answer counts nowhere.

### How it stays right

- **One step:** one database transaction saves the answer, its XP and a new title together. So there is never an answer without its XP, and never the XP twice, also with two tabs, a repeated message or a restart.
- **Every request names its day and its question.** A page that is behind can't start or answer another one by accident.
- **No message before an answer depends on the right one.** A test plays the same day twice with the right answers swapped, and compares every message. An answer for a character who isn't in the open question is refused. For a question that isn't open yet, any answer gets the same reply, so nobody can find out who comes next.
- **If the database can't be reached,** the page says "That didn’t work right now. Try again." The time of an open question runs on.

## The Tower

A climb for one player, for when no friends are online. It is at `/tower`, for guests too, and also with accounts off. It uses no room, no socket and no timer: the page sends plain requests, and the server decides everything. The rules are in `server/src/tower/`, and their numbers in `towerSettings` in `server/src/config/game.ts`.

### The draft

- **One random card for each attribute,** one at a time, from every character in the game, as in a match with all anime. The player puts each into a free attribute. There is no time limit and no swap.
- **The next boss is on show all the time,** from the first card on.
- **No character comes twice among the cards and on floors 1 to 10,** not as an opponent and not as a boss. Above floor 10 anyone can come again, because the bosses there are the same in every run.

### The floors

Floors 1 to 10 are the normal ones, and everyone who waits there is drawn for each run. All characters stand in a list by their weighted score, the weakest first. Each floor draws its opponents from one part of it. The numbers were tried with the real ratings.

| Floor | 1 | 2 | 3 | 4 boss | 5 | 6 | 7 boss | 8 | 9 | 10 boss |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| From-to, in % | 5-35 | 25-55 | 45-75 | 72-92 | 35-65 | 50-80 | 72-95 | 50-80 | 60-90 | 85-100 |
| Characters per opponent | 1 | 1 | 1 | 1 | 2 | 2 | 2 | 3 | 3 | 3 |

- **Three opponents** wait on a floor, and the player chooses one. A boss waits alone.
- **A fusion** of two or three characters, such as "Goku × Light Yagami", fights with its best character in every attribute.
- **Too few unused characters in a part:** it grows by one character at both ends until there are enough.
- **Too few for a whole run:** with 10 attributes a run needs 55 characters. With fewer, the page says so.

### The bosses above floor 10

For players the Tower is endless. In truth it ends on the last floor that the owner's sheet has a boss for, and nothing tells players that there is one.

- **One boss on each floor,** with nobody else to choose, and the same for every player and every run. Floor 11 has 1 character, floor 12 has 2, and so on.
- **The first character** of a boss comes from the sheet's "Tower Floor" column, such as `12: 20-80`. The numbers say which part of the list its partners come from, as in the table above. Characters that are in other bosses stay in that part.
- **The partners** come one after the other. Each time it is the character who adds the most: for every attribute where they are better than the boss so far, the difference counts, all added up. Then the boss keeps the better rating of each attribute. If two add the same, the weaker one in the list comes. It ends when the boss is full, or when nobody in the part adds anything.
- **The last floor** has no prize, and its boss should have the best rating of the whole game in every attribute. Then nobody can win a round there, and only a draw in every round beats it: 0 to 0 and equal totals count for the player. `characters:check` warns if that boss lacks a best rating.
- **Built once,** when the server starts, and copied into each run at its start, above its ten floors. So an import can't change a run halfway, and a run from before there were bosses still ends on floor 10.
- **Without bosses in the sheet** the Tower ends on floor 10, which then has no prize. So it does if one of them is missing when the server starts, for example because its picture couldn't be uploaded. Otherwise another floor would be the last one, and too easy. The log then says so, without a name.

The code is in `server/src/tower/bosses.ts`.

### A fight

1. The player chooses an opponent and a prize: one attribute of that opponent.
2. One round for each attribute, in an order that keeps the fight open as long as it can, as in a Clash. The higher rating gets the point, and equal ratings give none. The labels are those of a [Clash](#clash).
3. More points win. With equal points the higher weighted score wins, and if that is equal too, the player.
4. **Won:** the opponent's character for the prize takes the place of the player's own, if its rating is higher. If not, or if both are equal, the player keeps their own, and the page says which.
5. **The last floor** has no prize. Whoever wins there has beaten the Tower. On every other floor the climb goes on, also after floor 10.
6. **Lost or given up:** the run is over. The page shows the floors cleared, the last fight round by round, the final build and the record.

The server works out the whole fight at once and sends it in one answer. The page shows each round for 0.8 seconds and its result for 0.8 more, with Skip. Before the first round it waits for that round's two pictures, but at most 1 second. After a reload it shows how the fight ended.

### Runs

- **Everything is drawn at the start** and saved with the ratings and weights of that moment. So a reload never brings other opponents, and an import can't change a run halfway.
- **One open run** for each account, on every device, and for each guest's browser. A new one starts only when the last is over.
- **A guest** has a random key that the browser made and keeps. The server saves only its hash. The guest's record, the best floor and the number of climbs, is only in the browser.
- **Signing in** shows the account's run. The guest's stays as it was and is there again after signing out. A run started as a guest never counts for an account.
- **How long:** a guest's run is deleted 1 day after the last move, and an account's after 7 days.

### XP and the record

Only for accounts.

- **5 XP for every cleared floor up to 10,** and 20 more for floor 10, with the title Final Boss. Floors above it give none.
- **Only the best run of a day counts:** a later one gives XP only for the floors above it, so a day gives 70 at most. A run belongs to the day in India on which it started.
- **The XP comes right after a won fight,** in one database transaction with it.
- **The profile** shows the best floor and how many runs there were. Every floor counts here, also above 10. A run counts as soon as it starts.

### How it stays right

- **Every move names its run and its step,** and a start names the run it replaces. If that isn't the newest, nothing changes, and the answer shows how things stand. So a second tab, a repeated request or an update of the site never starts, places, fights or pays twice.
- **The write checks the step again.** If another request was faster, the rules look at the newest run once more.
- **Before a fight, nothing that the page gets depends on a rating,** except which part of the list an opponent comes from, and who is in a boss above floor 10. Of the later floors, only the next boss up to floor 10 leaves the server. A test plays the same run twice, with each character's ratings mixed among the attributes, and compares every message until the first fight.
- **Nothing says how many floors there are.** The page gets the ten normal floors, and above them only the boss of the floor that the player stands on. For that floor it also gets whether there is a prize.
- **After a fight** the page gets who won each round, the label and which character of a fusion fought. Never a rating, a total or how close the totals were.
- **A server that sleeps:** if a request gets no proper answer, the page repeats it for up to 90 seconds and says that the server is waking up. If our own server answers that the database is away, the page says so and doesn't repeat it.


## Database schema

Nine collections: `characters`, `games`, `flags`, `towerRuns`, `accounts`, `signIns`, `xpEvents`, `dailies` and `questionStats`. The last five are used only while accounts are on. Fields marked PRIVATE never leave the server.

### characters

```js
{
  _id: ObjectId,
  slug: "naruto-minato-namikaze",   // stable public ID, sent as characterId
  name: "Minato Namikaze",
  title: "Yellow Flash",             // shown under the name, "" if there is none. Never affects the score.
  anime: "Naruto",                   // real anime name, shown to players
  image: { url: String, publicId: String, sourceUrl: String,     // Cloudinary, plus the sheet's Img Src and a file's fingerprint
           faceCoordinates: String },                            // optional: "x,y,width,height" of the face, see Face positions
  ratings: {                         // PRIVATE, select: false
    strength: 0, speed: 0            // whole number 0-100 for every attribute
  },
  ratingVersion: 1,                  // goes up with each rating edit
  isActive: true,                    // false for a character that is no longer in the sheet
  isHidden: false,                   // true keeps it off the landing page. Matches still use it.
  towerFloor: null,                  // PRIVATE, select: false. Only for a character that leads a boss of the Tower above floor 10:
  // { floor, lastFloor, part: { from, to } }   // the partners' part of the list in percent, or null for the boss who stands alone

  entryEffect: null,                 // OPTIONAL, future scope. When set:
  // {
  //   video: { url, publicId },     // optional
  //   sound: { url, publicId },     // optional
  //   durationMs: 2500              // required, at most 4000
  // }

  createdAt: Date, updatedAt: Date
}
```

A character is eligible only if it is active and has a valid rating for every configured attribute. At startup the server logs and skips any that don't, so adding a tenth attribute can't produce broken scores.

### Entry effects (future scope)

`entryEffect` is optional and defaults to `null`, so a character without one needs no extra data. Version 1.0 never reads it and never sends it to players.

Four rules for when it is built:

- **Turn time:** the server adds `durationMs` to that turn's deadline, so an intro never uses up the player's seconds.
- **Sound:** browsers can block audio until a player clicks on the page, so it may stay silent after a refresh. Include a mute button.
- **Who gets one:** choose characters by fame, not by rating. Otherwise an intro tells everyone that the hidden ratings are high.
- **Source:** use short original effects. Anime clips and music belong to the studios.

### Importing the character sheet

A script reads the sheet as a CSV file, uploads the media to Cloudinary and saves the characters to MongoDB.

| Sheet column | Field | Rule |
| --- | --- | --- |
| Id | `slug` | Required, unique and never reused, such as `naruto-minato-namikaze`. A normal import saves nothing if a saved Id now has a different anime or name. The one exception is below. |
| Anime Name | `anime` | Required. The real anime, spelled the same way in every row. |
| Name | `name` | Required. Two characters of one anime can't share a name, so add what sets them apart, such as Naruto Uzumaki (Hokage). |
| Title | `title` | The column is required, but a character's title may be blank. Shown under the name on the card. It never affects the score. |
| One column per attribute | `ratings` | A whole number from 0 to 100, with no blanks |
| Img Src | `image` | Required. The name of a file in `server/data/images/`, or a link to a picture. Either way the picture is copied to Cloudinary. |
| Hidden | `isHidden` | Optional, and so is the whole column. "yes" keeps the character off the landing page, but matches still use it. Blank and "no" mean the same. |
| Tower Floor | `towerFloor` | Optional, and so is the whole column. PRIVATE, like a rating. It makes the character the first one of a [boss above floor 10](#the-bosses-above-floor-10): `11` stands alone, and `12: 20-80` takes partners from that part of the list. The floors must go up from 11 without a gap, and no floor twice. `characters:check` shows every boss, and how many best ratings it has. |
| Vid Src | `entryEffect.video` | Optional |
| Sound Src (new column) | `entryEffect.sound` | Optional |

The script checks every row first and saves nothing if any row is wrong. Running it again updates characters instead of duplicating them, and a changed rating raises `ratingVersion`.

The sheet is the source of truth, so always import all of it:

- A character missing from the sheet is taken out of the game, but not deleted.
- An image is uploaded again only when the picture itself changes. A file that only got a new name counts as unchanged, because files are compared by their contents.
- Each uploaded picture is named `<Id>-<first 12 characters of its fingerprint>` in Cloudinary, plus `-face-<x>-<y>-<width>-<height>` if it has a face position, and never overwrites another. Pictures uploaded before December 2026 are named only by their old Id, so a new name can't match one of them either.
- A replaced picture stays in Cloudinary. The site and your own computer have a database each but share the pictures, and a running server keeps the old links until it restarts. The pictures are small, so nothing deletes them.
- If an image fails to upload, that character is skipped and listed, and the rest are saved.
- The characters are saved together after the uploads. If an import stops before that, the next run finds the pictures it uploaded in Cloudinary by their names and doesn't upload them again.
- A straight apostrophe in a name, title or anime name becomes the curly one (’) that the page uses everywhere.
- Video and sound links are skipped until entry effects are built.

### Face positions

Both crops in `client/src/components/pictureUrl.ts` centre on the largest face that Cloudinary finds. In some pictures it finds none, or the wrong one: a Stand, a statue, a hand. For those, `server/data/face-positions.json` says where the character is, and the crops centre there instead. The two crop sizes and the page stay the same.

```json
[
  { "file": "yamcha.jpg", "fingerprint": "<64 characters>", "face": [143, 333, 380, 380] }
]
```

- `face` is left, top, width and height in pixels of the original picture, read by eye. Where no face is visible, it frames the character: Yamcha lying face down, Dio seen from behind. Where someone else is in the picture, it frames the character named on the card.
- The square crop shows at least 400 x 400 pixels of the original, or the face's larger side divided by 0.7. So a larger box shows more around the face.
- A position belongs to the picture's fingerprint, not its file name. A replaced picture has a new fingerprint, so it gets Cloudinary's own face again until it is given a position of its own. `characters:check` says how many positions belong to no picture in the sheet.
- The importer uploads a picture with its position, under a name that includes it. A new or changed position uploads the same picture again under the new name, and the old copy stays, like any replaced picture. The applied position is saved as `image.faceCoordinates`.
- Git ignores the file, like the pictures it belongs to.
- `npm run characters:check -- --estimate` reads the database and shows what an import would upload, and roughly what it would cost, without saving anything.

### One-time Id change (December 2026)

The sheet was renumbered once, and the new Ids 1 to 94 already belonged to other characters. Old Id 1 was Frieza, for example, and new Id 1 is Akame. This was a one-time exception to "never reused", run with `npm run characters:import -- --change-ids`. `npm run characters:check -- --change-ids` was its dry run. Don't use the option for anything else.

- It matched every character in the game to exactly one sheet row by anime + name, before looking at any Id. Apostrophes, capitals and spaces don't matter. If any had no match or more than one, nothing changed.
- Characters already out of the game, such as the 24 from the old sample, kept their Ids and stayed out. No new Id could be one they hold.
- It refused to run during an unfinished match or while the game server was running on this computer.
- It backed up every character to `server/data/backups/` first, read the backup back and checked that it matched the database exactly, before changing any Id.
- It changed every Id in one MongoDB transaction, through temporary `__moving-<old Id>` Ids, because the old and new Ids overlap and two characters can never share an Id, even for a moment. A failure undoes all of it.
- Running it again sees that the Ids were already changed and carries on with the import.
- Characters keep their ratings, `ratingVersion`, Hidden setting and picture. Matches that finished before the change keep full copies of their characters, so their results are unaffected, but their `characterId` is the old Id.

### Backups and restore

`npm run characters:restore -- <file>` puts back a backup from `server/data/backups/`, in one transaction. It refuses to run during an unfinished match or while the game server runs, and it backs up the current characters first. Backups hold the ratings, so git ignores them and nothing prints their contents. A restore can't bring back pictures that were deleted from Cloudinary since the backup. Import again to upload them.

### Anime categories and special mentions

Lobby categories come from the sheet, not from a fixed list. The server builds them at startup from the Anime Name column.

- An anime with 10 or more characters becomes its own category.
- Characters from every smaller anime go into one category called Special Mentions. Sung Jinwoo and Light Yagami would start there.
- Their real anime is still shown on the card, such as Solo Leveling or Death Note.
- When an anime reaches 10 characters, it becomes its own category at the next restart.

A match needs at least 10 characters in its chosen categories. Without that rule, a Death Note category holding only Light Yagami would show him on every turn.

The import script prints each anime with its character count. A spelling slip such as "Naruto" and "Naruto Shippuden" then shows up as two separate entries.

### games

```js
{
  _id: "g_5tYk2mQx1Zb8fKaP",         // the game ID
  roomCode: "K7MPQ2",
  matchNumber: 1,                    // the room's first match, then one more for each rematch
  status: "in_progress",             // in_progress | finished | abandoned
  endReason: null,                   // completed | walkover | abandoned
  version: 41,                       // goes up with every change
  hostId: "p_8fK2mQx1Zb",

  settings: { mode: "normal", howToWin: "highest-score", maxPlayers: 4, turnSeconds: 15, animeCategories: ["naruto", "bleach"] },   // normal | team-duel | mega-draft | bid-war. howToWin: highest-score | clash | lowest-score, and highest-score when it is missing

  attributes: [                      // frozen when the game starts
    { key: "strength", name: "Strength", description: String, weight: 12 }   // weight is PRIVATE
  ],
  poolTotals: { strength: 18420 },   // PRIVATE, all ratings in the pool added up. Used for best and weakest pick.
  poolSize: 300,                     // PRIVATE, how many characters are in the pool
  deck: ["17", "204"],               // PRIVATE, the Ids still to be dealt, next first
  recentlyDealt: ["5", "88"],        // PRIVATE, the last 10 Ids dealt, or taken from open cards. A new deck doesn't start with the last 5.
  openCards: ["12", "40"],           // a Mega draft's 30 open cards, in the order shown. Empty in other modes.
  lookEndsAt: null,                  // a Mega draft: when the look at the cards ends. Null once the first turn starts.
  order: ["p_8fK2mQx1Zb"],           // PRIVATE, who plays first, second and so on in the first round

  players: [{
    playerId: "p_8fK2mQx1Zb",
    username: "Archit",
    seat: 0,
    status: "active",                // active | forfeited
    tokenHash: String,               // PRIVATE
    accountId: null,                 // PRIVATE, the account that took the seat. Null for a guest
    forfeitedAt: null,
    team: null                       // 1 or 2 in a Team duel, or a Mega draft or Bid war of 2 against 2, otherwise null
  }],

  turn: {                            // null once the match ends, and in a Bid war
    turnId: 14, playerId: String, pauseUsed: false,
    character: { characterId: String, name: String, title: String, anime: String, imageUrl: String,
                 ratings: {}, ratingVersion: 1 },  // both PRIVATE. Null in a Mega draft, which deals no card.
    suggestion: null,                // in a Team duel: { playerId, attributeKey } from the picker's teammate
    suggestedCard: null              // in a Mega draft of 2 against 2: { playerId, characterId } from the picker's teammate
  },

  round: {                           // a Bid war's round, all of it PRIVATE. Null in other modes and once the match ends.
    stepId: 4, number: 2,
    step: "bid",                     // bid | pick | place
    open: {}, faceDown: {},          // two whole characters, as in turn
    hint: "Naruto",                  // the anime on the face-down card, or null for "?"
    sides: [{ playerId: String, coins: 70, bid: 12, slot: null, isAutoSlot: false, isDone: false, suggestion: null }],   // always two
    first: null,                     // 0 or 1, the side that picks first. Null while they bid.
    isTie: false,
    taken: null                      // open | face-down, once the first side has picked
  },

  selections: [{                     // the draft history
    turnId: 13,
    playerId: String,
    attributeKey: "speed",
    character: { characterId: String, name: String, title: String, anime: String, imageUrl: String },
    source: "manual",                // manual | auto
    rating: 94,                      // PRIVATE, copied at pick time
    ratingVersion: 1,                // PRIVATE
    pickedAt: Date
  }],

  winnerIds: [],                     // two or more means a draw, except with teams, where teammates win together
  results: [{ playerId: String, score: 7342, rank: 1, bestAttribute: "speed", weakestAttribute: "support", roundsWon: null }],   // roundsWon only after a Clash
  teamResults: [{                    // with teams, each team best first. Otherwise null.
    team: 1, playerIds: [String], score: 7342, rank: 1, bestAttribute: "speed", weakestAttribute: "support", roundsWon: null
  }],
  clashRounds: [                     // only with a Clash, in the order they are fought. Otherwise null.
    { attributeKey: "speed", wonBy: ["p_8fK2mQx1Zb"], label: "neg" }   // wonBy is empty when the best rating was shared
  ],
  luckOrSkill: {                     // as the results page shows it. Null when there is nothing to explain.
    sides: [{ playerIds: ["p_8fK2mQx1Zb"], placing: 71, luck: "lucky" }],   // luck is null in a Mega draft and a Bid war
    verdict: "cards-and-placing"
  },
  clash: {                           // only with a Clash, otherwise null
    round: 3,                        // the round on show, from 0
    phase: "look",                   // look | result
    phaseEndsAt: Date,
    skippedIds: ["p_8fK2mQx1Zb"],    // who pressed Skip
    endedAt: null                    // when it ended. Until then, there is no rematch.
  },

  vote: {                            // only on a match played to the end, otherwise null
    endsAt: Date,                    // 30 seconds after the last pick
    ballots: [{ voterId: "p_8fK2mQx1Zb", choiceId: "p_Q3nW7aZ1kM" }],   // PRIVATE, who voted for whom
    endedAt: null                    // when it ended. Until then, there is no rematch.
  },

  rematch: {                         // only on a finished match after its vote, otherwise null
    readyIds: ["p_8fK2mQx1Zb"],      // who pressed Play again
    settings: { mode: "team-duel", howToWin: "highest-score", maxPlayers: 4, turnSeconds: 15, animeCategories: ["naruto"] },   // the next match's
    lineup: [                        // the players still here, in the next match's order
      { playerId: "p_8fK2mQx1Zb", team: 1, wantsToSwitch: false }   // team is null without teams
    ],
    activeAt: Date                   // the last Play again, undo, team switch or change. The room closes 10 minutes later.
  },

  broke: [{ playerId: String, round: 6 }],   // PRIVATE, only in a Bid war: who had no coins left, and after which round
  xpDue: false,                      // PRIVATE, true while signed-in players may still wait for their XP

  startedAt: Date, completedAt: Date, updatedAt: Date,
  expiresAt: Date                    // 30 days after the match ends
}
```

A game document is first written when the host starts the match. Lobbies live only in memory.

A rematch is a new document with a new `_id` and the same room code. The `roomCode` index is unique only where `status` is `in_progress`, so a finished match and its rematch can share the code. A test on a throwaway Atlas database checks this with real saves.

Older documents lack some fields, and read as follows:

- **Saved before rematches:** no `matchNumber` or `rematch`. They read as `matchNumber: 1`, and a finished one as a results page that nobody has pressed Play again on.
- **Saved before the vote:** no `vote`, which reads as null.
- **Saved before the Clash:** no `clash`, `clashRounds` or `roundsWon`, which read as null.
- **Saved before modes:** no `mode`, `team` or `teamResults`. They read as Normal, with no teams.
- **Saved before Mega draft:** no `openCards`, `lookEndsAt`, `order` or `suggestedCard`. They read as no open cards, no look, the order their mode gives their seats, and no suggested card. A test loads saved Normal and Team duel matches of that age.
- **Saved before Bid war:** no `round`, which reads as null.
- **Saved before "Luck or skill?":** no `luckOrSkill`, which reads as null. The results page then goes without it.
- **A rematch saved before there was a `lineup`:** it gets the finished match's players who are still in the ranking, in seat order with their teams.

The turn holds the whole character, not only its ID. A Mega draft's open cards are saved as IDs: a taken one keeps its name and picture in its pick. Otherwise, importing characters before a restart could change or remove the one on the table. The time left isn't saved, because a turn restarts with full time after a restart.

### Saving a match

- Every change to a match queues a save. Each room writes one save at a time, and always its newest state.
- The game never waits for a save. If the server dies within moments of a pick, that pick can be lost, and its turn is played again.
- A save that takes longer than 5 seconds counts as failed, so it can't block the ones after it.
- A failed save is tried again after 1, 2, 4, 8 and 16 seconds, then every 30. The match carries on, and players notice nothing.
- A save only lands if its version is newer than the stored one. MongoDB checks this while writing, so a slow old save can't undo a newer one. In a Bid war, a bid being set changes the match but not its version, so a save with the same version lands if its time is later.
- Retrying stops once the room is removed from memory.
- If an error closes a room, its stored match is marked abandoned, so a restart doesn't bring it back.
- Before a rematch saves anything, the finished match is written as it ended. If that write fails, it's tried again first, and the rematch's saves wait behind it. Otherwise a failed last save could leave MongoDB with two live matches for one code, which the index refuses.
- A strict schema checks every record. The log gets only the room code and the error's name and code, or the name of the bad field. MongoDB's own messages can contain the whole match.

### flags

"This feels wrong" about one pick. See [This feels wrong](#this-feels-wrong).

```js
{
  characterId: "12",                 // the character's Id, as in the sheet
  attributeKey: "speed",
  direction: "worse",                // better | worse
  gameId: "g_5tYk2mQx1Zb8fKaP",      // the match
  turnId: 14,                        // the pick within the match
  seat: 0,                           // the seat of the player who flagged it
  clash: {                           // after a Clash, otherwise null. Missing from flags saved before there was one.
    againstIds: ["40"],              // the characters it was up against in its round
    label: "neg"                     // how close the round was
  },
  flaggedAt: Date
}
```

- No names. The seat says which player of the match it was, without saying who.
- The pick is named by its turn as well as its character and attribute, because one character can be dealt twice in a long match and taken for the same attribute both times.
- Flags are kept apart from `games`, so a flag never changes a saved match or its version.

### accounts

One player's account. The player sees the username, the picture, which ways to sign in there are, the XP, the titles and the record. A room shows the username, the title and the rank that comes from the XP. Everything else is PRIVATE.

```js
{
  _id: "a_5tYk2mQx1Zb8fKaP",         // PRIVATE, random
  username: "Archit",
  usernameKey: "archit",             // PRIVATE, the simplified form. Unique
  password: {                        // PRIVATE, null for an account that only uses Google
    hash: String, salt: String,
    N: 32768, r: 8, p: 3             // the setting it was made with
  },
  recoveryHash: String,              // PRIVATE, null until there is a password
  googleId: String,                  // PRIVATE, Google's own ID for the player. Missing without Google
  pictureId: "12",                   // the Id of the character on the profile, or null
  createdAt: Date,

  // The rest is missing until the first finished match, or until a title is chosen.
  xp: 1230,                          // the level and the rank come from it, so they aren't saved
  record: { normal: { matches: 21, wins: 9 } },   // only the modes played
  titles: ["no-mercy", "by-a-hair"], // those earned, the first one first
  titleCounts: { "so-close": 2 },    // PRIVATE, how often the player did what a title asks for
  title: "by-a-hair",                // the one that shows, or null
  tower: {                           // missing until the first climb
    bestFloor: 7, runs: 12,
    paidDay: "2027-01-05",           // PRIVATE, the day of the last run that gave XP
    paidFloor: 6                     // PRIVATE, the highest floor paid for on that day
  }
}
```

### signIns

One browser that is signed in. All of it is PRIVATE.

```js
{
  _id: String,                       // the SHA-256 hash of the token in the cookie
  accountId: "a_5tYk2mQx1Zb8fKaP",
  startedAt: Date,
  endsAt: Date                       // MongoDB deletes it at this time
}
```

### xpEvents

What one match gave one account. All of it is PRIVATE.

```js
{
  _id: String,                       // the match's _id, ":" and the account's, so a match can't count twice
  accountId: "a_5tYk2mQx1Zb8fKaP",
  day: "2026-12-31",                 // the day in India on which the match ended
  opponentIds: [String],             // the accounts of the signed-in opponents, for the limit of 10
  xp: 50,
  reason: null,                      // why there was none: no-opponent | too-short | idle | too-many
  newTitles: [],
  expiresAt: Date                    // 30 days later. MongoDB deletes it at this time
}
```

### dailies

One account's questions for one day. All of it is PRIVATE: it has the right answers, also of the questions still to come. The player gets only what `describeDaily` copies.

```js
{
  _id: "2027-01-05:a_5tYk2mQx1Zb8fKaP",   // the day in India and the account, so there is only one
  accountId: "a_5tYk2mQx1Zb8fKaP",
  day: "2027-01-05",
  questions: [{
    attributeKey: "speed", text: "Who has more Speed?",
    characters: [{ characterId, name, anime, imageUrl }, …],   // the left one first
    answerId: String,                // the one with the higher rating. No rating is saved
    kind: "hard",                    // easy | medium | hard
    openedAt: Date,                  // null until the player gets it. Its time runs from here
    closedAt: Date,                  // null until it is answered or its time is over
    chosenId: String,                // null without an answer
    feelsWrong: false
  }],
  xp: 30,                            // what it gave so far. Already in the account's XP
  newTitles: [],
  expiresAt: Date                    // 30 days later. MongoDB deletes it at this time
}
```

### questionStats

How often players see a character differently from the sheet. All of it is PRIVATE. It never says who answered, so it stays when an account is deleted.

```js
{
  _id: "12:speed",                   // the character's Id and the attribute
  characterId: "12", attributeKey: "speed",
  answers: 40,
  higher: 9, lower: 2,               // players who ranked the character higher or lower than the sheet
  shouldBeHigher: 3, shouldBeLower: 0   // "This feels wrong"
}
```

### towerRuns

One climb in [the Tower](#the-tower), the newest of each player. All of it is PRIVATE: it has ratings, weights and everyone who waits on the later floors. The player gets only what `describeTower` copies.

```js
{
  _id: "account:a_5tYk2mQx1Zb8fKaP", // or "guest:" and the SHA-256 hash of the guest's key
  runId: "q7Zk2mQx1Zb8fKaP",         // random
  step: 12,                          // counts the moves
  day: "2027-01-05",                 // the day in India on which it started
  drawn: {                           // never changes during a run
    attributes: [{ key, name, description, weight }],
    cards: [{ characterId, name, title, anime, imageUrl, ratings }],   // one for each attribute
    floors: [[[{ …a character }]]]   // for each floor its opponents, and for each of them its characters. Above floor 10 the bosses
  },
  state: {
    phase: "choose",                 // draft | choose | over
    build: [{ attributeKey, characterId }],
    floor: 3, floorsCleared: 2,
    lastFight: { …the rounds, the points and the prize },   // or null
    end: null,                       // beaten | lost | given-up
    xp: 10, newTitles: []            // what it gave so far. Already in the account
  },
  expiresAt: Date                    // 1 day after a guest's last move, 7 after an account's. MongoDB deletes it then
}
```

### roomHolder

One small document, only with [`HANDOVER=on`](#an-update-at-the-host). It says which server holds the rooms, and nothing about a match or a player.

```js
{
  _id: "rooms",
  holder: "6f0c…",      // a random ID that the server made when it started, or null
  seenAt: Date,         // when it last said that it is still here, by MongoDB's clock
  isOpen: true,         // whether its port is open
  askedAt: Date         // when another server last asked for the rooms, or null
}
```

### Indexes

| Collection | Index | Purpose |
| --- | --- | --- |
| `characters` | `slug`, unique | Stops duplicate characters and makes seeding repeatable |
| `games` | `roomCode`, unique, only where `status` is `in_progress` | Stops two live matches sharing a code, while old codes stay reusable |
| `games` | `expiresAt`, TTL | Deletes old matches automatically |
| `flags` | `gameId`, `turnId`, `seat`, unique | One flag per player per pick. A second one replaces the first. |
| `accounts` | `usernameKey`, unique | Two people can never get one name, not even at the same moment |
| `accounts` | `googleId`, unique, only where there is one | One Google account belongs to one player |
| `signIns` | `accountId` | Finds every sign-in of an account, to end them all or keep only the newest 10 |
| `signIns` | `endsAt`, TTL | Deletes ended sign-ins automatically |
| `games` | `xpDue`, only where it is `true` | Finds the few matches whose players still wait for XP |
| `xpEvents` | `accountId`, `day` | Counts a day's matches against the same account |
| `xpEvents` | `expiresAt`, TTL | Deletes old events automatically |
| `dailies` | `accountId` | Finds an account's days, to delete them with it |
| `dailies` | `expiresAt`, TTL | Deletes old days automatically |
| `towerRuns` | `expiresAt`, TTL | Deletes runs that nobody goes on with |

There is no index on `anime`, because all characters are read once at startup.

### Changes from the original field list

- **Players are embedded.** Guests exist only inside one match. A signed-in player has an entry in `accounts`, and a match keeps only its ID.
- **`draftHistory` is gone.** It would repeat `selections`.
- **`ratingVersion` moved from the game to each pick.** Characters change version separately, so one number per game cannot describe them all.
- **Each pick stores its rating.** Later rating edits can't change an old result, and Version 2.0's Analyze Game already has its data.
- **Attributes and weights are in a config file, not a collection.** They change rarely and should be reviewed like code.

## Socket.IO event contract

Clients can send twenty-one events, and the server sends five.

After connecting, the server takes the player and room from the verified socket. It never trusts a `playerId` or `roomCode` in a later payload.

### Client to server

| Event | Who may send it | Payload | Server checks | Errors |
| --- | --- | --- | --- | --- |
| `create_room` | Anyone not in a room | `{ username, asGuest? }` | Name follows the username rules below. A signed-in player gets the account's name instead, unless `asGuest` is `true`. See [Accounts in a room](#accounts-in-a-room). | `ALREADY_IN_ROOM`, `SIGNED_OUT`, `ACCOUNT_NOT_CHECKED` |
| `join_room` | Anyone not in a room | `{ roomCode, username, asGuest? }` | Room exists, is in the lobby and has a free seat. Name follows the username rules below and is not taken, and a signed-in player has no other seat there. | `ALREADY_IN_ROOM`, `ROOM_NOT_FOUND`, `GAME_ALREADY_STARTED`, `ROOM_FULL`, `USERNAME_TAKEN`, `ACCOUNT_IN_ROOM`, `SIGNED_OUT`, `ACCOUNT_NOT_CHECKED` |
| `update_lobby_settings` | Host, in the lobby or on a finished match's results page | `{ mode?, howToWin?, maxPlayers?, turnSeconds?, animeCategories? }` | The mode is `normal`, `team-duel`, `mega-draft` or `bid-war`. How to win is `highest-score`, `clash` or `lowest-score`, in any mode, and changing the mode keeps it. A Team duel always has 4 seats, and a Mega draft and a Bid war 2 or 4, so any other number is refused. Otherwise seats are 2, 3 or 4. Seats are never below the current player count. Timer is 10, 15 or 20. At least one known category. On the results page it changes the next match: the mode only to one in `rematch.modes`, and the seats only in a Mega draft or a Bid war, to the number of players still here. | `NOT_HOST`, `GAME_ALREADY_STARTED`, `INVALID_SETTINGS` |
| `switch_team` | Any player in a lobby with teams (a Team duel, or a Mega draft or a Bid war of 2 against 2), or on a results page whose next match has teams | `{ wants }`, `true` to switch, `false` to stop waiting | See [Team duel](#team-duel). Sending the same value twice changes nothing. On the results page, only players in the next match's lineup. | `NOT_TEAM_DUEL`, `GAME_ALREADY_STARTED`, `GAME_NOT_ACTIVE` |
| `start_game` | Host, in the lobby | `{}` | The mode's players (at least two connected in Normal, 4 connected with 2 on each team in a Team duel, and every seat connected in a Mega draft or a Bid war, 2 on each team in 2 against 2) and the mode's eligible characters (10, or 30 in a Mega draft or a Bid war) | `NOT_HOST`, `GAME_ALREADY_STARTED`, `NOT_ENOUGH_PLAYERS`, `TEAMS_NOT_READY`, `POOL_TOO_SMALL` |
| `select_attribute` | Active player, in a mode that deals its cards | `{ turnId, attributeKey }` | The `completeTurn` checks. A Mega draft deals no card, so it gets `CARD_NOT_OPEN`. | `GAME_NOT_ACTIVE`, `TURN_ENDED`, `NOT_YOUR_TURN`, `UNKNOWN_ATTRIBUTE`, `ATTRIBUTE_FILLED`, `CARD_NOT_OPEN` |
| `take_card` | Active player, in a Mega draft | `{ turnId, characterId, attributeKey }` | The `completeTurn` checks, and the card is open and nobody has taken it | `GAME_NOT_ACTIVE`, `TURN_ENDED`, `NOT_YOUR_TURN`, `UNKNOWN_ATTRIBUTE`, `ATTRIBUTE_FILLED`, `CARD_NOT_OPEN` |
| `suggest_attribute` | The picker's teammate, in a Team duel. A Mega draft gets `NOT_TEAM_DUEL`. | `{ turnId, attributeKey }`, or `attributeKey: null` to take the suggestion back | The turn is the current one, the sender is the picker's teammate and still playing, and the attribute is free in the team's build. The same suggestion twice changes nothing. | `GAME_NOT_ACTIVE`, `TURN_ENDED`, `NOT_TEAM_DUEL`, `NOT_TEAMMATE`, `UNKNOWN_ATTRIBUTE`, `ATTRIBUTE_FILLED` |
| `suggest_card` | The picker's teammate, in a Mega draft of 2 against 2 | `{ turnId, characterId }`, or `characterId: null` to take the suggestion back | The turn is the current one, the match has open cards, the sender is the picker's teammate and still playing, and the card is open and nobody has taken it. The same suggestion twice changes nothing. | `GAME_NOT_ACTIVE`, `TURN_ENDED`, `CARD_NOT_OPEN`, `NOT_TEAMMATE` |
| `set_bid` | The player whose round it is, while their side bids | `{ stepId, amount }` | The step is the current one, the side hasn't locked in, and it has the coins. Only their own side hears of it. | `GAME_NOT_ACTIVE`, `TURN_ENDED`, `NOT_YOUR_TURN`, `ALREADY_LOCKED`, `BID_TOO_HIGH` |
| `lock_choice` | The player whose round it is, in a Bid war | `{ stepId, choice }`, where `choice` is `{ step: "bid", amount }`, `{ step: "pick", card }` with `open` or `face-down`, or `{ step: "place", attributeKey }` | The `completeStep` checks | `GAME_NOT_ACTIVE`, `TURN_ENDED`, `NOT_YOUR_TURN`, `ALREADY_LOCKED`, `BID_TOO_HIGH`, `UNKNOWN_ATTRIBUTE`, `ATTRIBUTE_FILLED` |
| `suggest_choice` | Their teammate, in a Bid war of 2 against 2 | `{ stepId, choice }`, or `choice: null` to take the suggestion back | As for `lock_choice`, and the sender is the teammate and still playing. Only their own side hears of it. | The same, and `NOT_TEAMMATE` |
| `set_rematch_ready` | Any player still in the room, on a finished match's results page | `{ ready }` | A finished match with a rematch on offer. Sending the same value twice changes nothing. | `GAME_ALREADY_STARTED`, `GAME_NOT_ACTIVE` |
| `start_rematch` | Host, on a finished match's results page | `{}` | The host is ready, the mode's players are ready and connected (at least two in Normal, all 4 in a Team duel, every seat in a Mega draft or a Bid war), and the mode's eligible characters (10, or 30 in a Mega draft or a Bid war) | `GAME_ALREADY_STARTED`, `GAME_NOT_ACTIVE`, `NOT_HOST`, `NOT_READY`, `NOT_ENOUGH_PLAYERS`, `TEAMS_NOT_READY`, `POOL_TOO_SMALL` |
| `flag_pick` | Any player in the room, while a finished match's results are shown | `{ turnId, direction }`, where `direction` is `better`, `worse`, or `null` to take the flag back | The player is in this match, and the pick was made in it | `NOT_ON_RESULTS`, `UNKNOWN_PICK`, `NOT_SAVED` |
| `cast_vote` | Any player who hasn't forfeited, while the vote is open | `{ choiceId }`, the `playerId` of the team they think won | The vote is open and its time isn't up, and the choice is a player who hasn't forfeited. The same vote twice changes nothing. | `VOTE_CLOSED`, `UNKNOWN_PLAYER` |
| `send_reaction` | Any player still in the room, during a match and on its results | `{ emoji }`, one of the six in `/api/config` | Not in the lobby, and at most one every 2 seconds per player. Nothing is saved. | `GAME_NOT_ACTIVE`, `NOT_IN_ROOM`, `INVALID_PAYLOAD`, `RATE_LIMITED` |
| `skip_clash` | Any player still in the match, while the Clash runs | `{}` | The Clash is running. It can't be undone, and pressing it twice changes nothing. Once every connected player still in the match has pressed it, the results open. | `CLASH_OVER` |
| `leave_room` | Any player | `{}` | Player is in a room | None |
| `request_sync` | Any player | `{}` | Player is in a room | None |
| `check_connection` | Any page, every 5 seconds while connected | `{ lastMs }`, how long its last check took, or `null` before the first | Nothing. It changes nothing and needs no room. The page times the reply, and shows "Slow connection" if a check takes a second or more. Only the status line of `npm run dev:phone` prints `lastMs`. | None |

Any event can also return `INVALID_PAYLOAD`, `RATE_LIMITED`, `NOT_IN_ROOM` or `SERVER_ERROR`.

`SIGNED_OUT` means that the sign-in has ended, for example from another device. `ACCOUNT_NOT_CHECKED` means that the database didn't answer in time. Only signed-in players can get either.

A payload with the wrong shape or an extra field returns `INVALID_PAYLOAD`. A setting with the right shape that isn't one of the options returns `INVALID_SETTINGS`.

`FORFEITED` is not an error code. A forfeited player who tries to return gets `session_ended` with that reason.

**Username rules**

- 2 to 16 characters after trimming, with at least one visible letter or number in any language. Some characters that show nothing, such as the Korean filler U+3164, are letters to Unicode, so they don't count.
- No control characters, line breaks or direction-control characters (U+202A to U+202E and U+2066 to U+2069).
- Not "You", in capital or small letters, or anything with the same simplified form as below. Every page calls its own player "You", so if that player won, the others would read "You win".
- Other invisible characters are allowed, because some Indian-language names need them.
- To decide whether a name is taken, the server compares a simplified form: remove everything invisible (`\p{Cf}`, `\p{Default_Ignorable_Code_Point}` and the blank Braille cell), then NFKC, lowercase, several spaces as one, and trim. "Archit" and "Archit" followed by an invisible character therefore count as the same name, and so do "Tony Tony" with one space and with two.

Every event gets one reply through Socket.IO's acknowledgement callback:

```js
{ ok: true, data: { ... } }
{ ok: false, error: { code: "TURN_ENDED", message: "That turn is already over." } }

// data for create_room and join_room. The token is sent here and nowhere else.
{ session: { roomCode, playerId, token }, state }
```

The client should treat `TURN_ENDED` as harmless, because a newer `room_state` is already on its way.

### Server to client

| Event | Who receives it | Payload | Use |
| --- | --- | --- | --- |
| `room_state` | The whole room after every change, or one player on connect | The full public state below | The only source the interface draws from |
| `side_state` | The players of one side, in a Bid war | See [The side_state payload](#the-side_state-payload) | What their own side has set in secret |
| `xp_update` | One signed-in player, once a match's results are shown | See [The xp_update payload](#the-xp_update-payload) | What the match gave them |
| `room_notice` | The whole room | `{ type, playerId, attributeKey? }` | Toasts and animations. Missing one breaks nothing. |
| `session_ended` | One connection | `{ reason }` | Leaves the room page and says why |
| `reaction` | The whole room | `{ playerId, emoji }`, and nothing else | A bubble beside the sender's name for about 3 seconds. Never sent again. Missing one breaks nothing. |

- **Notice types:** `player_joined`, `player_left`, `player_reconnecting`, `player_reconnected`, `player_forfeited`, `host_changed`, `auto_picked`.
- **Notice order:** `player_left` and `player_forfeited` arrive just before the new `room_state`, because a player who left the lobby is no longer in it. The others arrive just after it.
- **End reasons:** `FORFEITED`, `ROOM_CLOSED`, `INVALID_SESSION`, `REPLACED`, `REMATCH_STARTED`.

### The room_state payload

```js
{
  version: 41,
  roomCode: "K7MPQ2",
  status: "in_progress",             // lobby | in_progress | voting | clash | finished | abandoned
  matchNumber: 1,                    // one more for each rematch
  hostId: "p_8fK2mQx1Zb",
  settings: { mode, howToWin, maxPlayers, turnSeconds, animeCategories },   // mode: normal | team-duel | mega-draft | bid-war. howToWin: highest-score | clash | lowest-score
  attributes: [{ key, name, description }],

  players: [{
    playerId, username, seat,
    team,                            // 1 or 2 in a Team duel, or a Mega draft or Bid war of 2 against 2, otherwise null
    wantsToSwitch,                   // in a lobby with teams: waiting to swap teams
    status,                          // active | forfeited
    connection,                      // connected | reconnecting | offline
    graceRemainingMs,                // up to 120,000 while reconnecting, otherwise null
    rank, title,                     // keys, such as "rival" and "by-a-hair". Null for a guest. Missing while accounts are off
    secretTitle                      // the name of the title "secret". Only there while this player shows it
  }],

  openCards: [                       // a Mega draft's 30 cards, from the start of the match to its results. Otherwise null.
    { characterId, name, title, anime, imageUrl }   // in order of anime, then name. Who took one is in selections.
  ],
  look: { remainingMs, starterId },  // while everyone looks at a Mega draft's cards before the first turn, otherwise null

  turn: {                            // null outside a live turn, during the look, and in a Bid war
    turnId, playerId,
    character: { characterId, name, title, anime, imageUrl },   // the card dealt. Null in a Mega draft.
    availableAttributes: ["strength", "speed"],
    remainingMs, paused,
    suggesterIds: [],                // who may suggest to the picker: their teammate when there are teams, otherwise none
    suggestion: null,                // { playerId, attributeKey }: a Team duel teammate's suggestion, which everyone sees
    suggestedCard: null              // { playerId, characterId }: a Mega draft teammate's suggested card, which everyone sees
  },

  round: {                           // a Bid war's round while the match runs, otherwise null
    stepId, number: 3, roundCount: 10,
    step,                            // bid | pick | place
    remainingMs, paused,
    open: { characterId, name, title, anime, imageUrl },
    faceDown: { anime, character },  // anime is null for "?". character is null until the card turns over.
    sides: [{                        // always two
      playerId,                      // whose round it is on this side
      playerIds: [], suggesterIds: [],
      coins,
      bid,                           // null until both have locked in
      isDone,                        // this step waits for nothing more from this side
      availableAttributes: []
    }],
    firstId,                         // who picks first and paid. Null while they bid.
    isTie,                           // a coin flip decided it
    taken                            // open | face-down, once picked. Otherwise null.
  },

  selections: [{
    turnId, playerId, attributeKey,
    character: { characterId, name, title, anime, imageUrl },
    source                           // manual | auto
  }],

  results: {                         // null until the match ends, and during the vote and the Clash
    endReason,                       // completed | walkover | abandoned
    winnerIds: [],                   // two or more means a draw, except with teams, where teammates win together
    ranking: [{ playerId, rank, score, bestAttribute, weakestAttribute, roundsWon }],   // with teams, each player has their team's. roundsWon only after a Clash.
    teams: [{ team, playerIds, rank, score, bestAttribute, weakestAttribute, roundsWon }],   // with teams, best first. Otherwise null.
    rounds: [{ attributeKey, wonBy: [], label }],   // after a Clash, in the order they were fought. Otherwise null.
    luckOrSkill: {                   // null when there is nothing to explain, or for a moment until it is known
      sides: [{ playerIds: [], placing: 71, luck: "lucky" }],   // everyone who finished, in the order of the results. luck is null in a Mega draft and a Bid war.
      verdict                        // cards-and-placing | cards | placing | close
    }
  },

  clash: {                           // only while the Clash runs, otherwise null
    round: 3, roundCount: 10,        // the round on show, from 1
    phase: "look",                   // look: the characters. result: who got the point and the label.
    remainingMs,                     // of this phase
    attributeKey: "speed",
    wonBy: null, label: null,        // only in the result phase. wonBy is empty when nobody got the point.
    past: [{ attributeKey, wonBy, label }],   // the rounds before this one, never a later one
    points: [{ playerIds: [], points: 2 }],   // each side's points so far, this round's too once it shows
    skippedIds: []                   // who pressed Skip
  },

  vote: {                            // null if the match has no vote
    isOpen: true, remainingMs, votedIds: []    // while it is open: who has voted, never for whom
    // and once it has ended:
    isOpen: false,
    counts: [{ playerId, votes }],   // every player who hasn't forfeited, in seat order
    verdict                          // right | wrong | split | none
  },

  rematch: {                         // only on a finished match's results page, otherwise null
    readyIds: [],                    // who pressed Play again, in that order
    settings: { mode, howToWin, maxPlayers, turnSeconds, animeCategories },  // the next match's
    modes: ["team-duel", "normal"],  // the modes the host can choose now, the next match's own first
    teams: [                         // the next match's teams, each in its order of play. Null without teams.
      { playerId, team: 1, wantsToSwitch: false }
    ]
  }
}
```

The server checks every `room_state` with the strict schema before sending it. An unexpected field, such as a rating, weight or token, is an error there and never leaves the server. The browser doesn't repeat the check. It only uses the types.

If a `room_state` fails the check:

- It isn't sent. The server logs only the path of the field, such as `players.0.rating`, and never its value.
- The room stays open, and the next valid `room_state` brings every screen up to date. Other rooms are not affected.
- If it happens while someone creates or joins a room, they get `SERVER_ERROR` and are removed. They never received their token, so their name and seat would otherwise be stuck.

The schema also checks that a match in progress has a turn, in a Mega draft first the look at the cards, or in a Bid war a round, and only one of them, results only after it ends and never with `voting`, an open vote exactly when the status is `voting`, `luckOrSkill` only in a match played to the end, with everyone who finished in the order of the results and labels only where cards are dealt, a rematch only after it finished, and a `graceRemainingMs` only for a reconnecting player. Players have a team, and results have `teams`, only with teams: in a Team duel, and in a Mega draft or a Bid war of 2 against 2. Only Normal has a vote. Only a player with a team can want to switch. A Team duel teammate suggests attributes, and a Mega draft teammate suggests one of the open cards. Only a Mega draft has open cards, from the start of the match to its results, and a look, and its turns deal no card. A round shows the bids only after both are locked in, and the face-down character only after the pick. A rematch lists its own mode first, and has `teams` exactly when the next match has teams. The limit is 2 minutes, for a place held on the results page.

### The side_state payload

Only in a Bid war, and only to the players of one side: what that side has set in the step being played. The server sends it with every `room_state` during a round, and when that side changes something the other side mustn't notice.

```js
{
  roomCode, matchNumber,
  stepId,                            // the page ignores it unless it matches room_state's
  bid,                               // the amount set so far, or locked in
  slot,                              // the attribute locked in, while the other side still places
  suggestion                         // { playerId, choice } from the teammate, or null
}
```

### The xp_update payload

Only to the player it is about, and only while accounts are on. The server sends it when the XP is saved, and again behind `room_state` on every connect while the results are open.

```js
{
  roomCode, matchNumber,
  status,                            // added | later. later: the database doesn't answer, and this comes again
  gained,                            // 50, 20, or 0 with a reason
  reason,                            // null | no-opponent | too-short | idle | too-many
  level: { level, rank, xp, from, to },   // with this match's XP. from and to: where this level and the next one start. Null while it comes later
  newTitles                          // keys of the titles this match brought
}
```

### HTTP endpoints

| Endpoint | Returns |
| --- | --- |
| `GET /api/config` | Attribute names, descriptions, kanji and short labels, anime categories with character counts, the modes (key, name, description, the seat counts the host can choose, whether every seat must be filled, players needed, whether it has a vote, how many characters it needs, and how long everyone looks at open cards), the ways to win (key, name, description, and the notice shown on every turn), the Clash labels' names and phrases, the six emoji and the seconds between two, the allowed settings, how many seconds a lost player's seat is held during a match, how many seconds their place for a rematch is held, and how many seconds the vote lasts. Only while accounts are on also `accounts`: the Google client ID, or null on an address where Google's button can't work, the names of the ranks, the titles with how to earn each, and the numbers of the daily questions: how many, the seconds and the XP. No ratings or weights. |
| `GET /api/showcase` | 12 random characters for the cards on the landing page and in the lobby: ID, name, anime and picture. No titles, ratings or weights, and never a character marked Hidden in the sheet. With fewer characters in the game, it returns them all. `?categories=naruto,bleach` keeps only those anime, as ticked in the lobby. A list that can't be read, or names no anime, returns no characters. It never uses a match's deck: the lobby's cards say nothing about which characters a match will deal. |
| `GET /api/health` | Server status, for the host's health check |
| `/api/account`, `/api/daily` | Only while accounts are on: see below |
| `/api/tower` | For everyone: see [Requests about the Tower](#requests-about-the-tower) |

"All Anime" is a shortcut in the interface that selects every category. The server only ever sees a list of categories.

A new lobby starts in Normal, with 4 seats, 15-second turns and every category selected.

### Account requests

These go over HTTP, because only an HTTP answer can set the cookie. They exist only while accounts are on. Every request except the list of pictures gets the same answer: `{ ok: true, data: { account, recoveryCode } }` or `{ ok: false, error: { code, message } }`. The `account` is `{ username, picture, hasPassword, hasGoogle, level, title, titles, record }`, or null for a guest. The `recoveryCode` is null except in the one answer that shows a new one.

| Request | Sends | Does |
| --- | --- | --- |
| `GET /api/account` | Nothing | Says who is signed in, and makes the sign-in last longer |
| `GET /api/account/pictures` | Nothing | Every character that can be a profile picture: ID, name, anime and picture. No ratings, and never one marked Hidden |
| `POST …/sign-up` | `username`, `password` | Makes an account, signs in and shows the recovery code |
| `POST …/sign-in` | `username`, `password` | Signs in |
| `POST …/google` | `credential`, `username?` | Signs in with Google. The first time it answers `NEEDS_USERNAME`, and the page sends it again with a name |
| `POST …/recover` | `username`, `code`, `password` | Uses up the recovery code: see above |
| `POST …/sign-out`, `…/sign-out-everywhere` | `{}` | Ends this sign-in, or all of them |
| `POST …/picture` | `characterId`, or null for none | Changes the picture |
| `POST …/title` | `title`, or null for none | Changes the title that shows. Only one that the player has earned |
| `POST …/password` | `password`, with `current` or `credential` | Changes the password. The first one comes with Google's answer instead of `current` |
| `POST …/recovery-code` | `password` | Shows a new recovery code. The one from before stops working |
| `POST …/connect-google`, `…/disconnect-google` | `credential` and `password`, or `{}` | Adds Google, or takes it away |
| `POST …/delete` | `password` or `credential` | Deletes the account |

| Status | Codes |
| --- | --- |
| 400 | `INVALID_REQUEST`, `WEAK_PASSWORD`, `UNKNOWN_PICTURE` |
| 401 | `NOT_SIGNED_IN`, `WRONG_SIGN_IN`, `WRONG_PASSWORD`, `WRONG_RECOVERY`, `WRONG_GOOGLE` |
| 403 | `WRONG_PAGE`, `NOT_SECURE` |
| 409 | `NAME_TAKEN`, `NEEDS_USERNAME`, `GOOGLE_TAKEN`, `LAST_WAY`, `IN_ROOM`, `TITLE_NOT_EARNED` |
| 429 | `TOO_MANY_TRIES` |
| 503 | `BUSY` when the line for password checks is full, `TRY_AGAIN` when the database or Google doesn't answer |

### Requests about the daily questions

Also over HTTP, and also only while accounts are on. Every one gets the same answer: `{ ok: true, data: { daily } }` or `{ ok: false, error: { code, message } }`.

| Request | Sends | Does |
| --- | --- | --- |
| `GET /api/daily` | Nothing | Says how far the player is today. It starts no time |
| `POST …/next` | `date`, `number` | Shows this question and starts its time, if it is the next one. Otherwise nothing changes |
| `POST …/answer` | `date`, `number`, `characterId` | Answers it, if it is open. Otherwise nothing changes |
| `POST …/feels-wrong` | `date`, `number`, `feelsWrong` | "This feels wrong", or false to take it back |

```js
daily: {
  date, endsInMs, count,             // the day in India, the time until the next one, and 5
  closed: [{ number, attributeKey, text, characters, chosenId, isRight, feelsWrong }],
  open: { number, attributeKey, text, characters, remainingMs },   // or null
  xp, level, newTitles               // what the day gave, and the player's level with it
}
```

| Status | Codes |
| --- | --- |
| 400 | `INVALID_REQUEST` |
| 401 | `NOT_SIGNED_IN` |
| 403 | `WRONG_PAGE`, `NOT_SECURE` |
| 409 | `DAY_OVER`, `NOT_ANSWERED` |
| 429 | `TOO_MANY_TRIES` |
| 503 | `TRY_AGAIN`, `NO_QUESTIONS` |

### Requests about the Tower

Also over HTTP, for guests too and also while accounts are off. Every one gets the same answer: `{ ok: true, data: { tower } }` or `{ ok: false, error: { code, message } }`. A guest's key comes in the header `x-tower-token`, never in an address. Without that header, the cookie says who it is.

| Request | Sends | Does |
| --- | --- | --- |
| `GET /api/tower` | Nothing | Shows the run as it stands |
| `POST …/start` | `replaces`: the run on the page, or null | Starts a run, if the saved one is that one and over, or if there is none. Otherwise nothing changes |
| `POST …/place` | `runId`, `step`, `attributeKey` | Puts the card there |
| `POST …/fight` | `runId`, `step`, `opponent` from 0, `prizeKey` or null on a floor without a prize | Fights, and pays for a cleared floor |
| `POST …/give-up` | `runId`, `step` | Ends the run |

A move with an old `runId` or `step` changes nothing and gets the newest state. Every change must come from our own page. A signed-in player also needs https, because their cookie would cross the network. A guest doesn't, so the Tower works in the same Wi-Fi.

```js
tower: {
  run: {                             // or null
    runId, step, phase, attributes, build,
    card,                            // the one to place now, or null
    floor, floorsCleared,
    opponents: [[character]],        // those of this floor. Empty in the draft and after the run
    nextBoss: { floor, characters }, // null above floor 10 and after the run
    hasPrize,                        // whether this floor has a prize. Not on the last one
    lastFight: { floor, opponent, isWon, points, decidedBy, rounds, prizeKey, prize },
    end, xp, newTitles,              // the titles that the last fight brought
    secretTitle                      // the name of the title "secret". Only there when it is one of them
  },
  floors: [{ isBoss, fighters }],    // always the ten normal ones
  lookMs, resultMs,
  account: { bestFloor, runs, level }   // null for a guest
}
```

| Status | Codes |
| --- | --- |
| 400 | `INVALID_REQUEST` |
| 401 | `NOT_SIGNED_IN` |
| 403 | `WRONG_PAGE`, `NOT_SECURE` |
| 429 | `TOO_MANY_RUNS`, `TOO_MANY_TRIES` |
| 503 | `TRY_AGAIN`, `TOO_FEW_CHARACTERS` |

### Where the 19 suggested events went

| Suggested events | In this contract |
| --- | --- |
| `create_room`, `join_room`, `update_lobby_settings`, `start_game`, `select_attribute` | Kept |
| `room_created` | The reply to `create_room` |
| `player_joined`, `player_left`, `player_disconnected`, `player_reconnected`, `host_changed` | `room_state`, plus a `room_notice` |
| `lobby_settings_updated`, `game_started`, `turn_started`, `character_generated`, `attribute_selected`, `game_finished`, `game_state_sync` | `room_state` |
| `timer_updated` | Removed. `turn.remainingMs` replaces it. |

### Limits

- **Per connection:** 10 events per second and 10 KB per message. Socket.IO's default message limit is 1 MB.
- **Per address:** 20 new rooms per 10 minutes and 30 join attempts per minute. These are loose because a hostel or campus network can share one address.
- **Connections, per address:** 100 open at the same time and 200 new ones a minute. A refused page keeps trying by itself.
- **Plain requests, per address:** 300 a minute to `/api/config`, `/api/showcase` and `/api/health` together.
- **Started matches, per address:** 200 an hour, with rematches. A saved match is about 11 KB and the free database has 512 MB, so a script that plays rematch after rematch can't fill it in a day. A start that the rules refuse doesn't count. The message is "Too many matches were started from your network. Try again in an hour."
- **The Tower, per address:** 300 requests a minute, and 200 new runs an hour, counted apart from the matches.
- **Accounts, per address:** 300 requests a minute, together with those about the daily questions, 20 sign-ups an hour, and 60 wrong tries in 15 minutes.
- **Accounts, wrong tries for one account:** 10 in 15 minutes from one address, so typing wrong passwords can't lock out a friend. From all addresses together 200 an hour, against many that guess at once. A right try doesn't count here.
- **Accounts, right passwords for one account:** 20 in 10 minutes from all addresses together, wherever the password is asked for: signing in, a new password, a new recovery code and deleting. After that nothing is checked, so the answer is the same for a right and a wrong one. Recovery codes have the same limit but a count of their own, so whoever knows the password can't stop the owner from setting a new one.

The numbers are in `config/game.ts`. Each count starts with the first event and ends when its time is up. Asking again while blocked doesn't make the wait longer.

- **One connect per connection:** a page connects to the game once on each network connection. A second connect on the same one ends it. It would start a new count of events, and thousands of them fit into one message, each taking the server's memory.
- **Socket.IO's own browser file:** the server doesn't hand it out (`serveClient: false`), because the page brings its own.
- **A blocked event** gets `RATE_LIMITED` and changes nothing: no disconnect, no countdown, no forfeit. For the two limits per address, the message is "Too many requests from your network. Try again in a few minutes."
- **What counts as a join attempt:** only a valid `join_room` from a player who isn't in a room. Reconnecting never counts, so a whole hostel can return at once after a restart.
- **What counts as one address:** one IPv4 address, or one IPv6 /64 block, which is normally one home or network. An IPv4 address written as `::ffff:203.0.113.5` is turned into plain IPv4 first. Otherwise all IPv4 players would share one count.
- **Behind a hosting proxy:** anyone can send a forwarded header with any address in it. The server ignores it unless the connection comes from a proxy named in `TRUSTED_PROXY`, a comma-separated list of addresses and ranges. It then reads the header from the right and takes the first address that isn't a trusted proxy. If the header is missing or broken, it uses the connection's own address. A header that can't be read also gives one warning in the log, without the address.
- **What the proxies look like:** the first connection through a trusted proxy writes one line into the log: whether the player's address could be read, how many trusted proxies were in front, and how many more addresses the header had. It never holds an address. If you opened the page yourself and there were more, a proxy is missing from `TRUSTED_PROXY`.
- **A missing setting:** if a forwarded header arrives and `TRUSTED_PROXY` isn't set, the server warns once in its log.
- **In `npm run dev:phone`:** everyone reaches the server through Vite, which runs on the same computer. So `server/phone.env` trusts only this computer, and Vite adds the address it saw. Players who come through a Cloudflare tunnel then each count by their own address.
- **Memory:** ended counts are deleted once a minute. Addresses are never saved or logged.

## Scoring, results and hidden ratings

The server adds up whole numbers only, so equal profiles always produce a true draw.

```latex
\text{score} = \sum_{a \,\in\, \text{attributes}} \text{rating}_a \times \text{weight}_a
```

- **Weights** are whole numbers that add up to 100. The server refuses to start if they don't. Players never see them.
- **Display:** a stored score of 7342 is shown as 73.42. Decimal weights would be unsafe: in a test, adding the same picks in a different order changed the total 42% of the time.
- **Ranking:** the highest score wins, and exactly equal top scores are a draw. Equal scores share a rank and the next rank is skipped: 1, 1, 3. Forfeited players are listed below the ranking without a score. In Lowest score the lowest wins, ranked the same way from the bottom up. See [How to win](#how-to-win).
- **Walkover:** the winner is shown without a score or pick labels, because their profile may be incomplete. This applies even when it is full.
- **Team duel:** each team's build is scored the same way, and its players share the result. See [Team duel](#team-duel).
- **Best and weakest pick:** the highest and lowest value of (rating − pool average) × weight, the other way round in Lowest score. Ties go to the attribute listed first. An average has decimals, so the server compares (rating × `poolSize` − `poolTotals`) × weight instead. The order is the same, and whole numbers keep ties exact. Both fields are PRIVATE, like ratings.

### Luck or skill?

After a match played to the end, the results page explains the result: how well each side placed its cards, how lucky the cards were, and what put the winner ahead. The rules are in `server/src/domain/luckOrSkill.ts` and `placing.ts`, and the numbers they use are in `luckLabels` and `luckSettings` in `server/src/config/game.ts`.

- **When:** after a match played to the end, never after a walkover or an abandoned match. If somebody left a Normal match early, the players who finished are compared with each other, and the one who left isn't in it.
- **Placing** is a percentage. For the same 10 cards, 0% is the score that random placing gets on average, and 100% is the best score that was possible. It is a whole number, rounded down, so only the best possible placing gets 100%. Worse than random is 0% too.
- **Finding the best placing:** 10 cards fit in 10 slots in 3.6 million ways, too many to try. `placing.ts` builds the answer up from smaller ones instead: the best way to fill a set of slots follows from the best ways to fill the sets with one slot less. 10 slots have only 1,024 sets, so it takes less than 0.1 ms. This is called dynamic programming. Tests compare it with trying every order.
- **Luck** is only a label. The server compares the side's cards, at their best placing, with 2,000 random sets of cards. Those come from the same choice of anime and are dealt as in a match with as many sides, so with few characters a set can have the same one twice, as in a real match.

  | Cards | Label |
  | --- | --- |
  | Among the unluckiest 10% | Very unlucky |
  | The next 20% | Unlucky |
  | The middle 40% | Average cards |
  | The next 20% | Lucky |
  | Among the luckiest 10% | Very lucky |

- **No luck where players choose:** a Mega draft and a Bid war show only the placing, and the sentence says "picked stronger cards".
- **The sentence** compares the winner with second place, or with everyone who shares it. The server sends `verdict`, and the page makes the sentence, because "you" is somebody else on every page.

  | `verdict` | When | For example |
  | --- | --- | --- |
  | `cards-and-placing` | The winner's cards were better, and so was their percentage | "You beat Kabir with better cards and better placing." |
  | `cards` | Only the cards were better | "You beat Kabir with better cards, not better placing." |
  | `placing` | The cards were not better, but the placing was | "You beat Kabir with better placing, not better cards." |
  | `close` | A draw, less than half a point between the two scores, or a winner with neither better cards nor better placing | "Too close to call." |

  That last case is rare, because the score comes from those two. It needs cards that are better on average, but not at their best placing: less than 1 match in 100 between normal players. After a Clash it is more common, because the rounds decide there. If the winner won more rounds, the page then says "Cards and placing didn’t decide this one. The rounds did."
- **Lowest score turns it around:** the best placing is the one with the lowest score, and weak cards are the lucky ones. The sentence then says "weaker cards".
- **It never holds up a match.** 2,000 sets take about 0.15 seconds, and no other match may wait that long. So the server works them out 6 at a time, about half a millisecond, and answers everyone in between. It starts when the match starts. The server keeps the sets for the next matches with the same anime, the same number of sides and the same way of scoring, for the last 200 such combinations. If a match ends before its sets are ready, the results show at once and this part is added a moment later. The code is in `server/src/rooms/luckTable.ts`.
- **What leaves the server:** the percentages, the labels and `verdict`, and like the rest of the results never during the vote or the Clash. The best possible score and the strength of the cards are PRIVATE. They are never sent, saved or logged.
- **Saved** with the match as `luckOrSkill`, so a restart shows the same. If a character was removed or has new ratings since it was picked, which takes a restart in the middle of the match, that match has none.
- **A mistake in this part** is logged and costs only this part. The results always show.

### This feels wrong

On the results page, a player can flag any pick on any team as "Should be better" or "Should be worse".

- **One per player per pick.** Choosing the other direction replaces the flag, and "Take my flag back" deletes it.
- **Checked by the server:** the player is in the room and in this match, the match has finished and its results are shown, and a pick with that `turnId` was made in it. Anything else is refused, and nothing is saved.
- **Saved before the reply:** the reply is `{ ok: true, data: {} }` once MongoDB has the flag, or `NOT_SAVED` if it couldn't be written. It never holds a rating, a score or anything about one. Nobody else in the room hears about a flag, and `room_state` doesn't change.
- **The page remembers its own flags** in `sessionStorage`, for the match on screen, so a refresh shows them again. `room_state` goes to everyone, so it can't say what one player chose.
- **After a Clash** a flag also saves the characters the pick was up against in its round and the round's label. Flags from the results list of rounds and from the cards are the same.
- **Never changes a rating by itself.** `npm run flags` writes `server/data/flags.csv`, which git ignores: one row per character and attribute, with Id, name, attribute, how many said better and worse, and from how many matches, most-flagged first. Flags from a Clash get rows of their own for each set of opponents and label, with two more columns: "Up against", their names joined by " & ", and "Clash label", such as "Neg diff". Both are empty for other flags. It reads only the flags and the characters' Ids and names, so no rating is read, written or printed. A person reads the file and decides whether to change the sheet.
- **Requests** count towards the limit of 10 events per second.

### Universal rating scale

Use one scale for every anime, but don't rate by raw power. If planet-level strength is 100 and a trained soldier is 5, drawing the soldier ruins a turn and luck decides the match.

A simulation of 45 characters from three anime shows the effect. With raw-power ratings, a strong player beat a casual one 62% of the time. With anime averages kept within about 20 points of each other, that rose to 80%. The ratings were made up, so treat this as a direction.

| Rating | Meaning across all anime |
| --- | --- |
| 90 to 100 | Among the best in the whole roster |
| 75 to 89 | Elite |
| 60 to 74 | Strong |
| 45 to 59 | Trained human or average fighter |
| 30 to 44 | Clear weakness |
| 0 to 29 | Very weak in this one attribute |

For example, with made-up characters: the Strength of Goro, who splits mountains, might be 97, that of Mika, a trained soldier, 52, and that of Ren, who never leaves the library, 31. Never write a real rating in this file, because the repository is public.

A few very low ratings are fine, such as 10 to 20 for the Aura of someone nobody notices. Spreading Aura from 10 to 100 left the stronger player winning 76% of simulated matches, against 78% with a narrow spread. When one whole anime was rated around 20 in everything, that fell to 63%.

A wide spread also makes an attribute count for more. In the same simulation, Aura's share of the score difference rose from 6% to 11% with no change to its weight. Set the final weights after the ratings are filled in.

### Keeping ratings private

1. **Database:** `ratings` is excluded from queries unless code asks for it by name.
2. **Public view:** one function builds `room_state` by copying named fields. It never sends a database document. In a test, Mongoose still printed `ratings` from a loaded document despite `select: false`.
3. **Outgoing check:** on the server, before sending, a strict Zod schema rejects any `room_state` with an unexpected field.
4. **Three automated checks** on whole matches:
   - Record every socket message and HTTP reply, and search them for private fields, ratings, weights, pool totals, token hashes, other players' tokens, and any other number made from ratings that isn't a final score, such as the best possible one.
   - Play the same match twice with different ratings and weights, in every mode and with every way to win. Every message before the results must be the same. This finds a leak with no private number in it, such as a list in order of strength. A Bid war is also played twice with a different face-down character, and twice with different bids: see [What stays on the server](#what-stays-on-the-server).
   - In random matches at many tables, no state may name a card that hasn't been dealt, laid open or turned over.
5. **Repository:** keep the real ratings file out of git and commit a small sample instead. The rating sheet must not be open to anyone with the link. The final weights stay out of git too, in `.env`, and a test fails if the ones in `config/game.ts` ever differ from each other. Tests and documents use made-up characters and numbers.
6. **Logs:** error messages never include ratings or weights. MongoDB and Mongoose quote saved data in theirs, so for those the log gets only the error's name and code.

Final scores still leak a little, even with hidden weights. With a 15-character pool, a script playing itself could work out how characters compare in each attribute in about 75 matches. The room limit stretches that to roughly 40 minutes, so treat ratings as hidden from normal players, not as a true secret.

"Luck or skill?" says a little more than the score alone, because a percentage also depends on what the cards would have brought in other slots. So a script may need fewer matches than that. To keep it small, players get only whole percentages and one of five labels, and only once a match is over.

The daily questions say a little too: "right" or "wrong" tells which of two characters has the higher rating in one attribute, but not by how much. That is 5 pairs a day for each account, and the server chooses them.

The Tower says more. A won or lost round tells which of two characters is better in an attribute and roughly by how much, as a Clash does, and a floor tells roughly where its opponents stand in the list. Who is in a boss above floor 10 also says a little about who is strong, but players get that far only with a strong build, and the bosses are always the same. With 200 new runs an hour from one address, someone patient could put the characters in an order, but would never see a number.

Analyze Game in Version 2.0 should be a separate endpoint with its own view function. It should only answer for finished matches, and only to their players.

## Risks

The two biggest risks come from game rules, not code, and both can be tuned after a playtest.

| Risk | Effect | Plan |
| --- | --- | --- |
| The 10-second forfeit on phones | Phones can suspend a page in the background, so answering a message may end someone's match | Keep `graceSeconds` in config, count forfeits, and raise it if playtests show accidental ones |
| Uneven universal ratings | Characters from weaker anime become wasted turns | Use the rating bands above and playtest with a spreadsheet first |
| Waiting between turns | With 4 players, each one waits for 75% of the match | Default to 15-second turns and show every profile filling up live |
| Rating workload | 300 characters × 10 attributes is 3,000 ratings | Build and playtest with the first 60 characters, which is 600 ratings, then add the rest in batches |
| Host restarts or sleeps | Live matches stop | Save after every turn and allow 60 seconds to return |
| Character image rights | Studios could ask for images to be removed | Keep every image replaceable from the database |

## Notes for the page

Connecting:

- Pass `auth` as a function, so each reconnect sends the newest session.
- Set `reconnectionDelayMax` to 2,000 ms. Socket.IO's default is 5 seconds, which is half of the 10 seconds a player has to return.
- After every connect, accept the first `room_state` even if its version is lower. After that, ignore older versions.
- Delete the saved session after any `session_ended`, and after `leave_room` succeeds.

Sending:

- A connection may send 10 events a second. Wait about 300 ms after the last click on an anime category, then send the whole list once.
- Send nothing while disconnected. Socket.IO would keep the request and send it after reconnecting, so an old click on Leave could arrive late.
- Every request can fail. Show the `message` from the reply, and use the `code` for anything the page does about it.
- The countdown can show 0 for 1.5 seconds before the server picks. Keep the pick buttons active during that time, because a click still counts.
- If a pick gets `TURN_ENDED`, the server was faster. The new `room_state` already shows what happened, so it needs no error message.

Showing:

- Leave asks for confirmation only during a match:
  - With attributes still to pick: "You'll forfeit and can't come back."
  - With every attribute picked: "You'll still be ranked, but you can't come back to see the results."
  - With teams, in a Team duel, or a Mega draft or a Bid war of 2 against 2, the team's build decides which of these, and the first one adds "Your teammate plays on alone." If the teammate has already forfeited, it says "You'll forfeit and can't come back, and your team loses."
- Copying needs `https` or `localhost`. Anywhere else the Copy button selects the text instead.
- At `localhost`, the lobby says that the invite link only works on this computer.
- The lobby warns players to keep the page open, because a locked phone forfeits after about 20 seconds.
- From a match's start until its results, the page keeps a phone's screen on, where the browser can (Screen Wake Lock). Browsers allow it only on https and `localhost`.
- A page that is in no room rests: it closes its connection when its tab has been hidden for 2 minutes, or when nobody has touched it for 10. It then sends nothing at all and looks the same. A touch, a key or showing the tab connects it again, and a tap on a button counts even if it is the one that wakes the page. A page in a room never rests.
- If connecting takes longer than 4 seconds outside a room, the page says: "The server was asleep. Waking it takes about a minute."
- For `INVALID_SESSION`: "We couldn't find your seat. The room may have closed."
- Divide a score by 100. In a walkover, and for players who forfeited, the score and both pick labels are null.
- A paused turn has `paused: true`, and its time left stands still.
- A player with a full profile can be `offline` and still be ranked. Don't show them as out of the match.
- When this player's own connection is lost, the page says "Reconnecting. Your seat is held for about 10 seconds.", with the number from `/api/config`. It shows no countdown, because it can't know when the server noticed. It says that the player forfeited only after the server's `session_ended`.
- On the results page, a lost connection says "Your place for a rematch is held for about 2 minutes.", with the number from `/api/config`.
- After the last pick, the page shows the finished draft for 600 ms more while the card lands, and then the vote or the results. This is only a picture: the match has already ended on the server.
- Sounds come only from what `room_state` shows, and never decide anything. Each event has a key that stays the same in every copy of the state, such as `match-1:pick:<turnId>`, and a tab keeps the keys it has played in `sessionStorage`. So a refresh or a reconnect plays nothing again. The first state a tab sees in a room plays nothing: that happened before the player arrived. The match number in the key keeps a rematch's sounds apart from the last match's. Ticks play only on this player's own running turn, and "time up" when the server picked for them. The sound files are in `client/public/sounds`.
- `DESIGN.md` describes how every screen looks.

## Notes for deployment

- **Two databases, one cluster:** the site uses `anime-draft-live`, through its own `MONGODB_URI` at the host, and your own computer keeps another one. The server logs the name of its database when it starts, and nothing else of the address. With `HANDOVER=on`, it doesn't start if the address names no database, because MongoDB would then use `test`.
- **Scripts for the site:** `characters:import`, `characters:check`, `characters:restore`, `accounts:recovery` and `flags` take `--live`, after two dashes: `npm run characters:import -- --live`. They then use the address in your `.env` with the site's database name, and every script says which database it is about to use. The sample can't be loaded there. The lists of flags get `-live` in their file names. The site shows new characters after its server restarts.
- A host that starts the new server before it stops the old one needs `HANDOVER=on`. The matches then go [from one to the other](#an-update-at-the-host). Without it, the new server would load matches that are still being played on the old one. Never run two servers on one database for longer than an update: only one of them has the rooms.
- The live site probably needs `HOST=0.0.0.0`. By default, the server takes connections only from its own computer.
- Set `TRUSTED_PROXY` to the host's proxies. Without it, all players share one limit.
- Check whether the host sends addresses with a port, such as `203.0.113.5:8080`. The server can't read those, so it logs a warning and those players share one limit.
- **One server for everything:** after `npm run build`, the game server also serves the page from `client/dist`, so there is one address and no second host. `/`, `/room/CODE`, `/profile`, `/daily`, `/tower` and `/privacy` get `index.html`, and every other address that isn't a file of the build is a 404. The files are listed once at the start, and a request is only looked up in that list, so nothing outside the folder can be reached. Without a build, the server has only `/api`, and `npm run dev` works as always.
- **The privacy page,** `/privacy`, says in plain words what is saved, why, for how long and who is involved. Every sentence has to be true of the code, so a change to what is saved changes `client/src/pages/PrivacyPage.tsx` too.
- **Start it with** `node server/src/index.ts`, not through npm. npm keeps the stop signal (SIGTERM) for itself, so the server would be cut off without saving its matches. `npm start` is only for trying it at home.
- **What browsers keep:** never `index.html`, because after an update it names other files. For a year everything with a fingerprint in its address: the scripts, the styles, the fonts and the sounds.
- **Compression** happens once, in the build: a Brotli and a gzip copy beside each script and style sheet. The page's code is 1.2 MB, or about 275 kB with Brotli.
- **A shared link** shows a title, one line and a picture of 1200 x 630, `client/public/link-preview.jpg`. Apps need the picture's full address, so the server adds it to the page from `SITE_ADDRESS`. A room's link shows the same and never its code. `npm run pictures:link` makes the picture and the tab's icon again, from the game's own sky, moon and card back.
- **Security headers** come with the page: scripts only from our own address and Google's button, connections only to those two, pictures from any https address or built into the code, as the logo on Google's button is, and no other site may show the game in a frame. `Cross-Origin-Opener-Policy` is `same-origin-allow-popups`, because Google's window has to answer the page. They are in `server/src/http/page.ts`.
- Accounts need https, and a host that passes on the `Host` header as the browser sent it. Otherwise the server thinks that every page is a stranger's and refuses sign-ins and connections.
- The live site's own settings then also need `ATTRIBUTE_WEIGHTS`, `SECRET_TITLE`, `ACCOUNTS`, `GOOGLE_CLIENT_ID` and `GOOGLE_ADDRESSES`. `.env.example` explains each.
- **A host that sleeps:** a free host puts the server to sleep after some minutes without traffic, and every message from an open page counts as traffic. So a page that nobody uses closes its connection. `client/src/room/rest.ts` has the times.

## Future scope

Written down only. Nothing is built or prepared for these.

- Daily leaderboard, for the [daily questions](#daily-questions)
- For [the Tower](#the-tower): a leaderboard, a choice of anime, "Luck or skill?" and "This feels wrong"
- A share picture of the results

## Folders and settings

```text
anime-draft/
  package.json              one "dev" command starts both apps
  .env.example              setting names only, no real secrets
  shared/src/               Zod schemas and types used by both apps
  server/src/
    config/                 settings, attributes, placeholder weights, timers
    domain/                 game rules, with no sockets or database
      modes/                one file for each mode
      winRules/             one file for each way to win
    rooms/                  live rooms, timers, room service
    accounts/               signing in, passwords, the cookie, Google
    xp/                     XP, levels, ranks and titles
    daily/                  the daily questions
    tower/                  the Tower: what is drawn, a fight, and its XP
    sockets/                event handlers, identity, rate limits
    persistence/            loading and saving in MongoDB
    http/                   /api/config, /api/showcase, /api/health, /api/account, /api/daily, /api/tower and the built page
  server/scripts/           character import, recovery codes, and the lists of what feels wrong
  server/data/              characters.csv (ignored by git) and a small sample
  client/src/
    pages/                  one file for each page
    components/             cards, timer, profiles, windows
    room/                   socket connection and room store
    account/                who is signed in
    daily/                  what the page knows of the daily questions
    tower/                  the climb in the Tower, and what a guest's browser keeps of it
    reactions/              whether other players' emoji show
    scene/                  the sky, moon and sea behind the pages
    sound/                  which sound plays when
    fonts/                  the fonts that the page uses
```

The `shared` folder is the reason for using one repository. Both apps import the same event definitions from it.

| Setting | Used for |
| --- | --- |
| `MONGODB_URI` | Atlas connection |
| `CLOUDINARY_URL` | Image uploads by the import script |
| `PORT` | Server port |
| `HOST` | Optional. The address that takes connections. The default, `127.0.0.1`, is only this computer. |
| `TRUSTED_PROXY` | Optional. The hosting proxies whose forwarded addresses count |
| `ATTRIBUTE_WEIGHTS` | Optional and private. The final weights. Without it, all attributes count the same |
| `SECRET_TITLE` | Optional and private. The name of the title for beating the last floor of the Tower, at most 30 characters. Without it, nobody gets that title |
| `ACCOUNTS` | Optional. `on` turns accounts on |
| `GOOGLE_CLIENT_ID`, `GOOGLE_ADDRESSES` | Optional. For the "Sign in with Google" button |
| `HANDOVER` | Optional. `on` is for a host that starts the new server before it stops the old one |
| `SITE_ADDRESS` | Optional. The site's own address, for the picture of a shared link |
| `STATUS_LINE` | Optional. `on` prints one line a minute about the server. `npm run dev:phone` sets it |

The page and the server share one address during development, so no cross-site setting is needed. Tests use Node's built-in test runner, and the server runs TypeScript directly on Node 22, so neither needs an extra tool.
