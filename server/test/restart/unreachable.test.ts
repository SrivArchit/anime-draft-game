import assert from 'node:assert/strict';
import { test } from 'node:test';
import { everyoneLeft, everyoneReturned, firstOf, hasSession, kill, pick, setUp, timeLimit, waitFor } from './restartTest.ts';

for (const { name, faults } of [
  { name: "MongoDB can't be reached", faults: { failConnects: 3 } },
  { name: 'reading the matches fails', faults: { failLoads: 3 } },
]) {
  test(`while ${name}, nobody gets in and nobody loses their session`, timeLimit, async (t) => {
    const { start, makeMatch, untilSaved } = await setUp(t);
    const first = await start();
    const players = await makeMatch(first.port, 'Archit', 'Rin');
    await pick(players);
    const before = firstOf(players).state();
    await untilSaved(players);
    await kill(first.child);
    await everyoneLeft(players);

    const second = await start(first.port, faults);
    await waitFor('both players to return', () => players.every((page) => hasSession(page) && page.state().version > before.version));
    await everyoneReturned(players);
    for (const page of players) {
      assert.deepEqual(page.endings, []);
      assert.deepEqual(page.state().selections, before.selections);
    }
    assert.equal(second.output().split('Trying again').length - 1, 3);
    assert.ok(!second.output().includes('on purpose'), "the log may not hold the database's own message");
  });
}
