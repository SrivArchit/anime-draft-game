// The strengths of random cards: worked out a few sets at a time, once for each choice of anime.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { luckSettings } from '../../src/config/game.ts';
import type { Match, RandomInt } from '../../src/domain/match.ts';
import { startMatch, type MatchSetup } from '../../src/domain/turns.ts';
import { createLuckTable } from '../../src/rooms/luckTable.ts';
import { attributes, first, makeCharacter, startTime } from '../domain/helpers.ts';
import { seededRandom } from '../domain/simulateMatch.ts';

const slots = attributes.length;

/** A match with this many characters. Another number means another choice of anime. */
function makeMatch(characters: number, setup: Partial<MatchSetup> = {}): Match {
  const pool = Array.from({ length: characters }, (_, index) => makeCharacter(`c${index}`, index % 101, (index * 7) % 101, (index * 31) % 101));
  const players = ['a', 'b'].map((playerId, seat) => ({ playerId, seat, team: null }));
  return startMatch({ players, attributes, pool, turnSeconds: 10, ...setup }, startTime, first);
}

type Options = { sets?: number; setsPerStep?: number; maxChoices?: number; randomInt?: RandomInt };

/** A table whose steps run only when the test says so. */
function openTable({ randomInt = seededRandom(1), ...sizes }: Options = {}) {
  const planned: (() => void)[] = [];
  const failures: string[] = [];
  let draws = 0;
  const table = createLuckTable({
    randomInt: (max) => {
      draws += 1;
      return randomInt(max);
    },
    failed: (action, error) => void failures.push(`${action}: ${(error as Error).message}`),
    runSoon: (run) => void planned.push(run),
    sets: 20,
    setsPerStep: 6,
    ...sizes,
  });
  /** Runs the next step, and says how many sets it dealt. Null when nothing is planned. */
  const step = (): number | null => {
    const run = planned.shift();
    if (!run) return null;
    assert.equal(planned.length, 0, 'one step at a time');
    const before = draws;
    run();
    return (draws - before) / slots;
  };
  const allSteps = (): number[] => {
    const steps: number[] = [];
    for (let sets = step(); sets !== null; sets = step()) steps.push(sets);
    return steps;
  };
  return { table, step, allSteps, failures };
}

test('a few sets at a time, and everyone who waited hears of it once', () => {
  const { table, step, allSteps } = openTable();
  const match = makeMatch(30);
  table.prepare(match);
  const heard: number[][] = [];
  table.whenKnown(match, (strengths) => void heard.push(strengths));
  table.whenKnown(match, (strengths) => void heard.push(strengths));

  assert.deepEqual([step(), step(), step()], [6, 6, 6]);
  assert.equal(heard.length, 0, 'not before all sets are done');
  assert.deepEqual(allSteps(), [2]);
  assert.equal(heard.length, 2);
  assert.equal(heard[0]?.length, 20);

  // From now on the answer is there at once.
  let isKnown = false;
  table.whenKnown(match, () => void (isKnown = true));
  assert.equal(isKnown, true);
  assert.deepEqual([heard.length, step()], [2, null]);
});

test('matches with the same choice of anime share the work, and another choice waits its turn', () => {
  const { table, allSteps } = openTable();
  const order: string[] = [];
  table.whenKnown(makeMatch(30), () => void order.push('30 characters'));
  table.whenKnown(makeMatch(40), () => void order.push('40 characters'));
  table.whenKnown(makeMatch(30, { turnSeconds: 20 }), () => void order.push('30 characters again'));
  assert.deepEqual(allSteps(), [6, 6, 6, 2, 6, 6, 6, 2]);
  assert.deepEqual(order, ['30 characters', '30 characters again', '40 characters']);
});

test('only modes that deal the cards are prepared', () => {
  const { table, step } = openTable();
  table.prepare(makeMatch(40, { mode: 'mega-draft' }));
  table.prepare(makeMatch(40, { mode: 'bid-war' }));
  assert.equal(step(), null);
  const players = ['a', 'b', 'c', 'd'].map((playerId, seat) => ({ playerId, seat, team: seat < 2 ? (1 as const) : (2 as const) }));
  table.prepare(makeMatch(40, { mode: 'team-duel', players }));
  assert.equal(step(), 6);
});

test('it forgets the choice that was used longest ago', () => {
  const { table, allSteps } = openTable({ maxChoices: 2, sets: 4 });
  const isKnown = (match: Match): boolean => {
    let known = false;
    table.whenKnown(match, () => void (known = true));
    return known;
  };
  const [first, second, third] = [makeMatch(30), makeMatch(31), makeMatch(32)];
  for (const match of [first, second]) table.prepare(match);
  allSteps();
  assert.equal(isKnown(first), true); // used again, so now the second is the oldest
  table.prepare(third);
  allSteps();
  assert.deepEqual([isKnown(first), isKnown(third)], [true, true]);
  assert.equal(isKnown(second), false);
  allSteps();
  assert.equal(isKnown(second), true, 'and works it out again when it is needed');
});

test('a server that stops leaves nothing running, and nobody hears of it any more', () => {
  const { table, step } = openTable();
  let calls = 0;
  table.whenKnown(makeMatch(30), () => void (calls += 1));
  step();
  table.stop();
  assert.equal(step(), 0, 'the step that was planned already does nothing');
  assert.deepEqual([step(), calls], [null, 0]);
});

test('a mistake costs only its own choice, and never stops the server', () => {
  let isBroken = false;
  const random = seededRandom(2);
  const { table, step, allSteps, failures } = openTable({
    randomInt: (max) => {
      if (isBroken) throw new Error('broken on purpose');
      return random(max);
    },
  });
  const heard: string[] = [];
  table.whenKnown(makeMatch(30), () => void heard.push('broken'));
  table.whenKnown(makeMatch(40), () => void heard.push('fine'));
  step();
  isBroken = true;
  step();
  isBroken = false;
  allSteps();
  assert.deepEqual(failures, ['Working out how strong random cards are: broken on purpose']);
  assert.deepEqual(heard, ['fine']);

  // The next match with that choice tries again.
  table.whenKnown(makeMatch(30), () => void heard.push('second try'));
  allSteps();
  assert.deepEqual(heard, ['fine', 'second try']);
});

test('with the real settings, the server does other work after every step', async () => {
  const table = createLuckTable({ randomInt: seededRandom(3), failed: (_, error) => assert.fail(String(error)) });
  let otherWork = 0;
  let isDone = false;
  const work = () => {
    if (isDone) return;
    otherWork += 1;
    setImmediate(work);
  };
  setImmediate(work);
  const strengths = await new Promise<number[]>((resolve) => table.whenKnown(makeMatch(60), resolve));
  isDone = true;
  assert.equal(strengths.length, luckSettings.sets);
  const steps = Math.ceil(luckSettings.sets / luckSettings.setsPerStep);
  assert.ok(otherWork >= steps - 1, `other work got ${otherWork} turns during ${steps} steps`);
});
