// A page that is in no room and that nobody uses closes its connection, and opens it again
// when someone comes back. Without this, one forgotten tab would keep a free host awake day
// and night, because every message from an open page counts as traffic.

/** A hidden tab, such as one behind another tab or on a locked phone. */
export const hiddenMs = 2 * 60_000;
/** A visible page that nobody touches. */
export const untouchedMs = 10 * 60_000;

type Options = {
  now: () => number;
  isInRoom: () => boolean;
  rest: () => void;
  wake: () => void;
};

export function createRest({ now, isInRoom, rest, wake }: Options) {
  let touchedAt = now();
  let hiddenAt: number | null = null;
  let wasInRoom = isInRoom();
  let isResting = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const restsAt = () => Math.min(touchedAt + untouchedMs, hiddenAt === null ? Infinity : hiddenAt + hiddenMs);

  /** One timer for both. A touch only moves the time, so a moving mouse costs nothing. */
  function plan(): void {
    clearTimeout(timer);
    if (isResting || isInRoom()) return; // leaving the room plans again
    timer = setTimeout(() => {
      if (now() < restsAt()) return plan();
      isResting = true;
      rest();
    }, Math.ceil(restsAt() - now())); // rounded up, or it could come a moment too early
  }

  function touch(): void {
    touchedAt = now();
    if (!isResting) return;
    isResting = false;
    wake();
    plan();
  }

  plan();
  return {
    touch,
    isResting: () => isResting,
    setHidden(isHidden: boolean): void {
      hiddenAt = isHidden ? now() : null;
      if (!isHidden) touch();
      plan();
    },
    /** After every change of the room store. The time starts when a room is left. */
    checkRoom(): void {
      if (isInRoom() === wasInRoom) return;
      wasInRoom = isInRoom();
      touch();
      plan();
    },
  };
}
