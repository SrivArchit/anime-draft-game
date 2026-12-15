# Anime Attribute Draft

A real-time multiplayer game where 2 to 4 players draft single attributes from random anime characters.

**Status:** the server plays whole matches (Phase 4). The pages come next (Phase 5), so there is nothing to play in the browser yet.

## Set up

You need [Node.js](https://nodejs.org) 22.18 or newer. Run every command in this folder.

1. Install the packages: `npm install`
2. Make a copy of `.env.example` named `.env`.
3. **MongoDB Atlas:** create a free cluster and a database user. Under Network Access, add your current IP address. Choose Connect > Drivers, copy the connection string into `MONGODB_URI`, and replace the username and password. Keep `/anime-draft` before the question mark.
4. Load the sample characters: `npm run characters:sample`
5. Start both apps: `npm run dev`
6. Open http://localhost:5173. All three checks should be green.

The sample doesn't need Cloudinary. Your own sheet does: copy the API environment variable from the Cloudinary dashboard into `CLOUDINARY_URL`.

## Your character sheet

1. In Google Sheets, choose File > Download > Comma Separated Values.
2. Save the file as `server/data/characters.csv`. Git ignores it, because it holds the hidden ratings.
3. Check it: `npm run characters:check`
4. Save it to the database: `npm run characters:import`
5. Restart the server.

Columns: `Id`, `Anime Name`, `Name`, `Strength`, `Speed`, `Durability`, `Abilities`, `Support`, `IQ`, `Battle IQ`, `Aura`, `Img Src`, and optionally `Vid Src` and `Sound Src`.

- If any row is wrong, nothing is saved and every problem is listed with its row number.
- Always import the whole sheet. Characters missing from it are hidden from matches, but not deleted.
- `Img Src` must link directly to an image, not to a page that shows one.
- Never change an `Id` after importing it.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the server and the page, and restarts them when you edit code |
| `npm test` | Runs the tests |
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
| `server/src/http/` | `/api/health` and `/api/config` |
| `server/src/domain/` | Game rules |
| `server/src/rooms/` | Live matches and their timers |
| `server/src/sockets/` | Socket.IO setup |
| `server/scripts/` | Character import |
| `client/src/` | The React page |

## Keep private

- `.env` and `server/data/characters.csv` are ignored by git. Don't commit them by force.
- `server/src/config/game.ts` holds placeholder weights. If the repository is public, move the final weights out of it.
