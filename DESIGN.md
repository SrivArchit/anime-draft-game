# Design: Anime Attribute Draft

The locked look of the game. Every screen follows this file, and so does every design skill: it overrides a skill's own themes, fonts, layouts and palettes. Change it on purpose, never as a side effect.

This file is only about how the game looks. The game rules are in `docs/game-rules.md`. If the two disagree, the rules win.

**References:** `docs/ui-concept/screens/` has a picture of each main screen at 1528 x 732 (Archit's laptop window) and on a 390 x 844 phone. `docs/ui-concept/mock.html#draft` draws them in a browser. Change `#draft` to `#home`, `#lobby`, `#rival`, `#last`, `#end`, `#pdraft`, `#pend` or `#phome`. Reuse its sky shader. Its characters, names, scores and room code are made up, so never copy them. It still has a crystal in front of the moon. The game has none. Its landing page and its sea are replaced by the rules for them below.

## The idea

**Every pick is a card.** Each turn a character card stands in front of the moon. Taking an attribute sends the card into that slot of your hand. By the end, your hand holds one card per attribute, and that is your fighter.

**The moon is the timer.** A dark shadow crosses it as the turn runs out. In the last 3 seconds the ring around it, the clouds and the timer panel turn crimson, and one small white star shines on its edge.

Everything is flat colour, like ink artwork. There is no glow, blur, glass or soft shadow.

## Tokens

```css
:root {
  --bg: #09080D;         /* page and night sky */
  --bg-2: #15121B;       /* inputs, empty or muted slots */
  --card: #1C1823;       /* cards and panels */
  --purple: #A96BE4;     /* buttons, open slots, selected options */
  --crimson: #8B2635;    /* last seconds and "Weakest pick" only */
  --highlight: #C69AFF;  /* what matters right now: the aimed slot, the player picking, links */
  --text: #F4EDF9;
  --text-2: #9B91A4;
  --line: #4a4057;       /* borders on cards and panels */
  --line-2: #80699a;     /* the thin line around a character picture */
  --mute: #2f2839;       /* borders of slots you can't pick now */

  --font-display: 'Dela Gothic One', 'Arial Black', sans-serif;
  --font-body: 'Zen Kaku Gothic New', system-ui, sans-serif;
}
```

- Mostly black and charcoal. Purple marks what you can act on. Crimson is rare.
- The painted sky needs a few shades between these, such as the clouds. They are in `client/src/styles.css` too, and only the sky uses them.
- Text is never crimson. Crimson is only a fill, with `--text` on it.
- Display face for titles, names, attribute names, scores, the timer and the room code. Body face, weights 500 and 700, for the rest. Sentence case. Nothing under 13px.
- Corners are square or 3px. Cards and panels have three punched holes at the top, like animation paper, and the background shows through them.
- Host both fonts with the app. Both use the SIL Open Font License. Each attribute also shows one kanji, so the app has a small font with exactly the kanji in use. `npm run fonts:kanji` makes it again when they change, and `npm test` fails if it's out of date.

## Attributes come from the server

The number of attributes, their names, descriptions, short labels (STR, SPD and so on) and kanji come from `/api/config`. Never hard-code eight. Layouts must work for 8 to 10 attributes.

A match keeps the attributes it started with. So during a match the list, names and descriptions come from `room_state`, and only the kanji and the short labels come from `/api/config`.

## Cards

- **Character card:** portrait, 3:4. The Cloudinary picture fills the frame with a thin `--line-2` border, and the name, title and anime sit below it on `--card`. A character without a title shows no empty line.
- **Cropping:** ask Cloudinary for a face-centred crop (`g_face`). There are only two: 3:4 for the large character card, with as much of the picture as fits (`c_fill`), and square and zoomed in on the face for everything small (`c_thumb`). They are set in one place, `client/src/components/pictureUrl.ts`. Archit chose `g_face` after comparing it with `g_auto` and `g_north` on ten real pictures. Where Cloudinary finds no face, it shows the middle of the picture.
- **While a picture loads, or if it fails:** show the frame in `--bg-2` with the character's initials. Never a stock picture.
- **The landing page's hand:** 7 cards, or 5 larger ones in a window under 1024px, in a gentle arc just above the horizon. Each is tilted 3.4 degrees more than the one before it. A card shows a real character's face, the name on up to two lines and one attribute in `--highlight`. On phones it shows only the attribute. The characters come from `/api/showcase`, which leaves out those marked Hidden in the sheet. If that fails or returns too few, each card shows an attribute with its kanji instead.
- **Slot, open on your turn:** `--card` with a `--purple` border, the kanji large in `--highlight`, the attribute name and a short description. The kanji takes only the room above the name and never covers it. Where a slot is short, the description goes first, then the kanji.
- **Slot, aimed at:** the slot rises, fills with `--highlight`, shows the current character's picture inside, and says "Take this".
- **Slot, filled:** the picture, zoomed in on the face, the attribute and the character's name, with a `--line` border.
- **Slot, not your turn:** `--bg-2` with muted kanji. It can't be pressed.
- **Small cell, in a build row:** the friends' rows, the other team's or side's, and in a Mega draft on phones your own. A taken attribute shows the face. An empty one shows its short label (STR, SPD, DUR and so on), the same as the vote's, in bold 13px `--text-2` on `--bg-2`, so everyone can see what a build still needs. In a cell under 28px the letters sit a little closer. A cell under 25px has no room for three letters, so it keeps its kanji: only in a Normal draft's or a Team duel's rows on the smallest phones held sideways, such as 667 x 325. The large slots keep their kanji everywhere.

## Screens

| Screen | Layout |
| --- | --- |
| Landing | Above the horizon: a hand of character cards in front of the moon, which rises behind them. Below the horizon, over the sea, one centred column: the title (58px, one line), one line about the game, the form and a "How to play" link. The form is one panel, 560px wide. First "Your name" with a purple Create room button. Then a divider that says "Have a room code?", and the code field with an outlined Join room button. Inputs and buttons are 48px tall. A problem shows right under the field it is about, also when the server found it. The page scrolls only while such texts are there, or on a phone held sideways. It then moves by itself, so the text and its field are always in view. |
| Landing, from an invite link | The same page, but "You're invited to room K7MPQ2" replaces the line about the game, followed by a small "Use a different code" link. It switches to the normal form, with the code ready to change, so a wrong link never leaves anyone stuck. In the form, "Your name" has a purple Join room button. Below the divider "or" is an outlined "Create a new room" button. |
| How to play | A dialog with three steps: a random character appears each turn, take one attribute from them, and when everyone has filled all their attributes the strongest build wins. It says that ratings stay hidden, and takes the number of attributes from `/api/config`. One button, "Got it". Escape and a click outside close it too. |
| Lobby | Panel on the left: huge room code, Copy room code, Copy invite link, Leave room, the mode, one box per seat, settings (seats and turn time side by side, then the anime as chips with their character counts), Start match and the "keep this page open" note. On the right, three character cards fanned out in front of the moon, between the panel and the edge of the window, never touching either. Each shows a square picture, the name and the anime, like the landing page's hand. They come from `/api/showcase` with only the anime ticked in the lobby, never from a match's deck, and never a Hidden character. When the ticks change, new cards come. While they load, if that fails, or with nothing ticked, the cards lie face down. The back of a card is dark with a thin border and a small purple moon disc in the middle. Guests see the settings but can't change them. A taken seat says "Host" or "Joined", never "Ready", because there is no ready button. While someone's connection is lost, it says how long their seat is held. The invite link's text shows only when the browser blocks copying. It doesn't scroll on a 1528 x 732 window, even with 13 anime. |
| Draft | Your friends' builds top left, one row each: the name and how many they have, then a small cell per attribute, with the face once it's taken and the short label until then. The character card in the middle, in front of the moon. Status, seconds and Leave match top right, and below them a dark panel with a thin purple left edge and normal text, with the newest pick or a lost connection. It is quieter than "Your turn". Your hand of slots along the bottom. It never scrolls. |
| Friend's turn | Their row is highlighted. Your slots are muted. The card they just took flies to their row while the next turn is already showing. The panel with the purple edge says what they took. When a friend is out, only the pictures in their row fade, so their name and "Forfeited" stay easy to read. |
| You lost connection | The whole scene and the page lose their colour and turn grey. A panel with a thin border in the middle of the window: "Reconnecting" and "Your seat is held for about 10 seconds." On the results page it says "Your place for a rematch is held for about 2 minutes." After an abandoned match, where there is no rematch, it says the results come back when you do. The 10 comes from `/api/config`. No countdown, because the page can't know the server's exact time. It keeps trying, and says that you forfeited only when the server says so. Colour comes back when you return. |
| Session ended | The same grey scene and panel, with the message from `docs/game-rules.md` and one button, "Back to start". |
| Returning | After a refresh, until the room arrives: the panel in the middle, with "Returning to your seat…" and "Keep this page open". The scene keeps its colour. |
| Leave dialog | Only during a match. A dialog like "How to play": "Leave the match?", the warning from `docs/game-rules.md`, then Stay (purple, first, so Enter never leaves by accident) and Leave (outlined). Escape and a click outside mean Stay. |
| Other-room notice | A tab in a room that opens another room's invite link. A panel at the top, in front of the room: "You're still in room K7MPQ2. Leave it to join W4XYZ9.", then "Stay in room K7MPQ2" (purple) and "Leave room K7MPQ2" (outlined). Leave asks first during a match. |
| Before connecting | On the start page, a small line at the top says "Connecting to the server…" until the first connection. |
| Vote | After the last pick, before the scores. Panel at the top left, like the results page's but a little wider on a desktop: "Who do you think won?" (40px on a desktop, so it stays on one line), then "Vote for the team you think scored highest. The scores come next.", or "Your vote: Kabir's team. You can change it until the time is up." once you have voted. Under it, one row: the seconds left as a large number, "Waiting for Kabir and you." (or "Everyone here has voted.") in muted text, which names a friend who dropped too, because the vote waits for them, and an outlined Leave. In the last 3 seconds the panel turns crimson, as on your own turn. The moon is the 30-second timer. Below the panel, every team in seat order, one full-width row each, two columns on a desktop: the name (and "(you)"), "Your vote", "✓ Voted" in highlight or "Not voted yet" on the right, and a small face per attribute, with the kanji where nothing was taken. Every attribute is named, so you can see who got Strength and who got Trash Bin. On phones, one row of short labels in bold 13px (STR, SPD, DUR and so on, from the config) stands above the teams, each over its own column of faces. From tablets up, each face has its full name under it in 13px. Where the faces would be narrower than the longest name (about 57px), they go in two rows: on tablets under 720px, and in the desktop's two columns under 1500px. The faces are then a little lower, so the page still fits. On a laptop, the faces grow into the room left at the bottom of the page, so wide, low faces don't lose the tops of their heads: they stop at square, never get lower than the base height, and the page still doesn't scroll. The room is measured, because it depends on how many teams there are and how the names wrap. Each row is a button: pressed, it is purple with a highlight left edge. Nobody sees who voted for whom. A friend who dropped or left shows their status in place of "Not voted yet", on the same line as the name. A forfeited player's row is not a button, and its faces are faded, but not their names. It doesn't scroll at 360 x 640 or larger. |
| Results | Panel at the top left with "You win", "Kabir wins" or "It's a draw", and a button for every player with their score, rank and name. Your own says "You". After a vote, each button has the team's votes on a third line, "2 votes" (13px, 14px from tablets), and the line under the title ends with "The vote got it right.", "The vote got it wrong.", "Split vote." or "Nobody voted." Winners have a larger score. The player whose cards show is purple, and the winner comes first, or you if you share a draw. Below, their cards lie in a gentle arc, with "Best pick" in purple and "Weakest pick" in crimson on a corner ("Best" and "Weakest" on phones). Every card is a button. It opens "Does this feel wrong?" with the attribute, the character and whose team it is on, two outlined buttons, "Should be better" and "Should be worse" (the chosen one is purple), "This helps us fix unfair ratings. It won’t change this score.", Close, and "Take my flag back" once there is a flag. A flagged card shows a small highlight-coloured badge on the lower left of its picture: "↑ Better" or "↓ Worse", only the arrow on a narrow card. The line under the scores says "Choose a player to see theirs, or a card that feels wrong.", and only "Tap a card if it feels wrong." on phones. Under the cards, the rematch: "Play again" is the main purple button, next to an outlined "Leave room" ("Leave" on phones). Pressed, it becomes an outlined "I’m not ready", and a tick appears before that player's name on their score button, for everyone. Above the buttons, "Next match: 15-second turns, all anime" (up to three anime by name, then "and 2 more"), with a "Change" link for the host that opens a dialog with the lobby's turn time and anime, and Done. When the players still here allow another mode, as after a Team duel or with 4 players in Normal, the dialog starts with the Mode choice. Under it, one line says who wants to play again, and that we're waiting for one more player or for the host. Once at least 2 are ready, the host also gets "Start rematch", a second purple button. On phones and tablets these two lines sit at the bottom of the panel, under a thin rule. On a desktop they sit to the left of the buttons, so the cards keep their height. With fewer than 2 players left it says "Nobody else is here for a rematch." and offers "Make a new room". A player the rematch started without keeps their results, with "The rematch started without you.", an outlined "Back to start" and "Make a new room". After an abandoned match there's only "Leave room". It doesn't scroll at 390 x 664 or larger. |
| Walkover | The same page without scores and marks: "Everyone else left, so there are no scores." The buttons say "Won" and "Left" in place of a score, and an attribute that nobody filled is a dark card with its kanji and "Not taken". |
| Mode, in the lobby | Above the seats, "Mode" with the list of modes from `/api/config`: Normal, Team duel and Mega draft. From tablets up they are one row of choices, like the turn time. On phones they are a list, one mode per row, each 44px tall with its name on the left, so more modes fit later. The chosen mode's description is in muted text beside it from tablets up, so the row is no taller than the choices, and under it on phones. The results page's Next match window is narrow on every screen, so it always shows the list, with the description under it. Guests see the mode's name and description. A new mode on the server appears here by itself. In a Team duel the seat choice is hidden, because it always has 4. |
| How to win, in the lobby | Under the mode, "How to win" with the list from `/api/config`: Highest score and Lowest score. It looks and behaves exactly like the mode's list: one row of choices with the description beside it from tablets up, a list of 44px rows on phones, and always a list in the Next match window. Guests see its name and description. A new way to win on the server appears here by itself. |
| Lowest score, during a match | "Lowest score wins." in bold `--highlight` at the start of the status line's description, on every turn and every screen, in Normal, Team duel and Mega draft, and once the last card is taken. It comes first, so a line cut short on a small phone keeps it. The vote starts its line with it too and asks "Vote for the team you think scored lowest.", and the results put it before their line of text. Highest score shows nothing new. The Next match line names the way to win unless it is Highest score: "Next match: Lowest score, 15-second turns, all anime". |
| Team duel lobby | The seats are two teams side by side, "Team 1" and "Team 2", with "· your team" after yours, so the teams differ by name and place as well as colour. Each team has its two seats in the order they play: stacked on phones, side by side from tablets up, with a wider gap between the teams there. Your team's heading has a "Switch to Team 2" link right after the name, well away from the other team's, which wraps under the name on a phone, and both teams' seats still start at the same height. If that team is full, your seat says "Wants to switch" in highlight for everyone, and the link becomes "Stay in Team 1". |
| Team duel draft | The other team is one row at the top, "Team 2 · Kabir & Mei", with their shared build and "Picking" while one of them picks. The turn panel says which. Your team's slots are along the bottom under "Your team · Archit & Rin", with your teammate's connection beside it while they are away. Every filled slot says who placed it, "You" or a name, on the lower right of its picture. After the last card, "Last card taken" says "The results come next." It fits a 390 x 664 phone and a 1528 x 732 laptop without scrolling. |
| Team duel suggestions | While your teammate picks, the free slots of your build have a dashed purple border, and each is a "Suggest Speed" button. The turn panel says "Tap a free slot to suggest it to Rin." The slot you suggested turns solid highlight, with a small "Tip" tag in highlight on its top left and its kanji in highlight, and the panel says "You suggest Speed. Tap it again to take it back." The picker sees the same tag and border on that slot's button, and "Rin suggests Speed." before the rest of their line. The other team sees the slot outlined in the text colour in your team's row, which stays readable on its highlight, and "Rin suggests Speed." after "From Nico Robin." Screen readers hear "Rin suggests this." on the slot. |
| Team duel results | No vote: the results come straight after the last card. One button per team, the winner first: the score, "1. Your team" or "2. Team 2", and the players' names, with a tick before each name that is ready to play again. The title is "Your team wins", "Team 2 wins" or "It's a draw", with "Both teams have the same score." The cards are the chosen team's build ("Your team's cards"), each with who placed it, and "Choose a team to see theirs". A walkover says "The other team left, so there are no scores." The rematch needs all 4 players. Under "Next match", one line shows the next match's teams, "Team 1: You & Kabir · Team 2: Rin & Mei", cut short with an ellipsis if a long name doesn't fit, and a "Switch to Team 2" link ("Switch" on phones), or "Stay in Team 1" while you wait. The score buttons keep the teams that played. The status says "Mei wants to switch to Team 1." or "Waiting for someone in Team 2 to switch with you." On phones it shows only one sentence, the wish or what we're waiting for, because the ticks on the score buttons already say who is ready. A screen reader still hears all of it. With fewer than 4 left the teams line goes, and it says "A Team duel rematch needs all 4 players.", with "You can change it to Normal." for the host, and offers "Make a new room". The host's Next match dialog starts with the Mode choice, showing the modes the server allows and the one just played. The Next match line names the mode once it differs: "Next match: Normal, 15-second turns, all anime". It doesn't scroll at 390 x 664 or larger. |
| Mega draft lobby | The Mode row has a third choice, Mega draft. The seat choice is called "Players", with "1 against 1" and "2 against 2", and guests see "Players: 2 against 2". 2 against 2 shows the two teams as in a Team duel. 1 against 1 shows two plain seats with no Switch link, because a random side starts. When the ticked anime have fewer than 30 characters, the line under the anime says "Mega draft needs at least 30 characters. Tick more anime." in highlight, instead of the usual note. |
| Mega draft, phone | No scrolling at 390 x 664 and 360 x 640. From the top: the status line, then the other side's build as one row, then the 30 open cards as a grid of small faces, 6 across and 5 down, each with its name on one line, then your build as one row of small cells, "Your build" or "Your team · Archit & Rin". The status line starts with a square where the small moon shows through from the sky, then the title ("Look at the cards", "Your turn", "Kabir is picking" or "Last card taken") with one line under it, then the seconds as a large number, and Leave and the sound button stacked. Its background turns crimson in the last 3 seconds of a turn. The newest pick is heard by screen readers but not shown, to keep the cards large. Held sideways (fits 667 x 325), the status runs across the top, so who starts and what to do are never cut short, the cards are 10 across and 3 down with faces only, and the two builds sit side by side at the bottom, the other side's on the left. A tablet uses the same layout with larger cards and moon, and your full slots along the bottom, which show your build but don't take a card: the card's panel does. |
| Mega draft, laptop | Fits 1528 x 732. Three columns over your slots: the 30 cards on the left, 6 by 5 with names. In the middle, the chosen card stands large in front of the moon, or a card back with the small moon until you choose one. On the right, the status panel with the title, its line, the seconds and Leave match, then the other side's build, then the newest pick. Click a card, then one of your free slots. The status says "Choose a card, then a slot." and then "Choose a slot for Nico Robin." A card someone took shows faded in the middle, with "Kabir took it for Speed." |
| Mega draft cards | Every card is a button, also before the first turn and when it's taken, so anyone can look at it. A taken card stays in its place with its picture faded to 35% and its name muted, and who took it ("You" or a name) on a tag along the bottom of the picture. A suggested card has a highlight border and a small "Tip" tag on its top left. The arrow keys move between the cards, and Home and End go to the first and last. Screen readers hear "Nico Robin, One Piece, taken by Kabir for Speed", or "…, suggested by Rin". |
| Mega draft, the card's panel | On phones and tablets a tapped card opens a dialog: the card's picture large (3:4), its name, title and anime, one line of what you can do ("Nobody can take a card yet.", "Choose an attribute for it.", "You took it for Speed." or "Rin suggests this card."), and the seconds left. On your turn, your free attributes follow as buttons in two columns, each at least 44px tall with its kanji and name. Tapping one places the card and closes the panel. The picker's teammate gets "Suggest this card", or "Take back suggestion" once they have. Close, Escape and a tap outside close it. Held sideways, the picture is on the left and the attributes are in four columns without kanji. |
| Mega draft suggestions | In 2 against 2, while your teammate picks, the status says "Tap a card to suggest it to Rin." ("Choose" on a laptop). A suggested card gets the Tip tag and highlight border on every screen, and the status says "Rin suggests Nico Robin." or "You suggest Nico Robin." for everyone, before the picker's own line. |
| Mega draft results | No vote: the results come straight after the last card. 1 against 1 looks like Normal's results, "You win" or "Kabir wins", with no names on the cards. 2 against 2 looks like the Team duel results, with who placed each card. The Next match line names the sides, "Next match: 1 against 1, 20-second turns, all anime". If only 2 of a 2 against 2 are left, it says "A Mega draft rematch needs all 4 players.", and the host also gets "You can make it 1 against 1.", which the Change dialog's Players choice does. |

**Phones (under 620px):** friends' rows on top, the character card and status side by side, the newest pick, then the slots in two rows without their descriptions. A phone held sideways has the friends, the card and the status in one row, the newest pick under the status, and every slot in one row below. The card then shows only the name. A paused turn says only "Paused" on phones, because the friend's row above says who is reconnecting. It doesn't scroll at 667 x 325 or larger. Tablets under 1024px use the same layout, with the descriptions, a larger card and moon, and a status panel about as tall as the card. The draft fits a 390 x 664 screen without scrolling. In slots too narrow for the display face, the attribute name is in the body face. On the landing page the column fills the width with 16px margins, and the title is 40px on two lines. On short phones the horizon is higher and the moon is smaller, so everything fits a 390 x 664 screen without scrolling. The results have the moon on top, then the panel with the rematch at its bottom, two rows of cards, and a row of buttons where the main one takes the space left. In the lobby, the three cards are small and above the panel (on tablets too), with only their pictures when they are too narrow for a name, the seats are two by two, and Start match stays at the bottom of the screen while the page scrolls.

## Motion

- **Big motion is kept for three moments:** the card arriving, a pick, and the results being dealt.
- **The card arriving:** every turn it drops in face down, with the small moon on its back, and turns over, in about 480ms. The status panel already has the name.
- **A pick:** the card flies from the centre into the slot, or into the small cell in a friend's row, in 600ms. It never delays anything. The next turn's state shows at once, and the flight finishes on top of it. Clicks go through it. Nothing flies after a refresh, or if the page missed the turn. After the last pick of a match, the draft stays for those 600ms with "Last card taken", so that this card can land too. Then the vote opens, or the results after a walkover.
- **A Mega draft:** no card arrives. A taken card flies from its place among the 30 cards, as its face, into the slot or the small cell in the 600ms of a pick, with the same lift and tilt, and lands fitted inside it. The card fades in its place and the slot fills at once underneath, so the flight never delays anything, and the next turn already shows. The same rules as a pick: clicks go through it, nothing flies after a refresh or if the page missed the turn, and after the last card the draft stays for those 600ms with "Last card taken".
- **The results being dealt:** when the vote ends, or straight after a walkover, the cards fly one by one from where the last character stood, face down, and turn over, in about a second. Another player's cards only fade in, in under 300ms. After a refresh the cards are just there.
- **Everything else:** under 300ms, using only `transform` and `opacity`.
- **The landing page's hand, and the lobby's cards:** every 4 seconds one card flips to another character, in 260ms. The picture has loaded before the flip starts.
- **The moon:** `turn.remainingMs` from `room_state` drives it, for every player's turn, `vote.remainingMs` for the vote's 30 seconds, and `look.remainingMs` for a Mega draft's 15-second look at the cards. In a Mega draft the moon stands behind the chosen card on a laptop, and small, in the square at the start of the status line, everywhere else. Always show the seconds as a number too. If the turn is paused, the shadow stops where it is.
- **At 0:** the slots stay pressable until the next `room_state` arrives. The page never ends a turn or picks for anyone.
- **Reduced motion:** with `prefers-reduced-motion`, cards appear in place without flying, the results open at once, the cards on the landing page and in the lobby don't change, and the clouds and the sea stand still. The moon and colours still change.

## Sound

Short lo-fi effects for what happens, and one lo-fi theme that loops on every page. The files are in `client/public/sounds`. Every page has a sound button, a speaker in a 44px square with a thin border: at the top right of the page, and in the draft next to Leave match. It opens a small panel with Music and Effects volumes and "Mute all sound". The browser remembers them, and all of it works with a keyboard. A speaker with a cross means nothing can be heard.

| Sound | When |
| --- | --- |
| `button` | A click on any button, except a slot, which has its own |
| `player-join`, `player-leave` | Someone else joins, or leaves or forfeits |
| `match-start` | The match starts, and each rematch |
| `card-reveal` | A new character arrives. In a Mega draft, once when the 30 cards are laid out, and never on its turns |
| `your-turn` | Your turn starts. Only you hear it |
| `pick`, `friend-pick` | You take an attribute, or a card in a Mega draft, or someone else does. `friend-pick` also plays once when a friend votes, but not when they change their vote |
| `timer-tick` | Each of the last 5 seconds of your own turn |
| `time-up` | Time ran out and the server picked for you |
| `win`, `lose`, `tie` | The results open, after the vote. Never during it |
| `soft-2-lofi-night` | All the time, on every page: the theme. It plays once from the start, then loops from 0.5 to 53.8333 seconds |

- The theme is at 40% on the landing page, in the lobby and on the results page, and 28% during a match and its vote, before the player's own Music volume. It moves between the two over about a second. It never stops or starts again when the page changes, and fades in from silence when it first starts. It fades out while win, lose or tie plays, then slowly comes back.
- How long a sound is always comes from the file itself, never from the code.
- Browsers block sound until the first click or key press, so nothing plays before that, and the theme starts then.
- The effects download after the page has, so they never slow it down, and are made ready after the first click or key press. The theme is much larger, so it downloads only then. While the sound is muted, nothing is made ready and the audio rests, which saves memory and battery. A file that is missing or can't be played is left out, and the game goes on.
- Each file's address ends with a fingerprint of its contents, such as `pick.mp3?v=3f9a1c07d2`. A file replaced under the same name gets a new address, so no browser keeps playing an old copy. Restart `npm run dev` after replacing one.
- Each sound plays once per event, never again after a refresh or a reconnect. A tab that arrives in a room hears only what happens from then on. A rematch's sounds are its own, so its start, turns and ending play again, each once.
- `match-start`, `card-reveal` and `your-turn` never overlap: each waits for the one before. A card's sound that would wait more than a second is left out, so "your turn" is never late.
- Everything goes quiet while the tab is hidden.

## Three.js

One canvas behind the page draws the sky, moon and sea. Pin the version, cap the pixel ratio at 2, draw about 30 times a second, and pause drawing when the tab is hidden.

Without WebGL, show a flat dark sky with a CSS moon. It has the same size, place and shadow, and a plain crimson ring in the last 3 seconds. It also shows while the sky loads, and if the browser takes the drawing away. The game must stay fully playable.

**The sea:** almost black, getting darker so slowly that no bands show. The horizon is a soft, dim line. The waves can be seen, but stay quieter than the text and the form:

- Ripples are thin, flat lines with tapered ends, never blurred or glowing. They get fewer and fainter towards the bottom.
- Two layers drift slowly sideways: many short ripples, and fewer long ones that are faster.
- Small waves pass through the rows, so every line bends, rises and falls.
- The moon's reflection is a narrow column of short ripples under it. It sways like a ribbon, and its lines get thin and break.
- Everything moves smoothly in every picture. With `prefers-reduced-motion` the sea stands still.

When the connection is lost, the shadow stays where it was, because the page can't know the time.

`client/src/scene/moon.ts` says where the moon stands on every page.

## Real, not filled in

- Show real characters, players and results. No invented statistics, player counts or reviews.
- Never show a rating or a weight, or hint at one with bars, stars or tier labels.
- Write plainly: "Take one attribute from Nico Robin", not "Unleash your ultimate draft".
- Buttons say what they do: "Create room", "Join room", "Start match", "Leave match", "Back to start".
- Errors say what happened and what to do next.

Don't use: glowing edges, purple-to-blue gradients, glass panels, emoji as icons, small capital labels above headings, one coloured word in a title, or arrows at the end of button text.

## Deliberate choices

A design checker may flag these. They are intentional:

- A dark page with a purple moon. The moon is the timer, and the palette was chosen by the owner.
- A 3D scene behind the page. It is part of the timer, and the game works without it.
- Kanji beside attribute names. They are decoration, and the English name is always there too.

## Text and touch

- Every apostrophe on the page is the curly one (’). The import changes the straight ones in the sheet's names and titles. A player's own name stays as they typed it.
- Where a finger is the pointer, everything you can tap is at least 44px tall and wide, on tablets too. With a mouse, small controls such as the chips stay smaller, so the lobby fits a laptop window.

## Before a screen is finished

1. It works with a keyboard, and focus is visible.
2. Checked at 360px, 768px, 1280px and 1528 x 732, with long names such as "Bertholdt Hoover (Colossal Titan)" and 16-character usernames.
3. Loading, empty, error, reconnecting and missing-picture states exist.
4. Text contrast is at least 4.5 to 1, or 3 to 1 for large titles.
5. Tried on a real phone, and the scene stays smooth.
