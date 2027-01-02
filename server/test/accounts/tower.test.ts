// The Tower over HTTP, with the real start-up code: who may climb, from which page, and what a
// reply looks like. Every answer and log line is searched for anything private afterwards.

import { roomStateSchema, towerReplySchema, type Tower, type TowerReply, type TowerRun } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { attributes } from '../../src/config/game.ts';
import { makeToken } from '../../src/rooms/identity.ts';
import { rate } from '../tower/towerTest.ts';
import { accountTest, signUp, strongPassword, testSecretTitle, type AccountWorld, type Browser } from './accountTest.ts';

const wide = { characterCount: 120 };
const firstKey = attributes[0]!.key;

/** One player's requests, each checked by the schema that the page uses. */
function towerOf(browser: Browser, guestToken: string | null = null) {
  const own: Record<string, string> = guestToken ? { 'x-tower-token': guestToken } : {};
  const ask = async (path: string, body?: unknown, headers = {}): Promise<{ status: number; reply: TowerReply }> => {
    const all = { ...own, ...headers };
    const { status, text } = body === undefined ? await browser.get(`/api/tower${path}`, all) : await browser.post(`/api/tower${path}`, body, all);
    if (guestToken) assert.ok(!text.includes(guestToken));
    return { status, reply: towerReplySchema.parse(JSON.parse(text)) };
  };
  const see = async (path: string, body?: unknown): Promise<Tower> => {
    const { reply } = await ask(path, body);
    assert.ok(reply.ok, reply.ok ? '' : reply.error.code);
    return reply.data.tower;
  };
  const refusal = async (path: string, body?: unknown, headers = {}) => {
    const { status, reply } = await ask(path, body, headers);
    return [status, reply.ok ? 'ok' : reply.error.code];
  };
  const move = async (path: string, more = {}): Promise<Tower> => {
    const { runId, step } = (await see('')).run!;
    return see(path, { runId, step, ...more });
  };
  async function draft(): Promise<TowerRun> {
    await see('/start', { replaces: null });
    for (const { key } of attributes) await move('/place', { attributeKey: key });
    return (await see('')).run!;
  }
  return { see, refusal, move, draft };
}

const makeStrong = ({ changeRuns }: AccountWorld) => changeRuns((run) => ({ ...run, drawn: rate(run.drawn, 90, 50) }));

accountTest('a climb from the first card to Final Boss on the profile, also over restarts', async (world) => {
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const { see, move, draft } = towerOf(browser);
  const drafted = await draft();
  await world.restart();
  assert.deepEqual((await see('')).run, drafted, 'a restart changes nothing');
  makeStrong(world);
  for (let floor = 1; floor <= 10; floor += 1) {
    if (floor === 6) await world.restart();
    const { run, account } = await move('/fight', { opponent: 0, prizeKey: floor === 10 ? null : firstKey });
    assert.deepEqual([run?.floorsCleared, account?.bestFloor], [floor, floor]);
  }
  const { reply } = await browser.get('/api/account');
  assert.ok(reply.ok);
  const { level, titles, tower } = reply.data.account!;
  assert.deepEqual([level.xp, titles, tower], [70, ['final-boss'], { bestFloor: 10, runs: 1 }]);
  assert.equal((await browser.post('title', { title: 'final-boss' })).status, 200);

  assert.equal((await browser.post('delete', { password: strongPassword })).status, 200);
  assert.deepEqual([world.data().towerRuns, world.data().accounts], [[], []], 'nothing of the player is left');
}, wide);

const withBosses = { characterCount: 120, hasBosses: true };
/** From floor 1 over every floor: all but the last are won, and that one is a draw in every round. */
async function beatAll(world: AccountWorld, { move, see }: ReturnType<typeof towerOf>): Promise<Tower> {
  makeStrong(world);
  while ((await see('')).run!.hasPrize) await move('/fight', { opponent: 0, prizeKey: firstKey });
  world.changeRuns((run) => ({ ...run, drawn: rate(run.drawn, 50, 50) }));
  return move('/fight', { opponent: 0, prizeKey: null });
}

accountTest('the secret title comes for the last floor, and its name only to its player and to a room where they show it', async (world) => {
  const [rin, kabir] = [world.browser(), world.browser()];
  await signUp(rin, 'Rin');
  await signUp(kabir, 'Kabir');
  const tower = towerOf(rin);
  await tower.draft();

  // Kabir hears nothing of it, before and after Rin has it.
  const kabirHears = async () => {
    const texts = await Promise.all(['/api/config', '/api/account', '/api/tower', '/api/health'].map(async (path) => (await kabir.get(path)).text));
    for (const text of [...texts, (await kabir.post('title', { title: 'secret' })).text]) assert.ok(!text.includes(testSecretTitle) && !/"secret|secret title/i.test(text));
    assert.equal((await kabir.post('title', { title: 'secret' })).code, 'TITLE_NOT_EARNED');
  };
  await kabirHears();
  assert.equal((await rin.post('title', { title: 'secret' })).code, 'TITLE_NOT_EARNED');

  const { run, account } = await beatAll(world, tower);
  assert.deepEqual([run?.end, run?.lastFight?.points, run?.lastFight?.decidedBy], ['beaten', { you: 0, tower: 0 }, 'equal']);
  assert.deepEqual([run?.newTitles, run?.secretTitle, run?.xp, account?.bestFloor], [['secret'], testSecretTitle, 70, 13]);
  const profile = async () => {
    const { reply } = await rin.get('/api/account');
    assert.ok(reply.ok && reply.data.account);
    const { title, titles, secretTitle } = reply.data.account;
    return [title, titles, secretTitle];
  };
  assert.deepEqual(await profile(), [null, ['final-boss', 'secret'], testSecretTitle]);
  await kabirHears();

  // In a room: only while Rin shows it, and then to everyone there.
  const host = await rin.connect();
  const created = await host.ask('create_room', { username: 'Rin' });
  const friend = await kabir.connect();
  const joined = await friend.ask('join_room', { roomCode: created.data!.session!.roomCode, username: 'Kabir' });
  assert.ok(joined.ok);
  const shown = () => {
    const states = friend.messages.filter((message) => Array.isArray(message) && message[0] === 'room_state');
    const { title, secretTitle } = roomStateSchema.parse((states.at(-1) as [string, unknown])[1]).players[0]!;
    return [title, secretTitle];
  };
  const until = async (expected: unknown[]) => {
    for (let tries = 0; tries < 300 && JSON.stringify(shown()) !== JSON.stringify(expected); tries += 1) await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(shown(), expected);
  };
  assert.ok(!JSON.stringify(friend.messages).includes(testSecretTitle));
  assert.equal((await rin.post('title', { title: 'secret' })).status, 200);
  await until(['secret', testSecretTitle]);
  assert.deepEqual(await profile(), ['secret', ['final-boss', 'secret'], testSecretTitle]);
  await kabirHears();
  assert.equal((await rin.post('title', { title: 'final-boss' })).status, 200);
  await until(['final-boss', undefined]);

  // Once is enough: after a restart, another climb to the top brings no title.
  await world.restart();
  assert.equal((await tower.see('')).run?.secretTitle, testSecretTitle, 'the climb still shows it');
  await tower.see('/start', { replaces: run!.runId });
  for (const { key } of attributes) await tower.move('/place', { attributeKey: key });
  const again = await beatAll(world, tower);
  assert.deepEqual([again.run?.end, again.run?.newTitles, again.run?.secretTitle], ['beaten', [], undefined]);
  assert.deepEqual(world.data().accounts[0]!.titles, ['final-boss', 'secret']);
}, withBosses);

accountTest('a guest who beats the last floor gets no title and doesn’t hear of one', async (world) => {
  const guest = towerOf(world.browser(), makeToken());
  await guest.draft();
  const { run, account } = await beatAll(world, guest);
  assert.deepEqual([run?.end, run?.floorsCleared, run?.newTitles, run?.xp, account], ['beaten', 13, [], 0, null]);
  assert.ok(!JSON.stringify(run).includes(testSecretTitle) && !JSON.stringify(run).includes('secret'));
}, withBosses);

accountTest('without SECRET_TITLE nobody gets the title, and the server warns when it starts', async (world) => {
  const warnings = () => world.logs.filter((line) => line.startsWith('SECRET_TITLE is not set'));
  assert.equal(warnings().length, 1);
  assert.doesNotMatch(warnings()[0]!, /Naruto|naruto|1[1-9]/, 'no name, and not how many floors');
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const tower = towerOf(browser);
  await tower.draft();
  const { run } = await beatAll(world, tower);
  assert.deepEqual([run?.end, run?.newTitles, world.data().accounts[0]!.titles], ['beaten', [], ['final-boss']]);
  assert.equal((await browser.post('title', { title: 'secret' })).code, 'TITLE_NOT_EARNED');
}, { ...withBosses, secretTitle: null });

accountTest('the server says nothing about SECRET_TITLE without bosses, or with accounts off', async (world) => {
  assert.ok(world.logs.every((line) => !line.includes('SECRET_TITLE')));
}, { characterCount: 120, secretTitle: null });
accountTest('nor with bosses, when nobody could get a title', async (world) => {
  assert.ok(world.logs.every((line) => !line.includes('SECRET_TITLE')));
}, { ...withBosses, accounts: false, secretTitle: null });

accountTest('a guest’s token opens their run and no other, and never an account', async (world) => {
  const [mine, other] = [makeToken(), makeToken()];
  const guest = towerOf(world.browser(), mine);
  await guest.draft();
  makeStrong(world);
  await guest.move('/fight', { opponent: 2, prizeKey: firstKey });
  const before = world.data().towerRuns;
  const { runId, step } = (await guest.see('')).run!;
  const thief = towerOf(world.browser(), other);
  assert.equal((await thief.see('')).run, null);
  for (const path of ['/fight', '/give-up', '/place']) {
    const more = path === '/fight' ? { opponent: 0, prizeKey: firstKey } : path === '/place' ? { attributeKey: firstKey } : {};
    assert.equal((await thief.see(path, { runId, step, ...more })).run, null);
  }
  assert.deepEqual(world.data().towerRuns, before);

  // With both, the token counts: the run stays the guest's, and the account gets nothing.
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const both = towerOf(browser, mine);
  const { account, run } = await both.move('/fight', { opponent: 0, prizeKey: firstKey });
  assert.deepEqual([account, run?.floorsCleared, run?.xp, world.data().accounts[0]?.tower], [null, 2, 0, undefined]);
  assert.equal((await towerOf(browser).see('')).run, null);
  assert.ok(world.logs.every((line) => !line.includes(mine)));
}, wide);

accountTest('other websites, plain http and broken messages change nothing', async (world) => {
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const { refusal } = towerOf(browser);
  const start = { replaces: null };
  for (const origin of ['https://evil.example', 'http://localhost:9999', 'null', '']) {
    assert.deepEqual(await refusal('/start', start, { origin }), [403, 'WRONG_PAGE'], origin);
    assert.deepEqual(await towerOf(browser, makeToken()).refusal('/start', start, { origin }), [403, 'WRONG_PAGE'], origin);
  }
  // On the Wi-Fi, without https: an account can't play, and a guest can.
  const wifi = world.browser('http://192.168.1.5:5173');
  wifi.cookie = browser.cookie;
  assert.deepEqual(await towerOf(wifi).refusal('/start', start), [403, 'NOT_SECURE']);
  assert.deepEqual(world.data().towerRuns, []);
  assert.equal((await towerOf(wifi, makeToken()).see('/start', start)).run?.phase, 'draft');

  const broken = ['{"replaces":', {}, { replaces: 5 }, { replaces: 'x' }, { ...start, more: 1 }, [start]];
  for (const body of broken) assert.deepEqual(await refusal('/start', body), [400, 'INVALID_REQUEST'], JSON.stringify(body));
  for (const token of ['short', `${makeToken()}x`, `${makeToken().slice(1)}!`]) assert.deepEqual(await refusal('', undefined, { 'x-tower-token': token }), [400, 'INVALID_REQUEST']);
  const key = { runId: 'A'.repeat(16), step: 0 };
  for (const body of [key, { ...key, opponent: -1, prizeKey: null }, { ...key, opponent: 0.5, prizeKey: null }, { ...key, opponent: 0 }, { ...key, step: -1, opponent: 0, prizeKey: null }]) {
    assert.deepEqual(await refusal('/fight', body), [400, 'INVALID_REQUEST'], JSON.stringify(body));
  }
  assert.deepEqual(await refusal('/place', { ...key, attributeKey: 'x'.repeat(20_000) }), [400, 'INVALID_REQUEST']);
  assert.deepEqual(await towerOf(world.browser()).refusal(''), [401, 'NOT_SIGNED_IN']);
  assert.equal(world.data().towerRuns.length, 1);
}, wide);

accountTest('with accounts off, guests climb, and nobody hears of accounts or XP', async (world) => {
  const guest = towerOf(world.browser(), makeToken());
  await guest.draft();
  makeStrong(world);
  const tower = await guest.move('/fight', { opponent: 0, prizeKey: firstKey });
  assert.deepEqual([tower.account, tower.run?.xp], [null, 0]);
  world.database.isConnected = false;
  assert.deepEqual(await guest.refusal(''), [503, 'TRY_AGAIN']);
}, { ...wide, accounts: false });

accountTest('with the sample’s 24 characters, the Tower says that there are too few', async (world) => {
  assert.deepEqual(await towerOf(world.browser(), makeToken()).refusal('/start', { replaces: null }), [503, 'TOO_FEW_CHARACTERS']);
});
