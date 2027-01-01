// Where the moon stands, and how far its shadow has come. Only numbers: sky.ts and
// CssMoon.tsx both draw from these, so the two versions always agree.

/** The scene and the timer panel turn crimson for this long. */
export const lastSeconds = 3;

export type Moon = {
  /** 0 is a full moon. 1 is all dark, when the time is up. */
  shadow: number;
  /** Stays 0 until the last seconds, then goes up to 1. */
  ending: number;
};

export const fullMoon: Moon = { shadow: 0, ending: 0 };

const between0And1 = (value: number): number => Math.min(1, Math.max(0, value));

/** `passedMs` is the time since this turn's room_state arrived. A paused turn ignores it. */
export function moonFor(turn: { remainingMs: number; paused: boolean }, turnSeconds: number, passedMs: number): Moon {
  const left = (turn.remainingMs - (turn.paused ? 0 : passedMs)) / 1_000;
  return { shadow: between0And1(1 - left / turnSeconds), ending: between0And1(1 - left / lastSeconds) };
}

/** mega: a Mega draft, with its open cards, and a Bid war, with its two cards. */
export type Place = 'landing' | 'lobby' | 'draft' | 'mega' | 'tower' | 'results';

/** All are parts of the window, from 0 to 1. `x` goes from the left, the others from the top. */
export type Spot = {
  x: number;
  y: number;
  /** A part of the window's height. */
  radius: number;
  /** Where the sea begins. */
  horizon: number;
};

/** The widest that the moon may be, as a part of the window's width. It matters on narrow windows. */
export const widestRadius = 0.36;

// From the pictures in docs/ui-concept, except the landing page: its form stands over
// the sea, so the horizon is higher, and the moon rises above the hand of cards.
const wide: Record<Place, Spot> = {
  landing: { x: 0.5, y: 0.26, radius: 0.21, horizon: 0.48 },
  lobby: { x: 0.815, y: 0.437, radius: 0.283, horizon: 0.74 },
  draft: { x: 0.5, y: 0.352, radius: 0.342, horizon: 0.66 },
  // Behind the chosen card, in the middle between the open cards and the status.
  mega: { x: 0.5, y: 0.365, radius: 0.3, horizon: 0.7 },
  // Behind the card or the opponents, left of the build. It grows with every floor.
  tower: { x: 0.26, y: 0.56, radius: 0.33, horizon: 0.82 },
  results: { x: 0.792, y: 0.226, radius: 0.321, horizon: 0.56 },
};
const phone: Record<Place, Spot> = {
  landing: { x: 0.5, y: 0.22, radius: 0.135, horizon: 0.42 },
  lobby: { x: 0.5, y: 0.105, radius: 0.085, horizon: 0.2 },
  draft: { x: 0.278, y: 0.385, radius: 0.163, horizon: 0.585 },
  mega: { x: 0, y: 0, radius: 0, horizon: 0 }, // see megaSpot
  tower: { x: 0.5, y: 0.38, radius: 0.17, horizon: 0.6 },
  results: { x: 0.577, y: 0.154, radius: 0.136, horizon: 0.3 },
};

/**
 * A Mega draft or a Bid war below a laptop's width has no room for a large card. Its moon stands in a
 * square at the left end of the status line, at the top of the page. StatusLine.tsx
 * makes that square from these numbers, so the two always agree. In pixels: the page's
 * padding and the square's side. A phone held sideways has the status across the top too.
 */
export const megaMoon = {
  phone: { padding: 8, box: 88 },
  tablet: { padding: 24, box: 104 },
  sideways: { padding: 8, box: 52 },
};

function megaSpot(width: number, height: number): Spot {
  const isSideways = width >= 620 && height < 500;
  const { padding, box } = width < 620 ? megaMoon.phone : isSideways ? megaMoon.sideways : megaMoon.tablet;
  // The sea and its clouds lie far below, behind the cards, so no cloud covers this small moon.
  return { x: (padding + box / 2) / width, y: (padding + box / 2) / height, radius: (box * 0.34) / height, horizon: 0.62 };
}

/** A tablet is tall, so a moon of the normal size would be far larger than the cards. */
const tabletLanding: Spot = { x: 0.5, y: 0.2, radius: 0.15, horizon: 0.42 };

/** A larger moon than on phones, for the larger card in front of it. */
const tabletDraft: Spot = { x: 0.275, y: 0.395, radius: 0.185, horizon: 0.62 };

/** A phone held sideways, with the card in the middle as on a desktop. */
const sidewaysDraft: Spot = { x: 0.5, y: 0.27, radius: 0.27, horizon: 0.54 };

/** The Tower, with its parts below each other, and on a phone held sideways with the card on the right. */
const tabletTower: Spot = { x: 0.5, y: 0.4, radius: 0.19, horizon: 0.62 };
const sidewaysTower: Spot = { x: 0.68, y: 0.36, radius: 0.32, horizon: 0.66 };

/** How large the moon is on this floor of the Tower, as a part of its full size. The first floor has the smallest. */
export const towerGrowth = (floor: number, floors: number): number => 0.6 + (0.4 * Math.min(floor, floors)) / floors;

/** The lobby's panel needs most of a tablet's width, so its moon goes above it. */
const tabletLobby: Spot = { x: 0.5, y: 0.16, radius: 0.136, horizon: 0.3 };

/** Above the panel, as on phones. The two rows of cards need the lower half. */
const tabletResults: Spot = { x: 0.577, y: 0.15, radius: 0.13, horizon: 0.34 };

/**
 * Everything on the landing page below the horizon needs this many pixels. In a lower window the
 * horizon moves up for it, but never further than `highest`, where the cards still have room.
 */
const landingForm = { phone: { height: 462, highest: 0.2 }, laptop: { height: 440, highest: 0.38 } };

/** The widths are the same as the breakpoints in styles.css. */
export function findSpot(place: Place, windowWidth: number, windowHeight: number): Spot {
  const isPhone = windowWidth < 620;
  const spot = (isPhone ? phone : wide)[place];
  if (place === 'mega' && windowWidth < 1024) return megaSpot(windowWidth, windowHeight);
  if (place === 'draft' && !isPhone && windowWidth < 1024) return windowHeight < 500 ? sidewaysDraft : tabletDraft;
  if (place === 'tower' && !isPhone && windowWidth < 1024) return windowHeight < 500 ? sidewaysTower : tabletTower;
  if (place === 'landing' && !isPhone && windowWidth < 1024) return tabletLanding;
  if (place === 'results' && !isPhone && windowWidth < 1024) return tabletResults;
  if (place === 'lobby' && !isPhone) {
    if (windowWidth < 1024) return tabletLobby;
    return { ...spot, radius: Math.min(spot.radius, (0.15 * windowWidth) / windowHeight) }; // beside the panel, not behind it
  }
  if (place !== 'landing') return spot;
  // In a low window the moon gets smaller, so that the whole form still fits.
  const form = isPhone ? landingForm.phone : landingForm.laptop;
  const horizon = Math.min(spot.horizon, Math.max(form.highest, 1 - form.height / windowHeight));
  const size = horizon / spot.horizon;
  return { x: spot.x, y: spot.y * size, radius: spot.radius * size, horizon };
}
