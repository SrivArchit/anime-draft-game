import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secondsLeft } from '../src/room/countdown.ts';
import { lastSeconds, moonFor } from '../src/scene/moon.ts';

const turn = (remainingMs: number, paused = false) => ({ remainingMs, paused });

test('the shadow crosses the moon during the turn, and stays on it at 0', () => {
  assert.equal(moonFor(turn(15_000), 15, 0).shadow, 0);
  assert.equal(moonFor(turn(15_000), 15, 7_500).shadow, 0.5);
  assert.equal(moonFor(turn(5_000), 10, 0).shadow, 0.5); // for someone who came back in the middle
  for (const passedMs of [15_000, 60_000]) assert.deepEqual(moonFor(turn(15_000), 15, passedMs), { shadow: 1, ending: 1 });
});

test('a paused turn keeps its shadow', () => {
  assert.deepEqual(moonFor(turn(6_000, true), 15, 9_000), moonFor(turn(6_000), 15, 0));
});

test('the sky turns crimson together with the number 3, however long a turn is', () => {
  for (const turnSeconds of [10, 15, 20]) {
    for (let left = 0; left < turnSeconds * 1_000; left += 50) {
      const isLastSeconds = secondsLeft(left, 0, 0) <= lastSeconds;
      // At exactly 3 seconds the crimson is just about to start.
      if (left !== lastSeconds * 1_000) assert.equal(moonFor(turn(left), turnSeconds, 0).ending > 0, isLastSeconds, `${left} ms`);
    }
  }
});
