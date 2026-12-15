import assert from 'node:assert/strict';
import { test } from 'node:test';
import { everyoneLeft, everyoneReturned, firstOf, hasSession, kill, pick, setUp, timeLimit, waitFor } from './restartTest.ts';

for (const { name, saveDelayMs, picksKept } of [
  { name: 'a pick that was saved before the server died is kept', saveDelayMs: 0, picksKept: 2 },
  { name: 'a pick that was not saved yet is played again, never half saved', saveDelayMs: 400, picksKept: 1 },
]) {
  test(name, timeLimit, async (t) => {
    const { start, makeMatch, untilSaved } = await setUp(t);
    const first = await start(0, { saveDelayMs });
    const players = await makeMatch(first.port, 'Archit', 'Rin');
    await pick(players);
    await untilSaved(players);
    await pick(players);
    await kill(first.child); // right after the pick, without waiting for its save
    const last = firstOf(players).state();
    assert.equal(last.selections.length, 2);

    await everyoneLeft(players);
    await start(first.port);
    await waitFor('the restarted match', () =>
      players.every((page) => hasSession(page) && page.state().turn?.turnId === picksKept + 1 && page.state().version !== last.version),
    );
    await everyoneReturned(players);
    assert.deepEqual(firstOf(players).state().selections, last.selections.slice(0, picksKept));
    await pick(players);
    assert.deepEqual(players.flatMap((page) => page.endings), []);
  });
}
