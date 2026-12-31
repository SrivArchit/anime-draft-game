// Accounts, XP and daily questions against real MongoDB on Atlas: unique names and Google IDs, a recovery code
// that works once, transactions that count a match once, and a deletion that leaves nothing.
// Uses a new throwaway database on the same cluster, never the game's own, and deletes it
// afterwards. Not part of npm test, because it needs the network:
//
//   npm run test:atlas -w server

import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import mongoose from 'mongoose';
import { createAccountService } from '../src/accounts/accountService.ts';
import { readMongoUri } from '../src/config/env.ts';
import { attributes } from '../src/config/game.ts';
import { createAccountIndexes, createMongoAccountStore, type SavedAccount } from '../src/persistence/accountStore.ts';
import { buildCatalogue } from '../src/persistence/characterCatalogue.ts';
import { answerQuestion, dailyIdOf, makeDaily, openQuestion } from '../src/daily/daily.ts';
import { createDailyIndexes, createMongoDailyStore } from '../src/persistence/dailyStore.ts';
import { createGameIndexes } from '../src/persistence/matchStore.ts';
import { deletedName } from '../src/persistence/savedMatch.ts';
import { createMongoXpStore, createXpIndexes, type Decide } from '../src/persistence/xpStore.ts';
import { addAward, eventIdOf, type Award } from '../src/xp/awards.ts';

// "a" for accounts. Atlas allows 38 letters.
const throwaway = `anime-draft-throwaway-a${Date.now()}`;

/** The database the game uses: the name in MONGODB_URI, or MongoDB's default. */
const gameDatabase = () => new URL(readMongoUri().replace(/^mongodb(\+srv)?:/, 'http:')).pathname.slice(1) || 'test';

/** Every write and the final delete go through this, so nothing can touch the game's database. */
function assertThrowaway(): void {
  assert.equal(mongoose.connection.name, throwaway);
  assert.notEqual(mongoose.connection.name, gameDatabase());
}

const store = createMongoAccountStore();
const password = { hash: 'made-up-hash', salt: 'made-up-salt', N: 1, r: 1, p: 1 } as unknown as NonNullable<SavedAccount['password']>;
const account = (name: string, changes: Partial<SavedAccount> = {}): SavedAccount => ({
  _id: `id-of-${name}`,
  username: name,
  usernameKey: name.toLowerCase(),
  password,
  recoveryHash: `code-of-${name}`,
  pictureId: null,
  createdAt: new Date(),
  ...changes,
});
const collection = (name: string) => {
  assertThrowaway();
  return mongoose.connection.collection<{ _id: string } & Record<string, unknown>>(name);
};

before(async () => {
  await mongoose.connect(readMongoUri(), { dbName: throwaway, serverSelectionTimeoutMS: 15_000 });
  assertThrowaway();
  // The same indexes as the game's database, and twice, as after every restart.
  for (let start = 0; start < 2; start += 1) {
    await createAccountIndexes();
    await createXpIndexes();
    await createDailyIndexes();
  }
  await createGameIndexes();
});

after(async () => {
  try {
    if (mongoose.connection.readyState === mongoose.ConnectionStates.connected) {
      assertThrowaway();
      await mongoose.connection.dropDatabase();
      const { databases } = await mongoose.connection.db!.admin().listDatabases({ nameOnly: true });
      assert.ok(!databases.some(({ name }) => name === throwaway), 'the throwaway database is gone');
      console.log(`Deleted the throwaway database ${throwaway}.`);
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('two people who want one name at the same moment: only one gets it', async () => {
  assertThrowaway();
  const results = await Promise.all([1, 2, 3].map((n) => store.create(account('Rin', { _id: `rin-${n}` }))));
  assert.deepEqual(results.sort(), ['NAME_TAKEN', 'NAME_TAKEN', 'created']);
  // Accounts without Google never get in each other's way.
  assert.equal(await store.create(account('Kai')), 'created');
  const both = await Promise.all(['Sanji', 'Zoro'].map((name) => store.create(account(name, { googleId: 'google-1' }))));
  assert.deepEqual(both.sort(), ['GOOGLE_TAKEN', 'created']);
  assert.equal(await store.connectGoogle('id-of-Kai', password.hash, 'google-1'), 'GOOGLE_TAKEN');
  assert.equal(await store.connectGoogle('id-of-Kai', 'an old password', 'google-2'), 'WRONG_PASSWORD');
  assert.equal(await store.findByGoogle('google-2'), null);
  assert.equal(await store.connectGoogle('id-of-Kai', password.hash, 'google-2'), 'connected');
  assert.equal((await store.findByGoogle('google-2'))?.username, 'Kai');
});

test('a recovery code works once, also when it is used twice at the same moment', async () => {
  assertThrowaway();
  assert.equal(await store.create(account('Mei', { googleId: 'google-4' })), 'created');
  const uses = await Promise.all(['a', 'b'].map((n) => store.recover('id-of-Mei', 'code-of-Mei', password, `next-${n}`)));
  assert.deepEqual(uses.sort(), [false, true]);
  assert.equal('googleId' in (await store.find('id-of-Mei'))!, false, 'it also disconnects Google');
  assert.match((await store.findByKey('mei'))?.recoveryHash ?? '', /^next-[ab]$/);
  // A new one from the profile counts only for the password that was checked.
  assert.equal(await store.renewRecovery('id-of-Mei', 'an old password', 'not-saved'), false);
  assert.match((await store.findByKey('mei'))?.recoveryHash ?? '', /^next-[ab]$/);
  assert.equal(await store.renewRecovery('id-of-Mei', password.hash, 'from-the-profile'), true);
  assert.equal((await store.findByKey('mei'))?.recoveryHash, 'from-the-profile');
});

test('the first password is set once, and Google stays while it is the only way in', async () => {
  assertThrowaway();
  assert.equal(await store.create(account('Robin', { password: null, recoveryHash: null, googleId: 'google-3' })), 'created');
  assert.equal(await store.disconnectGoogle('id-of-Robin'), false);
  assert.equal(await store.addPassword('id-of-Robin', 'google-1', password, 'not-saved'), false, 'another Google account');
  const added = await Promise.all(['a', 'b'].map((n) => store.addPassword('id-of-Robin', 'google-3', password, `code-${n}`)));
  assert.deepEqual(added.sort(), [false, true]);
  assert.equal(await store.disconnectGoogle('id-of-Robin'), true);
  assert.equal('googleId' in (await store.find('id-of-Robin'))!, false);
  // The ID is free again.
  assert.equal(await store.connectGoogle('id-of-Mei', password.hash, 'google-3'), 'connected');
});

test('MongoDB deletes a sign-in by itself when it ends', async () => {
  const indexes = await collection('signIns').indexes();
  assert.equal(indexes.find(({ key }) => 'endsAt' in key)?.expireAfterSeconds, 0);
});

test('only the newest sign-ins of an account stay, also when many begin at once', async () => {
  assertThrowaway();
  const signIn = (owner: string, n: number) => ({ _id: `${owner}-${n}`, accountId: `id-of-${owner}`, startedAt: new Date(Date.now() - n * 1_000), endsAt: new Date(Date.now() + 60 * 60_000) });
  await store.addSignIn(signIn('Franky', 1));
  await Promise.all(Array.from({ length: 6 }, async (_, n) => {
    await store.addSignIn(signIn('Brook', n));
    await store.keepNewestSignIns('id-of-Brook', 3);
  }));
  const left = async (owner: string) => (await collection('signIns').find({ accountId: `id-of-${owner}` }).toArray()).map(({ _id }) => String(_id)).sort();
  assert.deepEqual(await left('Brook'), ['Brook-0', 'Brook-1', 'Brook-2']);
  assert.deepEqual(await left('Franky'), ['Franky-1']);
  for (const owner of ['Brook', 'Franky']) await store.removeSignIns(`id-of-${owner}`);
});

const xpStore = createMongoXpStore();
const day = '2027-01-05';
const award = (name: string, opponent: string): Award => ({
  ...{ accountId: `id-of-${name}`, playerId: 'p_made-up-one', mode: 'normal', isWin: true, day, opponentIds: [`id-of-${opponent}`], xp: 50, reason: null, feats: ['by-a-hair'] },
});
/** One match for one account, by the real rules. */
const give = (gameId: string, { accountId, ...rest }: Award, before: () => void = () => {}) => {
  assertThrowaway();
  const eventId = eventIdOf(gameId, accountId);
  const decide: Decide = (progress, today) => {
    before();
    const { progress: next, xp, reason, newTitles } = addAward(progress, { accountId, ...rest }, today);
    return { progress: next, event: { _id: eventId, accountId, day, opponentIds: rest.opponentIds, xp, reason, newTitles, expiresAt: new Date(Date.now() + 60 * 60_000) } };
  };
  return xpStore.give({ eventId, accountId, day }, decide);
};
const countEvents = (name: string) => collection('xpEvents').countDocuments({ accountId: `id-of-${name}` });

test('one match many times at once counts once, and everyone gets the same answer', async () => {
  assert.equal(await store.create(account('Nami')), 'created');
  const answers = await Promise.all(Array.from({ length: 6 }, () => give('match-a', award('Nami', 'Usopp'))));
  assert.ok(answers.every((given) => given?.event.xp === 50 && given.account.xp === 50));
  assert.deepEqual([(await store.find('id-of-Nami'))?.xp, await countEvents('Nami')], [50, 1]);
  assert.deepEqual((await store.find('id-of-Nami'))?.record, { normal: { matches: 1, wins: 1 } });
  assert.equal(await give('match-a', award('Nobody', 'Nami')), null, 'an account that is gone');
});

test('several matches at once never lose XP, and only 10 a day count against one account', async () => {
  assert.equal(await store.create(account('Usopp')), 'created');
  await Promise.all(Array.from({ length: 12 }, (_, index) => give(`match-${index}`, award('Usopp', 'Nami'))));
  const usopp = await store.find('id-of-Usopp');
  assert.deepEqual([usopp?.xp, usopp?.record, await countEvents('Usopp')], [500, { normal: { matches: 12, wins: 12 } }, 12]);
  assert.deepEqual(usopp?.titles, ['by-a-hair'], 'a title comes once');
});

test('a mistake halfway saves neither the XP nor the event', async () => {
  const before = await store.find('id-of-Nami');
  await assert.rejects(give('match-b', award('Nami', 'Usopp'), () => assert.fail('broken on purpose')), /broken on purpose/);
  assert.deepEqual([await store.find('id-of-Nami'), await countEvents('Nami')], [before, 1]);
});

test('only an earned title can be shown', async () => {
  assertThrowaway();
  assert.equal(await store.setTitle('id-of-Nami', 'no-mercy'), false);
  assert.equal(await store.setTitle('id-of-Kai', 'by-a-hair'), false, 'an account without any titles');
  assert.equal(await store.setTitle('id-of-Nami', 'by-a-hair'), true);
  assert.equal((await store.find('id-of-Nami'))?.title, 'by-a-hair');
  assert.equal(await store.setTitle('id-of-Nami', null), true);
});

test('matches that owe XP are found until they are settled, and MongoDB deletes old events by itself', async () => {
  await collection('games').insertMany([
    { _id: 'due-1', roomCode: 'CCCCCC', status: 'finished', players: [], xpDue: true },
    { _id: 'due-2', roomCode: 'DDDDDD', status: 'finished', players: [], xpDue: false },
  ]);
  assert.deepEqual((await xpStore.findDue()).map(({ _id }) => _id), ['due-1']);
  await xpStore.settle('due-1');
  assert.deepEqual(await xpStore.findDue(), []);
  await collection('games').deleteMany({ _id: { $in: ['due-1', 'due-2'] } });
  const indexes = await collection('xpEvents').indexes();
  assert.equal(indexes.find(({ key }) => 'expiresAt' in key)?.expireAfterSeconds, 0);
  assert.deepEqual((await xpStore.findAccounts(['id-of-Nami', 'nobody'])).map(({ username }) => username), ['Nami']);
  assert.deepEqual((await xpStore.findEvents(['match-a:id-of-Nami', 'nothing'])).map(({ xp }) => xp), [50]);
});

const dailyStore = createMongoDailyStore();
const noon = Date.parse('2027-01-05T06:30:00Z');
/** Five questions about made-up characters. `first` is right in all of them. */
const makeQuestions = (first = 'a') =>
  Array.from({ length: 5 }, (_, index) => ({
    ...{ attributeKey: `attribute-${index}`, text: 'Who?', answerId: `${first}-${index}`, kind: 'easy' as const },
    characters: ['a', 'b'].map((name) => ({ characterId: `${name}-${index}`, name, anime: 'Test', imageUrl: 'https://example.com/a.png' })) as Parameters<typeof makeDaily>[2][number]['characters'],
  }));

test('two tabs that start the daily at once get the same questions, and one answer gives its XP once', async () => {
  assertThrowaway();
  assert.equal(await store.create(account('Franky')), 'created');
  const accountId = 'id-of-Franky';
  const saved = await Promise.all(['a', 'b', 'a', 'b'].map((first) => dailyStore.create(makeDaily(day, accountId, makeQuestions(first), noon))));
  assert.equal(new Set(saved.map((daily) => JSON.stringify(daily))).size, 1, 'the first one that was saved');
  const id = dailyIdOf(day, accountId);
  assert.deepEqual(await dailyStore.find(id), saved[0]);
  const right = saved[0]!.questions[0]!.answerId;

  const open = () => dailyStore.change(id, accountId, (daily) => ({ daily: openQuestion(daily, 1, noon), progress: null }));
  await Promise.all([open(), open(), open()]);
  const answer = () =>
    dailyStore.change(id, accountId, (daily, progress) => {
      const answered = answerQuestion(daily, progress, 1, right, noon + 1_000);
      return answered.daily === daily ? null : answered;
    });
  // A match gives XP to the same account at the same moment. Neither may lose the other's.
  const [answers] = await Promise.all([Promise.all([answer(), answer(), answer(), answer()]), give('match-daily', award('Franky', 'Nami'))]);
  assert.ok(answers.every((given) => given?.daily.xp === 10));
  assert.equal((await store.find(accountId))?.xp, 60);
  const failed = dailyStore.change(id, accountId, () => assert.fail('broken on purpose'));
  await assert.rejects(failed, /broken on purpose/);
  assert.equal(await dailyStore.change(id, 'id-of-Nami', () => assert.fail('someone else’s')), null);
  const indexes = await collection('dailies').indexes();
  assert.equal(indexes.find(({ key }) => 'expiresAt' in key)?.expireAfterSeconds, 0);
});

test('the counts for the daily questions add up, also when many answers come at once', async () => {
  assertThrowaway();
  const change = { characterId: 'a-0', attributeKey: 'speed' };
  await Promise.all(Array.from({ length: 8 }, () => dailyStore.addStats([{ ...change, add: { answers: 1, higher: 1 } }, { ...change, characterId: 'b-0', add: { answers: 1 } }])));
  await dailyStore.addStats([{ ...change, add: { shouldBeHigher: 1 } }]);
  await dailyStore.addStats([{ ...change, add: { shouldBeHigher: -1 } }]);
  const saved = await collection('questionStats').find().sort({ _id: 1 }).toArray();
  assert.deepEqual(saved, [
    { _id: 'a-0:speed', ...change, answers: 8, higher: 8, shouldBeHigher: 0 },
    { _id: 'b-0:speed', ...change, characterId: 'b-0', answers: 8 },
  ]);
});

/** Made up, so that nobody waits for real players. The service itself is the real one. */
const catalogue = buildCatalogue(
  Array.from({ length: 3 }, (_, index) => ({
    ...{ slug: `test-${index}`, name: `Test ${index}`, title: '', anime: 'Naruto', imageUrl: 'https://example.com/a.png', ratingVersion: 1 },
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, 50])),
  })),
);

test('an account from sign-up to deletion, with nothing readable in the database and nothing left at the end', async () => {
  assertThrowaway();
  const service = createAccountService({
    ...{ store, catalogue, isDatabaseConnected: () => true, checkGoogle: null },
    rooms: { isAccountSeated: () => false, forgetAccount: () => {}, updateBadge: () => {} },
  });
  const from = '198.51.100.7';
  const made = await service.signUp(from, { username: 'Brook', password: 'seven purple kites' });
  assert.ok(made.ok && made.token && made.recoveryCode);
  assert.deepEqual(await service.signUp(from, { username: 'BROOK', password: 'seven purple kites' }), { ok: false, code: 'NAME_TAKEN' });
  const again = await service.signIn(from, { username: 'brook', password: 'seven purple kites' });
  assert.ok(again.ok && again.token);
  const seen = await service.read(from, again.token);
  assert.equal(seen.ok && seen.account?.username, 'Brook');

  const saved = JSON.stringify([await collection('accounts').find().toArray(), await collection('signIns').find().toArray()]);
  for (const secret of ['seven purple kites', made.token, again.token, made.recoveryCode]) assert.ok(!saved.includes(secret), 'only hashes are saved');

  const changed = await service.recover(from, { username: 'Brook', code: made.recoveryCode, password: 'nine quiet lanterns' });
  assert.ok(changed.ok && changed.token);
  const old = await service.read(from, again.token);
  assert.equal(old.ok && old.account, null, 'the new password signed out the other device');

  // Two saved matches: in one of them, the other player has an account too.
  const { _id: id } = (await store.findByKey('brook'))!;
  const player = (username: string, accountId: string | null) => ({ username, accountId, seat: 0 });
  await collection('games').insertMany([
    { _id: 'match-1', roomCode: 'AAAAAA', status: 'finished', players: [player('Brook', id), player('Guest', null)] },
    { _id: 'match-2', roomCode: 'BBBBBB', status: 'finished', players: [player('Kai', 'id-of-Kai'), player('Brook', id)] },
  ]);
  const own = { ...award('Brook', 'Kai'), accountId: id };
  assert.equal((await give('match-2', own))?.account.xp, 50);
  await give('match-2', { ...award('Kai', 'Brook'), opponentIds: [id, 'id-of-Nami'] });
  await dailyStore.create(makeDaily(day, id, makeQuestions(), noon));
  const gone = await service.deleteAccount(from, changed.token, { password: 'nine quiet lanterns' });
  assert.deepEqual(gone, { ok: true, account: null, token: null });
  const names = (await collection('games').find().sort({ _id: 1 }).toArray()).map(({ players }) => (players as ReturnType<typeof player>[]).map(({ username, accountId }) => [username, accountId]));
  assert.deepEqual(names, [
    [[deletedName, null], ['Guest', null]],
    [['Kai', 'id-of-Kai'], [deletedName, null]],
  ]);
  const kept = await xpStore.findEvents([eventIdOf('match-2', 'id-of-Kai')]);
  assert.deepEqual(kept.map(({ opponentIds }) => opponentIds), [['id-of-Nami']], 'Kai’s event no longer names the player');
  const left = JSON.stringify(await Promise.all(['accounts', 'signIns', 'xpEvents', 'dailies', 'questionStats', 'games'].map((name) => collection(name).find().toArray())));
  for (const text of ['Brook', 'brook', id]) assert.ok(!left.includes(text), 'something of the player is left');
});
