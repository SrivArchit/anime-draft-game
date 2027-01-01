// A climb in the Tower while the real server process crashes, or gives way to a new one.

import { towerReplySchema, type TowerRun } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import { makeToken } from '../../src/rooms/identity.ts';
import { rate } from '../tower/towerTest.ts';
import { changeRuns, readAccounts } from './fileAccounts.ts';
import { kill, setUp, timeLimit, waitFor } from './restartTest.ts';

const faults = { characterCount: 120 };
const quick = { beatMs: 100, staleMs: 1_500, askMs: 50, askedMs: 500, safeMs: 500, lookMs: 500, endAfterMs: 20_000 };
const firstKey = attributes[0]!.key;

function guestOf(token: string) {
  const ask = async (port: number, path: string, body?: object): Promise<TowerRun> => {
    const address = `http://127.0.0.1:${port}`;
    const headers = { origin: address, 'content-type': 'application/json', 'x-tower-token': token };
    const response = await fetch(`${address}/api/tower${path}`, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
    const reply = towerReplySchema.parse(await response.json());
    assert.ok(reply.ok && reply.data.tower.run, reply.ok ? 'no run' : reply.error.code);
    return reply.data.tower.run;
  };
  const keyOf = ({ runId, step }: TowerRun) => ({ runId, step });
  return {
    ask,
    keyOf,
    async draft(port: number): Promise<TowerRun> {
      let run = await ask(port, '/start', { replaces: null });
      for (const { key } of attributes) run = await ask(port, '/place', { ...keyOf(run), attributeKey: key });
      return run;
    },
  };
}

test('after a crash the climb goes on where it was, and a repeated fight counts once', timeLimit, async (t) => {
  const { folder, start } = await setUp(t);
  const { ask, keyOf, draft } = guestOf(makeToken());
  const first = await start(0, faults);
  const drafted = await draft(first.port);
  changeRuns(folder, (run) => ({ ...run, drawn: rate(run.drawn, 90, 50) }));
  const fight = { ...keyOf(drafted), opponent: 1, prizeKey: firstKey };
  const won = await ask(first.port, '/fight', fight);
  await kill(first.child);

  const second = await start(first.port, faults);
  assert.deepEqual(await ask(second.port, ''), won);
  assert.deepEqual(await ask(second.port, '/fight', fight), won, 'the page never heard of the first answer');
  assert.equal((await ask(second.port, '/fight', { ...keyOf(won), opponent: 0, prizeKey: firstKey })).floorsCleared, 2);
});

test('during an update both servers can take a move, and each move counts once', timeLimit, async (t) => {
  const { folder, start } = await setUp(t);
  const on = { ...faults, handover: quick };
  const { ask, keyOf, draft } = guestOf(makeToken());
  const old = await start(0, on);
  const drafted = await draft(old.port);
  changeRuns(folder, (run) => ({ ...run, drawn: rate(run.drawn, 90, 50) }));
  const next = await start(0, on);
  await waitFor('the old server to give up its rooms', () => old.output().includes('has no rooms any more'));

  const fight = { ...keyOf(drafted), opponent: 0, prizeKey: firstKey };
  const won = await ask(old.port, '/fight', fight);
  assert.equal(won.floorsCleared, 1, 'the old server still takes it');
  assert.deepEqual(await ask(next.port, '/fight', fight), won);
  assert.equal((await ask(next.port, '/fight', { ...keyOf(won), opponent: 0, prizeKey: firstKey })).floorsCleared, 2);
  assert.deepEqual(await ask(old.port, '/fight', fight), await ask(next.port, ''));
  assert.equal(readAccounts(folder).towerRuns.length, 1);
});
