# Anime Attribute Draft

A real-time multiplayer game where 2 to 4 players draft single attributes from random anime characters.

**Status:** you can play whole matches in the browser. The visual design is being added now (Phase 5b), so most pages still look plain.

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
2. Run `npm run dev:phone` instead of `npm run dev`.
3. Open the address it prints, such as `http://192.168.1.5:5173`, on the PC **and** on the phone. Don't use `localhost` on the PC, because its invite links don't work on the phone.

If the phone can't open it, Windows Firewall is probably blocking Node. Use this only on a network you trust, because everyone on it can open the page.

The sample doesn't need Cloudinary. Your own sheet does: copy the API environment variable from the Cloudinary dashboard into `CLOUDINARY_URL`.

## Your character sheet

1. In Google Sheets, choose File > Download > Comma Separated Values.
2. Save the file as `server/data/characters.csv`. Git ignores it, because it holds the hidden ratings.
3. Put the pictures in `server/data/images/`. Git ignores them too, because the art belongs to the studios.
4. Check it: `npm run characters:check`
5. Save it to the database: `npm run characters:import`
6. Restart the server.

Columns: `Id`, `Anime Name`, `Name`, `Title`, `Strength`, `Speed`, `Durability`, `Combat Skills`, `Abilities`, `Support`, `Trash Bin`, `IQ`, `Battle IQ`, `Aura`, `Img Src`, and optionally `Hidden`, `Vid Src` and `Sound Src`.

- If any row is wrong, nothing is saved and every problem is listed with its row number.
- Always import the whole sheet. Characters missing from it are taken out of the game, but not deleted.
- `Title` may be blank. It is shown under the name on the card and never affects the score.
- `Hidden` may be `yes`. Then the character never appears on the landing page, but matches still use it.
- `Img Src` is the name of a file in `server/data/images/`, such as `kisuke-urahara.jpg`, or an `https://` link. A link must go directly to an image, not to a page that shows one.
- To change a picture, replace its file and import again. The file can keep its name.
- Never change an `Id` after importing it.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server and the page, and restarts them when you edit code |
| `npm test` | Runs the tests |
| `npm run test:browser` | Plays the game in real Chrome. Takes about 2 minutes |
| `npm run screens` | Takes a picture of every page at five sizes |
| `npm run fonts:kanji` | Makes the small kanji font again, after a kanji changed |
| `npm run typecheck` | Finds type mistakes in all three folders |
| `npm run build` | Builds the page for production |
| `npm run characters:check` | Checks your sheet and changes nothing |
| `npm run characters:import` | Uploads images and saves your sheet |
| `npm run characters:sample` | Loads the sample characters |

## Folders

| Folder | Contents |
| --- | --- |
| `shared/` | Definitions that the server and the page must agree on |
| `server/src/config/` | Settings, and the one list of attributes and weights |
| `server/src/persistence/` | MongoDB connection, character model and loading |
| `server/src/http/` | `/api/health`, `/api/config` and `/api/showcase` |
| `server/src/domain/` | Game rules |
| `server/src/rooms/` | Live matches and their timers |
| `server/src/sockets/` | Socket.IO setup |
| `server/scripts/` | Character import |
| `client/src/` | The React page |
| `client/fonts/` | The full display font, which the kanji font is made from. Players never download it |

## Keep private

- `.env` and `server/data/characters.csv` are ignored by git. Don't commit them by force.
- `server/src/config/game.ts` holds placeholder weights. If the repository is public, move the final weights out of it.
