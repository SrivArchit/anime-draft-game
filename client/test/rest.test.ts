// When a page that nobody uses closes its connection, on a clock that only the test moves.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createRest, hiddenMs, untouchedMs } from '../src/room/rest.ts';

function setUp(t: TestContext, startsInRoom = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = 0;
  let isInRoom = startsInRoom;
  const calls: string[] = [];
  const resting = createRest({ now: () => time, isInRoom: () => isInRoom, rest: () => void calls.push('rest'), wake: () => void calls.push('wake') });
  return {
    resting,
    calls,
    wait(ms: number) {
      time += ms;
      t.mock.timers.tick(ms);
    },
    /** Enters or leaves a room. */
    room(isIn: boolean) {
      isInRoom = isIn;
      resting.checkRoom();
    },
  };
}

test('a hidden page rests after 2 minutes, and wakes when it shows again', (t) => {
  const { resting, calls, wait } = setUp(t);
  resting.setHidden(true);
  wait(hiddenMs - 1);
  assert.deepEqual(calls, []);
  wait(1);
  assert.deepEqual(calls, ['rest']);
  wait(24 * 60 * 60_000);
  assert.deepEqual(calls, ['rest'], 'it rests for as long as nobody comes');
  assert.equal(resting.isResting(), true);
  resting.setHidden(false);
  assert.deepEqual(calls, ['rest', 'wake']);
  // A short look at another tab is no reason to rest.
  resting.setHidden(true);
  wait(hiddenMs - 1);
  resting.setHidden(false);
  wait(hiddenMs);
  assert.equal(resting.isResting(), false);
});

test('a visible page rests 10 minutes after the last touch', (t) => {
  const { resting, calls, wait } = setUp(t);
  wait(untouchedMs - 1);
  resting.touch();
  wait(untouchedMs - 1);
  assert.deepEqual(calls, []);
  wait(1);
  assert.deepEqual(calls, ['rest']);
  resting.touch();
  assert.deepEqual(calls, ['rest', 'wake']);
  wait(untouchedMs);
  assert.deepEqual(calls, ['rest', 'wake', 'rest'], 'and again');
});

test('a page in a room never rests, and the time starts when it leaves', (t) => {
  const { resting, calls, wait, room } = setUp(t, true);
  resting.setHidden(true);
  wait(untouchedMs * 5);
  assert.deepEqual(calls, []);
  room(false); // the room closed, and nobody looks at the page
  wait(hiddenMs);
  assert.deepEqual(calls, ['rest']);

  resting.setHidden(false);
  room(true);
  wait(untouchedMs * 5);
  room(false);
  wait(untouchedMs - 1);
  assert.deepEqual(calls, ['rest', 'wake']);
  wait(1);
  assert.deepEqual(calls, ['rest', 'wake', 'rest']);
});
