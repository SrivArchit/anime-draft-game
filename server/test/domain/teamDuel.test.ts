import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Attribute } from '../../src/config/game.ts';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer } from '../../src/domain/connection.ts';
import { unfilledAttributes, type DraftCharacter, type Match, type RandomInt } from '../../src/domain/match.ts';
import { modeOf, rematchModes } from '../../src/domain/modes/index.ts';
import { startMatch, suggestAttribute, type MatchSetup } from '../../src/domain/turns.ts';
import { shouldHoldVote } from '../../src/domain/vote.ts';
import {
  attributes,
  currentTurn,
  first,
  graceMs,
  makeCharacter,
  makeMatch,
  pick,
  pickAll,
  sequence,
  startTime,
  timeOut,
  turnMs,
} from './helpers.ts';

// Seats 1 and 2 are Team 1, and seats 3 and 4 Team 2, so the order of play is a, c, b, d.
const players: MatchSetup['players'] = [
  { playerId: 'a', seat: 0, team: 1 },
  { playerId: 'b', seat: 1, team: 1 },
  { playerId: 'c', seat: 2, team: 2 },
  { playerId: 'd', seat: 3, team: 2 },
];

type Options = { pool?: DraftCharacter[]; list?: Attribute[]; randomInt?: RandomInt };

function makeDuel({ pool = [makeCharacter('hero', 60, 50, 40)], list = attributes, randomInt = first }: Options = {}): Match {
  return startMatch({ mode: 'team-duel', players, attributes: list, pool, turnSeconds: 10 }, startTime, randomInt);
}

/** count attributes, and a character with the same rating in all of them. */
function makeAttributes(count: number): { list: Attribute[]; hero: DraftCharacter } {
  const list = Array.from({ length: count }, (_, index) => ({ key: `a${index}`, name: `A${index}`, description: '', weight: 10 }));
  const hero = { ...makeCharacter('hero', 0, 0, 0), ratings: Object.fromEntries(list.map(({ key }) => [key, 50])) };
  return { list, hero };
}

/** Dealt in this order: the 1st, 3rd and 5th go to Team 1, the others to Team 2. */
const sixCharacters = (team1: number, team2: number) =>
  ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((slug, index) => {
    const rating = index % 2 === 0 ? team1 : team2;
    return makeCharacter(slug, rating, rating, rating);
  });

const free = (match: Match, playerId: string) => unfilledAttributes(match, playerId).map(({ key }) => key);

/** The current player fills their team's first free attribute. Returns who played. */
function playTurn(match: Match): string {
  const { playerId } = currentTurn(match);
  const [key] = free(match, playerId);
  assert.ok(key);
  assert.deepEqual(pick(match, key), { ok: true, changed: true });
  return playerId;
}

test('Team 1 starts, then the teams take turns, and so do the two players of each team', () => {
  for (const count of [8, 9, 10]) {
    const { list, hero } = makeAttributes(count);
    const match = makeDuel({ list, pool: [hero] });
    const order = Array.from({ length: 2 * count }, () => playTurn(match));

    assert.deepEqual(order, Array.from(order, (_, turn) => 'acbd'[turn % 4]), `${count} attributes`);
    // With an odd number, each team's first player places one card more.
    const placed = (playerId: string) => order.filter((id) => id === playerId).length;
    assert.deepEqual(['a', 'b', 'c', 'd'].map(placed), [Math.ceil(count / 2), Math.floor(count / 2), Math.ceil(count / 2), Math.floor(count / 2)]);
    assert.equal(match.status, 'finished');
    assert.equal(match.results?.endReason, 'completed');
  }
});

test('a pick goes into any free slot of the team, and the teams build separately', () => {
  const match = makeDuel();
  pickAll(match, 'iq', 'iq'); // a fills Team 1's IQ, and c fills Team 2's
  assert.equal(currentTurn(match).playerId, 'b');
  assert.deepEqual(pick(match, 'iq'), { ok: false, code: 'ATTRIBUTE_FILLED' }, 'a filled it for the team');
  pickAll(match, 'strength');
  assert.deepEqual(free(match, 'a'), ['speed']);
  assert.deepEqual(free(match, 'b'), ['speed']);
  assert.deepEqual(free(match, 'c'), ['strength', 'speed']);
});

test('when time runs out, the server fills a random free slot of the team', () => {
  const match = makeDuel();
  pickAll(match, 'strength', 'strength'); // a and c
  // Team 1 has speed and IQ free, and the random number 1 chooses IQ.
  assert.deepEqual(timeOut(match, startTime + turnMs, sequence(1)), { ok: true, changed: true });
  const last = match.selections.at(-1);
  assert.deepEqual([last?.playerId, last?.attributeKey, last?.source], ['b', 'iq', 'auto']);
  assert.equal(currentTurn(match).playerId, 'd');
});

test('the picker’s teammate can suggest a free slot, change it or take it back, and nobody else can', () => {
  const match = makeDuel();
  pickAll(match, 'strength', 'strength'); // a and c: now it is b's turn, and a may suggest
  const { turnId } = currentTurn(match);
  const suggest = (playerId: string, attributeKey: string | null, id = turnId) => suggestAttribute(match, { turnId: id, playerId, attributeKey });

  assert.deepEqual(modeOf('team-duel').suggestersOf(match, 'b'), ['a']);
  assert.deepEqual(suggest('b', 'speed'), { ok: false, code: 'NOT_TEAMMATE' }, 'the picker');
  assert.deepEqual(suggest('c', 'speed'), { ok: false, code: 'NOT_TEAMMATE' }, 'the other team');
  assert.deepEqual(suggest('a', 'strength'), { ok: false, code: 'ATTRIBUTE_FILLED' });
  assert.deepEqual(suggest('a', 'luck'), { ok: false, code: 'UNKNOWN_ATTRIBUTE' });
  assert.deepEqual(suggest('a', 'speed', turnId - 1), { ok: false, code: 'TURN_ENDED' });
  assert.equal(currentTurn(match).suggestion, null);

  assert.deepEqual(suggest('a', 'speed'), { ok: true, changed: true });
  assert.deepEqual(suggest('a', 'speed'), { ok: true, changed: false }, 'the same again');
  assert.deepEqual(currentTurn(match).suggestion, { playerId: 'a', attributeKey: 'speed' });
  assert.deepEqual(suggest('a', 'iq'), { ok: true, changed: true });
  assert.deepEqual(currentTurn(match).suggestion, { playerId: 'a', attributeKey: 'iq' });
  assert.deepEqual(suggest('a', null), { ok: true, changed: true });
  assert.deepEqual(suggest('a', null), { ok: true, changed: false }, 'nothing to take back');
  assert.equal(currentTurn(match).suggestion, null);

  // The picker decides, and the next turn starts without a suggestion.
  suggest('a', 'iq');
  pickAll(match, 'speed'); // b
  assert.deepEqual(match.selections.at(-1)?.attributeKey, 'speed');
  assert.equal(currentTurn(match).playerId, 'd');
  assert.equal(currentTurn(match).suggestion, null);
});

test('when time runs out, the teammate’s suggestion is used', () => {
  const match = makeDuel();
  pickAll(match, 'strength', 'strength'); // a and c: b's turn, with speed and IQ free
  suggestAttribute(match, { turnId: currentTurn(match).turnId, playerId: 'a', attributeKey: 'speed' });
  // Without the suggestion, the random number 1 would choose IQ, as in the test above.
  assert.deepEqual(timeOut(match, startTime + turnMs, sequence(1)), { ok: true, changed: true });
  const last = match.selections.at(-1);
  assert.deepEqual([last?.playerId, last?.attributeKey, last?.source], ['b', 'speed', 'auto']);
  assert.equal(currentTurn(match).suggestion, null);
});

test('a suggestion waits while the picker reconnects, and a forfeit on their turn ends it with the turn', () => {
  const match = makeDuel();
  pickAll(match, 'strength', 'strength'); // b's turn
  suggestAttribute(match, { turnId: currentTurn(match).turnId, playerId: 'a', attributeKey: 'iq' });
  disconnectPlayer(match, 'b', startTime);
  reconnectPlayer(match, 'b', startTime + 1_000);
  assert.deepEqual(currentTurn(match).suggestion, { playerId: 'a', attributeKey: 'iq' });

  // b leaves on their own turn, so a plays it, with a new card. Alone in the team, nobody suggests to them.
  leaveMatch(match, 'b', startTime + 2_000, first);
  const { playerId, turnId, suggestion } = currentTurn(match);
  assert.deepEqual([playerId, suggestion], ['a', null]);
  assert.deepEqual(modeOf('team-duel').suggestersOf(match, 'a'), []);
  assert.deepEqual(suggestAttribute(match, { turnId, playerId: 'b', attributeKey: 'iq' }), { ok: false, code: 'NOT_TEAMMATE' });
});

test('a Normal match has no suggestions', () => {
  const match = makeMatch(2);
  const { turnId, playerId } = currentTurn(match);
  const other = match.players.find((player) => player.playerId !== playerId)?.playerId ?? '';
  assert.deepEqual(modeOf('normal').suggestersOf(match, playerId), []);
  assert.deepEqual(suggestAttribute(match, { turnId, playerId: other, attributeKey: 'speed' }), { ok: false, code: 'NOT_TEAM_DUEL' });
  assert.equal(currentTurn(match).suggestion, null);
});

test('a player who forfeits keeps their picks, and their teammate takes all of the team’s turns', () => {
  const { list, hero } = makeAttributes(10);
  const match = makeDuel({ list, pool: [hero] });
  const opening = Array.from({ length: 4 }, () => playTurn(match));
  assert.deepEqual(opening, ['a', 'c', 'b', 'd']);

  assert.deepEqual(leaveMatch(match, 'b', startTime, first), { ok: true, changed: true }); // on a's turn
  const rest = Array.from({ length: 16 }, () => playTurn(match));
  assert.deepEqual(rest, Array.from(rest, (_, turn) => 'acad'[turn % 4]));

  const results = match.results;
  assert.equal(results?.endReason, 'completed');
  assert.equal(match.selections.filter(({ playerId }) => playerId === 'b').length, 1, 'b’s pick still counts');
  // Equal builds: a draw, and only the players still in the match win.
  assert.deepEqual(results?.winnerIds, ['a', 'c', 'd']);
  assert.deepEqual(
    results?.teams?.map(({ team, playerIds, rank, score }) => [team, playerIds, rank, score]),
    [
      [1, ['a', 'b'], 1, 5000],
      [2, ['c', 'd'], 1, 5000],
    ],
  );
  assert.deepEqual(results?.ranking.at(-1), { playerId: 'b', rank: null, score: null, bestAttribute: null, weakestAttribute: null });
});

test('a player who forfeits on their own turn hands it to their teammate, with a new card', () => {
  const match = makeDuel({ pool: sixCharacters(10, 90) });
  pickAll(match, 'strength', 'strength'); // a and c
  const turn = currentTurn(match);
  assert.equal(turn.playerId, 'b');

  leaveMatch(match, 'b', startTime, first);
  const next = currentTurn(match);
  assert.equal(next.playerId, 'a');
  assert.equal(next.turnId, turn.turnId + 1);
  assert.notEqual(next.character.slug, turn.character.slug);
  assert.equal(match.selections.length, 2, 'b’s turn ended with no pick');
});

test('a forfeit after 10 seconds offline hands the turns over in the same way', () => {
  const match = makeDuel();
  pickAll(match, 'strength', 'strength'); // a and c: now it is b's turn
  disconnectPlayer(match, 'b', startTime);
  assert.equal(currentTurn(match).deadlineAt, null, 'b’s turn waits for them');
  expireGrace(match, 'b', startTime + graceMs, first);
  assert.equal(currentTurn(match).playerId, 'a');
  assert.equal(match.status, 'in_progress');
});

test('if both players of a team forfeit, the other team wins by walkover, with no scores', () => {
  const match = makeDuel();
  pickAll(match, 'strength', 'strength', 'speed'); // a, c and b
  leaveMatch(match, 'a', startTime, first);
  assert.equal(match.status, 'in_progress', 'b still plays for Team 1');
  leaveMatch(match, 'b', startTime, first);

  const nothing = { score: null, bestAttribute: null, weakestAttribute: null };
  assert.equal(match.status, 'finished');
  assert.deepEqual(match.results, {
    endReason: 'walkover',
    winnerIds: ['c', 'd'],
    ranking: [
      { playerId: 'c', rank: 1, ...nothing },
      { playerId: 'd', rank: 1, ...nothing },
      { playerId: 'a', rank: null, ...nothing },
      { playerId: 'b', rank: null, ...nothing },
    ],
    teams: [
      { team: 2, playerIds: ['c', 'd'], rank: 1, ...nothing },
      { team: 1, playerIds: ['a', 'b'], rank: null, ...nothing },
    ],
  });
});

test('the walkover waits while everyone left on the other team is reconnecting', () => {
  const match = makeDuel();
  disconnectPlayer(match, 'c', startTime);
  disconnectPlayer(match, 'd', startTime);
  leaveMatch(match, 'a', startTime, first); // on a's own turn, so b plays it
  assert.equal(currentTurn(match).playerId, 'b');
  leaveMatch(match, 'b', startTime, first);

  // Team 1 can't play any more, so the next turn is Team 2's, and it waits for them.
  assert.equal(match.status, 'in_progress');
  assert.equal(currentTurn(match).playerId, 'c');
  assert.equal(currentTurn(match).deadlineAt, null);

  reconnectPlayer(match, 'c', startTime + 1_000);
  assert.equal(match.results?.endReason, 'walkover');
  assert.deepEqual(match.results?.winnerIds, ['c', 'd']);
});

test('if everyone forfeits, the match is abandoned', () => {
  const match = makeDuel();
  disconnectPlayer(match, 'c', startTime);
  disconnectPlayer(match, 'd', startTime);
  leaveMatch(match, 'a', startTime, first);
  leaveMatch(match, 'b', startTime, first);
  expireGrace(match, 'c', startTime + graceMs, first);
  expireGrace(match, 'd', startTime + graceMs, first);
  assert.equal(match.status, 'abandoned');
  assert.deepEqual(match.results?.winnerIds, []);
});

test('the team with the higher score wins, and teammates share its result', () => {
  const match = makeDuel({ pool: sixCharacters(10, 90) });
  pickAll(match, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq'); // a, c, b, d, a, c
  const results = match.results;
  assert.equal(results?.endReason, 'completed');
  assert.deepEqual(results?.winnerIds, ['c', 'd']);
  // 90 × 50 + 90 × 30 + 90 × 20, and 10 × 50 + 10 × 30 + 10 × 20.
  assert.deepEqual(
    results?.teams?.map(({ team, playerIds, rank, score }) => [team, playerIds, rank, score]),
    [
      [2, ['c', 'd'], 1, 9000],
      [1, ['a', 'b'], 2, 1000],
    ],
  );
  assert.deepEqual(
    results?.ranking.map(({ playerId, rank, score }) => [playerId, rank, score]),
    [
      ['c', 1, 9000],
      ['d', 1, 9000],
      ['a', 2, 1000],
      ['b', 2, 1000],
    ],
  );
  // Teammates share their build's best and weakest pick.
  const [c, d] = results?.ranking ?? [];
  assert.equal(c?.bestAttribute, d?.bestAttribute);
  assert.equal(c?.weakestAttribute, d?.weakestAttribute);
  assert.equal(results?.teams?.[0]?.bestAttribute, c?.bestAttribute);
});

test('equal team scores are a draw, and everyone still playing wins', () => {
  const match = makeDuel(); // every card is the same character
  pickAll(match, 'strength', 'speed', 'speed', 'strength', 'iq', 'iq');
  assert.deepEqual(match.results?.winnerIds, ['a', 'b', 'c', 'd']);
  assert.deepEqual(match.results?.teams?.map(({ team, rank }) => [team, rank]), [
    [1, 1],
    [2, 1],
  ]);
});

test('a Team duel has no vote, and a Normal match still has one', () => {
  const duel = makeDuel();
  pickAll(duel, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  assert.equal(shouldHoldVote(duel), false);

  const normal = makeMatch(2);
  pickAll(normal, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  assert.equal(shouldHoldVote(normal), true);
  assert.equal(normal.results?.teams, null);
});

test('a Team duel starts only with 4 connected players, 2 on each team', () => {
  const { checkStart, teamForNewcomer } = modeOf('team-duel');
  const here = (team: 1 | 2) => ({ team, isConnected: true });
  assert.equal(checkStart([here(1), here(1), here(2), here(2)]), null);
  assert.equal(checkStart([here(1), here(1), here(2)]), 'TEAMS_NOT_READY');
  assert.equal(checkStart([here(1), here(1), here(1), here(2)]), 'TEAMS_NOT_READY');
  assert.equal(checkStart([here(1), here(1), here(2), { team: 2, isConnected: false }]), 'TEAMS_NOT_READY');

  // Newcomers fill Team 1 first.
  const taken: (1 | 2)[][] = [[], [1], [1, 1], [1, 1, 2], [1, 2, 2]];
  assert.deepEqual(taken.map((teams) => teamForNewcomer(teams)), [1, 1, 2, 2, 1]);

  const wrong = players.map((player) => ({ ...player, team: 1 as const }));
  const setup = { mode: 'team-duel' as const, players: wrong, attributes, pool: [makeCharacter('hero', 1, 1, 1)], turnSeconds: 10 };
  assert.throws(() => startMatch(setup, startTime, first), /Team duel/);
});

test('a Normal match ignores teams', () => {
  const pool = [makeCharacter('hero', 60, 50, 40)];
  const match = startMatch({ players, attributes, pool, turnSeconds: 10 }, startTime, first);
  assert.equal(match.mode, 'normal');
  assert.deepEqual(match.players.map(({ team }) => team), [null, null, null, null]);
  assert.deepEqual(free(match, 'b'), ['strength', 'speed', 'iq']);
  pickAll(match, 'strength');
  assert.deepEqual(free(match, 'b'), ['strength', 'speed', 'iq'], 'a’s pick is only a’s');
});

test('on the results page, a Team duel can become Normal with fewer than 4 players here, and Normal a Team duel with exactly 4', () => {
  // The next match's mode, the mode just played, and how many players are still here.
  assert.deepEqual(rematchModes('team-duel', 'team-duel', 4), ['team-duel'], 'all 4 are here, so the teams play again');
  assert.deepEqual(rematchModes('team-duel', 'team-duel', 3), ['team-duel', 'normal']);
  assert.deepEqual(rematchModes('team-duel', 'team-duel', 1), ['team-duel', 'normal']);
  assert.deepEqual(rematchModes('normal', 'team-duel', 3), ['normal'], 'a Team duel needs exactly 4');
  assert.deepEqual(rematchModes('normal', 'team-duel', 4), ['normal', 'team-duel'], 'the fourth came back');
  assert.deepEqual(rematchModes('normal', 'normal', 4), ['normal', 'team-duel']);
  assert.deepEqual(rematchModes('team-duel', 'normal', 4), ['team-duel', 'normal'], 'the host can undo it');
  assert.deepEqual(rematchModes('normal', 'normal', 3), ['normal']);
  assert.deepEqual(rematchModes('normal', 'normal', 2), ['normal']);
});
