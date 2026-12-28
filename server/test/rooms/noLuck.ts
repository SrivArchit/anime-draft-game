import type { LuckTable } from '../../src/rooms/luckTable.ts';

/** For tests that are not about "Luck or skill?". It never finds out, so matches with dealt cards go without. */
export const noLuck: LuckTable = { prepare: () => {}, whenKnown: () => {}, stop: () => {} };
