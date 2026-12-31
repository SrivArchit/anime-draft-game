// The words about XP, ranks and titles, with the names that the server sends.

import type { PublicConfig, RoomState, XpUpdate } from '@anime-draft/shared';
import { noXpReasonSchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ranks, titles } from '../../server/src/config/game.ts';
import { describeBadge, describeNewTitles, describeXp, hasBadges, isLevelUp } from '../src/components/xp.ts';

const config = { accounts: { googleClientId: null, ranks, titles } } as unknown as PublicConfig;
const update = (changes: Partial<XpUpdate> = {}): XpUpdate => ({
  ...{ roomCode: 'K7MPQ2', matchNumber: 1, status: 'added', gained: 50, reason: null, newTitles: [] },
  level: { level: 7, rank: 'challenger', xp: 1_230, from: 1_050, to: 1_400 },
  ...changes,
});

test('a badge is the rank and the title, and a guest has none', () => {
  assert.equal(describeBadge(config, { rank: 'challenger', title: 'by-a-hair' }), 'Challenger, By a Hair');
  assert.equal(describeBadge(config, { rank: 'rookie', title: null }), 'Rookie');
  assert.equal(describeBadge(config, { rank: null, title: null }), '');
  assert.equal(describeBadge(config, {}), '', 'with accounts off, room_state has neither field');
  assert.equal(describeBadge(null, { rank: 'rookie', title: null }), '', 'the names have not loaded yet');
});

test('a room has badges as soon as one player is signed in', () => {
  const room = (...ranked: object[]) => ({ players: ranked }) as unknown as RoomState;
  assert.equal(hasBadges(room({}, {})), false);
  assert.equal(hasBadges(room({ rank: null }, { rank: null })), false);
  assert.equal(hasBadges(room({ rank: null }, { rank: 'rookie' })), true);
});

test('a match says what it gave, or why it gave nothing', () => {
  assert.equal(describeXp(null), 'Adding your XP…');
  assert.equal(describeXp(update()), '+50 XP');
  const later: Partial<XpUpdate> = { status: 'later', gained: 0, level: null };
  assert.equal(describeXp(update(later)), 'Your XP can’t be saved yet. It comes later.');
  for (const reason of noXpReasonSchema.options) {
    const text = describeXp(update({ gained: 0, reason }));
    assert.match(text, /^No (more )?XP\b.*\.$/);
    // Nothing will come, so it must not say that it does.
    assert.equal(describeXp(update({ ...later, reason })), text);
  }
});

test('a new level is noticed, also when it starts at exactly this XP', () => {
  const at = (xp: number, gained: number) => isLevelUp(update({ gained, level: { level: 7, rank: 'challenger', xp, from: 1_050, to: 1_400 } }));
  assert.equal(at(1_230, 50), false);
  assert.equal(at(1_099, 50), true);
  assert.equal(at(1_100, 50), false, 'the level was already reached before');
  assert.equal(at(1_050, 20), true);
  assert.equal(at(1_050, 0), false, 'a match without XP');
  assert.equal(isLevelUp(update({ status: 'later', gained: 0, level: null })), false);
});

test('new titles are named, and one that this page does not know is left out', () => {
  assert.equal(describeNewTitles(config, update()), '');
  assert.equal(describeNewTitles(config, update({ newTitles: ['by-a-hair'] })), 'New title: By a Hair. Choose it on your profile.');
  assert.equal(
    describeNewTitles(config, update({ newTitles: ['unlucky-genius', 'perfect-fit', 'by-a-hair'] })),
    'New titles: Unlucky Genius, Perfect Fit and By a Hair. Choose one on your profile.',
  );
  assert.equal(describeNewTitles(null, update({ newTitles: ['by-a-hair'] })), '');
});
