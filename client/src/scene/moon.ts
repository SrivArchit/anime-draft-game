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

export type Place = 'landing' | 'lobby' | 'draft' | 'results';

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

// From the pictures in docs/ui-concept. Each page's own step may move its moon.
const wide: Record<Place, Spot> = {
  landing: { x: 0.5, y: 0.336, radius: 0.321, horizon: 0.6 },
  lobby: { x: 0.815, y: 0.437, radius: 0.283, horizon: 0.74 },
  draft: { x: 0.5, y: 0.352, radius: 0.342, horizon: 0.66 },
  results: { x: 0.792, y: 0.226, radius: 0.321, horizon: 0.56 },
};
const phone: Record<Place, Spot> = {
  landing: { x: 0.5, y: 0.254, radius: 0.166, horizon: 0.5 },
  lobby: { x: 0.5, y: 0.16, radius: 0.136, horizon: 0.3 },
  draft: { x: 0.282, y: 0.397, radius: 0.12, horizon: 0.585 },
  results: { x: 0.577, y: 0.154, radius: 0.136, horizon: 0.3 },
};

export const findSpot = (place: Place, isPhone: boolean): Spot => (isPhone ? phone : wide)[place];
