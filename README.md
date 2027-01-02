# Anime Attribute Draft

A real-time multiplayer game for 2 to 4 players in the browser. You see an anime character, take one of its attributes, such as Speed or Aura, and build the best fighter from ten different characters. The ratings stay hidden, so you have to know your anime.

**Status:** all four modes work, on phones and on computers, as a guest or with an account. It runs on Render, on the free plan. A push to this repository doesn't update the site: that is a step of its own.

*An unofficial fan project, not connected to any anime studio or publisher. There is no studio art in this repository.*

| | |
| --- | --- |
| ![The start page, with a hand of cards in front of the moon](docs/pictures/start-page.png)<br>Start page | ![Your turn: a character card, the seconds left and ten slots to fill](docs/pictures/draft.png)<br>Normal: take one attribute |
| ![A Mega draft: 30 open cards, one of them chosen](docs/pictures/mega-draft.png)<br>Mega draft: 30 open cards | ![A Bid war: one open and one face-down card, with a slider for the bid](docs/pictures/bid-war.png)<br>Bid war: bid in secret |
| ![A Clash round in Battle IQ that ends with Neg diff](docs/pictures/clash.png)<br>Clash: one attribute at a time | ![The results with scores, best and weakest pick, and Luck or skill](docs/pictures/results.png)<br>Results |

The pictures come from the game's own picture maker. The matches are made up, and plain figures stand in for the characters.

## The game

| Mode | How it works |
| --- | --- |
| Normal | 2 to 4 players. Each turn deals a random character, and you take one attribute from it |
| Team duel | 2 against 2. Each team builds one character, and teammates take turns |
| Mega draft | 1 against 1 or 2 against 2. 30 cards lie open, and you choose from them in turns |
| Bid war | 1 against 1 or 2 against 2. Each round has one open and one face-down card. Both sides bid coins in secret, and the higher bid picks first |

Each mode can be won in three ways:

- **Highest score:** the best build wins. Some attributes can count more than others, and players don't know which.
- **Clash:** the attributes fight one by one, and whoever wins the most rounds wins.
- **Lowest score:** the worst build wins.

After a match, "Luck or skill?" says whether the cards or the placing decided it, and everyone can play again in the same room. A room code is enough to play. With an account, players also get:

- **XP, ranks and titles** for matches against other signed-in players, and for floors of the Tower. They never change the game.
- **Five daily questions**, such as "Who has more Speed?", with 15 seconds for each.

**Nobody online?** The Tower is for one player, also as a guest. You build a fighter from ten random cards and climb as high as you can. On each floor you choose an opponent and a prize, and the attributes fight one by one. Win, and a better character from your opponent joins your build. From floor 5 the opponents are fusions of several characters.

The full rules are in [docs/game-rules.md](docs/game-rules.md), and the look is in [DESIGN.md](DESIGN.md).

## How it is built

- **Page:** React, Tailwind CSS and Vite, with Three.js for the sky and the moon, which is also the timer
- **Server:** Node.js, Express and Socket.IO
- **Shared:** TypeScript everywhere, and Zod schemas that check every message
- **Data:** MongoDB Atlas for matches and accounts, and Cloudinary for character pictures

```mermaid
flowchart LR
  page[React page] -- "requests, such as a pick" --> server[Node.js server]
  server -- "the new state, after every change" --> page
  server --> rules[Game rules: plain functions]
  server -- "saves after every turn" --> db[(MongoDB)]
```

The server holds every live match in memory and makes every decision. The page only draws what the server sends and sends requests back. After a restart, the server loads the running matches from the database, and the players have a minute to return.

### How cheating is prevented

- **Hidden numbers stay on the server.** Ratings and weights are never sent. Each message is built from a fixed list of fields, and a strict schema rejects anything else.
- **Secrets are sent only when everyone may know them.** Until then, the other side sees neither a bid nor who the face-down card is.
- **The server checks every request:** whose turn it is, whether the slot is free, and whether the turn is still running. The clock runs on the server too.
- **Each player has a secret token,** and only its hash is saved. A name or a room code is not enough to take someone's seat.
- **Requests are limited,** so nobody can flood the server or quickly guess room codes and passwords.

### How it is tested

| Tests | Number | What they do |
| --- | --- | --- |
| `npm test` | 875 | Check the rules, the server and the page's logic, and play 12,000 random matches with late, repeated and wrong requests |
| `npm run test:browser` | 143 | Play the game in real Chrome, with several players at once, and measure the pages from a small phone to a large screen |
| `npm run test:atlas -w server` | 26 | Try what needs a real MongoDB Atlas database, such as two people taking one name at the same moment |

Some tests look for leaks. They play the same match twice with different ratings, and every message before the results must be the same.

## Set up

You need [Node.js](https://nodejs.org) 22.18 or newer. Run every command in this folder.

1. Install the packages: `npm install`
2. Make a copy of `.env.example` named `.env`.
3. **MongoDB Atlas:** create a free cluster and a database user. Under Network Access, add your current IP address. Choose Connect > Drivers, copy the connection string into `MONGODB_URI`, and replace the username and password. Keep `/anime-draft` before the question mark.
4. Load the sample characters: `npm run characters:sample`
5. Start both apps: `npm run dev`
6. Open http://localhost:5173 in two tabs. Each tab is its own player.

## Play with a phone

1. Connect the phone to the same Wi-Fi as the PC.
2. Run `npm run dev:phone` instead of `npm run dev`. It builds the page first and opens it once the game server is ready, so restart it after you change code.
3. Open the address it prints, such as `http://192.168.1.5:5173`, on the PC **and** on the phone. Don't use `localhost` on the PC, because its invite links don't work on the phone.

If the phone can't open it, Windows Firewall is probably blocking Node. Use this only on a network you trust, because everyone on it can open the page.

The sample doesn't need Cloudinary. Your own sheet does: copy the API environment variable from the Cloudinary dashboard into `CLOUDINARY_URL`.

## Play with a friend far away

A Cloudflare quick tunnel gives the page a public address while it runs. It is free and needs no account. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/) once.

1. Start the game in this folder:

   ```
   npm run dev:phone
   ```

2. Start the tunnel in a second terminal:

   ```
   cloudflared tunnel --url http://localhost:5173
   ```

3. Wait for "Registered tunnel connection", then scroll up to the address that ends in `.trycloudflare.com`. Open it on the PC, create the room there, and send your friend the invite link.

Keep both terminals open and the PC awake. Afterwards, press Ctrl+C in both, because anyone with the address can open the page. A new tunnel gets a new address, and nobody can return to their seat from it.

- **Error 522:** Cloudflare has a bad route to your tunnel. On the PC, open http://localhost:5173 instead, and send your friend the tunnel's address and the room code. An invite link from `localhost` works only on the PC. If your friend gets the error, they can switch between Wi-Fi and mobile data.
- **"Blocked request":** `npm run dev` is running instead of `npm run dev:phone`. Don't change its settings to let people in: it hands out the project's files, including the hidden ratings.

### The status line

While `npm run dev:phone` runs, the server prints one line a minute, so you can tell a slow connection from a slow game. It never shows a name, an address, a room code or a rating.

```
14:05 | Players: 48, 52, 310 ms | Server delay: 9 ms, worst 16 ms | Last save: 0.4 s, 12 s ago | Free memory: 5.2 GB
```

- **Players:** how long a message took to reach the server and come back, for each page that is in a room, fastest first. Under about 300 ms feels instant. Over 1000 ms that player sees "Slow connection", and the lag is on their side or yours. `?` means that page hasn't been measured yet, and `none` means nobody is in a room.
- **Server delay:** how late the server's own timers ran. Up to about 20 ms is normal on Windows. Hundreds of milliseconds mean the PC itself is busy, and everyone lags at once.
- **Last save:** how long the newest save to the database took, and how long ago it ended. The game never waits for a save, so a slow save doesn't lag anyone. `failed after 5.0 s` means the database didn't answer within 5 seconds. The server tries again, and a later save brings it up to date. Many failures in a row mean your home internet is struggling, and a restart in the meantime would lose the newest turns.
- **Free memory:** how much memory the server can still use. On your PC, close some programs when it is under about 1 GB.

`npm run dev:phone` also hides the "ECONNREFUSED" and "ECONNRESET" lines. They only meant that a page asked for the game server while it was starting or restarting, which is harmless.

## Turn on accounts

Players can sign in with a username and a password, or with Google, and get a profile page. They collect XP, ranks and titles in matches against others who are signed in, and with five daily questions. Nobody has to: a name and a room code are still enough to play. Accounts are off until you turn them on, and then the game works as if there were none.

1. Add this line to `.env`: `ACCOUNTS=on`
2. Restart the server. It says "Accounts are on, without Google."
3. On the start page, choose **Sign in** and then **Create an account**. Save the recovery code it shows. It is the only way back in for someone who forgets the password, because the game asks for no email. Whoever is still signed in can get a new one on the profile page.

| Where the page is open | Username and password | Google |
| --- | --- | --- |
| `http://localhost:5173` | Yes | Yes, once it is set up |
| A `https://….trycloudflare.com` link | Yes. Every new link is a new address for the browser, so players sign in again | No, because the link changes every time |
| `http://192.168.…`, on the same Wi-Fi | No, because others on the network could read the password. Everyone there plays as a guest | No |

**A friend lost the password and the recovery code?** Run `npm run accounts:recovery -- NAME` and send them the code it prints. Be sure that it's really them: whoever has the code can take over the account.

### The Google button

It needs a client ID from Google, which is free. It isn't a secret, and the game needs no secret from Google. In the [Google Cloud console](https://console.cloud.google.com/auth/clients):

1. Create a project, or choose one.
2. If Google asks you to set up the project's sign-in first, enter the game's name and your email address, and choose **External**.
3. On **Clients**, choose **Create client**, and as the application type **Web application**.
4. Under **Authorized JavaScript origins**, add both `http://localhost` and `http://localhost:5173`. Leave the redirect addresses empty.
5. Choose **Create** and copy the client ID. It ends in `.apps.googleusercontent.com`.
6. Add two lines to `.env`, with your own ID in the first, and restart the server:

   ```
   GOOGLE_CLIENT_ID=1234-abcd.apps.googleusercontent.com
   GOOGLE_ADDRESSES=http://localhost:5173
   ```

A new client can take a few minutes, or sometimes hours, before it works. The button shows only on the addresses in `GOOGLE_ADDRESSES`. The game keeps only Google's account ID: no email, no real name and no photo.

## Put it online

One server is enough: it serves the page and runs the game, on one address with https. The steps fit a host like [Render](https://render.com), also on its free plan.

1. **Database:** the site gets its own, `anime-draft-live`, in the same Atlas cluster. Fill it from your PC: `npm run characters:import -- --live`. In Atlas, under Network Access, allow the addresses that the host connects from.
2. **Host:** make a web service from this repository, with these commands. Don't start it through npm, which keeps the stop signal for itself, so that the running matches would not be saved.

   | | |
   | --- | --- |
   | Build | `npm ci --include=dev && npm run build` |
   | Start | `node server/src/index.ts` |
   | Health check path | Leave it empty. `/api/health` answers 503 while the database is away, and the host would then restart a server whose matches go on |

3. **Settings,** as environment variables at the host. Never put their values into this repository. `.env.example` shows the form of each.

   | Setting | At the host |
   | --- | --- |
   | `MONGODB_URI` | The address from your `.env`, with `/anime-draft-live` before the question mark |
   | `HOST` | `0.0.0.0`, or nobody can connect |
   | `PORT` | Only if the host doesn't set it itself. Render does |
   | `HANDOVER` | `on`, if the host starts the new server before it stops the old one, as Render does. An update then doesn't end a running match |
   | `TRUSTED_PROXY` | The host's proxies. See below |
   | `ATTRIBUTE_WEIGHTS` | Your final weights. Private |
   | `SECRET_TITLE` | The name of the title for beating the last floor of the Tower. Private. Set it before the first update with bosses in the sheet: whoever wins without it gets no title |
   | `ACCOUNTS` | `on` for accounts, XP and daily questions |
   | `GOOGLE_CLIENT_ID`, `GOOGLE_ADDRESSES` | For Google's button. The site's address must be in the second one, and at Google under "Authorized JavaScript origins" |
   | `SITE_ADDRESS` | The site's own address, for the picture of a shared link |
   | `STATUS_LINE` | `on` prints [the status line](#the-status-line) every minute |

   `CLOUDINARY_URL` isn't needed there. Only the import on your PC uses it.

4. **Read the log** after the first start. It names the database, which must be `anime-draft-live`, and says whether accounts, Google and the handover are on.

**The proxies.** The host's proxies stand between the players and the server, and pass each player's address on in a header. The server believes only those in `TRUSTED_PROXY`. Without it, all players share one limit, and the log says so. Put in the host's own network and whatever stands in front of it. For Render that includes [Cloudflare's addresses](https://www.cloudflare.com/ips/). Then open the page and look for the one line in the log:

- **No such line:** the connections don't come from a proxy in the list.
- **"more addresses in the header", though you opened the page directly:** a proxy is missing in the list.

**A free host sleeps** after some minutes without traffic, and the next visitor waits about a minute. The page says so. A page that nobody uses closes its connection, so that a forgotten tab doesn't keep the server awake.

## Your character sheet

1. In Google Sheets, choose File > Download > Comma Separated Values.
2. Save the file as `server/data/characters.csv`. Git ignores it, because it holds the hidden ratings.
3. Put the pictures in `server/data/images/`. Git ignores them too, because the art belongs to the studios.
4. Check it: `npm run characters:check`
5. Save it to the database: `npm run characters:import`
6. Restart the server.

Columns: `Id`, `Anime Name`, `Name`, `Title`, `Strength`, `Speed`, `Durability`, `Combat Skills`, `Abilities`, `Support`, `Trash Bin`, `IQ`, `Battle IQ`, `Aura`, `Img Src`, and optionally `Hidden`, `Tower Floor`, `Vid Src` and `Sound Src`.

- If any row is wrong, nothing is saved and every problem is listed with its row number.
- Always import the whole sheet. Characters missing from it are taken out of the game, but not deleted.
- `Title` may be blank. It is shown under the name on the card and never affects the score.
- `Hidden` may be `yes`. Then the character never appears on the landing page, but matches still use it.
- `Tower Floor` makes the character a boss of the Tower above floor 10. `11` stands alone on floor 11. `12: 20-80` leads the boss of floor 12, and the server adds partners from the 20 to 80% part of the list, where the weakest come first. Start at 11 and leave no gap. Without the column, the Tower ends on floor 10. `npm run characters:check` shows who is in each boss.
- `Img Src` is the name of a file in `server/data/images/`, such as `kisuke-urahara.jpg`, or an `https://` link. A link must go directly to an image, not to a page that shows one.
- To change a picture, replace its file and import again. The file can keep its name.
- Never change an `Id` after importing it.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server and the page, and restarts them when you edit code |
| `npm run dev:phone` | Starts the server and the finished page, for phones and for a friend far away |
| `npm test` | Runs the tests |
| `npm run test:browser` | Plays the game in real Chrome. Takes about 5 minutes |
| `npm run screens` | Takes a picture of every page at five sizes |
| `npm run pictures:link` | Makes the tab's icon and the preview for shared links again, after their colours, the moon or the card back changed |
| `npm run fonts:kanji` | Makes the small kanji font again, after a kanji changed |
| `npm run typecheck` | Finds type mistakes in all three folders |
| `npm run build` | Builds the page for production |
| `npm start` | Starts the server with the built page, to try it at http://localhost:4000 |
| `npm run characters:check` | Checks your sheet and changes nothing |
| `npm run characters:check -- --estimate` | Also shows what an import would upload, and roughly what it would cost |
| `npm run characters:import` | Uploads images and saves your sheet |
| `npm run characters:sample` | Loads the sample characters |
| `npm run characters:restore -- <file>` | Puts back a character backup from `server/data/backups/` |
| `npm run accounts:recovery -- NAME` | Makes a new recovery code for a player who lost theirs |
| `npm run flags` | Lists what players said feels wrong, in `server/data/flags.csv` and, for the daily questions, `daily-questions.csv` |
| `-- --live` after a `characters`, `accounts:recovery` or `flags` command, but not the sample | Uses the site's own database, such as `npm run characters:import -- --live` |

## Folders

| Folder | Contents |
| --- | --- |
| `shared/` | Definitions that the server and the page must agree on |
| `server/src/config/` | Settings, and the one list of attributes |
| `server/src/persistence/` | MongoDB connection, character model and loading |
| `server/src/http/` | `/api/health`, `/api/config`, `/api/showcase`, `/api/account`, `/api/daily`, `/api/tower` and the built page |
| `server/src/accounts/` | Accounts: passwords, the cookie, Google and who may ask |
| `server/src/xp/` | XP, levels, ranks and titles |
| `server/src/daily/` | The daily questions |
| `server/src/tower/` | The Tower |
| `server/src/domain/` | Game rules |
| `server/src/rooms/` | Live matches and their timers |
| `server/src/sockets/` | Socket.IO setup |
| `server/scripts/` | Character import, and new recovery codes |
| `client/src/` | The React page |
| `client/fonts/` | The full display font, which the kanji font is made from. Players never download it |

## Keep private

- `.env` and `server/data/characters.csv` are ignored by git. Don't commit them by force.
- `server/src/config/game.ts` holds only equal placeholder weights, because the repository is public. Put the final ones in `.env`, as `ATTRIBUTE_WEIGHTS`. `.env.example` shows the form.
