// The Clash: after the last pick, the attributes are fought one by one. In each round the
// side whose character has the highest rating for that attribute gets a point. With 3 or 4
// players the best of them all gets it, and when the best rating is shared nobody does.
// Most rounds won wins the match, then the higher score (see winRules/clash.ts).
//
// The ratings stay here. What leaves is only who got the point and a label for how close
// it was, worked out from the gap between the winner's rating and the next best one.
// These rules know nothing about rooms, sockets or the clock: the time and the random
// function are passed in.

import { clashLabels, clashTiming } from '../config/game.ts';
import { isTeamMatch, picksOf, type ClashLabelKey, type ClashRound, type Match, type RandomInt } from './match.ts';

/** A side of the Clash: one player, or a team that builds one character together. */
export type ClashSide = {
  /** A team's players are all here, also one who forfeited, because their picks count. */
  playerIds: string[];
  /** Whose build to read: the player's own, or any player of the team. */
  builderId: string;
};

/** The Clash while it runs. Its rounds, in the order they are fought, are in the match's results. */
export type Clash = {
  /** The round on show, from 0. */
  round: number;
  /** look: the attribute and the characters. result: who got the point, the label and the points. */
  phase: 'look' | 'result';
  /** When this phase ends. */
  phaseEndsAt: number;
  /** Who pressed Skip. */
  skippedIds: string[];
  /** When it ended. Null while it runs. */
  endedAt: number | null;
};

const isActive = (match: Match, playerId: string): boolean =>
  match.players.some((player) => player.playerId === playerId && player.status === 'active');

/**
 * The sides that take part: every player still in the match, or every team with a player
 * still in it. Players who forfeited don't take part, but a team keeps their picks.
 */
export function clashSides(match: Match): ClashSide[] {
  if (!isTeamMatch(match)) {
    return match.players.filter(({ status }) => status === 'active').map(({ playerId }) => ({ playerIds: [playerId], builderId: playerId }));
  }
  return ([1, 2] as const)
    .map((team) => match.players.filter((player) => player.team === team).map(({ playerId }) => playerId))
    .filter((playerIds) => playerIds.some((playerId) => isActive(match, playerId)))
    .map((playerIds) => ({ playerIds, builderId: playerIds[0]! }));
}

/** How close a round was. The first label whose `from` the gap reaches. */
export function labelFor(gap: number): ClashLabelKey {
  const label = clashLabels.find(({ from }) => gap >= from);
  if (!label) throw new Error('A Clash gap is never below 0.');
  return label.key;
}

/** Every round, in the order of the attributes. Only after a match played to the end. */
export function fightRounds(match: Match): ClashRound[] {
  const sides = clashSides(match);
  return match.attributes.map(({ key }) => {
    const ratings = sides.map(({ builderId }) => picksOf(match, builderId).find(({ attributeKey }) => attributeKey === key)?.rating ?? 0);
    const [best = 0, next = 0] = [...ratings].sort((a, b) => b - a);
    // A shared best rating has a gap of 0, so nobody gets the point.
    const gap = best - next;
    const winner = gap > 0 ? sides[ratings.indexOf(best)] : undefined;
    return { attributeKey: key, wonBy: winner ? [...winner.playerIds] : [], label: labelFor(gap) };
  });
}

/**
 * For a flag on a pick after a Clash: the characters it was up against in its round, and how
 * close the round was. Null for a pick that wasn't fought, such as a forfeited player's.
 */
export function findClashOpponents(match: Match, playerId: string, attributeKey: string): { againstIds: string[]; label: ClashLabelKey } | null {
  const round = match.results?.rounds?.find((candidate) => candidate.attributeKey === attributeKey);
  const sides = clashSides(match);
  const own = sides.find(({ playerIds }) => playerIds.includes(playerId));
  if (!round || !own) return null;
  const againstIds = sides
    .filter((side) => side !== own)
    .flatMap(({ builderId }) => picksOf(match, builderId).filter((pick) => pick.attributeKey === attributeKey))
    .map(({ character }) => character.characterId);
  return { againstIds, label: round.label };
}

/** How many of these rounds the side with this player won. */
export const countRoundsWon = (rounds: ClashRound[], playerId: string): number =>
  rounds.filter(({ wonBy }) => wonBy.includes(playerId)).length;

/**
 * Whether the match is decided after these points, with this many rounds still to fight:
 * one side leads, and nobody else can catch up or even draw level. Equal rounds are decided
 * by the score, which nobody sees yet, so a draw in rounds keeps it open.
 */
function isDecided(points: number[], roundsLeft: number): boolean {
  const top = Math.max(...points);
  if (points.filter((value) => value === top).length > 1) return false;
  return points.every((value) => value === top || value + roundsLeft < top);
}

/**
 * The order the rounds are fought in, so that the result stays open as long as possible.
 *
 * Only who won each round matters here, so the rounds become a list of outcomes: a side, or
 * nobody. Every distinct order of those outcomes is tried, and each gets the round after
 * which the match is decided (or one past the end, if it never is before the results). One of
 * the orders decided latest is chosen at random, and the rounds with the same outcome are
 * shuffled into its places. Random matters: a fixed pattern, such as the side behind always
 * winning the next round, would let players guess what comes.
 *
 * With 10 rounds and 4 sides that is at most 113,400 orders, a few milliseconds.
 */
export function orderRounds(rounds: ClashRound[], sides: ClashSide[], randomInt: RandomInt): ClashRound[] {
  const nobody = sides.length;
  const outcomeOf = ({ wonBy }: ClashRound) => {
    const side = sides.findIndex(({ playerIds }) => wonBy.length > 0 && playerIds.every((playerId) => wonBy.includes(playerId)));
    return side === -1 ? nobody : side;
  };
  const counts = new Array<number>(sides.length + 1).fill(0);
  for (const round of rounds) counts[outcomeOf(round)]! += 1;
  const total = rounds.length;

  // Walks every distinct order, depth first, always in the same order, and calls visit
  // with each full order and the round after which it is decided.
  const order: number[] = [];
  const points = new Array<number>(sides.length).fill(0);
  function walk(decidedAt: number | null, visit: (decidedAt: number) => boolean): boolean {
    if (order.length === total) return visit(decidedAt ?? total + 1);
    for (let outcome = 0; outcome < counts.length; outcome += 1) {
      if (counts[outcome] === 0) continue;
      counts[outcome]! -= 1;
      if (outcome !== nobody) points[outcome]! += 1;
      order.push(outcome);
      const decided = decidedAt ?? (isDecided(points, total - order.length) ? order.length : null);
      const isDone = walk(decided, visit);
      order.pop();
      if (outcome !== nobody) points[outcome]! -= 1;
      counts[outcome]! += 1;
      if (isDone) return true;
    }
    return false;
  }

  // First the latest round any order can stay open to, and how many orders reach it.
  let latest = 0;
  let howMany = 0;
  walk(null, (decidedAt) => {
    if (decidedAt > latest) [latest, howMany] = [decidedAt, 0];
    if (decidedAt === latest) howMany += 1;
    return false;
  });
  // Then one of them, at random.
  let wanted = randomInt(howMany);
  let chosen: number[] = [];
  walk(null, (decidedAt) => {
    if (decidedAt !== latest) return false;
    if (wanted > 0) {
      wanted -= 1;
      return false;
    }
    chosen = [...order];
    return true;
  });

  // The rounds of each outcome, shuffled, fill that outcome's places in turn.
  const byOutcome = counts.map((_, outcome) => shuffle(rounds.filter((round) => outcomeOf(round) === outcome), randomInt));
  return chosen.map((outcome) => byOutcome[outcome]!.shift()!);
}

/** Fisher–Yates, as the deck uses. */
function shuffle<T>(items: T[], randomInt: RandomInt): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = randomInt(index + 1);
    [copy[index], copy[other]] = [copy[other]!, copy[index]!];
  }
  return copy;
}

/**
 * Starts the Clash of a match played to the end: puts its rounds in the order they are
 * fought, and shows the first.
 */
export function startClash(match: Match, now: number, randomInt: RandomInt): Clash {
  const { results } = match;
  if (!results?.rounds) throw new Error('A Clash needs the rounds of a match played to the end.');
  results.rounds = orderRounds(results.rounds, clashSides(match), randomInt);
  return { round: 0, phase: 'look', phaseEndsAt: now + clashTiming.lookMs, skippedIds: [], endedAt: null };
}

/**
 * The phase's time is up: the round's result shows, or the next round starts. Returns true
 * when the last round's result has been shown, and the Clash is over.
 */
export function advanceClash(clash: Clash, roundCount: number, now: number): boolean {
  if (clash.phase === 'look') {
    clash.phase = 'result';
    clash.phaseEndsAt = now + clashTiming.resultMs;
    return false;
  }
  if (clash.round + 1 >= roundCount) return true;
  clash.round += 1;
  clash.phase = 'look';
  clash.phaseEndsAt = now + clashTiming.lookMs;
  return false;
}

/** Everyone still in the match takes part, and may press Skip. */
export const isInClash = (match: Match, playerId: string): boolean => isActive(match, playerId);

/** Records a Skip. Returns false if the player had already pressed it. */
export function skipClash(clash: Clash, playerId: string): boolean {
  if (clash.skippedIds.includes(playerId)) return false;
  clash.skippedIds.push(playerId);
  return true;
}

/** Every connected player still in the match has pressed Skip. Someone away doesn't hold it up. */
export function isClashSkipped(clash: Clash, match: Match): boolean {
  const here = match.players.filter(({ status, connection }) => status === 'active' && connection === 'connected');
  return here.length > 0 && here.every(({ playerId }) => clash.skippedIds.includes(playerId));
}

/** After a server restart, the round on show starts again from its look, with the points so far. */
export function restartRound(clash: Clash, now: number): void {
  clash.phase = 'look';
  clash.phaseEndsAt = now + clashTiming.lookMs;
}

/** Only a match played to the end by at least two sides, whose way to win has a Clash. */
export const shouldHoldClash = (match: Match): boolean =>
  match.status === 'finished' && match.results?.endReason === 'completed' && match.results.rounds !== null;
