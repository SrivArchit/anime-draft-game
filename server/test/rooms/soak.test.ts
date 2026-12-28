// Many random matches on one server, at several tables at once: every mode, every way to
// win, rematches, wrong requests, lost connections, saves that fail and restarts at any
// moment. No match may get stuck, and afterwards no room, timer or memory may be left.
//
// npm test plays few. SOAK_TABLES=1200 plays far more, in about a minute, and says what it
// covered. SOAK_SEED=2 plays other matches, and the same seed always plays the same ones.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { reactions, roomTimes } from '../../src/config/game.ts';
import type { Room } from '../../src/rooms/room.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { makeCatalogue, modeKeys, openTables, randomSettings, waysToWin, type Seat, type Table, type Tables } from './randomTables.ts';

const tableCount = Number(process.env.SOAK_TABLES ?? 90);
const seed = Number(process.env.SOAK_SEED ?? 1);
const names = ['Archit', 'Rin', 'Kabir', 'Meera'];

test(`${tableCount} tables of random matches leave no room, timer or memory behind (seed ${seed})`, { timeout: 600_000 }, async (t) => {
  // Not t.mock, which would keep every call, and with it the rooms.
  const failedSaves: string[] = [];
  const { error, warn } = console;
  console.error = (text: string) => void failedSaves.push(text);
  console.warn = () => {};
  t.after(() => Object.assign(console, { error, warn }));

  const random = seededRandom(seed);
  const world = await openTables({ random, matchRandom: random, catalogue: makeCatalogue(() => random(101)), failedSaves: 25 });
  /** These don't keep a room in memory, so they show whether something else does. */
  const rooms: WeakRef<Room>[] = [];
  const chance = (oneIn: number) => random(oneIn) === 0;

  let nextCleanUp = world.clock().now;
  /** In steps of at most a second, so that saves land in between, as they do in real time. */
  async function wait(milliseconds: number): Promise<void> {
    for (let left = milliseconds; left > 0; left -= 1_000) {
      world.clock().advance(Math.min(left, 1_000));
      await world.settle();
    }
    if (world.clock().now < nextCleanUp) return;
    world.service().closeExpiredRooms(); // once a minute, as on the real server
    nextCleanUp = world.clock().now + roomTimes.checkEveryMs;
  }

  let opened = 0;
  let restarts = 0;
  function openTable(): void {
    // Every mode with every way to win, in turn.
    const mode = modeKeys[opened % modeKeys.length];
    const howToWin = waysToWin[Math.floor(opened / modeKeys.length) % waysToWin.length];
    const settings = randomSettings(random, mode, howToWin);
    const fewest = mode === 'normal' ? 2 : settings.maxPlayers;
    const table = world.open(names.slice(0, fewest + random(settings.maxPlayers - fewest + 1)));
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
    if (table) await act(world, table, random, wait);
    if (chance(250)) await wait(random(30_000));
    if (chance(1_500)) {
      await world.restart({ isCrash: chance(2) });
      restarts += 1;
    }
    await world.settle();
  }

  // Nobody is left, so within the hour every room must close by itself.
  for (let minute = 0; minute < 60; minute += 1) {
    await wait(60_000);
  }
  for (const code of world.codes) assert.ok(!world.hasRoom(code), `room ${code} was never closed`);
  assert.deepEqual(world.clock().pending(), [], 'timers were left');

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
  }
  assert.ok(restarts > 0 && failedSaves.length > 0, 'it needs restarts and failed saves');
  const other = failedSaves.filter((text) => !/could not save|could not mark/.test(text));
  assert.deepEqual(other, [], 'something else went wrong too');
});

/** One thing happens at this table: a move, a wrong request, a lost connection, or time passes. */
async function act(world: Tables, table: Table, random: (max: number) => number, wait: (milliseconds: number) => Promise<void>): Promise<void> {
  const here = table.seats.filter(({ isOnline }) => isOnline);
  const away = table.seats.filter(({ isOnline }) => !isOnline);
  const seat = here[random(here.length)];
  const roll = random(100);

  // Someone who dropped usually comes back. If everyone has gone for good, only time is left.
  const missing = away[random(away.length)];
  if (missing && (roll < 25 || !seat)) return random(12) === 0 ? wait(random(12_000)) : world.comeBack(table, missing);
  if (!seat) return wait(random(60_000));
  if (roll < 40) return world.cheat(table, seat);
  if (roll < 42) return world.drop(seat);
  if (roll === 42 && random(8) === 0) return world.leave(table, seat);
  if (roll === 43) return world.comeBack(table, seat); // a second tab of someone who is here
  if (roll === 44) return void world.ask(seat, { event: 'send_reaction', payload: { emoji: reactions.emoji[random(reactions.emoji.length)] } });
  if (roll < 50) return wait(random(4_000));
  if (roll === 50) return world.clock().pending().length > 0 ? world.clock().fireEarly(random(20)) : undefined;

  const { status, hostId } = table.state;
  const host = here.find(({ session }) => session.playerId === hostId);
  if (status === 'lobby') return void (host && random(3) === 0 && world.ask(host, { event: 'start_game', payload: {} }));
  if (status === 'finished') return onResults(world, table, seat, host, random);
  // If nobody here has a move, the match waits for its timer, or for someone away.
  const players = [...here].sort(() => random(3) - 1);
  if (!players.some((player) => world.play(table, player))) await wait(random(3_000));
}

/** The results page: play again with other settings, flag a pick, or go. */
function onResults(world: Tables, table: Table, seat: Seat, host: Seat | undefined, random: (max: number) => number): void {
  const { state } = table;
  const roll = random(12);
  if (state.matchNumber >= 3 || roll === 0) return world.leave(table, seat);
  if (roll < 6) return assert.deepEqual(world.ask(seat, { event: 'set_rematch_ready', payload: { ready: random(6) > 0 } }), { ok: true });
  if (roll === 6) return void world.ask(seat, { event: 'switch_team', payload: { wants: random(3) > 0 } });
  if (roll === 7) return void world.ask(seat, { event: 'flag_pick', payload: { turnId: 1 + random(20), direction: 'worse' } });
  if (!host || !state.rematch) return;
  if (roll < 10) {
    const { modes } = state.rematch;
    const { howToWin, turnSeconds, animeCategories } = randomSettings(random, 'mega-draft');
    const payload = { mode: modes[random(modes.length)], howToWin, turnSeconds, animeCategories };
    return assert.deepEqual(world.ask(host, { event: 'update_lobby_settings', payload }), { ok: true }, 'a mode on offer must work');
  }
  world.ask(host, { event: 'start_rematch', payload: {} });
}
