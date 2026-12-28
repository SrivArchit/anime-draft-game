// The best way to place a side's cards, and how close the side came to it.
//
// Every card goes in a slot of its own, and 10 cards can be placed in 3.6 million ways.
// Trying them all takes far too long. This builds the answer up from smaller ones instead:
// the best way to fill three slots with the first three cards follows from the best ways to
// fill two of those slots with the first two. That leaves one small sum for every set of
// filled slots, and 10 slots have only 1,024 sets. It is called dynamic programming.

/**
 * The most that these cards can bring in together, each in a slot of its own.
 * worth[card][slot] is what one card brings in one slot, as a whole number. It may be
 * negative. There are as many cards as slots.
 *
 * A set of filled slots is a whole number with one bit for each slot: 5 is 101 in binary, so
 * slots 0 and 2 are filled. `1 << slot` is the number with only that slot's bit,
 * `filled & bit` is 0 when the slot isn't in the set, and `filled ^ bit` takes it out.
 */
export function findBestTotal(worth: number[][]): number {
  const slots = worth.length;
  if (worth.some((card) => card.length !== slots)) throw new Error('There must be as many cards as slots.');

  const setCount = 1 << slots;
  // For each set of filled slots: how many slots are in it, and the most that this many
  // cards, counted from the first, bring in exactly those slots. A Float64Array is an
  // array of normal numbers that starts with zeros and is quicker than a plain one.
  const sizes = new Uint8Array(setCount);
  const best = new Float64Array(setCount);
  for (let filled = 1; filled < setCount; filled += 1) {
    const size = (sizes[filled >> 1] as number) + (filled & 1); // the same set without its lowest bit came earlier
    sizes[filled] = size;
    const lastCard = worth[size - 1] as number[];
    let most = -Infinity;
    for (let slot = 0; slot < slots; slot += 1) {
      const bit = 1 << slot;
      // Say the last card goes in this slot. The cards before it fill the others as well as they can.
      if (filled & bit) most = Math.max(most, (best[filled ^ bit] as number) + (lastCard[slot] as number));
    }
    best[filled] = most;
  }
  return best[setCount - 1] as number;
}

export type Placing = {
  /** PRIVATE. The most these cards could have brought in. */
  best: number;
  /** PRIVATE. 1 for the best possible placing, 0 for what random placing gets on average, and below 0 for worse than that. */
  exact: number;
  /** What players see: `exact` in percent, never below 0. Rounded down, so only the best possible placing gets 100. */
  percent: number;
};

/**
 * How well these cards were placed, when together they brought in `total`.
 *
 * Placed at random, a card brings in the average of its row, so all cards together bring in
 * the sum of the whole table divided by the number of slots. Here both sides of the
 * fraction are multiplied by that number, so the percentage comes from whole numbers.
 */
export function ratePlacing(worth: number[][], total: number): Placing {
  const slots = worth.length;
  const sum = worth.flat().reduce((soFar, value) => soFar + value, 0);
  const best = findBestTotal(worth);
  const gained = slots * total - sum;
  const possible = slots * best - sum;
  // Every way to place them brings in the same, so this one was the best too.
  if (possible === 0) return { best, exact: 1, percent: 100 };
  return { best, exact: gained / possible, percent: Math.max(0, Math.floor((100 * gained) / possible)) };
}
