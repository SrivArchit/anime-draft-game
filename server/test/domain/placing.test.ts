import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RandomInt } from '../../src/domain/match.ts';
import { findBestTotal, ratePlacing } from '../../src/domain/placing.ts';
import { seededRandom } from './simulateMatch.ts';

/** Every way to place these cards, as the total each one brings in. Far too slow for 10 cards. */
function everyTotal(worth: number[][], freeSlots = worth.map((_, slot) => slot)): number[] {
  const [card, ...others] = worth;
  if (!card) return [0];
  return freeSlots.flatMap((slot) =>
    everyTotal(others, freeSlots.filter((other) => other !== slot)).map((total) => total + (card[slot] ?? NaN)),
  );
}

/** As many cards as slots, each worth something from `lowest` to `highest` in each slot. */
const randomWorth = (slots: number, lowest: number, highest: number, random: RandomInt) =>
  Array.from({ length: slots }, () => Array.from({ length: slots }, () => lowest + random(highest - lowest + 1)));

test('the best total is the best of every possible order, with 1 to 7 slots', () => {
  const random = seededRandom(1);
  // Worths as in the game, negative ones as when the lowest score wins, small ones, which
  // often tie, and huge ones, as in the socket tests.
  const ranges = [
    [0, 1_000],
    [-1_000, 0],
    [0, 3],
    [-5, 5],
    [36_000_000_000_000, 37_000_000_000_000],
  ] as const;
  for (const [lowest, highest] of ranges) {
    for (let slots = 1; slots <= 7; slots += 1) {
      for (let round = 0; round < (slots < 7 ? 25 : 4); round += 1) {
        const worth = randomWorth(slots, lowest, highest, random);
        assert.equal(findBestTotal(worth), Math.max(...everyTotal(worth)), JSON.stringify(worth));
      }
    }
  }
});

test('with 10 slots, the best total finds an order that was hidden in the table', () => {
  const random = seededRandom(2);
  for (let round = 0; round < 20; round += 1) {
    // Each card is worth 1,000 in one slot of its own, and at most 900 anywhere else.
    const worth = randomWorth(10, 0, 900, random);
    const slots = worth.map((_, slot) => slot);
    for (const card of worth) card[slots.splice(random(slots.length), 1)[0] ?? 0] = 1_000;
    assert.equal(findBestTotal(worth), 10_000);
  }
});

test('taking the best slot for each card in turn is not enough', () => {
  // The first card is best in slot 0, but the second needs that slot far more.
  assert.equal(
    findBestTotal([
      [90, 80],
      [70, 10],
    ]),
    80 + 70,
  );
});

test('a table with a missing slot or card is refused', () => {
  assert.throws(() => findBestTotal([[1, 2], [3]]), /as many cards as slots/);
  assert.throws(() => findBestTotal([[1, 2]]), /as many cards as slots/);
});

test('placing: 100 is the best order, 0 the average of every order, and never less than 0', () => {
  const worth = [
    [90, 40, 20],
    [80, 70, 10],
    [30, 50, 60],
  ];
  // Added up by hand. Their average is 150.
  assert.deepEqual(everyTotal(worth).sort((a, b) => a - b), [80, 120, 150, 150, 180, 220]);

  assert.deepEqual(ratePlacing(worth, 220), { best: 220, exact: 1, percent: 100 });
  // 30 of the 70 points between the average and the best is 42.86%, which is rounded down.
  assert.deepEqual(ratePlacing(worth, 180), { best: 220, exact: 30 / 70, percent: 42 });
  assert.deepEqual(ratePlacing(worth, 150), { best: 220, exact: 0, percent: 0 });
  // Worse than random still shows 0.
  assert.deepEqual(ratePlacing(worth, 80), { best: 220, exact: -1, percent: 0 });
});

test('placing: over every order of random cards, the average is 0 and only the best order gets 100', () => {
  const random = seededRandom(3);
  for (let round = 0; round < 40; round += 1) {
    const isLowest = round % 2 === 1;
    const worth = randomWorth(2 + random(5), isLowest ? -1_000 : 0, isLowest ? 0 : 1_000, random);
    const totals = everyTotal(worth);
    const ratings = totals.map((total) => ratePlacing(worth, total));
    const best = Math.max(...totals);
    const average = ratings.reduce((sum, { exact }) => sum + exact, 0) / ratings.length;
    assert.ok(best === Math.min(...totals) || Math.abs(average) < 1e-9, `average ${average}`);
    for (const [index, { percent }] of ratings.entries()) {
      assert.ok(Number.isInteger(percent) && percent >= 0 && percent <= 100 && !Object.is(percent, -0));
      assert.equal(percent === 100, totals[index] === best);
    }
  }
});

test('placing: an exact percentage is not rounded down by one', () => {
  // The best is 100 and the average 0, so each point is one percent. 0.57 * 100 is 56.99999999999999.
  const worth = [
    [50, -50],
    [-50, 50],
  ];
  for (let percent = 0; percent <= 100; percent += 1) assert.equal(ratePlacing(worth, percent).percent, percent);
});

test('placing: when every order brings in the same, it was the best one', () => {
  assert.deepEqual(ratePlacing([[5, 5], [5, 5]], 10), { best: 10, exact: 1, percent: 100 });
  assert.deepEqual(ratePlacing([[7]], 7), { best: 7, exact: 1, percent: 100 });
});
