// Plays thousands of random Bid wars of both sizes, with good and bad requests, early and
// late timers, suggestions, drops, returns, leaves and restarts. After every step the rules
// must hold: coins only go down by the winning bid, no card comes twice, both sides always
// have as many picks, and every match ends.

import type { RoundChoice } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { completeStep, setBid, suggestChoice } from '../../src/domain/bidWar.ts';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer, resumeAfterRestart } from '../../src/domain/connection.ts';
import { findPlayer, hasFullProfile, picksOf, unfilledAttributes, type ActionResult, type DraftCharacter, type Match, type RandomInt } from '../../src/domain/match.ts';
import { startMatch } from '../../src/domain/turns.ts';
import { startTime } from './helpers.ts';
import { seededRandom } from './simulateMatch.ts';

const matches = 3_000;
const minimumTimes = 25;
const mustHappen = [
  ...['1 against 1', '2 against 2', 'completed', 'walkover', 'abandoned'],
  ...['bid', 'pick', 'place', 'equal bids', 'side with no coins', 'both with no coins', 'last look'],
  ...['BID_TOO_HIGH', 'ALREADY_LOCKED', 'NOT_YOUR_TURN', 'NOT_TEAMMATE', 'TURN_ENDED', 'ATTRIBUTE_FILLED', 'repeated'],
  ...['step timed out', 'step that starts paused', 'early timer', 'restart', 'teammate takes over', 'hidden anime'],
];

type Sim = { match: Match; now: number; random: RandomInt; coverage: Map<string, number>; log: string[]; last: Parameters<typeof completeStep>[1] | null };

test(`${matches} random Bid wars follow every rule`, () => {
  const coverage = new Map<string, number>();
  for (let seed = 1; seed <= matches; seed += 1) {
    const sim = setUp(seed, coverage);
    try {
      play(sim);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Bid war ${seed} broke a rule: ${reason}\nLast steps: ${sim.log.slice(-12).join(' | ')}`, { cause: error });
    }
  }
  const rare = mustHappen.filter((situation) => (coverage.get(situation) ?? 0) < minimumTimes);
  assert.deepEqual(rare, [], 'These situations came up too rarely to prove anything');
});

function setUp(seed: number, coverage: Map<string, number>): Sim {
  const random = seededRandom(seed);
  const hasTeams = random(2) === 1;
  count(coverage, hasTeams ? '2 against 2' : '1 against 1');
  const players = (hasTeams ? ['a', 'b', 'c', 'd'] : ['a', 'b']).map((playerId, seat) => ({ playerId, seat, team: hasTeams ? (seat < 2 ? (1 as const) : (2 as const)) : null }));
  const list = Array.from({ length: 3 + random(8) }, (_, index) => ({ key: `a${index}`, name: `A${index}`, description: '', weight: 10 }));
  const pool: DraftCharacter[] = Array.from({ length: 30 + random(16) }, (_, index) => ({
    slug: `c${index}`,
    name: `C${index}`,
    title: '',
    anime: `X${index % 4}`,
    imageUrl: '',
    ratings: Object.fromEntries(list.map(({ key }) => [key, random(101)])),
    ratingVersion: 1,
  }));
  const match = startMatch({ mode: 'bid-war', players, attributes: list, pool, turnSeconds: 10 + 5 * random(3) }, startTime, random);
  return { match, now: startTime, random, coverage, log: [], last: null };
}

const actions = [
  { weight: 40, run: choose },
  { weight: 10, run: chooseWrongly },
  { weight: 8, run: setAmount },
  { weight: 8, run: suggest },
  { weight: 3, run: drop },
  { weight: 5, run: comeBack },
  { weight: 1, run: leave },
  { weight: 10, run: nextTimer },
  { weight: 3, run: fireEarly },
  { weight: 1, run: restart },
];
const totalWeight = actions.reduce((sum, { weight }) => sum + weight, 0);

function play(sim: Sim): void {
  const { match } = sim;
  let before = snapshot(match);
  for (let step = 0; match.status === 'in_progress'; step += 1) {
    assert.ok(step < 4_000, 'the match never ended');
    if (step >= 2_000) nextTimer(sim);
    else {
      let roll = sim.random(totalWeight);
      actions.find(({ weight }) => (roll -= weight) < 0)?.run(sim);
    }
    checkRules(sim, before);
    before = snapshot(match);
  }
  const { results } = match;
  assert.ok(results);
  count(sim.coverage, results.endReason);
  assert.equal(match.round, null);
  if (results.endReason === 'completed') {
    for (const { playerId } of match.players) assert.ok(hasFullProfile(match, playerId));
    assert.equal(match.selections.length, 2 * match.attributes.length);
  }
  const late = completeStep(match, { source: 'manual', stepId: 99, playerId: 'a', choice: { step: 'bid', amount: 0 } }, sim.now, sim.random);
  assert.deepEqual(late, { ok: false, code: 'GAME_NOT_ACTIVE' });
}

const snapshot = ({ round, selections }: Match) => ({ stepId: round?.stepId ?? 0, coins: round?.sides.map(({ coins }) => coins) ?? [], picks: selections.length });
const pickOne = <Item>(sim: Sim, items: Item[]): Item | undefined => items[sim.random(items.length)];

function act(sim: Sim, label: string, expected: ActionResult | null, run: () => ActionResult): void {
  sim.log.push(label);
  const result = run();
  if (expected) assert.deepEqual(result, expected, label);
  if (!result.ok) count(sim.coverage, result.code);
}

const roundOf = ({ match }: Sim) => {
  assert.ok(match.round, 'a match in progress has a round');
  return match.round;
};

/** Something this side may do now. Bids are often everything, so that sides run out of coins. */
function validChoice(sim: Sim, playerId: string, coins: number): RoundChoice {
  const { step } = roundOf(sim);
  if (step === 'bid') return { step, amount: sim.random(3) === 0 ? coins : sim.random(Math.min(coins, 6) + 1) };
  if (step === 'pick') return { step, card: sim.random(2) === 0 ? 'open' : 'face-down' };
  return { step, attributeKey: pickOne(sim, unfilledAttributes(sim.match, playerId))?.key ?? '' };
}

function choose(sim: Sim): void {
  const { match, random } = sim;
  const { sides, stepId, step } = roundOf(sim);
  const side = pickOne(sim, sides.filter(({ isDone, playerId }) => !isDone && findPlayer(match, playerId).connection === 'connected'));
  if (!side) return;
  const choice = validChoice(sim, side.playerId, side.coins);
  count(sim.coverage, step);
  const request = { source: 'manual', stepId, playerId: side.playerId, choice } as const;
  act(sim, `${side.playerId} ${JSON.stringify(choice)}`, { ok: true, changed: true }, () => completeStep(match, request, sim.now, random));
  sim.last = request;
}

function chooseWrongly(sim: Sim): void {
  const { match, random } = sim;
  const round = roundOf(sim);
  const { sides, stepId, step } = round;
  const side = pickOne(sim, [...sides]);
  if (!side) return;
  const ask = (code: string, playerId: string, choice: RoundChoice, id = stepId) =>
    act(sim, code, { ok: false, code } as ActionResult, () => completeStep(match, { source: 'manual', stepId: id, playerId, choice }, sim.now, random));
  const roll = random(5);
  if (roll === 0) return ask('NOT_YOUR_TURN', 'nobody', validChoice(sim, side.playerId, side.coins));
  if (roll === 1) return ask('TURN_ENDED', 'nobody', { step: 'bid', amount: 0 }, stepId + 1 + random(5));
  // Much later, a repeated bid or pick is only too old, which is as harmless.
  if (roll === 2 && sim.last && stepId - sim.last.stepId <= 1 && match.players.some(({ playerId, status }) => playerId === (sim.last as { playerId?: string }).playerId && status === 'active')) {
    const { last } = sim;
    // The newest request again changes nothing, whether its step is over or not.
    count(sim.coverage, 'repeated');
    return act(sim, 'repeated', { ok: true, changed: false }, () => completeStep(match, last, sim.now, random));
  }
  if (step === 'bid' && !side.isDone) return ask('BID_TOO_HIGH', side.playerId, { step, amount: side.coins + 1 });
  if (step === 'bid' && side.isDone) return ask('ALREADY_LOCKED', side.playerId, { step, amount: side.bid + 1 });
  if (step === 'place' && !side.isDone) {
    const [filled] = picksOf(match, side.playerId);
    if (filled) ask('ATTRIBUTE_FILLED', side.playerId, { step, attributeKey: filled.attributeKey });
  }
}

function setAmount(sim: Sim): void {
  const { sides, step, stepId } = roundOf(sim);
  const side = pickOne(sim, sides.filter(({ isDone }) => !isDone));
  if (step !== 'bid' || !side) return;
  const amount = sim.random(side.coins + 1);
  act(sim, `${side.playerId} sets ${amount}`, { ok: true, changed: side.bid !== amount }, () => setBid(sim.match, { stepId, playerId: side.playerId, amount }));
}

function suggest(sim: Sim): void {
  const { match } = sim;
  const { sides, stepId } = roundOf(sim);
  const side = pickOne(sim, [...sides]);
  const someone = pickOne(sim, match.players);
  if (!side || !someone) return;
  const choice = sim.random(4) === 0 ? null : validChoice(sim, someone.playerId, side.coins);
  const own = sides.find(({ playerId }) => playerId !== someone.playerId && someone.team !== null && findPlayer(match, playerId).team === someone.team);
  const isTeammate = own !== undefined && someone.status === 'active';
  act(sim, `${someone.playerId} suggests`, isTeammate ? null : { ok: false, code: 'NOT_TEAMMATE' }, () => suggestChoice(match, { stepId, playerId: someone.playerId, choice }));
}

function drop(sim: Sim): void {
  const player = pickOne(sim, sim.match.players.filter(({ connection }) => connection === 'connected'));
  if (player) act(sim, `${player.playerId} drops`, { ok: true, changed: true }, () => disconnectPlayer(sim.match, player.playerId, sim.now));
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
  const hadRound = roundOf(sim).sides.some(({ playerId }) => playerId === player.playerId);
  act(sim, `${player.playerId} leaves`, null, () => leaveMatch(sim.match, player.playerId, sim.now, sim.random));
  if (hadRound && sim.match.round && !sim.match.round.sides.some(({ playerId }) => playerId === player.playerId)) count(sim.coverage, 'teammate takes over');
}

function restart(sim: Sim): void {
  count(sim.coverage, 'restart');
  act(sim, 'restart', { ok: true, changed: true }, () => resumeAfterRestart(sim.match, sim.now));
}

type Timer = { at: number; label: string; fire: (now: number) => ActionResult };
function timersOf({ match, random }: Sim): Timer[] {
  const timers: Timer[] = [];
  const { round } = match;
  if (round && round.deadlineAt !== null) {
    const { stepId } = round;
    timers.push({ at: round.deadlineAt, label: 'step timed out', fire: (now) => completeStep(match, { source: 'auto', stepId }, now, random) });
  }
  for (const { playerId, graceEndsAt } of match.players) {
    if (graceEndsAt !== null) timers.push({ at: graceEndsAt, label: `${playerId}’s time runs out`, fire: (now) => expireGrace(match, playerId, now, random) });
  }
  return timers.sort((x, y) => x.at - y.at);
}

function nextTimer(sim: Sim): void {
  const [next] = timersOf(sim);
  assert.ok(next, 'a match in progress always has a timer that moves it on');
  sim.now = Math.max(sim.now, next.at);
  count(sim.coverage, next.label);
  act(sim, next.label, { ok: true, changed: true }, () => next.fire(sim.now));
}

function fireEarly(sim: Sim): void {
  const timer = pickOne(sim, timersOf(sim).filter(({ at }) => at > sim.now));
  if (!timer) return;
  count(sim.coverage, 'early timer');
  const code = timer.label === 'step timed out' ? 'TURN_NOT_DUE' : 'GRACE_NOT_OVER';
  act(sim, `${timer.label}, too early`, { ok: false, code }, () => timer.fire(timer.at - 1));
}

function checkRules(sim: Sim, before: ReturnType<typeof snapshot>): void {
  const { match, coverage } = sim;
  const cards = match.selections.map(({ character }) => character.characterId);
  assert.equal(new Set(cards).size, cards.length, 'no character is placed twice');
  assert.equal(new Set(match.selections.map(({ turnId }) => turnId)).size, cards.length, 'every pick has its own number');
  assert.equal(cards.length % 2, 0, 'both sides place at the same moment');
  assert.equal(match.turn, null);
  const { round } = match;
  if (match.status !== 'in_progress') return assert.equal(round, null);
  assert.ok(round);
  assert.equal(cards.length, 2 * (round.number - 1));
  assert.ok(round.number <= match.attributes.length);
  assert.ok(!cards.includes(round.open.slug) && !cards.includes(round.faceDown.slug) && round.open.slug !== round.faceDown.slug, 'new cards every round');
  assert.ok(round.stepId >= before.stepId, 'steps only go forward');
  assert.ok((round.deadlineAt === null) !== (round.pausedRemainingMs === null), 'the step runs or is paused');
  assert.equal(round.sides.some(({ pause }) => pause === 'holding'), round.deadlineAt === null, 'it is paused only while a side holds it');

  for (const [index, side] of round.sides.entries()) {
    assert.ok(Number.isInteger(side.coins) && side.coins >= 0 && side.coins <= (before.coins[index] ?? 100), 'coins never come back');
    assert.equal(unfilledAttributes(match, side.playerId).length, match.attributes.length - round.number + 1);
    if (round.step === 'bid') assert.ok(side.bid <= side.coins);
    if (side.coins === 0 && round.step === 'bid') {
      count(coverage, 'side with no coins');
      assert.ok(side.isDone && side.bid === 0);
    }
    if (side.isDone) assert.equal(side.suggestion, null);
    if (side.pause === 'holding') assert.equal(findPlayer(match, side.playerId).connection, 'reconnecting');
  }
  if (round.stepId !== before.stepId) {
    if (round.deadlineAt === null) count(coverage, 'step that starts paused');
    if (round.hint === null) count(coverage, 'hidden anime');
    if (round.step === 'place' && round.number === match.attributes.length) count(coverage, 'last look');
    if (round.step === 'pick') {
      assert.ok(round.first !== null);
      const winner = round.sides[round.first];
      const loser = round.sides[round.first === 0 ? 1 : 0];
      assert.equal(round.isTie, winner.bid === loser.bid);
      assert.ok(winner.bid >= loser.bid);
      if (round.isTie) count(coverage, 'equal bids');
      if (before.stepId === round.stepId - 1) {
        assert.equal(winner.coins, (before.coins[round.first] ?? 0) - winner.bid, 'the winner pays their bid');
        assert.equal(loser.coins, before.coins[round.first === 0 ? 1 : 0], 'the loser pays nothing');
      } else count(coverage, 'both with no coins');
    }
  }
}

function count(coverage: Map<string, number>, situation: string): void {
  coverage.set(situation, (coverage.get(situation) ?? 0) + 1);
}
