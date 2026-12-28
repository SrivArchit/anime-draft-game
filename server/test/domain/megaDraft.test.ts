import { shapeOf } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import { test } from 'node:test';
import type { Attribute } from '../../src/config/game.ts';
import { disconnectPlayer, expireGrace, leaveMatch, resumeAfterRestart } from '../../src/domain/connection.ts';
import { layOut } from '../../src/domain/deck.ts';
import { freeCards, unfilledAttributes, type DraftCharacter, type Match, type RandomInt } from '../../src/domain/match.ts';
import { modeOf, modes } from '../../src/domain/modes/index.ts';
import { completeTurn, openFirstTurn, startMatch, suggestAttribute, suggestCard, type MatchSetup } from '../../src/domain/turns.ts';
import { attributes, currentTurn, first, graceMs, makeCharacter, sequence, startTime, turnMs } from './helpers.ts';

const megaDraft = modeOf('mega-draft');
const lookMs = 15_000;
const secure: RandomInt = (max) => cryptoRandomInt(max);

const duo: MatchSetup['players'] = [
  { playerId: 'a', seat: 0 },
  { playerId: 'b', seat: 1 },
];
// As in a Team duel's lobby: seats 1 and 2 are Team 1, and seats 3 and 4 Team 2.
const quartet: MatchSetup['players'] = [
  { playerId: 'a', seat: 0, team: 1 },
  { playerId: 'b', seat: 1, team: 1 },
  { playerId: 'c', seat: 2, team: 2 },
  { playerId: 'd', seat: 3, team: 2 },
];

/** count characters from three anime, named so that their order is easy to check. */
const makePool = (count: number): DraftCharacter[] =>
  Array.from({ length: count }, (_, index) => ({
    ...makeCharacter(`c${index}`, 10 + index, 20 + index, 30 + index),
    anime: ['Naruto', 'Bleach', 'Akame ga Kill'][index % 3] ?? '',
    name: `Name ${String(index).padStart(2, '0')}`,
  }));

type Options = { players?: MatchSetup['players']; pool?: DraftCharacter[]; list?: Attribute[]; randomInt?: RandomInt };

function makeDraft({ players = duo, pool = makePool(40), list = attributes, randomInt = first }: Options = {}): Match {
  return startMatch({ mode: 'mega-draft', players, attributes: list, pool, turnSeconds: 20 }, startTime, randomInt);
}

/** Ends the look at the cards, so that the first turn starts. */
function endLook(match: Match): void {
  assert.deepEqual(openFirstTurn(match, startTime + lookMs, first), { ok: true, changed: true });
}

/** The player whose turn it is takes this card into this attribute. */
const take = (match: Match, characterId: string, attributeKey: string, now = startTime + lookMs) => {
  const { turnId, playerId } = currentTurn(match);
  return completeTurn(match, { source: 'manual', turnId, playerId, attributeKey, characterId }, now, first);
};

/** The player whose turn it is takes the first free card into their first free attribute. Returns who played. */
function playTurn(match: Match): string {
  const { playerId } = currentTurn(match);
  const [card] = freeCards(match);
  const [attribute] = unfilledAttributes(match, playerId);
  assert.ok(card && attribute);
  assert.deepEqual(take(match, card, attribute.key), { ok: true, changed: true });
  return playerId;
}

/** Plays until the match is over. Returns who played each turn. */
function playToTheEnd(match: Match): string[] {
  const players: string[] = [];
  while (match.turn) players.push(playTurn(match));
  return players;
}

/** Runs `make` once with every list of random numbers it could get, as deck.test.ts does, and counts each result. */
function everyResult(make: (randomInt: RandomInt) => string[]): Map<string, number> {
  const results = new Map<string, number>();
  let choices: number[] = [];
  for (;;) {
    const ranges: number[] = [];
    const result = make((max) => {
      const choice = choices[ranges.length] ?? 0;
      choices[ranges.length] = choice;
      ranges.push(max);
      return choice;
    });
    const key = result.join(' ');
    results.set(key, (results.get(key) ?? 0) + 1);
    // The next list of choices, counting up like an odometer from the last range.
    let place = ranges.length - 1;
    while (place >= 0 && (choices[place] ?? 0) + 1 >= (ranges[place] ?? 1)) place -= 1;
    if (place < 0) return results;
    choices = [...choices.slice(0, place), (choices[place] ?? 0) + 1];
  }
}

// --- The 30 cards ---------------------------------------------------------------

test('30 different cards from the pool lie open, in order of anime and then name', () => {
  const pool = makePool(40);
  const match = makeDraft({ pool, randomInt: secure });
  assert.equal(match.openCards.length, 30);
  assert.equal(new Set(match.openCards).size, 30, 'no card twice');
  const cards = match.openCards.map((id) => pool.find(({ slug }) => slug === id));
  assert.ok(cards.every((card) => card !== undefined), 'every card is from the pool');
  const sorted = [...cards].sort((x, y) => (x?.anime ?? '').localeCompare(y?.anime ?? '', 'en') || (x?.name ?? '').localeCompare(y?.name ?? '', 'en'));
  assert.deepEqual(cards, sorted);
  assert.equal(cards[0]?.anime, 'Akame ga Kill');
  assert.deepEqual(match.deck, [], 'nothing is dealt from a deck');
});

test('every set of open cards is equally likely', () => {
  // All 120 ways a shuffle of 5 can go: each of the 10 sets of 3 must come out 12 times.
  const pool = makePool(5);
  const results = everyResult((randomInt) => layOut(pool, 3, randomInt));
  assert.equal(results.size, 10);
  assert.deepEqual([...new Set(results.values())], [12]);
});

test('with exactly 30 characters, all of them lie open, and 29 are too few', () => {
  const pool = makePool(30);
  const match = makeDraft({ pool, randomInt: secure });
  assert.deepEqual([...match.openCards].sort(), pool.map(({ slug }) => slug).sort());
  assert.throws(() => makeDraft({ pool: makePool(29) }), /30 characters/);
  assert.equal(megaDraft.minPool, 30);
});

// --- Who starts -------------------------------------------------------------------

test('1 against 1: either player may start, equally often', () => {
  const results = everyResult((randomInt) => megaDraft.orderOfPlay(makeDraft({ randomInt: first }).players, randomInt));
  assert.deepEqual(Object.fromEntries(results), { 'a b': 1, 'b a': 1 });
});

test('2 against 2: a random team starts, and a random teammate goes first in each team', () => {
  const players = makeDraft({ players: quartet }).players;
  const results = everyResult((randomInt) => megaDraft.orderOfPlay(players, randomInt));
  // Every one of the 8 orders comes out once: either team first, and either teammate first in each.
  assert.deepEqual([...results.keys()].sort(), ['a c b d', 'a d b c', 'b c a d', 'b d a c', 'c a d b', 'c b d a', 'd a c b', 'd b c a']);
  assert.deepEqual([...new Set(results.values())], [1]);
});

test('1 against 1: the chosen player starts, and then the two take turns', () => {
  // The shuffle swaps the two players, so b starts.
  const match = makeDraft({ randomInt: sequence(...Array(39).fill(0), 1) });
  assert.deepEqual(match.order, ['b', 'a']);
  assert.equal(match.turn, null, 'nobody plays while everyone looks at the cards');
  endLook(match);
  assert.deepEqual(playToTheEnd(match), ['b', 'a', 'b', 'a', 'b', 'a']);
  assert.equal(match.results?.endReason, 'completed');
  assert.equal(match.results?.teams, null, '1 against 1 has no teams');
  assert.deepEqual(match.players.map(({ team }) => team), [null, null]);
});

test('2 against 2: the teams take turns, and teammates take turns, from the chosen order', () => {
  // Team 2 starts with d, and Team 1 with b.
  const match = makeDraft({ players: quartet, randomInt: (max) => (max === 2 ? 1 : 0) });
  assert.deepEqual(match.order, ['d', 'b', 'c', 'a']);
  endLook(match);
  assert.deepEqual(playToTheEnd(match), ['d', 'b', 'c', 'a', 'd', 'b']);
  assert.equal(match.results?.endReason, 'completed');
  assert.deepEqual(match.results?.teams?.map(({ team }) => team).sort(), [1, 2]);
});

test('with 8, 9 or 10 attributes, every player places their share', () => {
  for (const count of [8, 9, 10]) {
    const list = Array.from({ length: count }, (_, index) => ({ key: `a${index}`, name: `A${index}`, description: '', weight: 10 }));
    const pool = makePool(40).map((character) => ({ ...character, ratings: Object.fromEntries(list.map(({ key }) => [key, 50])) }));

    const one = makeDraft({ list, pool, randomInt: secure });
    endLook(one);
    const turns = playToTheEnd(one);
    assert.equal(turns.length, 2 * count, `1 against 1 with ${count}`);
    assert.deepEqual(['a', 'b'].map((id) => turns.filter((player) => player === id).length), [count, count]);

    const two = makeDraft({ players: quartet, list, pool, randomInt: secure });
    endLook(two);
    const teamTurns = playToTheEnd(two);
    assert.equal(teamTurns.length, 2 * count, `2 against 2 with ${count}`);
    const share = ['a', 'b', 'c', 'd'].map((id) => teamTurns.filter((player) => player === id).length);
    assert.deepEqual(share.map((n) => n >= Math.floor(count / 2) && n <= Math.ceil(count / 2)), [true, true, true, true], share.join(' '));
    assert.equal(new Set(two.selections.map(({ character }) => character.characterId)).size, 2 * count, 'no card is taken twice');
  }
});

// --- The look at the cards ---------------------------------------------------------

test('everyone looks at the cards for 15 seconds, and nobody can take one before then', () => {
  const match = makeDraft();
  assert.equal(match.lookEndsAt, startTime + lookMs);
  assert.equal(match.turn, null);
  const [card] = match.openCards;
  assert.ok(card);
  const early = completeTurn(match, { source: 'manual', turnId: 1, playerId: 'a', attributeKey: 'speed', characterId: card }, startTime, first);
  assert.deepEqual(early, { ok: false, code: 'GAME_NOT_ACTIVE' });
  assert.deepEqual(openFirstTurn(match, startTime + lookMs - 1, first), { ok: false, code: 'TURN_NOT_DUE' });

  endLook(match);
  assert.equal(match.lookEndsAt, null);
  const turn = currentTurn(match);
  assert.equal(turn.turnId, 1);
  assert.equal(turn.character, null, 'no card is dealt');
  assert.equal(turn.deadlineAt, startTime + lookMs + 20_000 + (turnMs - 10_000), 'the turn time starts after the look');
  assert.deepEqual(openFirstTurn(match, startTime + lookMs + 1, first), { ok: true, changed: false }, 'only once');
});

test('a player who leaves during the look ends a 1 against 1 at once', () => {
  const match = makeDraft();
  leaveMatch(match, 'b', startTime + 1_000, first);
  assert.equal(match.status, 'finished');
  assert.equal(match.results?.endReason, 'walkover');
  assert.equal(match.lookEndsAt, null);
  assert.deepEqual(match.results?.winnerIds, ['a']);
});

test('a player who drops during the look gets 10 seconds, and the first turn waits for them if it is theirs', () => {
  const match = makeDraft();
  disconnectPlayer(match, 'a', startTime);
  endLook(match);
  const turn = currentTurn(match);
  assert.equal(turn.playerId, 'a');
  assert.equal(turn.deadlineAt, null, 'it starts paused');
  assert.deepEqual(expireGrace(match, 'a', startTime + graceMs, first), { ok: true, changed: true });
  assert.equal(match.results?.endReason, 'walkover');
});

test('after a restart during the look, everyone gets the full 15 seconds again', () => {
  const match = makeDraft();
  resumeAfterRestart(match, startTime + 9_000);
  assert.equal(match.lookEndsAt, startTime + 9_000 + lookMs);
  assert.equal(match.turn, null);
});

// --- Taking a card ------------------------------------------------------------------

test('a player takes one of the open cards into a free attribute, and nobody can take it again', () => {
  const pool = makePool(40);
  const match = makeDraft({ pool });
  endLook(match);
  const [card, other] = match.openCards;
  assert.ok(card && other);
  const notOpen = pool.find(({ slug }) => !match.openCards.includes(slug))?.slug ?? '';
  const { turnId } = currentTurn(match);
  const ask = (playerId: string, attributeKey: string, characterId?: string) =>
    completeTurn(match, { source: 'manual', turnId, playerId, attributeKey, characterId }, startTime + lookMs, first);

  assert.deepEqual(ask('a', 'speed'), { ok: false, code: 'CARD_NOT_OPEN' }, 'a card must be named');
  assert.deepEqual(ask('a', 'speed', notOpen), { ok: false, code: 'CARD_NOT_OPEN' }, 'only an open card');
  assert.deepEqual(ask('b', 'speed', card), { ok: false, code: 'NOT_YOUR_TURN' });
  assert.deepEqual(ask('a', 'luck', card), { ok: false, code: 'UNKNOWN_ATTRIBUTE' });
  assert.deepEqual(ask('a', 'speed', card), { ok: true, changed: true });
  assert.deepEqual(ask('a', 'speed', card), { ok: true, changed: false }, 'the same click twice changes nothing');
  assert.deepEqual(ask('a', 'iq', other), { ok: false, code: 'TURN_ENDED' });

  const [pick] = match.selections;
  assert.deepEqual([pick?.playerId, pick?.attributeKey, pick?.character.characterId, pick?.source], ['a', 'speed', card, 'manual']);
  assert.equal(pick?.rating, pool.find(({ slug }) => slug === card)?.ratings.speed);
  assert.ok(!freeCards(match).includes(card));
  assert.deepEqual(take(match, card, 'speed'), { ok: false, code: 'CARD_NOT_OPEN' }, 'b can’t take it too');
  assert.deepEqual(take(match, other, 'speed'), { ok: true, changed: true }, 'b has their own speed to fill');
  assert.deepEqual(take(match, notOpen, 'iq'), { ok: false, code: 'CARD_NOT_OPEN' });
});

test('a filled attribute is refused, and the card stays open', () => {
  const match = makeDraft();
  endLook(match);
  playTurn(match); // a fills strength
  playTurn(match); // b fills strength
  const [card] = freeCards(match);
  assert.ok(card);
  assert.deepEqual(take(match, card, 'strength'), { ok: false, code: 'ATTRIBUTE_FILLED' });
  assert.ok(freeCards(match).includes(card));
});

test('a Normal match refuses a named card, and a Mega draft refuses a pick without one', () => {
  const normal = startMatch({ players: duo, attributes, pool: makePool(12), turnSeconds: 10 }, startTime, first);
  const { turnId, character } = currentTurn(normal);
  const named = { source: 'manual', turnId, playerId: 'a', attributeKey: 'speed', characterId: character?.slug } as const;
  assert.deepEqual(completeTurn(normal, named, startTime, first), { ok: false, code: 'CARD_NOT_OPEN' });
  assert.deepEqual(completeTurn(normal, { ...named, characterId: undefined }, startTime, first), { ok: true, changed: true });
});

test('when time runs out, a random open card goes into a random free attribute', () => {
  const match = makeDraft();
  endLook(match);
  const { turnId, deadlineAt } = currentTurn(match);
  assert.ok(deadlineAt);
  assert.deepEqual(completeTurn(match, { source: 'auto', turnId }, deadlineAt - 1, first), { ok: false, code: 'TURN_NOT_DUE' });
  // The second free attribute, then the fourth free card.
  const result = completeTurn(match, { source: 'auto', turnId }, deadlineAt, sequence(1, 3));
  assert.deepEqual(result, { ok: true, changed: true });
  const [pick] = match.selections;
  assert.deepEqual([pick?.playerId, pick?.attributeKey, pick?.character.characterId, pick?.source], ['a', 'speed', match.openCards[3], 'auto']);
});

test('the cards taken count as dealt, so a rematch’s deck doesn’t start with the last 5', () => {
  const match = makeDraft();
  endLook(match);
  playToTheEnd(match);
  const taken = match.selections.map(({ character }) => character.characterId);
  assert.deepEqual(match.recentlyDealt, taken.slice(-10));
});

// --- Suggestions (2 against 2) -------------------------------------------------------

test('a teammate suggests an open card, changes it or takes it back, and the picker decides', () => {
  const match = makeDraft({ players: quartet }); // a, c, b, d
  endLook(match);
  const { turnId } = currentTurn(match);
  const [card, other] = match.openCards;
  assert.ok(card && other);
  const suggest = (playerId: string, characterId: string | null, id = turnId) => suggestCard(match, { turnId: id, playerId, characterId });

  assert.deepEqual(suggest('c', card), { ok: false, code: 'NOT_TEAMMATE' }, 'the other team can’t');
  assert.deepEqual(suggest('a', card), { ok: false, code: 'NOT_TEAMMATE' }, 'nor the picker');
  assert.deepEqual(suggest('b', card, turnId + 1), { ok: false, code: 'TURN_ENDED' });
  assert.deepEqual(suggest('b', card), { ok: true, changed: true });
  assert.deepEqual(currentTurn(match).suggestedCard, { playerId: 'b', characterId: card });
  assert.deepEqual(suggest('b', card), { ok: true, changed: false }, 'the same suggestion twice changes nothing');
  assert.deepEqual(suggest('b', other), { ok: true, changed: true });
  assert.deepEqual(suggest('b', null), { ok: true, changed: true });
  assert.equal(currentTurn(match).suggestedCard, null);
  assert.deepEqual(suggest('b', null), { ok: true, changed: false });
  assert.deepEqual(suggestAttribute(match, { turnId, playerId: 'b', attributeKey: 'speed' }), { ok: false, code: 'NOT_TEAM_DUEL' });

  // The picker takes a different card, and the suggestion clears with the turn.
  assert.deepEqual(suggest('b', card), { ok: true, changed: true });
  assert.deepEqual(take(match, other, 'iq'), { ok: true, changed: true });
  assert.equal(currentTurn(match).suggestedCard, null);
  assert.deepEqual(suggest('a', other, turnId + 1), { ok: false, code: 'NOT_TEAMMATE' }, 'now it is c’s turn');
  assert.deepEqual(suggest('d', other, turnId + 1), { ok: false, code: 'CARD_NOT_OPEN' }, 'a taken card can’t be suggested');
});

test('when time runs out, the suggested card is taken, into a random free attribute', () => {
  const match = makeDraft({ players: quartet });
  endLook(match);
  const { turnId, deadlineAt } = currentTurn(match);
  const card = match.openCards[17] ?? '';
  assert.deepEqual(suggestCard(match, { turnId, playerId: 'b', characterId: card }), { ok: true, changed: true });
  assert.deepEqual(completeTurn(match, { source: 'auto', turnId }, deadlineAt ?? 0, sequence(2)), { ok: true, changed: true });
  const [pick] = match.selections;
  assert.deepEqual([pick?.character.characterId, pick?.attributeKey, pick?.source], [card, 'iq', 'auto']);
});

test('1 against 1 has no suggestions', () => {
  const match = makeDraft();
  endLook(match);
  const [card] = match.openCards;
  assert.deepEqual(suggestCard(match, { turnId: 1, playerId: 'b', characterId: card ?? '' }), { ok: false, code: 'NOT_TEAMMATE' });
  assert.deepEqual(megaDraft.suggestersOf(match, 'a'), []);
});

test('a Normal match and a Team duel have no card suggestions', () => {
  const normal = startMatch({ players: duo, attributes, pool: makePool(12), turnSeconds: 10 }, startTime, first);
  assert.deepEqual(suggestCard(normal, { turnId: 1, playerId: 'b', characterId: 'c1' }), { ok: false, code: 'CARD_NOT_OPEN' });
  const duel = startMatch({ mode: 'team-duel', players: quartet, attributes, pool: makePool(12), turnSeconds: 10 }, startTime, first);
  assert.deepEqual(suggestCard(duel, { turnId: 1, playerId: 'b', characterId: 'c1' }), { ok: false, code: 'CARD_NOT_OPEN' });
});

// --- Leaving ----------------------------------------------------------------------------

test('2 against 2: a player who forfeits keeps their picks, and their teammate takes the team’s turns', () => {
  const match = makeDraft({ players: quartet }); // a, c, b, d
  endLook(match);
  assert.deepEqual([playTurn(match), playTurn(match)], ['a', 'c']);
  leaveMatch(match, 'a', startTime + lookMs, first);
  assert.deepEqual(playToTheEnd(match), ['b', 'd', 'b', 'c']);
  assert.equal(match.results?.endReason, 'completed');
  const team1 = match.results?.teams?.find(({ team }) => team === 1);
  assert.deepEqual(team1?.playerIds, ['a', 'b'], 'a is still shown with their team');
  assert.ok(match.selections.some(({ playerId }) => playerId === 'a'), 'a’s pick counts');
  assert.deepEqual(match.results?.ranking.at(-1), { playerId: 'a', rank: null, score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null });
});

test('2 against 2: when a whole team forfeits, the other wins by walkover, with no scores', () => {
  const match = makeDraft({ players: quartet });
  endLook(match);
  playTurn(match);
  leaveMatch(match, 'c', startTime + lookMs, first);
  leaveMatch(match, 'd', startTime + lookMs, first);
  assert.equal(match.results?.endReason, 'walkover');
  assert.deepEqual(match.results?.winnerIds, ['a', 'b']);
  assert.ok(match.results?.ranking.every(({ score }) => score === null));
});

test('1 against 1: a player who forfeits mid-match loses by walkover', () => {
  const match = makeDraft();
  endLook(match);
  playTurn(match);
  leaveMatch(match, 'a', startTime + lookMs, first);
  assert.equal(match.results?.endReason, 'walkover');
  assert.deepEqual(match.results?.winnerIds, ['b']);
});

// --- The rule list ---------------------------------------------------------------------

test('a Mega draft needs exactly 2 or 4 connected players, never 3', () => {
  const here = (team: 1 | 2 | null, isConnected = true) => ({ team, isConnected });
  assert.deepEqual(megaDraft.seats, [2, 4]);
  assert.equal(megaDraft.checkStart([here(null), here(null)], 2), null);
  assert.equal(megaDraft.checkStart([here(null), here(null, false)], 2), 'NOT_ENOUGH_PLAYERS');
  assert.equal(megaDraft.checkStart([here(null)], 2), 'NOT_ENOUGH_PLAYERS');
  assert.equal(megaDraft.checkStart([here(1), here(1), here(2), here(2)], 4), null);
  assert.equal(megaDraft.checkStart([here(1), here(1), here(2)], 4), 'TEAMS_NOT_READY');
  assert.equal(megaDraft.checkStart([here(1), here(1), here(1), here(2)], 4), 'TEAMS_NOT_READY');
  assert.deepEqual([1, 2, 3, 4].map((count) => megaDraft.fitsRematch(count)), [false, true, false, true]);
  assert.equal(megaDraft.turnSeconds, 20);
  assert.deepEqual(megaDraft.teamForNewcomer([], 0), null, '1 against 1 has no teams');
  assert.deepEqual([[], [1], [1, 1]].map((teams) => megaDraft.teamForNewcomer(teams as (1 | 2)[], 2)), [1, 1, 2]);
});

test('the page’s idea of each mode agrees with the server’s rule list', () => {
  for (const mode of modes) {
    for (const seats of mode.seats) {
      const shape = shapeOf({ mode: mode.key, maxPlayers: seats, howToWin: 'highest-score' });
      assert.equal(shape.hasTeams, mode.hasTeams(seats), `${mode.key} with ${seats}: teams`);
      assert.equal(shape.hasDealtCards, mode.cards.from === 'deck', `${mode.key}: dealt cards`);
      assert.equal(shape.hasOpenCards, mode.cards.from === 'open', `${mode.key}: open cards`);
      assert.equal(shape.hasVote, mode.hasVote, `${mode.key}: vote`);
    }
  }
});
