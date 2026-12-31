// Before a match is over, nothing that players get may depend on a rating or a weight. So
// the same random match, played twice with other ratings and other weights, must send
// exactly the same messages: every state, side state and notice, in every mode and with
// every way to win. An auto-pick that preferred good slots, for example, would show here.
// So would XP that came, or a rank that changed, before the results are shown.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { act, makeCatalogue, modeKeys, openTables, randomSettings, waysToWin } from './randomTables.ts';

const names = ['Archit', 'Rin', 'Kabir', 'Meera'];

type Secrets = { rate: (row: number, column: number) => number; weights: number[] };

/** Other ratings, and other weights that also add up to 100. */
const some: Secrets = { rate: (row, column) => (row * 7 + column * 13) % 101, weights: [10, 10, 10, 10, 10, 10, 10, 10, 10, 10] };
const others: Secrets = { rate: (row, column) => (row * 31 + column * 3 + 50) % 101, weights: [1, 2, 3, 4, 5, 6, 7, 8, 9, 55] };

/** Plays one match and returns everything that was sent before its results or its Clash. */
async function play(seed: number, mode: string, howToWin: string, { rate, weights }: Secrets) {
  const random = seededRandom(seed);
  const sent: string[] = [];
  let ending: string | null = null;
  const onSent = (to: string, message: unknown): void => {
    if (ending === null && message !== null && typeof message === 'object' && 'roomCode' in message) {
      const { results, clash } = message as RoomState;
      if (results || clash) ending = clash ? 'completed' : (results?.endReason ?? '');
    }
    // A walkover has no scores, so even its results must be the same.
    if (ending !== 'completed') sent.push(JSON.stringify([to, message]));
  };
  const weighted = attributes.map((attribute, index) => ({ ...attribute, weight: weights[index] ?? 0 }));
  const world = await openTables({ random, matchRandom: seededRandom(seed + 1), catalogue: makeCatalogue(rate), attributes: weighted, onSent, accounts: names.slice(0, 3) });

  const settings = randomSettings(random, mode, howToWin);
  const table = world.open(names.slice(0, mode === 'normal' ? 2 + random(settings.maxPlayers - 1) : settings.maxPlayers));
  const [host] = table.seats;
  assert.ok(host);
  const playerIds = table.seats.map(({ session }) => session.playerId);
  assert.deepEqual(world.ask(host, { event: 'update_lobby_settings', payload: settings }), { ok: true });
  // act() leaves the start to chance, and a lobby can close before it.
  assert.deepEqual(world.ask(host, { event: 'start_game', payload: {} }), { ok: true });
  await world.settle();
  for (let step = 0; ending === null && world.tables.size > 0; step += 1) {
    assert.ok(step < 20_000, 'the match never ended');
    await act(world, table, random);
    await world.settle();
    if (random(300) === 0) await world.restart({ isCrash: random(2) === 0 });
  }

  // Player ids and room codes are new in every match.
  const plain = (text: string) => playerIds.reduce((result, id, seat) => result.replaceAll(id, `player ${seat}`), text).replaceAll(table.roomCode, 'the room');
  return { sent: sent.map(plain), ending };
}

test('the same match with other ratings and weights sends the same messages until its results', async (t) => {
  t.mock.method(console, 'warn', () => {}); // a restart says which old matches it closed

  const endings = new Map<string, number>();
  let messages = 0;
  for (const mode of modeKeys) {
    for (const howToWin of waysToWin) {
      for (let seed = 1; seed <= 8; seed += 1) {
        const first = await play(seed, mode, howToWin, some);
        const second = await play(seed, mode, howToWin, others);
        const label = `${mode}, ${howToWin}, seed ${seed}`;
        const different = first.sent.findIndex((text, index) => text !== second.sent[index]);
        assert.equal(different, -1, `${label}: message ${different} depends on ratings or weights`);
        assert.deepEqual([second.sent.length, second.ending], [first.sent.length, first.ending], label);
        const key = `${mode}, ${howToWin}, ${first.ending}`;
        endings.set(key, (endings.get(key) ?? 0) + 1);
        messages += first.sent.length;
      }
      assert.ok(endings.get(`${mode}, ${howToWin}, completed`), `${mode} with ${howToWin} was never played to the end`);
    }
  }
  t.diagnostic(`${messages} messages were the same`);
  assert.ok(messages > 5_000, 'it compared too little to prove anything');
});
