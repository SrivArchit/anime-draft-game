// Who gets XP and titles from a finished match, and the daily limit.

import type { TitleKey } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addAward, findAwards, progressOf, type Award, type XpEvent } from '../../src/xp/awards.ts';
import type { SavedMatch } from '../../src/persistence/savedMatch.ts';
import { makeFinished } from './finishedMatch.ts';

/** Each account's XP, or the reason why there is none. */
const xpOf = (match: SavedMatch) => Object.fromEntries(findAwards(match).map(({ accountId, xp, reason }) => [accountId, reason ?? xp]));
const winsOf = (match: SavedMatch) => Object.fromEntries(findAwards(match).map(({ accountId, isWin }) => [accountId, isWin]));
const featsOf = (match: SavedMatch, name: string): TitleKey[] => findAwards(match).find(({ accountId }) => accountId === name)?.feats ?? [];

const rin = { name: 'rin', score: 70 };
const kai = { name: 'kai', score: 60 };
const mei = { name: 'mei', score: 50 };

// --- XP ------------------------------------------------------------------------

test('20 for playing to the end, and 50 for the winner', () => {
  assert.deepEqual(xpOf(makeFinished([rin, kai, mei], { winners: ['rin'] })), { rin: 50, kai: 20, mei: 20 });
  assert.deepEqual(xpOf(makeFinished([rin, { ...kai, score: 70 }, mei], { winners: ['rin', 'kai'] })), { rin: 50, kai: 50, mei: 20 }, 'a shared first place');
});

test('it needs a signed-in opponent, and guests get nothing at all', () => {
  const guest = { ...kai, isGuest: true };
  const match = makeFinished([rin, guest], { winners: ['rin'] });
  assert.deepEqual(xpOf(match), { rin: 'no-opponent' });
  assert.deepEqual(winsOf(match), { rin: true }, 'the win still counts for the player’s own list');
  assert.deepEqual(xpOf(makeFinished([rin, guest, mei], { winners: ['kai'] })), { rin: 20, mei: 20 });
  assert.deepEqual(findAwards(makeFinished([{ ...rin, isGuest: true }, guest], { winners: ['rin'] })), []);
});

test('a teammate is no opponent', () => {
  const teams = (guests: string[]) =>
    makeFinished(
      [{ ...rin, team: 1 as const }, { ...kai, team: 1 as const }, { ...mei, team: 2 as const }, { name: 'zoe', team: 2 as const, score: 50 }].map((player) => ({ ...player, isGuest: guests.includes(player.name) })),
      { mode: 'team-duel', winners: ['rin', 'kai'] },
    );
  assert.deepEqual(xpOf(teams(['mei', 'zoe'])), { rin: 'no-opponent', kai: 'no-opponent' });
  assert.deepEqual(xpOf(teams(['zoe'])), { rin: 50, kai: 50, mei: 20 });
  assert.deepEqual(findAwards(teams([])).map(({ opponentIds }) => opponentIds), [['mei', 'zoe'], ['mei', 'zoe'], ['rin', 'kai'], ['rin', 'kai']]);
});

test('when someone leaves, the others need half of their own slots, and the one who left gets none', () => {
  const walkover = (picks: number) => makeFinished([{ name: 'rin', picks }, { name: 'kai', picks: 3, hasLeft: true }], { endReason: 'walkover', winners: ['rin'] });
  assert.deepEqual(xpOf(walkover(5)), { rin: 50, kai: 0 });
  assert.deepEqual(xpOf(walkover(4)), { rin: 'too-short', kai: 0 });
  assert.deepEqual(winsOf(walkover(1)), { rin: true, kai: false }, 'both have it in their own lists');
  // The one who left was signed in, so the others had an opponent.
  assert.deepEqual(xpOf(makeFinished([rin, { ...kai, isGuest: true }, { ...mei, hasLeft: true, picks: 2 }], { winners: ['rin'] })), { rin: 50, mei: 0 });
});

test('in a team, the slots are the team’s, and the cards each player’s own', () => {
  const players = (own: number, mate: number, auto: number) => [
    { name: 'rin', team: 1 as const, picks: own, auto },
    { name: 'kai', team: 1 as const, picks: mate },
    { name: 'mei', team: 2 as const, picks: 1, hasLeft: true },
    { name: 'zoe', team: 2 as const, picks: 1, hasLeft: true },
  ];
  const duel = (own: number, mate: number, auto = 0) => xpOf(makeFinished(players(own, mate, auto), { mode: 'team-duel', endReason: 'walkover', winners: ['rin', 'kai'] }));
  assert.deepEqual(duel(3, 2), { rin: 50, kai: 50, mei: 0, zoe: 0 });
  assert.deepEqual(duel(2, 2), { rin: 'too-short', kai: 'too-short', mei: 0, zoe: 0 });
  assert.deepEqual(duel(3, 2, 2), { rin: 'idle', kai: 50, mei: 0, zoe: 0 });
});

test('no XP when the server placed more than half of a player’s cards', () => {
  const winner = (auto: number) => makeFinished([{ ...rin, auto }, kai], { winners: ['rin'] });
  assert.deepEqual(xpOf(winner(5)), { rin: 50, kai: 20 });
  assert.deepEqual(xpOf(winner(6)), { rin: 'idle', kai: 20 });
  assert.deepEqual(featsOf(makeFinished([{ ...rin, auto: 6, score: 60.5 }, kai], { winners: ['rin'] }), 'rin'), [], 'and no title');
});

test('a match that everyone left gives nobody anything', () => {
  const match = makeFinished([rin, kai], { winners: ['rin'] });
  assert.deepEqual(findAwards({ ...match, status: 'abandoned', endReason: 'abandoned', winnerIds: [] }), []);
});

// --- Titles ----------------------------------------------------------------------

test('Unlucky Genius: a win with very unlucky cards', () => {
  const match = (luck: 'very-unlucky' | 'unlucky', winner = 'rin') => makeFinished([{ ...rin, placing: 60, luck }, { ...kai, placing: 60, luck: 'average' }], { winners: [winner] });
  assert.deepEqual(featsOf(match('very-unlucky'), 'rin'), ['unlucky-genius']);
  assert.deepEqual(featsOf(match('unlucky'), 'rin'), []);
  assert.deepEqual(featsOf(match('very-unlucky', 'kai'), 'rin'), [], 'not without the win');
});

test('Perfect Fit: 95%, or 100% in a Mega draft, also without a win', () => {
  const match = (placing: number, mode: 'normal' | 'mega-draft') => makeFinished([{ ...rin, placing: 50 }, { ...kai, placing }], { mode, winners: ['rin'] });
  assert.deepEqual(featsOf(match(95, 'normal'), 'kai'), ['perfect-fit']);
  assert.deepEqual(featsOf(match(94, 'normal'), 'kai'), []);
  assert.deepEqual(featsOf(match(100, 'mega-draft'), 'kai'), ['perfect-fit']);
  assert.deepEqual(featsOf(match(99, 'mega-draft'), 'kai'), []);
});

test('Broke Billionaire: a win after the coins ran out with at least 3 rounds left', () => {
  const match = (brokeIn: number, winner = 'rin') => makeFinished([{ ...rin, brokeIn }, kai], { mode: 'bid-war', winners: [winner] });
  assert.deepEqual(featsOf(match(7), 'rin'), ['broke-billionaire']);
  assert.deepEqual(featsOf(match(8), 'rin'), [], 'only 2 rounds were left');
  assert.deepEqual(featsOf(match(1, 'kai'), 'rin'), []);
  assert.deepEqual(featsOf(match(1), 'kai'), [], 'it was the other side');
});

test('No Mercy: a Clash won with at least 2 Neg diff rounds of one’s own', () => {
  const match = (rounds: ['neg' | 'low', string[]][], winner = 'rin') => makeFinished([rin, kai], { howToWin: 'clash', winners: [winner], rounds });
  assert.deepEqual(featsOf(match([['neg', ['rin']], ['neg', ['rin']]]), 'rin'), ['no-mercy']);
  assert.deepEqual(featsOf(match([['neg', ['rin']], ['neg', ['kai']], ['low', ['rin']]]), 'rin'), []);
  assert.deepEqual(featsOf(match([['neg', ['rin']], ['neg', ['rin']]], 'kai'), 'rin'), []);
});

test('Trash Collector counts wins with the lowest score', () => {
  const match = makeFinished([{ ...rin, score: 30 }, kai], { howToWin: 'lowest-score', winners: ['rin'] });
  assert.deepEqual([featsOf(match, 'rin'), featsOf(match, 'kai')], [['trash-collector'], []]);
});

test('By a Hair and So Close: less than 1 point between them', () => {
  const match = (score: number, howToWin: 'highest-score' | 'clash' = 'highest-score') => makeFinished([{ ...rin, score }, kai, mei], { howToWin, winners: ['rin'] });
  assert.deepEqual([featsOf(match(60.99), 'rin'), featsOf(match(60.99), 'kai')], [['by-a-hair'], ['so-close']]);
  assert.deepEqual([featsOf(match(61), 'rin'), featsOf(match(61), 'kai')], [[], []], 'a whole point is too much');
  assert.deepEqual([featsOf(match(60.99), 'mei')], [[]], 'third place was far away');
  assert.deepEqual([featsOf(match(60.99, 'clash'), 'rin'), featsOf(match(60.99, 'clash'), 'kai')], [[], []], 'a Clash is decided by its rounds');
  // The lowest score wins the same way, only the other way round.
  const lowest = makeFinished([{ ...rin, score: 59.5 }, kai], { howToWin: 'lowest-score', winners: ['rin'] });
  assert.deepEqual([featsOf(lowest, 'rin'), featsOf(lowest, 'kai')], [['trash-collector', 'by-a-hair'], ['so-close']]);
});

test('a draw is not By a Hair, but whoever came just behind it was So Close', () => {
  const draw = makeFinished([rin, { ...kai, score: 70 }, { ...mei, score: 69.5 }], { winners: ['rin', 'kai'] });
  assert.deepEqual(['rin', 'kai', 'mei'].map((name) => featsOf(draw, name)), [[], [], ['so-close']]);
});

test('teammates share a title, and are never close to each other', () => {
  const match = makeFinished(
    [{ ...rin, team: 1 }, { ...kai, team: 1, score: 70 }, { ...mei, team: 2, score: 69.2 }, { name: 'zoe', team: 2, score: 69.2 }],
    { mode: 'team-duel', winners: ['rin', 'kai'] },
  );
  assert.deepEqual(['rin', 'kai', 'mei', 'zoe'].map((name) => featsOf(match, name)), [['by-a-hair'], ['by-a-hair'], ['so-close'], ['so-close']]);
});

// --- Adding it to an account --------------------------------------------------------

const award = (changes: Partial<Award> = {}): Award => ({ accountId: 'rin', playerId: 'rin', mode: 'normal', isWin: true, day: '2027-01-05', opponentIds: ['kai'], xp: 50, reason: null, feats: [], ...changes });
const event = (changes: Partial<XpEvent> = {}): XpEvent => ({ _id: 'x', accountId: 'rin', day: '2027-01-05', opponentIds: ['kai'], xp: 20, reason: null, newTitles: [], expiresAt: new Date(0), ...changes });
const times = (count: number, changes: Partial<XpEvent> = {}) => Array.from({ length: count }, () => event(changes));
const none = progressOf({});

test('only the first 10 matches a day against the same account give XP', () => {
  const ninth = addAward(none, award(), times(9));
  assert.deepEqual([ninth.xp, ninth.reason, ninth.progress.xp], [50, null, 50]);
  const eleventh = addAward(none, award(), times(10));
  assert.deepEqual([eleventh.xp, eleventh.reason, eleventh.progress.xp], [0, 'too-many', 0]);
  assert.deepEqual(eleventh.progress.record, { normal: { matches: 1, wins: 1 } }, 'it still counts as a win');
  // Matches that gave nothing don't use up one of the 10.
  assert.equal(addAward(none, award(), [...times(9), ...times(5, { xp: 0, reason: 'idle' })]).xp, 50);
  assert.equal(addAward(none, award(), times(10, { opponentIds: ['mei'] })).xp, 50, 'someone else’s matches');
});

test('with several opponents, one who is under 10 is enough', () => {
  const both = award({ opponentIds: ['kai', 'mei'] });
  assert.equal(addAward(none, both, [...times(10), ...times(9, { opponentIds: ['mei'] })]).xp, 50);
  assert.equal(addAward(none, both, times(10, { opponentIds: ['kai', 'mei'] })).reason, 'too-many');
});

test('a reason from the match itself stays the reason', () => {
  const result = addAward(none, award({ xp: 0, reason: 'idle' }), times(10));
  assert.deepEqual([result.xp, result.reason], [0, 'idle']);
});

test('a title comes once, after as many matches as it needs, also when the XP has run out', () => {
  const first = addAward(none, award({ feats: ['by-a-hair', 'so-close'] }), times(10));
  assert.deepEqual([first.xp, first.newTitles], [0, ['by-a-hair']]);
  const second = addAward(first.progress, award({ feats: ['by-a-hair', 'so-close'] }), []);
  assert.deepEqual(second.newTitles, []);
  const third = addAward(second.progress, award({ feats: ['so-close'] }), []);
  assert.deepEqual([third.newTitles, third.progress.titles], [['so-close'], ['by-a-hair', 'so-close']]);
  assert.deepEqual(addAward(third.progress, award({ feats: ['so-close'] }), []).newTitles, []);
  assert.deepEqual(none, progressOf({}), 'what went in is never changed');
});

test('matches and wins are counted for each mode', () => {
  const won = addAward(none, award({ mode: 'bid-war' }), []);
  const lost = addAward(won.progress, award({ mode: 'bid-war', isWin: false }), []);
  const other = addAward(lost.progress, award({ mode: 'normal', isWin: false }), []);
  assert.deepEqual(other.progress.record, { 'bid-war': { matches: 2, wins: 1 }, normal: { matches: 1, wins: 0 } });
});
