// Checks everyone's XP after many random matches, for soak.test.ts. Whatever happened on the
// way, each finished match must have counted exactly once for each account in it.

import assert from 'node:assert/strict';
import { xpSettings } from '../../src/config/game.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { findAwards, progressOf } from '../../src/xp/awards.ts';
import type { AccountData } from '../restart/fileAccounts.ts';

export function checkXp(matches: SavedMatch[], { accounts, xpEvents }: AccountData): void {
  const waiting = matches.filter(({ xpDue }) => xpDue);
  assert.deepEqual(waiting.map(({ _id }) => _id), [], 'these matches still owe someone XP');

  const events = new Map(xpEvents.map((event) => [event._id, event]));
  assert.equal(events.size, xpEvents.length, 'a match counted twice');
  let expected = 0;
  for (const match of matches) {
    for (const award of findAwards(match)) {
      expected += 1;
      const event = events.get(`${match._id}:${award.accountId}`);
      assert.ok(event, `match ${match._id} never counted for ${award.accountId}`);
      const isLimited = event.reason === 'too-many';
      assert.deepEqual([event.xp, event.reason], isLimited ? [0, 'too-many'] : [award.xp, award.reason]);
      assert.deepEqual([event.day, event.opponentIds], [award.day, award.opponentIds]);
      assert.ok(event.newTitles.every((title) => award.feats.includes(title)), 'a title without its feat');
      if (isLimited) assert.ok(award.opponentIds.length > 0 && award.xp > 0);
    }
  }
  assert.equal(xpEvents.length, expected, 'XP for a match that gives none');

  for (const account of accounts) {
    const { xp, record, titles } = progressOf(account);
    const own = xpEvents.filter(({ accountId }) => accountId === account._id);
    assert.equal(xp, own.reduce((sum, event) => sum + event.xp, 0));
    assert.equal(Object.values(record).reduce((sum, { matches: played }) => sum + played, 0), own.length);
    assert.deepEqual([...titles].sort(), own.flatMap(({ newTitles }) => newTitles).sort(), 'each title came once');
    // A pair that met alone has at most 10 matches a day with XP.
    for (const { day, opponentIds } of own) {
      if (opponentIds.length !== 1) continue;
      const alike = own.filter((event) => event.xp > 0 && event.day === day && event.opponentIds.length === 1 && event.opponentIds[0] === opponentIds[0]);
      assert.ok(alike.length <= xpSettings.matchesPerOpponent, 'more than 10 matches a day counted against one account');
    }
  }
}
