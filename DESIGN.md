# Design: Anime Attribute Draft

The locked look of the game. Every screen follows this file, and so does every design skill: it overrides a skill's own themes, fonts, layouts and palettes. Change it on purpose, never as a side effect.

This file is only about how the game looks. The game rules are in `docs/design.md`. If the two disagree, the rules win.

**Working example:** open `docs/ui-concept/index.html` in a browser and play it. Match its look and behaviour. It is a demo with fake data, so don't copy its game logic or its sample scores.

## The idea

Your draft is an object you build. Each player has a **core**: a glass octahedron with eight faces, one for each attribute. A pick lights one face. Behind the core hangs a red **sun**, and the sun is the turn timer: it goes into eclipse as time runs out.

These two things are what people should remember. Everything else stays quiet.

- Genre: atmospheric. Theme: custom. Dark in both light and dark mode.
- Feeling: a Japanese film poster at night, not a tech dashboard.

## Tokens

```css
:root {
  --night: #120d14;      /* page */
  --night-raised: #1d141e; /* buttons and panels */
  --eclipse: #1a1018;    /* the shadow that crosses the sun, and text on paper */
  --sun: #f0452b;
  --sun-light: #ff7a3d;
  --sun-deep: #b3241f;
  --paper: #fff6ec;      /* main text and the one primary button */
  --dim: #c3b4b8;        /* secondary text */
  --line: #47363f;

  /* One colour per attribute. Used only for that attribute. */
  --strength: #ff4f3d;   /* 力 */
  --speed: #2fd0ff;      /* 速 */
  --durability: #cfa868; /* 耐 */
  --abilities: #b673ff;  /* 技 */
  --support: #55e38f;    /* 援 */
  --iq: #5484ff;         /* 知 */
  --battle-iq: #ffb72b;  /* 戦 */
  --aura: #ff66c4;       /* 気 */

  --font-display: 'Dela Gothic One', 'Arial Black', sans-serif;
  --font-body: 'Zen Kaku Gothic New', system-ui, sans-serif;
}
```

**Colour is earned.** Attribute colours appear on an empty face only as a hint, and fully once the attribute is picked. The sun's red is only for the sun. Don't add other accents.

**Type.** Display face for titles, character names, the timer and scores. Body face for everything else, at weights 500 and 700. Sentence case everywhere. Nothing under 13px.

**Corners.** Two opposite corners are nearly square and two are rounded: `4px 22px 4px 22px` on buttons, `6px 46px 6px 46px` on character art. Don't use the same radius on every corner.

**Fonts.** Host them with the app. The eight kanji come from `docs/ui-concept/dela-gothic-kanji.woff2`, a 2 KB file with only those characters. Both families use the SIL Open Font License.

## The core

- Eight glass faces with a small gap between them, cut like a gem, taller than it is wide.
- Top four faces: Strength, Speed, Durability, Abilities. Bottom four: Support, IQ, Battle IQ, Aura.
- **Empty face:** dark glass, with a faint kanji and the attribute's name.
- **Picked face:** lit in its colour, with the kanji, the attribute and the character's name. On small screens leave the character's name off the face, because the button already shows it.
- It turns slowly when idle. Players can drag it.
- Pointing at an attribute turns the core to that face and lifts it out slightly.
- A pick flashes the face, stamps its text and throws sparks once.
- **Mini core:** a flat octagon with eight wedges. Use it wherever a player is listed.

Three.js draws the core. Pin the version, load it only on the pages that need it, and cap the pixel ratio at 2. Without WebGL, hide the 3D and keep the game fully playable.

## The sun

- `turn.remainingMs` from `room_state` drives the eclipse, for every player's turn and not only your own. Always show the seconds as a number too.
- If the turn is paused, the eclipse stops where it is.
- At 0 the pick buttons stay active until the next `room_state` arrives. The server decides when the turn is over.
- The client never decides that time is up and never picks for a player.

## Screens

| Screen | Status |
| --- | --- |
| Landing | In the concept: title and one action beside the core |
| Draft | In the concept: players on top, character left, core in the middle, attributes right |
| Results | In the concept: ranking beside your finished core |
| Create and join, lobby, reconnecting, session ended | **Not designed yet. Ask before building them.** |

On tablets the character becomes a strip above the core. On phones everything stacks: players, character, core, then attributes in two columns. Nothing scrolls sideways at 360px.

## Motion

- Big motion belongs to three moments only: the draft starting, a pick locking in, and the results.
- Ordinary interface motion takes under 300ms and uses only `transform` and `opacity`.
- Motion never delays a pick. Buttons work while things are still moving.
- With `prefers-reduced-motion`, remove the spin, sparks, stamp and flash. Keep the colours and the eclipse.

## Real, not filled in

- Show real characters, real players and real results. No invented statistics, player counts, reviews or "trusted by" rows.
- Never show a rating or a weight. Never hint at them, for example with bars, stars or "S tier" labels.
- Character images come from Cloudinary. Until one loads, show the character's name on a plain panel, not a stock picture.
- Write like a person explaining a game to a friend: "Take one attribute from Nico Robin", not "Unleash your ultimate draft".
- Buttons say what they do: "Create room", "Join room", "Start draft", "Draft again".
- Errors say what happened and what to do next: "That room is full. Ask the host for a new one."

Don't use: purple-to-blue gradients, glass panels, rows of identical rounded cards, emoji as icons, small capital labels above headings, one coloured word in a title, or arrows at the end of button text.

## Deliberate choices

A design checker may flag these. They are intentional, so waive them and don't "fix" them:

- The sun's soft red glow on a dark page. It is the only glow.
- A 3D object on the first screen. Players really use it, and the game works without it.
- Kanji beside English names. They are decoration, so the English name is always there too.
- Uneven corners.
- A custom theme instead of one from a skill's catalogue.

## Before a screen is finished

1. It works with a keyboard, and focus is visible.
2. It has been checked at 360px, 768px and 1280px, with long names such as "Tony Tony Chopper" and 16-character usernames.
3. Loading, empty, error and reconnecting states exist.
4. Text has enough contrast: 4.5 to 1, or 3 to 1 for large titles.
5. It has been tried on a real phone, and the core stays smooth.
