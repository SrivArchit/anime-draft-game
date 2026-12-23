import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulateMatch, type Coverage } from './simulateMatch.ts';

const defaultMatches = 6_000;
const replaySeed = readWholeNumber('MATCH_SEED', 1);
const matches = readWholeNumber('MATCHES', defaultMatches) ?? defaultMatches;

/** Every one of these must happen at least this often, or the run proved too little. */
const minimumTimes = 25;
const mustHappen = [
  ...['2 players', '3 players', '4 players', 'match with few rating values'],
  ...['valid pick', 'repeated pick', 'pick with an old or future turnId', 'pick by the wrong player'],
  ...['unknown attribute', 'filled attribute', 'turn timer, current turn', 'turn timer, old turn'],
  ...['reconnect timer', 'wait for the next timer', 'disconnect', 'reconnect', 'leave'],
  'two drops just before the deadline',
  ...['GAME_NOT_ACTIVE', 'TURN_ENDED', 'NOT_YOUR_TURN', 'UNKNOWN_ATTRIBUTE', 'ATTRIBUTE_FILLED'],
  ...['FORFEITED', 'TURN_NOT_DUE', 'GRACE_NOT_OVER'],
  ...['auto-pick', 'turn started', 'turn paused', 'turn resumed', 'turn that starts paused'],
  'new deck',
  'second disconnect in one turn',
  ...['auto-pick that fills a reconnecting player', 'walkover for an offline player'],
  ...['completed', 'walkover', 'abandoned'],
];
/** Ties must be common, not lucky. */
const minimumTies = 200;
const ties = ['draw', 'tie below first place', 'tied best pick', 'tied weakest pick'];

if (replaySeed !== null) {
  const notice = `REPLAY ONLY: MATCH_SEED is set, so one match is played instead of ${matches}. This is NOT a full pass.`;
  console.log(`\n${'!'.repeat(notice.length)}\n${notice}\n${'!'.repeat(notice.length)}\n`);

  test(`REPLAY ONLY, not a full pass: match ${replaySeed}`, () => {
    simulateMatch(replaySeed, new Map());
  });
}

test(`${matches} random matches follow every rule`, { skip: replaySeed !== null && 'MATCH_SEED is set' }, (t) => {
  const coverage: Coverage = new Map();
  for (let seed = 1; seed <= matches; seed += 1) simulateMatch(seed, coverage);

  const times = (situation: string) => coverage.get(situation) ?? 0;
  t.diagnostic([...mustHappen, ...ties].map((situation) => `${situation}: ${times(situation)}`).join(', '));

  const rare = [
    ...mustHappen.filter((situation) => times(situation) < minimumTimes),
    ...ties.filter((situation) => times(situation) < minimumTies),
  ];
  assert.deepEqual(rare, [], 'These situations came up too rarely to prove anything');
});

test('the same seed always plays the same match', () => {
  for (const seed of [1, 2, 3]) {
    assert.deepEqual(simulateMatch(seed, new Map()), simulateMatch(seed, new Map()));
  }
});

/** Returns null when the setting is missing. A wrong value stops the test instead of being ignored. */
function readWholeNumber(name: string, minimum: number): number | null {
  const text = process.env[name];
  if (text === undefined || text === '') return null;
  const value = Number(text);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`${name} must be a whole number of at least ${minimum}.`);
  }
  return value;
}
