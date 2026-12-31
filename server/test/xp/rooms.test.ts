// When a room gives its XP: with the results and never before, also after a restart at any
// moment, and never twice. Played with the real rules, on the test's clock.

import type { RoomState, XpUpdate } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { makeCatalogue, openTables, type Table, type Tables } from '../rooms/randomTables.ts';
import { checkXp } from './checkXp.ts';

const names = ['Archit', 'Rin', 'Kabir', 'Meera'];
/** How strong random cards are is known after this long. */
const untilKnown = 3_000;

type Setup = { mode?: string; howToWin?: string; players?: string[]; accounts?: string[]; failedSaves?: number; seed?: number };
type Game = { world: Tables; table: Table; random: (max: number) => number; news: { to: string; update: XpUpdate }[] };

/** A match that has just started. Everyone at the table has an account unless a test says otherwise. */
async function start(t: TestContext, { mode = 'normal', howToWin = 'highest-score', players = names.slice(0, 2), accounts = names, failedSaves = 0, seed = 1 }: Setup = {}): Promise<Game> {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  const random = seededRandom(seed);
  const news: Game['news'] = [];
  const onSent = (to: string, message: unknown) => {
    if (message !== null && typeof message === 'object' && 'gained' in message) news.push({ to, update: message as XpUpdate });
  };
  const world = await openTables({ random, matchRandom: seededRandom(seed + 1), catalogue: makeCatalogue(() => random(101)), luckStepMs: untilKnown / 2, onSent, accounts, failedSaves });
  const table = world.open(players);
  const settings = { mode, howToWin, maxPlayers: players.length, turnSeconds: 20 };
  ask({ world, table }, 0, 'update_lobby_settings', settings);
  ask({ world, table }, 0, 'start_game');
  return { world, table, random, news };
}

function ask({ world, table }: Pick<Game, 'world' | 'table'>, seat: number, event: string, payload: object = {}): void {
  const player = table.seats[seat];
  assert.ok(player);
  assert.deepEqual(world.ask(player, { event, payload }), { ok: true });
}

async function playWhile(status: RoomState['status'], { world, table, random }: Game): Promise<void> {
  while (table.state.status === status) {
    const seats = [...table.seats].sort(() => random(3) - 1);
    if (!seats.some((seat) => world.play(table, seat))) await world.wait(500);
  }
  await world.settle();
}

const xpOf = ({ world }: Game, name: string) => world.accounts().accounts.find(({ username }) => username === name)?.xp ?? 0;
const countEvents = ({ world }: Game) => world.accounts().xpEvents.length;
const check = ({ world }: Game) => checkXp([...world.documents.values()] as SavedMatch[], world.accounts());
const total = (game: Game) => names.reduce((sum, name) => sum + xpOf(game, name), 0);

for (const { status, howToWin } of [{ status: 'voting', howToWin: 'highest-score' }, { status: 'clash', howToWin: 'clash' }] as const) {
  for (const isCrash of [false, true]) {
    test(`XP waits for the ${status === 'clash' ? 'Clash' : 'vote'}, also when the server ${isCrash ? 'crashes' : 'restarts'} during it`, async (t) => {
      const game = await start(t, { howToWin });
      const { world, table, news } = game;
      await world.wait(untilKnown);
      await playWhile('in_progress', game);
      assert.equal(table.state.status, status);
      await world.wait(1_000);
      assert.equal(countEvents(game), 0);

      await world.restart({ isCrash });
      for (const seat of table.seats) world.comeBack(table, seat);
      await world.wait(1_000);
      assert.deepEqual([table.state.status, countEvents(game), news.length], [status, 0, 0], 'the new server gave it away');
      assert.ok(table.state.players.every(({ rank }) => rank === 'rookie'), 'the ranks are back');

      await playWhile(status, game);
      await world.wait(1_000);
      assert.deepEqual([countEvents(game), total(game)], [2, 70]);
      assert.deepEqual(news.map(({ to }) => to).sort(), table.seats.map(({ session }) => session.playerId).sort());
      check(game);
    });
  }
}

test('when everyone leaves during the vote or the Clash, their XP comes once it runs out', async (t) => {
  for (const howToWin of ['highest-score', 'clash']) {
    const game = await start(t, { howToWin });
    const { world, table } = game;
    await playWhile('in_progress', game);
    for (const seat of [...table.seats]) world.leave(table, seat);
    await world.wait(2_000);
    assert.equal(countEvents(game), 0);
    await world.wait(60_000);
    assert.deepEqual([countEvents(game), total(game)], [2, 70], 'they left with a full build, so they keep their result');
    check(game);
  }
});

test('a crash right after the last pick loses nothing, and the room knows the news again', async (t) => {
  const game = await start(t, { mode: 'mega-draft', howToWin: 'lowest-score' });
  const { world, table } = game;
  await playWhile('in_progress', game);
  // The match is saved, and the accounts have theirs, but nobody has heard of it.
  assert.equal(table.state.status, 'finished');
  for (let times = 0; times < 3; times += 1) await world.restart({ isCrash: true });
  await world.wait(1_000);
  assert.deepEqual([countEvents(game), total(game)], [2, 70]);
  const room = world.roomOf(table);
  assert.deepEqual([...room.xpNews.values()].map(({ gained }) => gained).sort(), [20, 50]);
  assert.equal(room.isXpDue, false);
  check(game);
});

test('it waits a moment for "Luck or skill?", because two titles need it', async (t) => {
  const early = await start(t);
  await playWhile('in_progress', early); // no time has passed, so the random cards aren't known
  await playWhile('voting', early);
  assert.equal(early.table.state.results?.luckOrSkill, null);
  assert.equal(countEvents(early), 0);
  await early.world.wait(900);
  assert.equal(countEvents(early), 0);
  await early.world.wait(200);
  assert.equal(countEvents(early), 2, 'but not forever');

  const known = await start(t);
  await known.world.wait(untilKnown);
  await playWhile('in_progress', known);
  await playWhile('voting', known);
  assert.equal(countEvents(known), 2, 'no wait when it is there');
});

test('the news of a match never shows in its rematch, and the XP still counts', async (t) => {
  const game = await start(t, { howToWin: 'clash' });
  const { world, table, news } = game;
  await playWhile('in_progress', game);
  await playWhile('clash', game);
  // The random cards aren't known, so the XP still waits when the rematch starts.
  for (const seat of [0, 1]) ask(game, seat, 'set_rematch_ready', { ready: true });
  ask(game, 0, 'start_rematch');
  assert.equal(table.state.matchNumber, 2);
  await world.wait(3_000);
  assert.deepEqual([news.length, world.roomOf(table).xpNews.size], [0, 0]);
  assert.deepEqual([countEvents(game), total(game)], [2, 70]);

  await playWhile('in_progress', game);
  await playWhile('clash', game);
  await world.wait(2_000);
  assert.deepEqual([countEvents(game), total(game)], [4, 140]);
  assert.deepEqual(news.map(({ update }) => update.matchNumber), [2, 2]);
  check(game);
});

test('guests hear nothing, cost nothing and have no rank', async (t) => {
  const game = await start(t, { players: ['Meera', 'Rin'], accounts: ['Archit'], mode: 'mega-draft' });
  await playWhile('in_progress', game);
  await game.world.wait(2_000);
  assert.deepEqual([countEvents(game), game.news.length, game.world.countWaitingXp()], [0, 0, 0]);
  assert.ok(game.table.state.players.every(({ rank, title }) => rank === null && title === null));
  const [saved] = [...game.world.documents.values()] as SavedMatch[];
  assert.equal(saved?.xpDue, false, 'nothing is due in a match without accounts');
});

test('while saving fails the room says later, and then has the XP', async (t) => {
  const game = await start(t, { howToWin: 'clash', failedSaves: 2, seed: 4 });
  const { world, table, news } = game;
  await playWhile('in_progress', game);
  await playWhile('clash', game);
  await world.wait(200_000);
  assert.ok(news.some(({ update }) => update.status === 'later'));
  for (const { session } of table.seats) assert.equal(news.filter(({ to }) => to === session.playerId).at(-1)?.update.status, 'added');
  assert.deepEqual([countEvents(game), total(game), world.countWaitingXp()], [2, 70, 0]);
  await world.wait(60_000);
  check(game);
});
