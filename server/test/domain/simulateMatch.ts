// Plays one random match and checks the rules after every action.
//
// The test keeps its own record of who picked what, who is away, who forfeited,
// whose turn it is and when that turn ends. It compares that record with the match, so a mistake in the rules
// can't hide by being wrong in both places.

import assert from 'node:assert/strict';
import { attributes as realAttributes, lobbyOptions, timing, type Attribute } from '../../src/config/game.ts';
import { disconnectPlayer, expireGrace, leaveMatch, reconnectPlayer } from '../../src/domain/connection.ts';
import type {
  ActionResult,
  DraftCharacter,
  EndReason,
  Match,
  MatchResults,
  RandomInt,
  RuleErrorCode,
  Turn,
} from '../../src/domain/match.ts';
import { completeTurn, startMatch } from '../../src/domain/turns.ts';

/** Counts how often each situation came up, to prove the run was varied enough. */
export type Coverage = Map<string, number>;

const maxSteps = 5_000;

type PlayerRecord = {
  playerId: string;
  forfeited: boolean;
  connection: 'connected' | 'reconnecting' | 'offline';
  graceEndsAt: number | null;
  filled: Set<string>;
};

type PickRecord = {
  turnId: number;
  playerId: string;
  attributeKey: string;
  source: 'manual' | 'auto';
  slug: string;
  rating: number;
};

/** The turn as the test expects it, worked out without looking at the match. */
type TurnRecord = {
  turnId: number;
  playerId: string;
  deadlineAt: number | null;
  pausedRemainingMs: number | null;
  pauseUsed: boolean;
};

type Simulation = {
  match: Match;
  attributes: Attribute[];
  pool: DraftCharacter[];
  randomInt: RandomInt;
  now: number;
  log: string[];
  coverage: Coverage;
  turnMs: number;
  turn: TurnRecord | null; // null once the match should be over
  players: PlayerRecord[]; // in seat order
  picks: PickRecord[];
  pauses: Map<number, number>; // turnId -> how many times it paused
  dealt: string[]; // every character dealt, in order
  snapshot: string | null; // the match as text, kept until something changes it
  endReason: EndReason | null; // fixed once the match ends, whatever happens on the results page
};

/** Mulberry32, a small well-known generator. The same seed always gives the same numbers. */
export function seededRandom(seed: number): RandomInt {
  let state = seed >>> 0;
  return (max) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296) * max);
  };
}

/** The seed decides everything, including the number of players. Returns the list of actions. */
export function simulateMatch(seed: number, coverage: Coverage): string[] {
  const sim = setUp(seed, coverage);
  try {
    playToTheEnd(sim);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(describeFailure(seed, sim, reason), { cause: error });
  }
  return sim.log;
}

function describeFailure(seed: number, sim: Simulation, reason: string): string {
  return [
    `Match ${seed} failed with ${sim.players.length} players.`,
    reason,
    '',
    `Actions (${sim.log.length}):`,
    ...sim.log.map((line, index) => `  ${index + 1}. ${line}`),
    '',
    'Replay only this match in PowerShell:',
    `  $env:MATCH_SEED=${seed}; try { npm test } finally { Remove-Item Env:MATCH_SEED }`,
  ].join('\n');
}

// --- Setting up -------------------------------------------------------------

const equalAttributes: Attribute[] = ['w', 'x', 'y', 'z'].map((key) => ({
  key,
  name: key.toUpperCase(),
  description: '',
  weight: 25,
}));

function setUp(seed: number, coverage: Coverage): Simulation {
  const randomInt = seededRandom(seed);
  const playerIds = ['a', 'b', 'c', 'd'].slice(0, 2 + (seed % 3));

  // Half of the matches use only two or three different ratings, and most of
  // those also use equal weights. That makes ties common instead of lucky.
  const fewRatings = randomInt(2) === 0;
  const attributes = fewRatings && randomInt(4) > 0 ? equalAttributes : realAttributes;
  const values = Array.from({ length: 2 + randomInt(2) }, () => randomInt(101));
  const randomRating = () => (fewRatings ? (values[randomInt(values.length)] ?? 0) : randomInt(101));

  const pool = Array.from({ length: 2 + randomInt(11) }, (_, index) => ({
    slug: `character-${index}`,
    name: `Character ${index}`,
    title: 'The Tester',
    anime: 'Test Anime',
    imageUrl: 'https://example.com/a.png',
    ratings: Object.fromEntries(attributes.map(({ key }) => [key, randomRating()])),
    ratingVersion: 1,
  }));

  const now = 1_000_000;
  const turnSeconds = lobbyOptions.turnSeconds[randomInt(lobbyOptions.turnSeconds.length)] ?? 15;
  const setup = { players: playerIds.map((playerId, seat) => ({ playerId, seat })), attributes, pool, turnSeconds };

  count(coverage, `${playerIds.length} players`);
  if (fewRatings) count(coverage, 'match with few rating values');

  const sim: Simulation = {
    match: startMatch(setup, now, randomInt),
    // Everything that a match keeps. The config also has a kanji, which is only for the page.
    attributes: attributes.map(({ key, name, description, weight }) => ({ key, name, description, weight })),
    pool: structuredClone(pool),
    randomInt,
    now,
    log: [],
    coverage,
    turnMs: turnSeconds * 1_000 + timing.turnBufferMs,
    turn: null,
    players: playerIds.map((playerId) => ({
      playerId,
      forfeited: false,
      connection: 'connected',
      graceEndsAt: null,
      filled: new Set(),
    })),
    picks: [],
    pauses: new Map(),
    dealt: [],
    snapshot: null,
    endReason: null,
  };
  sim.turn = expectedNewTurn(sim, null);
  return sim;
}

// --- Choosing actions -------------------------------------------------------

/** Each action returns false if it makes no sense right now, and another is chosen. */
type Action = (sim: Simulation) => boolean;

type Mood = 'calm' | 'chaotic' | 'messyFinish';

/** How likely each action is in each mood. */
const actions: ({ name: string; run: Action } & Record<Mood, number>)[] = [
  { name: 'valid pick', run: clickValid, calm: 50, chaotic: 20, messyFinish: 6 },
  { name: 'repeated pick', run: clickRepeated, calm: 4, chaotic: 8, messyFinish: 3 },
  { name: 'pick with an old or future turnId', run: clickWrongTurn, calm: 4, chaotic: 8, messyFinish: 3 },
  { name: 'pick by the wrong player', run: clickWrongPlayer, calm: 4, chaotic: 8, messyFinish: 3 },
  { name: 'unknown attribute', run: clickUnknown, calm: 2, chaotic: 4, messyFinish: 1 },
  { name: 'filled attribute', run: clickFilled, calm: 3, chaotic: 6, messyFinish: 2 },
  { name: 'turn timer, current turn', run: fireCurrentTurnTimer, calm: 3, chaotic: 6, messyFinish: 3 },
  { name: 'turn timer, old turn', run: fireOldTurnTimer, calm: 3, chaotic: 6, messyFinish: 2 },
  { name: 'reconnect timer', run: fireGraceTimer, calm: 3, chaotic: 6, messyFinish: 3 },
  { name: 'wait for the next timer', run: waitForNextTimer, calm: 4, chaotic: 6, messyFinish: 14 },
  { name: 'disconnect', run: disconnect, calm: 4, chaotic: 14, messyFinish: 25 },
  { name: 'reconnect', run: reconnect, calm: 15, chaotic: 12, messyFinish: 16 },
  { name: 'two drops just before the deadline', run: dropTwice, calm: 0, chaotic: 1, messyFinish: 8 },
  { name: 'leave', run: leave, calm: 0, chaotic: 1, messyFinish: 5 },
];

function playToTheEnd(sim: Simulation): void {
  checkState(sim, null);
  checkTurn(sim, 'started');
  const isCalm = sim.randomInt(5) < 3;

  for (let step = 0; sim.match.status === 'in_progress'; step += 1) {
    check(step < maxSteps, 'every match finishes', `still running after ${maxSteps} steps`);
    sim.now += sim.randomInt(1_500);

    // The rarest rules need players to drop on their very last pick.
    const isLastRound = sim.players.some((player) => player.filled.size >= sim.attributes.length - 1);
    const mood: Mood = isCalm ? 'calm' : isLastRound ? 'messyFinish' : 'chaotic';
    let ticket = sim.randomInt(actions.reduce((sum, action) => sum + action[mood], 0));
    const action = actions.find((candidate) => (ticket -= candidate[mood]) < 0);
    if (action?.run(sim)) count(sim.coverage, action.name);
  }

  checkResults(sim);
  checkNothingChangesAfterTheEnd(sim);
}

const randomItem = <T>(sim: Simulation, items: T[]): T | undefined => items[sim.randomInt(items.length)];

const liveTurn = (sim: Simulation): TurnRecord => {
  assert.ok(sim.turn, 'expected a live turn');
  return sim.turn;
};

const recordOf = (sim: Simulation, playerId: string): PlayerRecord => {
  const player = sim.players.find((candidate) => candidate.playerId === playerId);
  assert.ok(player);
  return player;
};

const isFull = (sim: Simulation, player: PlayerRecord) => player.filled.size === sim.attributes.length;
const hasTurnsLeft = (sim: Simulation, player: PlayerRecord) => !player.forfeited && !isFull(sim, player);

const accepted: ActionResult = { ok: true, changed: true };
const harmless: ActionResult = { ok: true, changed: false };
const refused = (code: RuleErrorCode): ActionResult => ({ ok: false, code });

function click(sim: Simulation, turnId: number, playerId: string, attributeKey: string, expected: ActionResult) {
  act(sim, `${playerId} clicks ${attributeKey} for turn ${turnId}`, expected, () =>
    completeTurn(sim.match, { source: 'manual', turnId, playerId, attributeKey }, sim.now, sim.randomInt),
  );
  return true;
}

function clickValid(sim: Simulation): boolean {
  const { turnId, playerId } = liveTurn(sim);
  const player = recordOf(sim, playerId);
  if (player.connection !== 'connected') return false; // no connection, no click
  const key = randomItem(sim, sim.attributes.filter((attribute) => !player.filled.has(attribute.key)))?.key;
  return key !== undefined && click(sim, turnId, playerId, key, accepted);
}

function clickRepeated(sim: Simulation): boolean {
  const pick = randomItem(sim, sim.picks);
  return pick !== undefined && click(sim, pick.turnId, pick.playerId, pick.attributeKey, harmless);
}

/** Half of these come from the active player, where a missing turnId check would do the most harm. */
function clickWrongTurn(sim: Simulation): boolean {
  const turn = liveTurn(sim);
  const turnId = sim.randomInt(5) === 0 ? turn.turnId + 1 : sim.randomInt(turn.turnId);
  const playerId = sim.randomInt(2) === 0 ? turn.playerId : randomItem(sim, sim.players)?.playerId;
  const key = randomItem(sim, sim.attributes)?.key;
  if (!playerId || !key) return false;

  const isRepeat = sim.picks.some(
    (pick) => pick.turnId === turnId && pick.playerId === playerId && pick.attributeKey === key,
  );
  return !isRepeat && click(sim, turnId, playerId, key, refused('TURN_ENDED'));
}

function clickWrongPlayer(sim: Simulation): boolean {
  const turn = liveTurn(sim);
  const other = randomItem(sim, sim.players.filter(({ playerId }) => playerId !== turn.playerId));
  const key = randomItem(sim, sim.attributes)?.key;
  if (!other || !key) return false;
  return click(sim, turn.turnId, other.playerId, key, refused('NOT_YOUR_TURN'));
}

function clickUnknown(sim: Simulation): boolean {
  const { turnId, playerId } = liveTurn(sim);
  return click(sim, turnId, playerId, 'luck', refused('UNKNOWN_ATTRIBUTE'));
}

function clickFilled(sim: Simulation): boolean {
  const { turnId, playerId } = liveTurn(sim);
  const key = randomItem(sim, [...recordOf(sim, playerId).filled]);
  return key !== undefined && click(sim, turnId, playerId, key, refused('ATTRIBUTE_FILLED'));
}

function fireTurnTimer(sim: Simulation, turnId: number, expected: ActionResult): boolean {
  act(sim, `the timer fires for turn ${turnId}`, expected, () =>
    completeTurn(sim.match, { source: 'auto', turnId }, sim.now, sim.randomInt),
  );
  return true;
}

/** Early, late or exactly on time, depending on the clock. The turn may also be paused. */
function fireCurrentTurnTimer(sim: Simulation): boolean {
  const { turnId, deadlineAt } = liveTurn(sim);
  const isDue = deadlineAt !== null && sim.now >= deadlineAt;
  return fireTurnTimer(sim, turnId, isDue ? accepted : refused('TURN_NOT_DUE'));
}

function fireOldTurnTimer(sim: Simulation): boolean {
  const { turnId } = liveTurn(sim);
  return turnId > 1 && fireTurnTimer(sim, 1 + sim.randomInt(turnId - 1), refused('TURN_ENDED'));
}

/** Also fires for players who already returned, forfeited or filled their profile. */
function fireGraceTimer(sim: Simulation): boolean {
  const player = randomItem(sim, sim.players);
  if (!player) return false;

  let expected = harmless;
  if (player.graceEndsAt !== null) {
    const isOver = sim.now >= player.graceEndsAt;
    if (isOver) recordForfeit(player);
    expected = isOver ? accepted : refused('GRACE_NOT_OVER');
  }
  act(sim, `the reconnect timer fires for ${player.playerId}`, expected, () =>
    expireGrace(sim.match, player.playerId, sim.now, sim.randomInt),
  );
  return true;
}

/** Nobody does anything until the next timer is due. This is what keeps a quiet match moving. */
function waitForNextTimer(sim: Simulation): boolean {
  const { turnId, deadlineAt } = liveTurn(sim);
  const countdowns = sim.players.filter(({ graceEndsAt }) => graceEndsAt !== null);
  const nextGrace = Math.min(...countdowns.map(({ graceEndsAt }) => graceEndsAt ?? Infinity));

  if (deadlineAt !== null && deadlineAt <= nextGrace) {
    sim.now = Math.max(sim.now, deadlineAt);
    return fireTurnTimer(sim, turnId, accepted);
  }
  const player = countdowns.find(({ graceEndsAt }) => graceEndsAt === nextGrace);
  if (!player) return false;
  sim.now = Math.max(sim.now, nextGrace);
  recordForfeit(player);
  act(sim, `the reconnect timer fires for ${player.playerId}`, accepted, () =>
    expireGrace(sim.match, player.playerId, sim.now, sim.randomInt),
  );
  return true;
}

function recordForfeit(player: PlayerRecord): void {
  player.forfeited = true;
  player.connection = 'offline';
  player.graceEndsAt = null;
}

/** Half of these hit the active player, so that second disconnects in one turn are common. */
function disconnect(sim: Simulation): boolean {
  const activeId = sim.turn?.playerId;
  const player = activeId && sim.randomInt(2) === 0 ? recordOf(sim, activeId) : randomItem(sim, sim.players);
  return player !== undefined && disconnectPlayerAndRecord(sim, player);
}

function disconnectPlayerAndRecord(sim: Simulation, player: PlayerRecord): boolean {
  const activeId = sim.turn?.playerId;
  const wasConnected = player.connection === 'connected';
  if (wasConnected && !player.forfeited && sim.match.status === 'finished') {
    // The results page holds their place for a rematch.
    player.connection = 'reconnecting';
    player.graceEndsAt = sim.now + timing.resultsSeatMs;
  } else if (wasConnected && hasTurnsLeft(sim, player) && sim.match.status === 'in_progress') {
    player.connection = 'reconnecting';
    player.graceEndsAt = sim.now + timing.graceMs;
    if (player.playerId === activeId && sim.turn?.pauseUsed) count(sim.coverage, 'second disconnect in one turn');
  } else {
    player.connection = 'offline';
    if (!wasConnected && player.graceEndsAt !== null) player.connection = 'reconnecting';
  }
  act(sim, `${player.playerId} disconnects`, wasConnected ? accepted : harmless, () =>
    disconnectPlayer(sim.match, player.playerId, sim.now),
  );
  return true;
}

function reconnect(sim: Simulation): boolean {
  const player = randomItem(sim, sim.players.filter(({ connection }) => connection !== 'connected'));
  return player !== undefined && reconnectPlayerAndRecord(sim, player);
}

/**
 * The first drop uses the turn's pause. After the second one the clock keeps
 * running, so the turn times out while the player still has time to return.
 */
function dropTwice(sim: Simulation): boolean {
  const { playerId, pauseUsed } = liveTurn(sim);
  const player = recordOf(sim, playerId);
  if (player.connection !== 'connected' || pauseUsed) return false;

  disconnectPlayerAndRecord(sim, player);
  reconnectPlayerAndRecord(sim, player);
  const { deadlineAt: newDeadline } = liveTurn(sim);
  assert.ok(newDeadline !== null);
  sim.now = Math.max(sim.now, newDeadline - 1 - sim.randomInt(timing.graceMs - 1));
  return disconnectPlayerAndRecord(sim, player);
}

function reconnectPlayerAndRecord(sim: Simulation, player: PlayerRecord): boolean {
  if (!player.forfeited) {
    player.connection = 'connected';
    player.graceEndsAt = null;
  }
  act(sim, `${player.playerId} reconnects`, player.forfeited ? refused('FORFEITED') : accepted, () =>
    reconnectPlayer(sim.match, player.playerId, sim.now),
  );
  return true;
}

function leave(sim: Simulation): boolean {
  const player = randomItem(sim, sim.players);
  if (!player || player.connection === 'reconnecting') return false; // no connection, no click

  const expected = player.connection === 'connected' ? accepted : harmless;
  if (hasTurnsLeft(sim, player) && sim.match.status === 'in_progress') recordForfeit(player);
  else {
    player.connection = 'offline';
    player.graceEndsAt = null;
  }

  act(sim, `${player.playerId} leaves`, expected, () =>
    leaveMatch(sim.match, player.playerId, sim.now, sim.randomInt),
  );
  return true;
}

// --- Checking ---------------------------------------------------------------

function check(condition: boolean, rule: string, detail: string): void {
  if (!condition) assert.fail(`CHECK FAILED: ${rule}\n  ${detail}`);
}

export function count(coverage: Coverage, situation: string): void {
  coverage.set(situation, (coverage.get(situation) ?? 0) + 1);
}

/** Runs one action, then every check. */
function act(sim: Simulation, label: string, expected: ActionResult, run: () => ActionResult): void {
  sim.log.push(`${((sim.now - 1_000_000) / 1_000).toFixed(3)}s  ${label}`);
  const changesNothing = !expected.ok || !expected.changed;
  if (changesNothing) sim.snapshot ??= snapshot(sim.match);
  const turnBefore = sim.match.turn && { ...sim.match.turn };

  const actual = run();
  const picksBefore = sim.picks.length;
  checkState(sim, turnBefore);
  checkTurn(sim, updateTurnRecord(sim, sim.picks.length > picksBefore));

  const [got, wanted] = [JSON.stringify(actual), JSON.stringify(expected)];
  check(got === wanted, 'every request gets the right answer', `"${label}" returned ${got} instead of ${wanted}`);
  if (changesNothing) {
    const isSame = snapshot(sim.match) === sim.snapshot;
    check(isSame, 'a refused or repeated request changes nothing', `"${label}" did`);
  } else {
    sim.snapshot = null;
  }
  if (!expected.ok) count(sim.coverage, expected.code);

  checkPlayers(sim);
  const endReason = sim.endReason ?? expectedEndReason(sim);
  sim.endReason = endReason;
  const actualReason = sim.match.results?.endReason ?? null;
  check(actualReason === endReason, 'the end reason is right', `it is ${actualReason} instead of ${endReason}`);
}

/**
 * The parts that requests can change. To keep the test fast, old picks, the
 * pool and the attributes are checked once, at the end of the match.
 */
const snapshot = ({ status, players, turn, selections, results }: Match) =>
  JSON.stringify([status, players, turn, selections.length, results]);

function checkState(sim: Simulation, before: Turn | null): void {
  checkPicks(sim, before);
  const { turn, status } = sim.match;
  check((turn !== null) === (status === 'in_progress'), 'only a live match has a turn', `the match is ${status}`);
  if (!turn) return;

  const owner = recordOf(sim, turn.playerId);
  check(!owner.forfeited, 'no turn for a forfeited player', `turn ${turn.turnId} went to ${turn.playerId}`);
  check(!isFull(sim, owner), 'no turn for a full player', `turn ${turn.turnId} went to ${turn.playerId}`);

  // Counts pauses by watching the clock stop, without trusting pauseUsed.
  const isNewTurn = before?.turnId !== turn.turnId;
  if (turn.deadlineAt === null && (isNewTurn || before?.deadlineAt !== null)) {
    const pauses = (sim.pauses.get(turn.turnId) ?? 0) + 1;
    sim.pauses.set(turn.turnId, pauses);
    check(pauses <= 1, 'at most one pause per turn', `turn ${turn.turnId} paused ${pauses} times`);
    if (isNewTurn) count(sim.coverage, 'turn that starts paused');
  }

  const willMove = turn.deadlineAt !== null || owner.graceEndsAt !== null;
  check(willMove, 'a live match is never stuck', `turn ${turn.turnId} has no timer and ${turn.playerId} no countdown`);
}

type TurnChange = 'started' | 'paused' | 'resumed' | 'none';

/** Moves the test's own turn record forward, using only its own players and picks. */
function updateTurnRecord(sim: Simulation, pickWasMade: boolean): TurnChange {
  const { turn } = sim;
  if (!turn || expectedEndReason(sim)) {
    sim.turn = null;
    return 'none';
  }

  const owner = recordOf(sim, turn.playerId);
  if (pickWasMade || owner.forfeited) {
    sim.turn = expectedNewTurn(sim, turn);
    return 'started';
  }
  if (owner.connection === 'reconnecting' && turn.deadlineAt !== null && !turn.pauseUsed) {
    turn.pausedRemainingMs = Math.max(0, turn.deadlineAt - sim.now);
    turn.deadlineAt = null;
    turn.pauseUsed = true;
    return 'paused';
  }
  if (owner.connection === 'connected' && turn.pausedRemainingMs !== null) {
    turn.deadlineAt = sim.now + turn.pausedRemainingMs;
    turn.pausedRemainingMs = null;
    return 'resumed';
  }
  return 'none';
}

/** Walks round the table from the last player until someone has turns left. */
function expectedNewTurn(sim: Simulation, last: TurnRecord | null): TurnRecord {
  const { players, turnMs } = sim;
  let seat = last ? players.findIndex(({ playerId }) => playerId === last.playerId) : -1;
  for (let steps = 0; steps < players.length; steps += 1) {
    seat = (seat + 1) % players.length;
    const player = players[seat];
    if (!player || !hasTurnsLeft(sim, player)) continue;

    const startsPaused = player.connection === 'reconnecting';
    return {
      turnId: (last?.turnId ?? 0) + 1,
      playerId: player.playerId,
      deadlineAt: startsPaused ? null : sim.now + turnMs,
      pausedRemainingMs: startsPaused ? turnMs : null,
      pauseUsed: startsPaused,
    };
  }
  throw new Error('The test expected a new turn, but nobody has turns left.');
}

const clockRules: Record<TurnChange, string> = {
  started: 'a new turn lasts turnSeconds plus the buffer',
  paused: 'a pause keeps the time that was left',
  resumed: 'a resumed turn gets back exactly the time it had left',
  none: 'the clock moves only when a turn starts, pauses or resumes',
};

/** Compares the match's turn with the test's own record: whose it is, and its clock. */
function checkTurn(sim: Simulation, change: TurnChange): void {
  const actual = sim.match.turn;
  if (actual?.character && actual.turnId > sim.dealt.length) checkDeal(sim, actual.character.slug);
  const expected = sim.turn;
  if (!actual || !expected) return; // the end reason check covers a match that ended wrongly

  const got = `turn ${actual.turnId} for ${actual.playerId}`;
  const wanted = `turn ${expected.turnId} for ${expected.playerId}`;
  check(got === wanted, 'turns follow the seat order', `it is ${got}, expected ${wanted}`);

  const isRight =
    actual.deadlineAt === expected.deadlineAt && actual.pausedRemainingMs === expected.pausedRemainingMs;
  const timeLeft = ({ deadlineAt, pausedRemainingMs }: Turn | TurnRecord) =>
    deadlineAt === null ? `paused with ${pausedRemainingMs} ms` : `running with ${deadlineAt - sim.now} ms`;
  check(isRight, clockRules[change], `${got} is ${timeLeft(actual)}, expected ${timeLeft(expected)}`);
  if (change !== 'none') count(sim.coverage, `turn ${change}`);
}

/**
 * Checks the deck rules from the characters dealt so far, without looking at the deck.
 * Each deck deals every character once. A new deck doesn't start with the last few dealt.
 */
function checkDeal(sim: Simulation, slug: string): void {
  const groupSize = sim.pool.length;
  const place = sim.dealt.length % groupSize; // how far into its deck this character is
  const deckStart = sim.dealt.length - place;
  const label = `turn ${sim.dealt.length + 1} dealt ${slug}`;
  check(sim.pool.some((character) => character.slug === slug), 'every character comes from the pool', label);
  check(!sim.dealt.slice(deckStart).includes(slug), 'no character comes twice in one deck', label);

  const keepAway = Math.min(5, Math.floor(groupSize / 2));
  if (deckStart > 0 && place < keepAway) {
    const lastDealt = sim.dealt.slice(deckStart - keepAway, deckStart);
    check(!lastDealt.includes(slug), 'a new deck does not start with the last characters dealt', label);
    count(sim.coverage, 'new deck');
  }
  sim.dealt.push(slug);
}

/** Adds a new pick to the test's own record. */
function checkPicks(sim: Simulation, before: Turn | null): void {
  const added = sim.match.selections.slice(sim.picks.length);
  check(added.length <= 1, 'at most one pick per action', `${added.length} picks were added`);
  const [pick] = added;
  if (!pick) return;

  const { turnId, playerId, attributeKey, source } = pick;
  const label = `turn ${turnId}, ${playerId}, ${attributeKey}`;
  check(!sim.picks.some((earlier) => earlier.turnId === turnId), 'at most one pick per turn', label);
  check(turnId === before?.turnId && playerId === before.playerId, 'a pick belongs to the current turn', label);

  const player = recordOf(sim, playerId);
  check(!player.filled.has(attributeKey), 'no attribute is filled twice', label);
  check(sim.attributes.some(({ key }) => key === attributeKey), 'picked attributes exist', label);
  player.filled.add(attributeKey);
  const slug = before?.character?.slug ?? '';
  const rating = sim.pool.find((character) => character.slug === slug)?.ratings[attributeKey] ?? NaN;
  sim.picks.push({ turnId, playerId, attributeKey, source, slug, rating });

  if (source === 'auto') count(sim.coverage, 'auto-pick');
  if (player.connection === 'reconnecting' && isFull(sim, player)) {
    player.connection = 'offline';
    player.graceEndsAt = null;
    count(sim.coverage, 'auto-pick that fills a reconnecting player');
  }
}

function checkPlayers(sim: Simulation): void {
  for (const [index, expected] of sim.players.entries()) {
    const actual = sim.match.players[index];
    const isRight =
      actual?.playerId === expected.playerId &&
      (actual.status === 'forfeited') === expected.forfeited &&
      actual.connection === expected.connection &&
      actual.graceEndsAt === expected.graceEndsAt;
    check(isRight, 'players have the right status', `${expected.playerId} is ${actual?.status}, ${actual?.connection}`);
  }
}

function expectedEndReason(sim: Simulation): EndReason | null {
  const left = sim.players.filter(({ forfeited }) => !forfeited);
  if (left.length === 0) return 'abandoned';
  if (left.length === 1) return left[0]?.connection === 'reconnecting' ? null : 'walkover';
  return left.every((player) => isFull(sim, player)) ? 'completed' : null;
}

// --- Checking the results ---------------------------------------------------

/** Works the results out again from the test's own record, in a different way from results.ts. */
function checkResults(sim: Simulation): void {
  const { match, coverage } = sim;
  const endReason = expectedEndReason(sim);
  assert.ok(endReason);
  count(coverage, endReason);

  const recorded = match.selections.map((pick) => ({
    turnId: pick.turnId,
    playerId: pick.playerId,
    attributeKey: pick.attributeKey,
    source: pick.source,
    slug: pick.character.characterId,
    rating: pick.rating,
  }));
  check(JSON.stringify(recorded) === JSON.stringify(sim.picks), 'the draft history is right', 'it differs');
  const isFrozen = JSON.stringify([match.pool, match.attributes]) === JSON.stringify([sim.pool, sim.attributes]);
  check(isFrozen, 'the characters and weights never change during a match', 'they did');
  for (const { key } of sim.attributes) {
    const total = sim.pool.reduce((sum, character) => sum + (character.ratings[key] ?? NaN), 0);
    check(match.poolTotals[key] === total, 'the pool totals are right', `${key} is wrong`);
  }

  const unscored = { score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null };
  const left = sim.players.filter(({ forfeited }) => !forfeited);
  const gone = sim.players
    .filter(({ forfeited }) => forfeited)
    .map(({ playerId }) => ({ playerId, rank: null, ...unscored }));

  let ranking: MatchResults['ranking'] = left.map(({ playerId }) => ({ playerId, rank: 1, ...unscored }));
  if (endReason === 'walkover' && left[0]?.connection === 'offline') count(coverage, 'walkover for an offline player');
  if (endReason === 'completed') ranking = rankPlayers(sim, left);

  const expected: MatchResults = {
    endReason,
    winnerIds: ranking.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId),
    ranking: [...ranking, ...gone],
    teams: null,
    rounds: null,
    luckOrSkill: null, // the room service adds it
  };
  // Compared first by itself, so that a wrong score is named as one.
  const scores = (results: MatchResults | null) =>
    results?.ranking.map(({ playerId, score }) => `${playerId} ${score}`).sort().join(', ');
  const [gotScores, wantedScores] = [scores(match.results), scores(expected)];
  check(gotScores === wantedScores, 'the scores are right', `got ${gotScores}, expected ${wantedScores}`);
  assert.deepEqual(match.results, expected, 'CHECK FAILED: the ranking, winners and pick labels are right');
}

function rankPlayers(sim: Simulation, left: PlayerRecord[]): MatchResults['ranking'] {
  const scored = left.map(({ playerId }) => {
    let score = 0;
    const picks = new Map<string, number>(); // attribute -> how far ahead of the pool the pick is
    for (const pick of sim.picks.filter((candidate) => candidate.playerId === playerId)) {
      const weight = sim.attributes.find(({ key }) => key === pick.attributeKey)?.weight ?? NaN;
      const ratings = sim.pool.map((character) => character.ratings[pick.attributeKey] ?? NaN);
      const { rating } = pick;
      score += rating * weight;

      // Being ahead of the average is the same as being ahead of every character, added up.
      let lead = 0;
      for (const other of ratings) lead += (rating - other) * weight;
      picks.set(pick.attributeKey, lead);
    }

    const leads = sim.attributes.map(({ key }) => picks.get(key) ?? NaN);
    const [most, least] = [Math.max(...leads), Math.min(...leads)];
    if (leads.filter((lead) => lead === most).length > 1) count(sim.coverage, 'tied best pick');
    if (leads.filter((lead) => lead === least).length > 1) count(sim.coverage, 'tied weakest pick');
    return {
      playerId,
      score,
      bestAttribute: sim.attributes[leads.indexOf(most)]?.key ?? null, // indexOf finds the first one listed
      weakestAttribute: sim.attributes[leads.indexOf(least)]?.key ?? null,
      roundsWon: null,
    };
  });

  const ranking: MatchResults['ranking'] = [];
  const highToLow = [...new Set(scored.map(({ score }) => score))].sort((a, b) => b - a);
  for (const score of highToLow) {
    const tied = scored.filter((player) => player.score === score);
    const rank = ranking.length + 1;
    if (tied.length > 1) count(sim.coverage, rank === 1 ? 'draw' : 'tie below first place');
    ranking.push(...tied.map((player) => ({ rank, ...player })));
  }
  return ranking;
}

function checkNothingChangesAfterTheEnd(sim: Simulation): void {
  const { match } = sim;
  const resultsBefore = JSON.stringify([match.results, match.selections]);
  const lastTurnId = Math.max(1, ...sim.picks.map(({ turnId }) => turnId));
  sim.now += 60_000;

  fireTurnTimer(sim, lastTurnId, refused('GAME_NOT_ACTIVE'));
  const unusedTurnId = lastTurnId + 100;
  for (const { playerId } of sim.players) {
    click(sim, unusedTurnId, playerId, sim.attributes[0]?.key ?? '', refused('GAME_NOT_ACTIVE'));
    act(sim, `the reconnect timer fires for ${playerId}`, harmless, () =>
      expireGrace(match, playerId, sim.now, sim.randomInt),
    );
  }
  const lastPick = sim.picks.at(-1);
  if (lastPick) click(sim, lastPick.turnId, lastPick.playerId, lastPick.attributeKey, harmless);

  for (let round = 0; round < 3; round += 1) {
    disconnect(sim);
    reconnect(sim);
    leave(sim);
  }
  const resultsAfter = JSON.stringify([match.results, match.selections]);
  check(resultsAfter === resultsBefore, 'nothing changes the results after the end', 'they changed');
}
