// The rounds of a Bid war. Each round has three steps:
//
//   bid    both sides set an amount in secret and lock it in
//   pick   the higher bid pays, and takes the open card or the face-down one
//   place  the face-down card has turned over, and both sides place theirs at once
//
// PRIVATE until the moment named: the face-down card until the pick, a bid until both are
// locked in, and a slot until both sides have placed. publicView.ts leaves them out until
// then, and sideView.ts shows a side only its own.

import { bidWarSettings } from '../config/game.ts';
import { deal, keptAwayAt } from './deck.ts';
import {
  buildOf,
  findPlayer,
  isTeamMatch,
  unfilledAttributes,
  type ActionResult,
  type DraftCharacter,
  type Match,
  type RandomInt,
  type Round,
  type RoundSide,
} from './match.ts';
import { modeOf } from './modes/index.ts';
import { playersOf } from './modes/sides.ts';
import { recordPick } from './picks.ts';
import { finishIfOver } from './results.ts';
import type { RoundCard, RoundChoice, RoundStep } from '@anime-draft/shared';

const changed: ActionResult = { ok: true, changed: true };
const unchanged: ActionResult = { ok: true, changed: false };
const refuse = (code: Extract<ActionResult, { ok: false }>['code']): ActionResult => ({ ok: false, code });

const steps: RoundStep[] = ['bid', 'pick', 'place'];
/** The number of a round's step in the whole match, from 1. */
const stepIdOf = (round: number, step: RoundStep) => (round - 1) * steps.length + steps.indexOf(step) + 1;

/** One round for each attribute. */
export const roundCountOf = (match: Match): number => match.attributes.length;

const isLastRound = (match: Match, round: Round) => round.number === roundCountOf(match);

// --- Starting a round -----------------------------------------------------------

/** The first round of a match. Both sides get their coins. */
export function startFirstRound(match: Match, now: number, randomInt: RandomInt): void {
  const [starterId = ''] = match.order;
  const otherId = match.players.find(({ playerId }) => !buildOf(match, starterId).includes(playerId))?.playerId;
  if (otherId === undefined) throw new Error('A Bid war needs two sides.');
  startRound(match, 1, [newSide(starterId, bidWarSettings.coins), newSide(otherId, bidWarSettings.coins)], now, randomInt);
}

const newSide = (playerId: string, coins: number): RoundSide => ({
  playerId,
  coins,
  bid: 0,
  slot: null,
  isAutoSlot: false,
  isDone: false,
  suggestion: null,
  pause: 'unused',
});

function startRound(match: Match, number: number, [one, two]: Round['sides'], now: number, randomInt: RandomInt): void {
  const open = deal(match, randomInt);
  const faceDown = deal(match, randomInt);
  const sideOf = ({ playerId, coins }: RoundSide) => newSide(findPlayerOfRound(match, playerId, number), coins);
  match.round = {
    stepId: 0, // beginStep sets it
    number,
    step: 'bid',
    deadlineAt: null,
    pausedRemainingMs: null,
    open,
    faceDown,
    hint: findHint(match, faceDown, number),
    sides: [sideOf(one), sideOf(two)],
    first: null,
    isTie: false,
    taken: null,
  };
  beginStep(match, match.round, 'bid', now);
  // With no coins on either side there is nothing to bid.
  if (match.round.sides.every(({ isDone }) => isDone)) finishStep(match, match.round, now, randomInt);
}

/** In a team the two players take turns by round. A player who forfeited leaves theirs to their teammate. */
function findPlayerOfRound(match: Match, playerId: string, number: number): string {
  const { team } = findPlayer(match, playerId);
  if (team === null) return playerId;
  const players = playersOf(match, team);
  const planned = players[(number - 1) % players.length];
  const next = planned?.status === 'active' ? planned : players.find(({ status }) => status === 'active');
  return (next ?? planned)?.playerId ?? playerId;
}

/**
 * The anime shown on this round's face-down card, or null for "?". It counts the characters
 * it could be: those that haven't appeared in this match, and that a rematch's deck doesn't
 * keep away from its first cards. An anime with too few of them would give the card away, so
 * it says "?". If all of those together are too few as well, the next smallest anime says
 * "?" too, until there are enough.
 */
export function findHint(match: Match, faceDown: DraftCharacter, round: number): string | null {
  const { hintFrom } = bidWarSettings;
  const possible = new Set([...match.deck, faceDown.slug]);
  // The face-down card is the second one that its round takes from the deck.
  for (const slug of keptAwayAt(2 * round, match)) possible.delete(slug);
  const counts = new Map<string, number>();
  for (const { slug, anime } of match.pool) if (possible.has(slug)) counts.set(anime, (counts.get(anime) ?? 0) + 1);

  const bySize = [...counts].sort(([a, inA], [b, inB]) => inA - inB || a.localeCompare(b, 'en'));
  const hidden = new Set<string>();
  let hiddenCount = 0;
  for (const [anime, count] of bySize) {
    const isTooFew = hiddenCount > 0 && hiddenCount < hintFrom;
    if (count >= hintFrom && !isTooFew) break;
    hidden.add(anime);
    hiddenCount += count;
  }
  return hidden.has(faceDown.anime) ? null : faceDown.anime;
}

// --- The steps ------------------------------------------------------------------

/** Starts a step with a full clock. It starts paused if a player it waits for is away. */
function beginStep(match: Match, round: Round, step: RoundStep, now: number): void {
  round.step = step;
  round.stepId = stepIdOf(round.number, step);
  const isShowing = isLastLook(match, round);
  for (const [index, side] of round.sides.entries()) {
    side.suggestion = null;
    side.pause = 'unused';
    side.isDone = step === 'bid' ? side.coins === 0 : step === 'pick' ? index !== round.first : isShowing;
    // Everyone has one slot left, so there is nothing to choose.
    if (isShowing) side.slot = unfilledAttributes(match, side.playerId)[0]?.key ?? null;
  }
  round.deadlineAt = now + fullTime(match, round);
  round.pausedRemainingMs = null;
  for (const side of round.sides) holdIfAway(match, round, side, now);
}

/** The last cards are only shown for a moment, before the server places them. Nobody chooses, so late clicks need no extra time. */
export const isLastLook = (match: Match, round: Round): boolean => round.step === 'place' && isLastRound(match, round);
const fullTime = (match: Match, round: Round) => (isLastLook(match, round) ? bidWarSettings.lastLookMs : match.turnMs);

/** Every side is done, or the time is up and the server has chosen for the others. */
function finishStep(match: Match, round: Round, now: number, randomInt: RandomInt): void {
  if (round.step === 'bid') {
    const [one, two] = round.sides;
    round.isTie = one.bid === two.bid;
    round.first = round.isTie ? (randomInt(2) === 0 ? 0 : 1) : one.bid > two.bid ? 0 : 1;
    const winner = round.sides[round.first];
    winner.coins -= winner.bid;
    if (winner.bid > 0 && winner.coins === 0) {
      for (const playerId of buildOf(match, winner.playerId)) match.broke.push({ playerId, round: round.number });
    }
    beginStep(match, round, 'pick', now);
  } else if (round.step === 'pick') {
    beginStep(match, round, 'place', now);
  } else {
    placeCards(match, round, now);
    if (!finishIfOver(match)) startRound(match, round.number + 1, round.sides, now, randomInt);
  }
}

/** Both cards go into their slots at the same moment. */
function placeCards(match: Match, round: Round, now: number): void {
  for (const [index, side] of round.sides.entries()) {
    const attribute = unfilledAttributes(match, side.playerId).find(({ key }) => key === side.slot);
    if (!attribute) throw new Error('A side has no free slot for its card.');
    const isFirst = index === round.first;
    recordPick(
      match,
      {
        // The first pick has the lower number, so each pick keeps a number of its own.
        turnId: round.number * 2 - (isFirst ? 1 : 0),
        playerId: side.playerId,
        attribute,
        character: cardOf(round, isFirst),
        source: side.isAutoSlot ? 'auto' : 'manual',
      },
      now,
    );
  }
}

/** The first side has the card it took, and the other side the one that was left. */
function cardOf({ taken, open, faceDown }: Round, isFirst: boolean): DraftCharacter {
  return (taken === 'open') === isFirst ? open : faceDown;
}

// --- What players and the timer do -------------------------------------------------

/** A player's request names their choice. The server's timer names nothing. */
export type StepRequest = { source: 'manual'; stepId: number; playerId: string; choice: RoundChoice } | { source: 'auto'; stepId: number };

/**
 * The only way a step of a round ends. Clicks and timeouts both call this.
 * It must never contain an await: that is what stops two bids or picks in one step.
 */
export function completeStep(match: Match, request: StepRequest, now: number, randomInt: RandomInt): ActionResult {
  if (request.source === 'manual' && isAlreadyDone(match, request)) return unchanged;
  const { round } = match;
  if (match.status !== 'in_progress' || !round) return refuse('GAME_NOT_ACTIVE');
  if (request.stepId !== round.stepId) return refuse('TURN_ENDED');

  if (request.source === 'manual') {
    const side = round.sides.find(({ playerId }) => playerId === request.playerId);
    if (!side) return refuse('NOT_YOUR_TURN');
    if (request.choice.step !== round.step) return refuse('TURN_ENDED');
    if (side.isDone) return refuse(round.step === 'pick' ? 'NOT_YOUR_TURN' : 'ALREADY_LOCKED');
    const problem = checkChoice(match, side, request.choice);
    if (problem) return problem;
    choose(round, side, request.choice);
  } else {
    // A resumed step keeps its stepId, so a timer from before the pause gets this far.
    if (round.deadlineAt === null || now < round.deadlineAt) return refuse('TURN_NOT_DUE');
    for (const side of round.sides) if (!side.isDone) chooseFor(match, round, side, randomInt);
  }

  if (round.sides.every(({ isDone }) => isDone)) finishStep(match, round, now, randomInt);
  return changed;
}

/** Why a side can't choose or be suggested this, or null when it can. */
function checkChoice(match: Match, side: RoundSide, choice: RoundChoice): ActionResult | null {
  if (choice.step === 'bid') return choice.amount > side.coins ? refuse('BID_TOO_HIGH') : null;
  if (choice.step === 'pick') return null;
  if (!match.attributes.some(({ key }) => key === choice.attributeKey)) return refuse('UNKNOWN_ATTRIBUTE');
  return unfilledAttributes(match, side.playerId).some(({ key }) => key === choice.attributeKey) ? null : refuse('ATTRIBUTE_FILLED');
}

function choose(round: Round, side: RoundSide, choice: RoundChoice): void {
  if (choice.step === 'bid') side.bid = choice.amount;
  else if (choice.step === 'pick') round.taken = choice.card;
  else side.slot = choice.attributeKey;
  side.isDone = true;
  side.suggestion = null;
}

/**
 * The time ran out. The last amount set counts, and a suggested bid never does. A card or a
 * slot is the teammate's suggestion, or random without one.
 */
function chooseFor(match: Match, round: Round, side: RoundSide, randomInt: RandomInt): void {
  const suggested = side.suggestion?.choice;
  if (round.step === 'bid') choose(round, side, { step: 'bid', amount: side.bid });
  else if (round.step === 'pick') {
    const random: RoundCard = randomInt(2) === 0 ? 'open' : 'face-down';
    choose(round, side, suggested?.step === 'pick' ? suggested : { step: 'pick', card: random });
  } else {
    const slot = suggested?.step === 'place' ? suggested.attributeKey : modeOf(match.mode).autoPick(match, unfilledAttributes(match, side.playerId), randomInt)?.key;
    if (slot === undefined) throw new Error('A side has no attribute left to fill.');
    choose(round, side, { step: 'place', attributeKey: slot });
    side.isAutoSlot = true;
  }
}

/** The same request again, also when it was the one that ended the step. */
function isAlreadyDone(match: Match, { stepId, playerId, choice }: Extract<StepRequest, { source: 'manual' }>): boolean {
  const { round } = match;
  if (choice.step === 'place') {
    const number = Math.ceil(stepId / steps.length);
    const isPlaced = match.selections.some(
      (pick) => Math.ceil(pick.turnId / 2) === number && stepId === stepIdOf(number, 'place') && pick.playerId === playerId && pick.attributeKey === choice.attributeKey,
    );
    if (isPlaced) return true;
  }
  if (!round || stepId !== stepIdOf(round.number, choice.step) || stepId > round.stepId) return false;
  const index = round.sides.findIndex((side) => side.playerId === playerId);
  const side = round.sides[index];
  if (!side) return false;
  const isOver = stepId < round.stepId;
  if (choice.step === 'bid') return (isOver || side.isDone) && side.bid === choice.amount;
  if (choice.step === 'pick') return isOver && index === round.first && round.taken === choice.card;
  return side.isDone && side.slot === choice.attributeKey;
}

/** The amount a player has set so far. It counts if the time runs out, and only their side sees it. */
export function setBid(match: Match, { stepId, playerId, amount }: { stepId: number; playerId: string; amount: number }): ActionResult {
  const { round } = match;
  if (match.status !== 'in_progress' || !round) return refuse('GAME_NOT_ACTIVE');
  if (stepId !== round.stepId || round.step !== 'bid') return refuse('TURN_ENDED');
  const side = round.sides.find((candidate) => candidate.playerId === playerId);
  if (!side) return refuse('NOT_YOUR_TURN');
  if (side.isDone) return refuse('ALREADY_LOCKED');
  if (amount > side.coins) return refuse('BID_TOO_HIGH');
  if (side.bid === amount) return unchanged;
  side.bid = amount;
  return changed;
}

/** In 2 against 2: a teammate suggests a bid, a card or a slot, or takes it back with null. Only their side sees it. */
export function suggestChoice(match: Match, request: { stepId: number; playerId: string; choice: RoundChoice | null }): ActionResult {
  const { round } = match;
  const { stepId, playerId, choice } = request;
  if (match.status !== 'in_progress' || !round) return refuse('GAME_NOT_ACTIVE');
  if (stepId !== round.stepId || (choice && choice.step !== round.step)) return refuse('TURN_ENDED');
  const side = isTeamMatch(match) ? round.sides.find((one) => suggestersOfSide(match, one).includes(playerId)) : undefined;
  if (!side) return refuse('NOT_TEAMMATE');
  if (side.isDone) return refuse(round.step === 'pick' ? 'NOT_YOUR_TURN' : 'ALREADY_LOCKED');
  if (choice === null) {
    if (side.suggestion === null) return unchanged;
    side.suggestion = null;
    return changed;
  }
  const problem = checkChoice(match, side, choice);
  if (problem) return problem;
  if (side.suggestion?.playerId === playerId && JSON.stringify(side.suggestion.choice) === JSON.stringify(choice)) return unchanged;
  side.suggestion = { playerId, choice };
  return changed;
}

export const suggestersOfSide = (match: Match, side: RoundSide): string[] => modeOf(match.mode).suggestersOf(match, side.playerId);

// --- Players who drop, return or leave ------------------------------------------------

/** Stops the clock for a side whose player is away, once in a step, and only while the step waits for them. */
function holdIfAway(match: Match, round: Round, side: RoundSide, now: number): void {
  if (side.isDone || side.pause !== 'unused' || findPlayer(match, side.playerId).connection !== 'reconnecting') return;
  side.pause = 'holding';
  if (round.deadlineAt === null) return; // the other side holds it too
  round.pausedRemainingMs = Math.max(0, round.deadlineAt - now);
  round.deadlineAt = null;
}

/** The clock goes on once no side holds it. */
function letGo(round: Round, side: RoundSide, now: number): void {
  if (side.pause === 'holding') side.pause = 'used';
  if (round.pausedRemainingMs === null || round.sides.some(({ pause }) => pause === 'holding')) return;
  round.deadlineAt = now + round.pausedRemainingMs;
  round.pausedRemainingMs = null;
}

export function dropFromRound(match: Match, playerId: string, now: number): void {
  const side = match.round?.sides.find((one) => one.playerId === playerId);
  if (match.round && side) holdIfAway(match, match.round, side, now);
}

export function returnToRound(match: Match, playerId: string, now: number): void {
  const side = match.round?.sides.find((one) => one.playerId === playerId);
  if (match.round && side) letGo(match.round, side, now);
}

/**
 * A player forfeited, and the match goes on. Their teammate takes over what is left of the
 * round, with the full time if the step still waits for their side. The amount already set
 * stays, because the coins are the team's. With nobody left on the side, the match is
 * waiting for someone on the other side to return and win.
 */
export function replaceInRound(match: Match, playerId: string, now: number): void {
  const { round } = match;
  if (!round) return;
  for (const side of round.sides) {
    // The suggestion of someone who left goes with them.
    if (side.suggestion?.playerId === playerId) side.suggestion = null;
  }
  const side = round.sides.find((one) => one.playerId === playerId);
  if (!side) return;
  side.playerId = findPlayerOfRound(match, playerId, round.number);
  if (side.playerId === playerId) return letGo(round, side, now);
  side.suggestion = null;
  if (side.isDone) return;

  side.pause = 'unused';
  const isHeld = round.sides.some(({ pause }) => pause === 'holding');
  round.deadlineAt = isHeld ? null : now + fullTime(match, round);
  round.pausedRemainingMs = isHeld ? fullTime(match, round) : null;
  holdIfAway(match, round, side, now);
}

/** The server restarted and nobody is connected. The step waits for its players, then has its full time again. */
export function restartStep(match: Match, now: number): void {
  const { round } = match;
  if (!round) return;
  round.deadlineAt = now + fullTime(match, round);
  round.pausedRemainingMs = null;
  for (const side of round.sides) {
    side.pause = 'unused';
    holdIfAway(match, round, side, now);
  }
}
