# Design: Anime Attribute Draft

The locked look of the game. Every screen follows this file, and so does every design skill: it overrides a skill's own themes, fonts, layouts and palettes. Change it on purpose, never as a side effect.

This file is only about how the game looks. The game rules are in `docs/design.md`. If the two disagree, the rules win.

**References:** `docs/ui-concept/screens/` has a picture of each main screen at 1528 x 732 (Archit's laptop window) and on a 390 x 844 phone. `docs/ui-concept/mock.html#draft` draws them in a browser. Change `#draft` to `#home`, `#lobby`, `#rival`, `#last`, `#end`, `#pdraft`, `#pend` or `#phome`. Reuse its sky shader. Its characters, names, scores and room code are made up, so never copy them. Its crystal still has words and crimson on it. The rule for the crystal below replaces that. Its landing page and its sea are replaced too, by the rules for them below.

## The idea

**Every pick is a card.** Each turn a character card stands in front of the moon. Taking an attribute sends the card into that slot of your hand. By the end, your hand holds one card per attribute, and that is your fighter.

**The moon is the timer.** A dark shadow crosses it as the turn runs out. In the last 3 seconds the ring around it, the clouds and the timer panel turn crimson.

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

The number of attributes, their names, descriptions and kanji come from `/api/config`. Never hard-code eight. Layouts must work for 8 to 10 attributes.

A match keeps the attributes it started with. So during a match the list, names and descriptions come from `room_state`, and only the kanji comes from `/api/config`.

The crystal and the small octagon are the exception. They are decoration with eight faces, whatever the number of attributes. The faces are plain, with no words or kanji: five in charcoal (`--card`, `--mute` and `--line`) and three in `--purple`, spread out so that one shows from every side. Never crimson.

## Cards

- **Character card:** portrait, 3:4. The Cloudinary picture fills the frame with a thin `--line-2` border, and the name, title and anime sit below it on `--card`. A character without a title shows no empty line.
- **Cropping:** ask Cloudinary for a face-centred crop (`c_fill,g_face`), at 3:4 for cards and square for the small cells. The crop is set in one place, `client/src/components/pictureUrl.ts`. Face detection may miss drawn faces, so compare `g_face`, `g_auto` and `g_north` on real pictures before 5b ends.
- **While a picture loads, or if it fails:** show the frame in `--bg-2` with the character's initials. Never a stock picture.
- **Slot, open on your turn:** `--card` with a `--purple` border, the kanji large in `--highlight`, the attribute name and a short description.
- **Slot, aimed at:** the slot rises, fills with `--highlight`, shows the current character's picture inside, and says "Take this".
- **Slot, filled:** the picture, the attribute and the character's name, with a `--line` border.
- **Slot, not your turn:** `--bg-2` with muted kanji. It can't be pressed.

## Screens

| Screen | Layout |
| --- | --- |
| Landing | Above the horizon: the moon with the crystal logo in front of it, and a fan of cards around it, so the moon and clouds stay visible. One card for each attribute, with its kanji and name. No characters, because there are no real ones to show before a match. Below the horizon, over the sea, one centred column: the title on one line (72px on desktop), one line about the game, and the form. The form is one panel, 560px wide, with two rows of the same width: Your name with Create room, then Room code with Join room. Inputs and buttons are 48px tall. |
| Lobby | Panel on the left: huge room code, Copy room code, Copy invite link, Leave room, one box per seat, settings (seats and turn time side by side, then the anime as chips with their character counts), Start match and the "keep this page open" note. On the right, a face-down deck in front of the moon. Guests see the settings but can't change them. A taken seat says "Host" or "Joined", never "Ready", because there is no ready button. While someone's connection is lost, it says how long their seat is held. The invite link's text shows only when the browser blocks copying. It doesn't scroll on a 1528 x 732 window, even with 13 anime. |
| Draft | Your friends' builds top left, one row each with a small cell per attribute. The character card in the middle, in front of the moon. Status, seconds and Leave match top right. Your hand of slots along the bottom. Nothing scrolls on a 1528 x 732 window. |
| Friend's turn | Their row is highlighted. Your slots are muted. The card they just took flies to their row while the next turn is already showing. A short line says what they took. |
| You lost connection | The whole scene loses its colour and turns grey. Panel with "Reconnecting. Your seat is held for about 10 seconds." The 10 comes from `/api/config`. No countdown, because the page can't know the server's exact time. It keeps trying, and says that you forfeited only when the server says so. Colour comes back when you return. |
| Session ended | The same grey scene and panel, with the message from `docs/design.md` and one button, "Back to start". |
| Results | Panel with "You win" or the winner's name, and every player's score. The winner's cards are dealt out below. Clicking a player shows their cards. Best and weakest pick are marked on the cards as words. A walkover shows no scores. A draw says "It's a draw". There's no rematch yet, so the button is "Back to start". |

**Phones (under 620px):** friends' rows on top, the character card and status side by side, then the slots in two rows. The draft fits a 390 x 844 screen. On the landing page the column fills the width with 16px margins, the title is 40px on two lines, each button goes below its input, and the fan shows only the kanji. On short phones the moon and fan get smaller, so the whole form fits a 390 x 664 screen without scrolling. In the lobby, the deck is small and above the panel (on tablets too), the seats are two by two, and Start match stays at the bottom of the screen while the page scrolls.

## Motion

- **Big motion is kept for three moments:** the card arriving, a pick, and the results being dealt.
- **A pick:** the card flies from the centre into the slot in about 600ms. It never delays anything. The next turn's state shows at once, and the flight finishes on top of it.
- **Everything else:** under 300ms, using only `transform` and `opacity`.
- **The moon:** `turn.remainingMs` from `room_state` drives it, for every player's turn. Always show the seconds as a number too. If the turn is paused, the shadow stops where it is.
- **At 0:** the slots stay pressable until the next `room_state` arrives. The page never ends a turn or picks for anyone.
- **Reduced motion:** with `prefers-reduced-motion`, cards appear in place without flying, the clouds stop drifting, and the scene doesn't spin. The moon and colours still change.

## Three.js

One canvas behind the page draws the sky, moon and sea. The crystal logo on the landing page is also 3D. Pin the version, cap the pixel ratio at 2, draw about 30 times a second, and pause drawing when the tab is hidden.

Without WebGL, show a flat dark sky with a CSS moon. It has the same size, place and shadow, and a plain crimson ring in the last 3 seconds. It also shows while the sky loads, and if the browser takes the drawing away. The crystal has a flat version for the same cases. The game must stay fully playable.

**The sea:** almost black, getting darker so slowly that no bands show. A few ripples, each a long, thin line with tapered ends. They get fewer and fainter towards the bottom, and move smoothly in every picture. The moon's reflection is one narrow column of ripples under it. The horizon is a soft, dim line.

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

## Before a screen is finished

1. It works with a keyboard, and focus is visible.
2. Checked at 360px, 768px, 1280px and 1528 x 732, with long names such as "Bertholdt Hoover (Colossal Titan)" and 16-character usernames.
3. Loading, empty, error, reconnecting and missing-picture states exist.
4. Text contrast is at least 4.5 to 1, or 3 to 1 for large titles.
5. Tried on a real phone, and the scene stays smooth.
