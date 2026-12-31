// Many random matches on one server, at several tables at once: every mode, every way to
// win, rematches, wrong requests, lost connections, saves that fail and restarts at any
// moment. No match may get stuck, and afterwards no room, timer or memory may be left. Three
// of the four players are signed in, and every match must have counted once for each of them.
//
// npm test plays few. SOAK_TABLES=1200 plays far more, in about a minute, and says what it
// covered. SOAK_SEED=2 plays other matches, and the same seed always plays the same ones.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { Room } from '../../src/rooms/room.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { checkXp } from '../xp/checkXp.ts';
import { act, makeCatalogue, modeKeys, openTables, randomSettings, waysToWin } from './randomTables.ts';

const tableCount = Number(process.env.SOAK_TABLES ?? 90);
const seed = Number(process.env.SOAK_SEED ?? 1);
const names = ['Archit', 'Rin', 'Kabir', 'Meera'];
/** Meera is a guest. */
const accounts = names.slice(0, 3);

test(`${tableCount} tables of random matches leave no room, timer or memory behind (seed ${seed})`, { timeout: 600_000 }, async (t) => {
  // Not t.mock, which would keep every call, and with it the rooms.
  const failedSaves: string[] = [];
  const { error, warn } = console;
  console.error = (text: string) => void failedSaves.push(text);
  console.warn = () => {};
  t.after(() => Object.assign(console, { error, warn }));

  const random = seededRandom(seed);
  const world = await openTables({ random, matchRandom: random, catalogue: makeCatalogue(() => random(101)), failedSaves: 25, accounts });
  /** These don't keep a room in memory, so they show whether something else does. */
  const rooms: WeakRef<Room>[] = [];
  const chance = (oneIn: number) => random(oneIn) === 0;

  let opened = 0;
  let restarts = 0;
  function openTable(): void {
    // Every mode with every way to win, in turn.
    const mode = modeKeys[opened % modeKeys.length];
    const howToWin = waysToWin[Math.floor(opened / modeKeys.length) % waysToWin.length];
    const settings = randomSettings(random, mode, howToWin);
    const fewest = mode === 'normal' ? 2 : settings.maxPlayers;
    // The guest gets a seat at the small tables too.
    const turn = opened % names.length;
    const order = [...names.slice(turn), ...names.slice(0, turn)];
    const table = world.open(order.slice(0, fewest + random(settings.maxPlayers - fewest + 1)));
    rooms.push(new WeakRef(world.roomOf(table)));
    const [host] = table.seats;
    assert.ok(host);
    assert.deepEqual(world.ask(host, { event: 'update_lobby_settings', payload: settings }), { ok: true });
    opened += 1;
  }

  for (let step = 0; opened < tableCount || world.tables.size > 0; step += 1) {
    assert.ok(step < tableCount * 4_000, `${world.tables.size} tables never ended`);
    // Restarts close the lobbies, so there is always a new table to open until all are done.
    if (opened < tableCount && (world.tables.size < 6 || chance(400))) openTable();
    const table = [...world.tables.values()][random(world.tables.size)];
    if (table) await act(world, table, random);
    if (chance(250)) await world.wait(random(30_000));
    if (chance(1_500)) {
      await world.restart({ isCrash: chance(2) });
      restarts += 1;
    }
    await world.settle();
  }

  // Nobody is left, so within the hour every room must close by itself.
  for (let minute = 0; minute < 60; minute += 1) await world.wait(60_000);
  for (const code of world.codes) assert.ok(!world.hasRoom(code), `room ${code} was never closed`);
  assert.deepEqual(world.clock().pending(), [], 'timers were left');
  assert.equal(world.countWaitingXp(), 0, 'a match still waits to give its XP');
  checkXp([...world.documents.values()] as SavedMatch[], world.accounts());

  world.documents.clear();
  setFlagsFromString('--expose-gc');
  const collectGarbage = runInNewContext('gc') as () => void;
  await world.settle();
  collectGarbage();
  assert.equal(rooms.filter((room) => room.deref()).length, 0, 'closed rooms are still in memory');

  // It proves something only if it really met all of this.
  const { seen } = world;
  if (process.env.SOAK_TABLES) for (const [situation, times] of [...seen].sort()) t.diagnostic(`${String(times).padStart(7)}  ${situation}`);
  for (const mode of modeKeys) {
    for (const howToWin of waysToWin) assert.ok(seen.get(`${mode}, ${howToWin}: completed`), `${mode} with ${howToWin} was never played to the end`);
    assert.ok(seen.get(`${mode}: explained`), `no result of a ${mode} was explained`);
  }
  assert.ok(seen.get('explained late'), 'every explanation was ready when its match ended');
  assert.ok(restarts > 0 && failedSaves.length > 0, 'it needs restarts and failed saves');
  for (const news of ['added', 'later', 'added, no-opponent', 'added, too-many']) assert.ok(seen.get(`XP: ${news}`), `nobody ever heard "${news}" about their XP`);
  const other = failedSaves.filter((text) => !/could not save|could not mark|could not be saved yet/.test(text));
  assert.deepEqual(other, [], 'something else went wrong too');
});
