// Starting a match, and everything that happens inside one turn.

import { timing, type Attribute } from '../config/game.ts';
import {
  buildOf,
  findPlayer,
  freeCards,
  hasFullProfile,
  isTeamMatch,
  ratingOf,
  unfilledAttributes,
  type ActionResult,
  type DraftCharacter,
  type Match,
  type MatchPlayer,
  type ModeKey,
  type RandomInt,
  type Team,
  type Turn,
  type WinRuleKey,
} from './match.ts';
import { freshStart, layOut, newDeck } from './deck.ts';
import { modeOf } from './modes/index.ts';
import { finishIfOver } from './results.ts';
import { winRuleOf } from './winRules/index.ts';

export type MatchSetup = {
  /** Normal if it is missing. */
  mode?: ModeKey;
  /** Highest score if it is missing. */
  howToWin?: WinRuleKey;
  /** In a mode with teams, everyone has one. */
  players: { playerId: string; seat: number; team?: Team | null }[];
  attributes: Attribute[];
  /** Every character in the chosen categories, each once. */
  pool: DraftCharacter[];
  turnSeconds: number;
  /** For a rematch: the last few characters of the match before, newest last. */
  recentlyDealt?: string[];
};

/**
 * Starts a match with everyone connected. The mode says who goes first. With open cards,
 * everyone first looks at them, and the first turn starts when the look is over.
 */
export function startMatch(setup: MatchSetup, now: number, randomInt: RandomInt): Match {
  // The room service checks these first and tells the host. Reaching here is a bug.
  const mode = modeOf(setup.mode ?? 'normal');
  const { cards } = mode;
  const seats = setup.players.length;
  const starters = setup.players.map(({ team = null }) => ({ team, isConnected: true }));
  if (seats < 2) throw new Error('A match needs at least 2 players.');
  if (mode.checkStart(starters, seats)) throw new Error(`These players can't start a ${mode.name} match.`);
  if (setup.pool.length === 0) throw new Error('A match needs at least one character.');
  if (cards.from === 'open' && setup.pool.length < cards.count) throw new Error(`A ${mode.name} needs ${cards.count} characters.`);

  const players = setup.players
    .map(
      ({ playerId, seat, team = null }): MatchPlayer => ({
        playerId,
        seat,
        status: 'active',
        connection: 'connected',
        graceEndsAt: null,
        forfeitedAt: null,
        team: mode.hasTeams(seats) ? team : null,
      }),
    )
    .sort((a, b) => a.seat - b.seat);

  const poolTotals: Record<string, number> = {};
  for (const { key } of setup.attributes) {
    poolTotals[key] = setup.pool.reduce((sum, character) => sum + ratingOf(character, key), 0);
  }

  const match: Match = {
    mode: mode.key,
    howToWin: winRuleOf(setup.howToWin ?? 'highest-score').key,
    status: 'in_progress',
    turnMs: setup.turnSeconds * 1_000 + timing.turnBufferMs,
    // A copy, so later edits can't change this match. The kanji stays behind.
    attributes: setup.attributes.map(({ key, name, description, weight }) => ({ key, name, description, weight })),
    pool: [...setup.pool],
    poolTotals,
    poolSize: setup.pool.length,
    // A rematch shuffles the whole pool again, but doesn't start with the last few
    // characters of the match before. Open cards need no deck.
    deck:
      cards.from === 'deck'
        ? newDeck(
            setup.pool.map(({ slug }) => slug),
            setup.recentlyDealt ?? [],
            randomInt,
          )
        : [],
    recentlyDealt: [...(setup.recentlyDealt ?? [])],
    openCards: cards.from === 'open' ? layOut(setup.pool, cards.count, randomInt) : [],
    lookEndsAt: cards.from === 'open' ? now + cards.lookSeconds * 1_000 : null,
    order: mode.orderOfPlay(players, randomInt),
    players,
    turn: null,
    selections: [],
    results: null,
  };
  if (cards.from === 'deck') match.turn = createTurn(match, 1, mode.nextPlayer(match, null), now, randomInt);
  return match;
}

/**
 * With open cards: the look at them is over, so the first turn starts. If its player is
 * reconnecting, the turn starts paused, as any turn does. Only the server's timer calls this.
 */
export function openFirstTurn(match: Match, now: number, randomInt: RandomInt): ActionResult {
  if (match.status !== 'in_progress' || match.lookEndsAt === null) return { ok: true, changed: false };
  if (now < match.lookEndsAt) return { ok: false, code: 'TURN_NOT_DUE' };
  match.lookEndsAt = null;
  if (finishIfOver(match)) return { ok: true, changed: true };
  match.turn = createTurn(match, 1, modeOf(match.mode).nextPlayer(match, null), now, randomInt);
  return { ok: true, changed: true };
}

/**
 * A player's click names an attribute, and with open cards also the card. The server's
 * timer names neither.
 */
export type PickRequest =
  | { source: 'manual'; turnId: number; playerId: string; attributeKey: string; characterId?: string }
  | { source: 'auto'; turnId: number };

/**
 * The only way a pick is made. Clicks and timeouts both call this.
 * It must never contain an await: that is what stops two picks in one turn.
 */
export function completeTurn(match: Match, request: PickRequest, now: number, randomInt: RandomInt): ActionResult {
  if (request.source === 'manual' && isAlreadyRecorded(match, request)) return { ok: true, changed: false };
  if (match.status !== 'in_progress' || !match.turn) return { ok: false, code: 'GAME_NOT_ACTIVE' };

  const { turn } = match;
  if (request.turnId !== turn.turnId) return { ok: false, code: 'TURN_ENDED' };

  const unfilled = unfilledAttributes(match, turn.playerId);
  let attribute: Attribute | undefined;
  let character: DraftCharacter | null;

  if (request.source === 'manual') {
    if (request.playerId !== turn.playerId) return { ok: false, code: 'NOT_YOUR_TURN' };
    if (!match.attributes.some(({ key }) => key === request.attributeKey)) {
      return { ok: false, code: 'UNKNOWN_ATTRIBUTE' };
    }
    attribute = unfilled.find(({ key }) => key === request.attributeKey);
    if (!attribute) return { ok: false, code: 'ATTRIBUTE_FILLED' };
    character = chosenCard(match, turn, request.characterId);
    if (!character) return { ok: false, code: 'CARD_NOT_OPEN' };
  } else {
    // A resumed turn keeps its turnId, so a timer from before the pause gets this far.
    if (turn.deadlineAt === null || now < turn.deadlineAt) return { ok: false, code: 'TURN_NOT_DUE' };
    const mode = modeOf(match.mode);
    attribute = mode.autoPick(match, unfilled, randomInt);
    if (!attribute) throw new Error('The active player has no attribute left to fill.');
    character = turn.character ?? findInPool(match, mode.autoCard(match, randomInt));
    if (!character) throw new Error('No open card is left to take.');
  }

  match.selections.push({
    turnId: turn.turnId,
    playerId: turn.playerId,
    attributeKey: attribute.key,
    character: {
      characterId: character.slug,
      name: character.name,
      title: character.title,
      anime: character.anime,
      imageUrl: character.imageUrl,
    },
    source: request.source,
    rating: ratingOf(character, attribute.key),
    ratingVersion: character.ratingVersion,
    pickedAt: now,
  });
  // A card taken from the open ones counts as dealt, so a rematch's first deck doesn't start with it.
  if (!turn.character) match.recentlyDealt = [...match.recentlyDealt, character.slug].slice(-freshStart);

  // An auto-pick can fill the last attribute of someone who is reconnecting, or of their
  // team. They have no turns left, so they keep their place instead of forfeiting.
  for (const playerId of buildOf(match, turn.playerId)) {
    const player = findPlayer(match, playerId);
    if (player.status === 'active' && player.connection === 'reconnecting' && hasFullProfile(match, playerId)) {
      player.connection = 'offline';
      player.graceEndsAt = null;
    }
  }

  endTurn(match, turn, now, randomInt);
  return { ok: true, changed: true };
}

const isAlreadyRecorded = (match: Match, request: { turnId: number; playerId: string; attributeKey: string; characterId?: string }) =>
  match.selections.some(
    ({ turnId, playerId, attributeKey, character }) =>
      turnId === request.turnId &&
      playerId === request.playerId &&
      attributeKey === request.attributeKey &&
      (request.characterId === undefined || character.characterId === request.characterId),
  );

/** The card a player's pick takes: the one dealt for the turn, or one of the open cards nobody has taken. */
function chosenCard(match: Match, turn: Turn, characterId: string | undefined): DraftCharacter | null {
  if (turn.character) return characterId === undefined ? turn.character : null;
  if (characterId === undefined || !freeCards(match).includes(characterId)) return null;
  return findInPool(match, characterId);
}

const findInPool = (match: Match, characterId: string | undefined): DraftCharacter | null =>
  match.pool.find(({ slug }) => slug === characterId) ?? null;

/** Finishes the match, or hands the turn to whoever the mode says plays next. */
export function endTurn(match: Match, turn: Turn, now: number, randomInt: RandomInt): void {
  if (finishIfOver(match)) return;
  const next = modeOf(match.mode).nextPlayer(match, findPlayer(match, turn.playerId).seat);
  match.turn = createTurn(match, turn.turnId + 1, next, now, randomInt);
}

/** Deals the turn's card, unless the player chooses one of the open cards (Mode.cards). */
function createTurn(match: Match, turnId: number, player: MatchPlayer, now: number, randomInt: RandomInt): Turn {
  const character = modeOf(match.mode).cards.from === 'deck' ? deal(match, randomInt) : null;

  // A turn that starts paused has used its one pause.
  const startsPaused = player.connection === 'reconnecting';
  return {
    turnId,
    playerId: player.playerId,
    character,
    deadlineAt: startsPaused ? null : now + match.turnMs,
    pausedRemainingMs: startsPaused ? match.turnMs : null,
    pauseUsed: startsPaused,
    suggestion: null,
    suggestedCard: null,
  };
}

export type SuggestRequest = { turnId: number; playerId: string; attributeKey: string | null };

/**
 * A teammate suggests one of the team's free attributes to the player whose turn it is,
 * changes it, or takes it back with null. The picker decides. When time runs out, the
 * mode's autoPick may use it. The same request twice changes nothing.
 */
export function suggestAttribute(match: Match, request: SuggestRequest): ActionResult {
  if (match.status !== 'in_progress' || !match.turn) return { ok: false, code: 'GAME_NOT_ACTIVE' };
  const { turn } = match;
  if (request.turnId !== turn.turnId) return { ok: false, code: 'TURN_ENDED' };
  const mode = modeOf(match.mode);
  // A Mega draft's teammates suggest a card instead.
  if (mode.cards.from !== 'deck' || !isTeamMatch(match)) return { ok: false, code: 'NOT_TEAM_DUEL' };
  if (!mode.suggestersOf(match, turn.playerId).includes(request.playerId)) return { ok: false, code: 'NOT_TEAMMATE' };

  const { attributeKey } = request;
  if (attributeKey === null) {
    if (turn.suggestion === null) return { ok: true, changed: false };
    turn.suggestion = null;
    return { ok: true, changed: true };
  }
  if (!match.attributes.some(({ key }) => key === attributeKey)) return { ok: false, code: 'UNKNOWN_ATTRIBUTE' };
  if (!unfilledAttributes(match, turn.playerId).some(({ key }) => key === attributeKey)) return { ok: false, code: 'ATTRIBUTE_FILLED' };
  if (turn.suggestion?.attributeKey === attributeKey && turn.suggestion.playerId === request.playerId) return { ok: true, changed: false };
  turn.suggestion = { playerId: request.playerId, attributeKey };
  return { ok: true, changed: true };
}

export type CardRequest = { turnId: number; playerId: string; characterId: string | null };

/**
 * With open cards, as 2 against 2: a teammate suggests one of the open cards to the player
 * whose turn it is, changes it, or takes it back with null. The picker decides. When time
 * runs out, the server takes the suggested card. The same request twice changes nothing.
 */
export function suggestCard(match: Match, request: CardRequest): ActionResult {
  if (match.status !== 'in_progress' || !match.turn) return { ok: false, code: 'GAME_NOT_ACTIVE' };
  const { turn } = match;
  if (request.turnId !== turn.turnId) return { ok: false, code: 'TURN_ENDED' };
  const mode = modeOf(match.mode);
  if (mode.cards.from !== 'open') return { ok: false, code: 'CARD_NOT_OPEN' };
  if (!mode.suggestersOf(match, turn.playerId).includes(request.playerId)) return { ok: false, code: 'NOT_TEAMMATE' };

  const { characterId } = request;
  if (characterId === null) {
    if (turn.suggestedCard === null) return { ok: true, changed: false };
    turn.suggestedCard = null;
    return { ok: true, changed: true };
  }
  if (!freeCards(match).includes(characterId)) return { ok: false, code: 'CARD_NOT_OPEN' };
  if (turn.suggestedCard?.characterId === characterId && turn.suggestedCard.playerId === request.playerId) return { ok: true, changed: false };
  turn.suggestedCard = { playerId: request.playerId, characterId };
  return { ok: true, changed: true };
}

/** The next character from the deck. A finished deck is replaced by a newly shuffled one. */
function deal(match: Match, randomInt: RandomInt): DraftCharacter {
  if (match.deck.length === 0) {
    match.deck = newDeck(
      match.pool.map(({ slug }) => slug),
      match.recentlyDealt,
      randomInt,
    );
  }
  const slug = match.deck.shift();
  const character = match.pool.find((candidate) => candidate.slug === slug);
  // A restored match keeps only the Ids that are still in its pool, so this is a bug.
  if (!character) throw new Error('The deck holds a character that is not in the pool.');
  match.recentlyDealt = [...match.recentlyDealt, character.slug].slice(-freshStart);
  return character;
}

/** Stops the clock, at most once per turn. After that the turn keeps running. */
export function pauseTurn(turn: Turn, now: number): void {
  if (turn.pauseUsed || turn.deadlineAt === null) return;
  turn.pausedRemainingMs = Math.max(0, turn.deadlineAt - now);
  turn.deadlineAt = null;
  turn.pauseUsed = true;
}

/** Continues a paused turn with the time it had left. */
export function resumeTurn(turn: Turn, now: number): void {
  if (turn.pausedRemainingMs === null) return;
  turn.deadlineAt = now + turn.pausedRemainingMs;
  turn.pausedRemainingMs = null;
}
