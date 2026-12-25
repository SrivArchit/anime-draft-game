// Plays thousands of random Mega drafts of both sizes, with good and bad requests, early
// and late timers, suggestions, drops, returns and leaves. After every step the rules must
// hold: no turn takes two picks, no card is taken twice, the sides take turns, and every
// match ends with the right results.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer } from '../../src/domain/connection.ts';
import {
  buildOf,
  findPlayer,
  freeCards,
  hasFullProfile,
  unfilledAttributes,
  type ActionResult,
  type DraftCharacter,
  type Match,
  type RandomInt,
} from '../../src/domain/match.ts';
import { scoreOf } from '../../src/domain/scoring.ts';
import { completeTurn, openFirstTurn, startMatch, suggestCard } from '../../src/domain/turns.ts';
import { startTime } from './helpers.ts';
import { seededRandom } from './simulateMatch.ts';

const matches = 3_000;
const minimumTimes = 25;
const mustHappen = [
  ...['1 against 1', '2 against 2', 'completed', 'walkover', 'abandoned'],
  ...['valid take', 'take during the look', 'taken card', 'card not open', 'no card named'],
  ...['wrong player', 'repeated take', 'old turn', 'filled attribute'],
  ...['suggestion', 'suggestion taken back', 'NOT_TEAMMATE', 'suggestion of a taken card'],
  ...['auto-pick', 'auto-pick of the suggested card', 'turn that starts paused'],
  ...['drop during the look', 'leave during the look', 'early timer'],
];

type Sim = { match: Match; now: number; random: RandomInt; coverage: Map<string, number>; log: string[] };

test(`${matches} random Mega drafts follow every rule`, () => {
  const coverage = new Map<string, number>();
  for (let seed = 1; seed <= matches; seed += 1) {
    const sim = setUp(seed, coverage);
    try {
      playToTheEnd(sim);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Mega draft ${seed} broke a rule: ${reason}\nLast steps: ${sim.log.slice(-12).join(' | ')}`, { cause: error });
    }
  }
  const rare = mustHappen.filter((situation) => (coverage.get(situation) ?? 0) < minimumTimes);
  assert.deepEqual(rare, [], 'These situations came up too rarely to prove anything');
});

function setUp(seed: number, coverage: Map<string, number>): Sim {
  const random = seededRandom(seed);
  const hasTeams = random(2) === 1;
  count(coverage, hasTeams ? '2 against 2' : '1 against 1');
  const players = (hasTeams ? ['a', 'b', 'c', 'd'] : ['a', 'b']).map((playerId, seat) => ({
    playerId,
    seat,
    team: hasTeams ? (seat < 2 ? (1 as const) : (2 as const)) : null,
  }));
  const list = Array.from({ length: 3 + random(8) }, (_, index) => ({ key: `a${index}`, name: `A${index}`, description: '', weight: 10 }));
  // Few rating values make equal scores common.
  const fewValues = random(3) === 0;
  const pool: DraftCharacter[] = Array.from({ length: 30 + random(16) }, (_, index) => ({
    slug: `c${index}`,
    name: `C${index}`,
    title: '',
    anime: index % 2 === 0 ? 'X' : 'Y',
    imageUrl: '',
    ratings: Object.fromEntries(list.map(({ key }) => [key, fewValues ? 40 + 10 * random(3) : random(101)])),
    ratingVersion: 1,
  }));
  const match = startMatch({ mode: 'mega-draft', players, attributes: list, pool, turnSeconds: 10 + 5 * random(3) }, startTime, random);
  return { match, now: startTime, random, coverage, log: [] };
}

/** Each action, and how often it is chosen compared with the others. */
const actions = [
  { weight: 30, run: takeValid },
  { weight: 12, run: takeWrongly },
  { weight: 8, run: suggest },
  { weight: 4, run: drop },
  { weight: 6, run: comeBack },
  { weight: 1, run: leave },
  { weight: 12, run: waitForNextTimer },
  { weight: 3, run: fireEarly },
];
const totalWeight = actions.reduce((sum, { weight }) => sum + weight, 0);

function playToTheEnd(sim: Sim): void {
  for (let step = 0; sim.match.status === 'in_progress'; step += 1) {
    assert.ok(step < 4_000, 'the match never ended');
    // After many steps only the timers run, as when everyone stops clicking.
    if (step >= 2_000) waitForNextTimer(sim);
    else {
      let roll = sim.random(totalWeight);
      const action = actions.find(({ weight }) => (roll -= weight) < 0);
      action?.run(sim);
    }
    checkRules(sim);
  }
  checkResults(sim);
  // Nothing changes after the end.
  const [card] = sim.match.openCards;
  const late = completeTurn(sim.match, { source: 'manual', turnId: 99, playerId: 'a', attributeKey: 'a0', characterId: card }, sim.now, sim.random);
  assert.deepEqual(late, { ok: false, code: 'GAME_NOT_ACTIVE' });
  assert.deepEqual(suggestCard(sim.match, { turnId: 99, playerId: 'b', characterId: null }), { ok: false, code: 'GAME_NOT_ACTIVE' });
}

// --- Actions ------------------------------------------------------------------------

function act(sim: Sim, label: string, expected: ActionResult | null, run: () => ActionResult): void {
  sim.log.push(label);
  const result = run();
  if (expected) assert.deepEqual(result, expected, label);
  if (expected?.ok === false) count(sim.coverage, expected.code);
}

const pickOne = <Item>(sim: Sim, items: Item[]): Item | undefined => items[sim.random(items.length)];

function takeValid(sim: Sim): void {
  const { match } = sim;
  const { turn } = match;
  if (!turn) {
    const [card] = match.openCards;
    count(sim.coverage, 'take during the look');
    act(sim, 'take during the look', { ok: false, code: 'GAME_NOT_ACTIVE' }, () =>
      completeTurn(match, { source: 'manual', turnId: 1, playerId: 'a', attributeKey: 'a0', characterId: card }, sim.now, sim.random),
    );
    return;
  }
  // A player who is away can't click.
  if (findPlayer(match, turn.playerId).connection !== 'connected') return;
  const card = pickOne(sim, freeCards(match));
  const attribute = pickOne(sim, unfilledAttributes(match, turn.playerId));
  assert.ok(card && attribute, 'the player whose turn it is has a free attribute and a card to take');
  count(sim.coverage, 'valid take');
  const request = { source: 'manual', turnId: turn.turnId, playerId: turn.playerId, attributeKey: attribute.key, characterId: card } as const;
  act(sim, `${turn.playerId} takes ${card} into ${attribute.key}`, { ok: true, changed: true }, () => completeTurn(match, request, sim.now, sim.random));
}

function takeWrongly(sim: Sim): void {
  const { match } = sim;
  const { turn } = match;
  if (!turn) return;
  const { turnId, playerId } = turn;
  const free = unfilledAttributes(match, playerId).map(({ key }) => key);
  const filled = match.attributes.map(({ key }) => key).filter((key) => !free.includes(key));
  const taken = match.selections.map(({ character }) => character.characterId);
  const notOpen = match.pool.map(({ slug }) => slug).filter((slug) => !match.openCards.includes(slug));
  const others = match.players.filter((player) => player.playerId !== playerId && player.status === 'active');
  const [card] = freeCards(match);
  const [attributeKey = 'a0'] = free;
  const ask = (label: string, expected: ActionResult, request: { turnId?: number; playerId?: string; attributeKey?: string; characterId?: string | undefined }) => {
    count(sim.coverage, label);
    const full = { source: 'manual' as const, turnId, playerId, attributeKey, characterId: card, ...request };
    act(sim, label, expected, () => completeTurn(match, full, sim.now, sim.random));
  };

  const last = match.selections.at(-1);
  const choices = [
    () => taken.length > 0 && ask('taken card', { ok: false, code: 'CARD_NOT_OPEN' }, { characterId: pickOne(sim, taken) }),
    () => notOpen.length > 0 && ask('card not open', { ok: false, code: 'CARD_NOT_OPEN' }, { characterId: pickOne(sim, notOpen) }),
    () => ask('no card named', { ok: false, code: 'CARD_NOT_OPEN' }, { characterId: undefined }),
    () => others.length > 0 && ask('wrong player', { ok: false, code: 'NOT_YOUR_TURN' }, { playerId: pickOne(sim, others)?.playerId }),
    () => filled.length > 0 && ask('filled attribute', { ok: false, code: 'ATTRIBUTE_FILLED' }, { attributeKey: pickOne(sim, filled) }),
    () => turnId > 1 && ask('old turn', { ok: false, code: 'TURN_ENDED' }, { turnId: turnId - 1 - sim.random(turnId - 1), playerId: 'nobody' }),
    // A click that arrives twice: the second changes nothing.
    () =>
      last !== undefined &&
      ask('repeated take', { ok: true, changed: false }, {
        turnId: last.turnId,
        playerId: last.playerId,
        attributeKey: last.attributeKey,
        characterId: last.character.characterId,
      }),
  ];
  pickOne(sim, choices)?.();
}

function suggest(sim: Sim): void {
  const { match } = sim;
  const { turn } = match;
  if (!turn) return;
  const picker = findPlayer(match, turn.playerId);
  // Mostly the picker's teammate, as in a real match, and sometimes anyone.
  const teammates = match.players.filter(({ team, playerId }) => team !== null && team === picker.team && playerId !== picker.playerId);
  const suggester = sim.random(3) > 0 && teammates.length > 0 ? pickOne(sim, teammates) : pickOne(sim, match.players);
  if (!suggester) return;
  const taken = match.selections.map(({ character }) => character.characterId);
  const roll = sim.random(4);
  const characterId = roll === 0 ? null : roll === 1 && taken.length > 0 ? (pickOne(sim, taken) ?? null) : (pickOne(sim, freeCards(match)) ?? null);

  const isTeammate =
    picker.team !== null && suggester.team === picker.team && suggester.playerId !== picker.playerId && suggester.status === 'active';
  const current = turn.suggestedCard;
  let expected: ActionResult;
  if (!isTeammate) expected = { ok: false, code: 'NOT_TEAMMATE' };
  else if (characterId === null) expected = { ok: true, changed: current !== null };
  else if (!freeCards(match).includes(characterId)) expected = { ok: false, code: 'CARD_NOT_OPEN' };
  else expected = { ok: true, changed: current?.characterId !== characterId || current.playerId !== suggester.playerId };

  if (isTeammate && characterId === null && current !== null) count(sim.coverage, 'suggestion taken back');
  if (isTeammate && characterId !== null && taken.includes(characterId)) count(sim.coverage, 'suggestion of a taken card');
  if (expected.ok && expected.changed && characterId !== null) count(sim.coverage, 'suggestion');
  act(sim, `${suggester.playerId} suggests ${characterId}`, expected, () =>
    suggestCard(match, { turnId: turn.turnId, playerId: suggester.playerId, characterId }),
  );
}

function drop(sim: Sim): void {
  const player = pickOne(sim, sim.match.players.filter(({ connection }) => connection === 'connected'));
  if (!player) return;
  if (sim.match.lookEndsAt !== null) count(sim.coverage, 'drop during the look');
  act(sim, `${player.playerId} drops`, { ok: true, changed: true }, () => disconnectPlayer(sim.match, player.playerId, sim.now));
}

function comeBack(sim: Sim): void {
  const player = pickOne(sim, sim.match.players.filter(({ connection }) => connection !== 'connected'));
  if (!player) return;
  const expected: ActionResult = player.status === 'forfeited' ? { ok: false, code: 'FORFEITED' } : { ok: true, changed: true };
  act(sim, `${player.playerId} comes back`, expected, () => reconnectPlayer(sim.match, player.playerId, sim.now));
}

function leave(sim: Sim): void {
  const player = pickOne(sim, sim.match.players.filter(({ status }) => status === 'active'));
  if (!player) return;
  if (sim.match.lookEndsAt !== null) count(sim.coverage, 'leave during the look');
  act(sim, `${player.playerId} leaves`, null, () => leaveMatch(sim.match, player.playerId, sim.now, sim.random));
}

type Timer = { at: number; label: string; fire: (now: number) => ActionResult };

function timersOf(sim: Sim): Timer[] {
  const { match, random } = sim;
  const timers: Timer[] = [];
  if (match.lookEndsAt !== null) timers.push({ at: match.lookEndsAt, label: 'the look ends', fire: (now) => openFirstTurn(match, now, random) });
  const { turn } = match;
  if (turn && turn.deadlineAt !== null) {
    const { turnId } = turn;
    timers.push({ at: turn.deadlineAt, label: `turn ${turnId} times out`, fire: (now) => completeTurn(match, { source: 'auto', turnId }, now, random) });
  }
  for (const { playerId, graceEndsAt } of match.players) {
    if (graceEndsAt !== null) timers.push({ at: graceEndsAt, label: `${playerId}’s time runs out`, fire: (now) => expireGrace(match, playerId, now, random) });
  }
  return timers.sort((x, y) => x.at - y.at);
}

function waitForNextTimer(sim: Sim): void {
  const [next] = timersOf(sim);
  assert.ok(next, 'a match in progress always has a timer that moves it on');
  sim.now = Math.max(sim.now, next.at);
  const { turn } = sim.match;
  const isAutoPick = next.label.endsWith('times out');
  if (isAutoPick) {
    count(sim.coverage, 'auto-pick');
    if (turn?.suggestedCard) count(sim.coverage, 'auto-pick of the suggested card');
  }
  const suggested = turn?.suggestedCard?.characterId;
  const picksBefore = sim.match.selections.length;
  act(sim, next.label, { ok: true, changed: true }, () => next.fire(sim.now));
  if (isAutoPick && suggested !== undefined) {
    assert.equal(sim.match.selections.length, picksBefore + 1);
    assert.equal(sim.match.selections.at(-1)?.character.characterId, suggested, 'the suggested card is taken');
  }
  if (next.label === 'the look ends' && sim.match.turn?.deadlineAt === null) count(sim.coverage, 'turn that starts paused');
}

function fireEarly(sim: Sim): void {
  const timer = pickOne(sim, timersOf(sim).filter(({ at }) => at > sim.now));
  if (!timer) return;
  count(sim.coverage, 'early timer');
  const code = timer.label.endsWith('runs out') ? 'GRACE_NOT_OVER' : 'TURN_NOT_DUE';
  act(sim, `${timer.label}, too early`, { ok: false, code }, () => timer.fire(timer.at - 1));
}

// --- Rules --------------------------------------------------------------------------

/** The sides that take turns: the two teams, or the two players. */
const sidesOf = (match: Match): string[][] => {
  const [first] = match.players;
  return first?.team === null ? match.players.map(({ playerId }) => [playerId]) : [1, 2].map((team) => match.players.filter((player) => player.team === team).map(({ playerId }) => playerId));
};
const picksOf = (match: Match, side: string[]) => match.selections.filter(({ playerId }) => side.includes(playerId)).length;

function checkRules({ match }: Sim): void {
  const turnIds = match.selections.map(({ turnId }) => turnId);
  assert.ok(turnIds.every((turnId, index) => index === 0 || turnId > (turnIds[index - 1] ?? 0)), 'no turn takes two picks');

  const taken = match.selections.map(({ character }) => character.characterId);
  assert.equal(new Set(taken).size, taken.length, 'no card is taken twice');
  assert.ok(taken.every((id) => match.openCards.includes(id)), 'only open cards are taken');
  assert.equal(match.openCards.length, 30);

  for (const { playerId } of match.players) {
    const keys = match.selections.filter((pick) => buildOf(match, playerId).includes(pick.playerId)).map(({ attributeKey }) => attributeKey);
    assert.equal(new Set(keys).size, keys.length, 'no attribute is filled twice in a build');
  }

  const sides = sidesOf(match);
  const [one = 0, two = 0] = sides.map((side) => picksOf(match, side));
  assert.ok(Math.abs(one - two) <= 1, `the sides take turns (${one} and ${two} picks)`);

  if (match.lookEndsAt !== null) {
    assert.equal(match.status, 'in_progress');
    assert.equal(match.turn, null, 'nobody plays during the look');
    assert.equal(match.selections.length, 0);
  }

  const { turn } = match;
  if (match.status !== 'in_progress') {
    assert.equal(turn, null);
    assert.equal(match.lookEndsAt, null);
    assert.ok(match.results);
    return;
  }
  if (!turn) {
    assert.ok(match.lookEndsAt !== null, 'a match in progress has a turn, or everyone is looking at the cards');
    return;
  }
  assert.equal(turn.character, null, 'no card is dealt');
  const picker = findPlayer(match, turn.playerId);
  assert.equal(picker.status, 'active');
  assert.ok(!hasFullProfile(match, turn.playerId));
  if (picker.connection === 'reconnecting' && !turn.pauseUsed) assert.fail('a turn of a player who is away is paused');

  // While both sides still play, the side with fewer picks has the turn, the starting side when equal.
  const playing = sides.map((side) => side.some((id) => findPlayer(match, id).status === 'active'));
  if (playing.every(Boolean)) {
    const pickerSide = sides.findIndex((side) => side.includes(turn.playerId));
    const starterSide = sides.findIndex((side) => side.includes(match.order[0] ?? ''));
    const mine = picksOf(match, sides[pickerSide] ?? []);
    const theirs = picksOf(match, sides[1 - pickerSide] ?? []);
    assert.ok(mine < theirs || (mine === theirs && pickerSide === starterSide), 'the right side has the turn');
  }

  if (turn.suggestedCard) {
    const { playerId, characterId } = turn.suggestedCard;
    const suggester = findPlayer(match, playerId);
    assert.ok(suggester.team !== null && suggester.team === picker.team && playerId !== picker.playerId, 'only a teammate suggests');
    assert.ok(freeCards(match).includes(characterId), 'only a card that is still open is suggested');
  }
}

function checkResults(sim: Sim): void {
  const { match } = sim;
  const { results } = match;
  assert.ok(results);
  count(sim.coverage, results.endReason);
  const active = match.players.filter(({ status }) => status === 'active');

  if (results.endReason === 'completed') {
    assert.ok(active.every(({ playerId }) => hasFullProfile(match, playerId)), 'every build is full');
    // Teammates share a build, so each side has one score.
    const sideScores = sidesOf(match).map(([builder = '']) => scoreOf(match, builder));
    for (const { playerId, rank, score } of results.ranking) {
      if (rank === null) continue; // a player who forfeited
      assert.equal(score, scoreOf(match, playerId));
      assert.ok(Number.isInteger(score), 'scores are whole numbers');
      const betterSides = sideScores.filter((other) => other > (score ?? 0)).length;
      assert.equal(rank, 1 + betterSides, 'the higher score wins, and equal scores draw');
    }
  } else {
    assert.ok(results.ranking.every(({ score }) => score === null), 'no scores without a full match');
  }
  if (results.endReason === 'walkover') {
    assert.deepEqual([...results.winnerIds].sort(), active.map(({ playerId }) => playerId).sort());
  }
  if (results.endReason === 'abandoned') assert.deepEqual(results.winnerIds, []);
}

function count(coverage: Map<string, number>, situation: string): void {
  coverage.set(situation, (coverage.get(situation) ?? 0) + 1);
}
