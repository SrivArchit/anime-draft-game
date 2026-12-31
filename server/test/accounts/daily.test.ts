// The daily questions over HTTP, with the real start-up code: who may ask, from which page, and
// what a reply and the saved account look like. The rules themselves are in test/daily/.

import { dailyReplySchema, type Daily, type DailyReply } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { accountTest, signUp, type AccountWorld, type Browser } from './accountTest.ts';

const json = { 'content-type': 'application/json' };

/** One player's requests, each checked by the schema that the page uses. */
function dailyOf(browser: Browser) {
  const ask = async (path: string, body?: unknown, headers = {}): Promise<{ status: number; reply: DailyReply }> => {
    const { status, text } = body === undefined ? await browser.get(`/api/daily${path}`, headers) : await browser.post(`/api/daily${path}`, body, headers);
    return { status, reply: dailyReplySchema.parse(JSON.parse(text)) };
  };
  const see = async (path: string, body?: unknown): Promise<Daily> => {
    const { reply } = await ask(path, body);
    assert.ok(reply.ok, reply.ok ? '' : reply.error.code);
    return reply.data.daily;
  };
  const refusal = async (path: string, body?: unknown, headers = {}) => {
    const { status, reply } = await ask(path, body, headers);
    return [status, reply.ok ? 'ok' : reply.error.code];
  };
  return { see, refusal };
}

const rightAnswer = ({ data }: AccountWorld, number: number): string => data().dailies[0]!.questions[number - 1]!.answerId;

accountTest('a day from the first question to the XP on the profile, also after a restart', async (world) => {
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const { see } = dailyOf(browser);
  const { date } = await see('');
  for (let number = 1; number <= 5; number += 1) {
    const { open } = await see('/next', { date, number });
    assert.equal(open?.number, number);
    if (number === 3) {
      await world.restart();
      assert.equal((await see('')).open?.number, 3, 'a restart keeps the open question');
    }
    await see('/answer', { date, number, characterId: rightAnswer(world, number) });
  }
  const done = await see('/feels-wrong', { date, number: 2, feelsWrong: true });
  assert.deepEqual([done.xp, done.level.xp, done.closed[1]?.feelsWrong], [70, 70, true]);
  const { reply } = await browser.get('/api/account');
  assert.ok(reply.ok);
  assert.deepEqual([reply.data.account?.level.xp, reply.data.account?.record.every(({ matches }) => matches === 0)], [70, true], 'XP, but no match');

  assert.equal((await browser.post('delete', { password: 'seven purple kites' })).status, 200);
  assert.deepEqual([world.data().dailies, world.data().accounts], [[], []], 'nothing of the player is left');
  assert.ok(world.data().questionStats.length > 0, 'the counts say nothing about anyone, so they stay');
});

accountTest('guests, other websites, plain http and broken messages change nothing', async (world) => {
  const guest = dailyOf(world.browser());
  assert.deepEqual(await guest.refusal(''), [401, 'NOT_SIGNED_IN']);
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const { see, refusal } = dailyOf(browser);
  const { date } = await see('');
  const first = { date, number: 1 };
  assert.deepEqual(await guest.refusal('/next', first), [401, 'NOT_SIGNED_IN']);
  for (const origin of ['https://evil.example', 'http://localhost:9999', 'null', '']) {
    assert.deepEqual(await refusal('/next', first, { origin }), [403, 'WRONG_PAGE'], origin);
  }
  const wifi = world.browser('http://192.168.1.5:5173');
  wifi.cookie = browser.cookie;
  assert.deepEqual(await dailyOf(wifi).refusal('/next', first), [403, 'NOT_SECURE']);
  const broken = ['{"date":', {}, { ...first, number: 0 }, { ...first, number: 1.5 }, { ...first, number: '1' }, { ...first, date: 'today' }, { ...first, answerId: 'c-1' }, [first]];
  for (const body of broken) assert.deepEqual(await refusal('/next', body), [400, 'INVALID_REQUEST'], JSON.stringify(body));
  assert.deepEqual(await refusal('/next', { ...first, more: 'x'.repeat(20_000) }), [400, 'INVALID_REQUEST']);
  assert.deepEqual(world.data().dailies, []);

  await see('/next', first);
  for (const body of [{ ...first, characterId: 5 }, { ...first }, { ...first, characterId: ['a', 'b'] }]) assert.deepEqual(await refusal('/answer', body), [400, 'INVALID_REQUEST']);
  assert.equal((await see('')).open?.number, 1);
  const { status, text } = await browser.get('/api/daily/questions');
  assert.equal(status, 404);
  assert.ok(!text.includes('answerId'));
});

accountTest('while the database is away, the daily says so and nothing is lost', async (world) => {
  const browser = world.browser();
  await signUp(browser, 'Rin');
  const { see, refusal } = dailyOf(browser);
  const { date } = await see('');
  await see('/next', { date, number: 1 });
  world.database.isConnected = false;
  assert.deepEqual(await refusal(''), [503, 'TRY_AGAIN']);
  assert.deepEqual(await refusal('/answer', { date, number: 1, characterId: rightAnswer(world, 1) }), [503, 'TRY_AGAIN']);
  world.database.isConnected = true;
  assert.equal((await see('/answer', { date, number: 1, characterId: rightAnswer(world, 1) })).xp, 10);
});

accountTest(
  'with accounts off there is no daily, and no word of it',
  async (world) => {
    const browser = world.browser();
    const unknown = await browser.get('/api/no-such-thing');
    for (const path of ['/api/daily', '/api/daily/next']) assert.deepEqual([(await browser.get(path)).status, (await browser.get(path)).text], [404, unknown.text]);
    assert.equal((await browser.post('/api/daily/next', { date: '2027-01-05', number: 1 }, json)).text, unknown.text);
    assert.ok(!(await browser.get('/api/config')).text.toLowerCase().includes('daily'));
  },
  { accounts: false },
);
