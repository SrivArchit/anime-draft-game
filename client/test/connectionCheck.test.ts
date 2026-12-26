// The page's own timing of its connection, with a stand-in for the server and a clock that
// only moves when the test moves it.

import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkEveryMs, createConnectionCheck, slowMs } from '../src/room/connectionCheck.ts';
import type { RoomStoreOptions } from '../src/room/roomStore.ts';

type Answer = (problem: Error | null) => void;

function setUp(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  let time = 0;
  const handlers = new Map<string, () => void>();
  const sent: { payload: unknown; answer: Answer }[] = [];
  const socket = {
    connected: false,
    on: (event: string, handler: () => void) => void handlers.set(event, handler),
    timeout: () => ({ emit: (_event: string, payload: unknown, answer: Answer) => void sent.push({ payload, answer }) }),
  };
  const check = createConnectionCheck({ socket: socket as unknown as RoomStoreOptions['socket'], now: () => time });
  const wait = (ms: number) => {
    time += ms;
    t.mock.timers.tick(ms);
  };
  return {
    check,
    sent,
    wait,
    /** To the moment the next check is due. */
    toNextCheck: () => wait(checkEveryMs - (time % checkEveryMs)),
    connect: () => ((socket.connected = true), handlers.get('connect')?.()),
    disconnect: () => ((socket.connected = false), handlers.get('disconnect')?.()),
    /** The server answers the newest check after this long. */
    answerAfter(ms: number, problem: Error | null = null) {
      wait(ms);
      sent.at(-1)?.answer(problem);
    },
  };
}

test('checks every 5 seconds and says how long the last one took', (t) => {
  const { check, sent, wait, connect, answerAfter } = setUp(t);
  assert.equal(sent.length, 0, 'nothing before a connection');
  connect();
  assert.deepEqual(sent.map(({ payload }) => payload), [{ lastMs: null }], 'the first check goes out at once');
  answerAfter(80);
  assert.equal(check.isSlow(), false);
  wait(checkEveryMs);
  assert.deepEqual(sent.at(-1)?.payload, { lastMs: 80 });
  // Only one check waits at a time.
  wait(checkEveryMs);
  assert.equal(sent.length, 2);
});

test('slow after a check takes a second, or waits that long, and fine again after two quick ones', (t) => {
  const { check, sent, wait, toNextCheck, connect, answerAfter } = setUp(t);
  const changes: boolean[] = [];
  check.subscribe(() => changes.push(check.isSlow()));
  connect();
  wait(slowMs - 1);
  assert.equal(check.isSlow(), false);
  wait(1);
  assert.equal(check.isSlow(), true, 'still waiting after a second');
  answerAfter(500);
  assert.equal(check.isSlow(), true);
  toNextCheck();
  answerAfter(60);
  assert.equal(check.isSlow(), true, 'one of the last two was slow');
  toNextCheck();
  answerAfter(70);
  assert.equal(check.isSlow(), false);
  assert.deepEqual(changes, [true, false], 'each change is announced once');
  assert.deepEqual(sent.at(-1)?.payload, { lastMs: 60 });
});

test('no answer counts as slow, and a new connection starts afresh', (t) => {
  const { check, sent, wait, connect, disconnect, answerAfter } = setUp(t);
  connect();
  answerAfter(10_000, new Error('operation has timed out'));
  assert.equal(check.isSlow(), true);
  disconnect();
  assert.equal(check.isSlow(), false, 'the page says Reconnecting instead');
  const old = sent.at(-1);
  connect();
  wait(2_000);
  old?.answer(null); // an answer from before can't change anything
  assert.equal(check.isSlow(), true, 'the new check has waited 2 seconds');
  answerAfter(0);
  wait(checkEveryMs);
  assert.deepEqual(sent.at(-1)?.payload, { lastMs: 2_000 });
});
