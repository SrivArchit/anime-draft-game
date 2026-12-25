# Daily challenge: the plan

Saved on 25 December 2026. Not built. We build it after the site is online, on its own branch. Read `docs/game-rules.md` first. When this is built, its rules move there and this file goes.

## What it is

A "Daily challenge" button on the landing page. No room and no name. Everyone gets the same characters in the same order, one card at a time, and places each in a free slot. The server keeps the try and works out the score.

## Approved decisions

- **One card per attribute.** 10 attributes today, so 10 cards. If the attributes change to 8 or 9, the daily deals that many, because an extra card would have no slot.
- **Limit counts live in memory**, like the game's other limits, because addresses are never saved. A server restart resets them.
- **Hidden characters are left out**, the same as the landing page's showcase.

## On and off

- `DAILY_CHALLENGE` in `.env`. Only `on` turns it on. Missing or anything else means off. It's read in `server/src/config/env.ts`, like `TRUSTED_PROXY`.
- **When it's off:**
  - `/api/config` says `daily: false`, so the landing page shows no button.
  - All three requests are refused with `DAILY_OFF`, and nothing is read or written.
  - No day's set is created.
- `/daily` then opens the normal start page.

## The day

- **A new day starts at midnight India time** (UTC+5:30, no daylight saving). The day's key is a date such as `2026-12-25`. One plain function in `server/src/domain/` works it out from the time passed in.
- **The cards:** the first start of the day creates the day's set. It picks one character per attribute with `crypto.randomInt` from every active character that isn't Hidden, leaving out any used in the last 14 days. If too few are left, it takes those used longest ago.
- **Everyone gets the same set:** the set is saved with the date as its unique key. If two players start at the same moment, the second save is refused, and that request reads the first one.
- **A try is tied to its own day.** Someone who started before midnight finishes with that day's cards and scores.
- **A try from an earlier day never blocks today's.** The browser can start today's while an older one is unfinished.

## Requests

All three are HTTP, because the daily has no room. Each reply has the same shape as the game's socket replies, `{ ok, data }` or `{ ok: false, error: { code, message } }`, and a strict Zod schema in `shared/` checks it before it is sent.

| Request | What it does |
| --- | --- |
| `GET /api/daily` | Today's date, the number of cards, and the time until the next day. With the browser's tokens, it also returns this browser's try for today if there is one, and any unfinished try from an earlier day that it can still finish. It creates nothing. |
| `POST /api/daily/start` | If one of the browser's tokens belongs to a try for today, it returns that try. Otherwise it counts towards the new-try limit, creates the day's set if needed, and returns a new token and the first card. |
| `POST /api/daily/place { cardNumber, attributeKey }` | Places the current card of the try named by the token. It returns the next card, or the result after the last one. |

- **Tokens:**
  - Sent in a request header, `X-Daily-Token`, and never in the address.
  - Never logged. The server keeps only the SHA-256 hash.
  - The browser keeps its tokens in `localStorage`, one per day for the last 7 days, so that it survives closing the tab.
- **Placing twice:** the database writes a place only if that card is still the try's next one, so a double click places it once. The second request gets `ALREADY_PLACED`.
- **When something goes wrong:**
  - **After `ALREADY_PLACED`, a lost reply, a reload or a reconnect:** the page loads the try again with `GET /api/daily` and shows what the server has.
  - **If the database can't be reached:** the reply is `SERVER_ERROR`, and the page offers "Try again".
- **What's never sent:**
  - ratings, weights, the pool totals, or a token hash
  - any card before it is dealt: each reply holds only the cards already placed and the current one

## Saved data

Two new collections.

**`dailyChallenges`**, one document per day:

```js
{
  _id: "2026-12-25",
  cards: [{                          // in the order they are dealt
    characterId: "12", name: String, title: String, anime: String, imageUrl: String,
    ratings: {},                     // PRIVATE, a copy
    ratingVersion: 1                 // PRIVATE
  }],
  attributes: [{ key, name, description, weight }],   // weight is PRIVATE, a copy
  poolTotals: {}, poolSize: 280,     // PRIVATE, for best and weakest pick
  createdAt: Date,
  expiresAt: Date                    // 30 days later. Covers the 14-day rule and every try.
}
```

- Everything a try needs is copied into the day's set: names, titles, anime, pictures, ratings and weights. A character import during the day changes nothing for that day.
- The character import must keep an old picture while a day's set from the last 7 days uses it. Today it keeps only those in unfinished matches.

**`dailyTries`**, one document per try:

```js
{
  _id: String,
  date: "2026-12-25",
  tokenHash: String,                 // PRIVATE
  placed: [{ cardNumber: 1, attributeKey: "speed" }],
  score: null,                       // a whole number once the try is finished
  startedAt: Date, finishedAt: null,
  expiresAt: Date                    // 7 days after it started
}
```

- No names and no addresses.

**Indexes:**
- TTL on `expiresAt` in both collections.
- Unique `tokenHash` in `dailyTries`.

## Limits

- **All three requests:** a normal limit per address, such as 20 requests in 10 seconds.
- **New tries:** 60 per address per 24 hours. Continuing a try doesn't count.
- **Both numbers** are in `limits` in `server/src/config/game.ts`, and the counting reuses `createAddressLimiter`.
- **What counts as one address:** one IPv4 address, or the first 64 bits of an IPv6 address, as the game's other limits already count.
- **Behind the Cloudflare tunnel:**
  - Cloudflare adds the visitor's address to `X-Forwarded-For`, then Vite adds its own, and `server/phone.env` trusts only this computer.
  - So the server reads the address one step before Vite. That's the visitor's real address, which they can't fake.
  - Each person behind the tunnel counts by their own address. On the live site, `TRUSTED_PROXY` must name the host's proxies.
- **Known limits of this:**
  - One try a day per browser is a soft rule. Someone who clears the browser's storage can start again, and only the limit per address stops them.
  - Players behind one network address share the 60.

## Opening from a shared link

- **The share text:** for example `Anime Attribute Draft daily, 25 Dec 2026: 71.40 points https://<site>/daily`. It has no character names, so it spoils nothing.
- **Sharing:** the button uses the phone's share menu, or copies the text where there isn't one, or selects it where copying isn't allowed (plain http).
- **The link:**
  - Vite already sends the page for `/daily`. The live host must too, as for `/room/CODE`.
  - The page opens the daily directly: today's start, the try in progress, or today's result.
  - A tab that is in a room shows a small "You're still in room K7MPQ2" link back to it.
  - At `localhost`, the page says the link works only on this computer, as for invite links.

## The pages

- **Playing:**
  - The card in the middle and the slots along the bottom, as in the draft.
  - "Card 3 of 10" where the timer would be. There is no timer, and the moon stays full.
  - The card flies to its slot as in a match. The next card is sent only after the current one is placed.
- **The result:**
  - The team as the results page's cards, the score, best and weakest pick, a live "Next challenge in 5 h 12 min", and Share.
  - Coming back later the same day shows it again.
- **The landing page:** an outlined "Daily challenge" button under the form, only when the setting is on.
- **Sound:**
  - `match-start` when the try starts, `card-reveal` for each card, `pick` for each placement, and `win` when the result opens.
  - The music is at 28% while playing and 40% on the result.
- **Fits a phone** without scrolling, like the draft and the results.

## Files

- `shared/`:
  - new `daily.ts` with the request and reply schemas
  - `errors.ts` (`DAILY_OFF`, `ALREADY_PLACED`)
  - `publicConfig.ts` (`daily`)
- `server/`:
  - new `domain/daily.ts` (the day, the draw, placing, scoring with the existing score and best and weakest rules)
  - new `persistence/dailyStore.ts`
  - new `http/daily.ts`
  - `config/env.ts`, `config/game.ts`, `http/app.ts` and `startServer.ts`
  - the two import scripts that keep pictures
- `client/`:
  - a new `daily/` folder with a store and `useDaily.ts`, which is all the pages import from it
  - new `pages/DailyPage.tsx`
  - `pages/LandingPage.tsx`, `App.tsx`, `scene/moon.ts` and the sound events
- Docs: `docs/game-rules.md` and `DESIGN.md`.

## Tests

- **Domain:**
  - the day changes at 18:30 UTC
  - the 14-day rule and its fallback
  - Hidden characters are left out
  - the score is the same as a match's for the same picks
- **Server:**
  - **The setting:** off refuses everything and creates nothing.
  - **Starting:** a start returns today's try for a known token, and a try from yesterday doesn't block today's.
  - **Placing:** a double click places once, and finishing after midnight uses the old day.
  - **Limits:** both limits, including through the tunnel's headers and IPv6 /64.
  - **Data:** a token is never logged, and old tries are deleted.
- **Leak tests:**
  - every daily reply is checked for private field names and rating numbers
  - every reply is checked for any card not yet dealt
  - the share text is checked for character names
- **Browser:** play, reload partway, lose a reply, finish, come back, share, at phone and desktop sizes, plus screenshots.

## Future scope

Written down only.

- Daily leaderboard
