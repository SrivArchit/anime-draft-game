// The record of one match in the games collection.
//
// It holds private ratings, weights and token hashes. It is never sent to a
// player and never logged.

import { clashLabelKeySchema, luckOrSkillSchema, modeKeySchema, roundCardSchema, roundChoiceSchema, roundStepSchema, teamSchema, winRuleKeySchema } from '@anime-draft/shared';
import { z } from 'zod';
import { lobbyOptions, timing } from '../config/game.ts';
import { roundCountOf } from '../domain/bidWar.ts';
import { copyLuckOrSkill } from '../domain/luckOrSkill.ts';
import { buildOf, freeCards, findPlayer, hasFullProfile, unfilledAttributes, type DraftCharacter, type Match, type MatchPlayer } from '../domain/match.ts';
import { modeOf } from '../domain/modes/index.ts';
import type { Room } from '../rooms/room.ts';
import { copyChoice } from '../rooms/sideView.ts';
import { nameAndCode } from '../errorText.ts';
import type { CharacterCatalogue } from './characterCatalogue.ts';

const keepForMs = 30 * 24 * 60 * 60_000;

const text = z.string().min(1);
const wholeNumber = z.number().int().min(0);
const positiveNumber = z.number().int().min(1);
/** One whole number for each attribute key. */
const numberPerAttribute = z.record(text, wholeNumber);

// Matches saved before characters had titles can still be restored.
const characterFields = { characterId: text, name: text, title: z.string().default(''), anime: text, imageUrl: text };

/** The whole character, so an import before a restart can't change it. */
const wholeCharacterSchema = z.strictObject({ ...characterFields, ratings: numberPerAttribute, ratingVersion: positiveNumber });

/** PRIVATE: it has bids and slots that the other side hasn't seen. */
const savedSideSchema = z.strictObject({
  playerId: text,
  coins: wholeNumber,
  bid: wholeNumber,
  slot: text.nullable(),
  isAutoSlot: z.boolean(),
  isDone: z.boolean(),
  suggestion: z.strictObject({ playerId: text, choice: roundChoiceSchema }).nullable(),
});

// Matches saved before there were modes are Normal, and their players have no team.
// Those saved before there were ways to win were won by the highest score.
const settingsSchema = z.strictObject({
  mode: modeKeySchema.default('normal'),
  howToWin: winRuleKeySchema.default('highest-score'),
  maxPlayers: positiveNumber,
  turnSeconds: positiveNumber,
  animeCategories: z.array(text),
});

const savedMatchFields = z.strictObject({
  _id: text,
  roomCode: text,
  status: z.enum(['in_progress', 'finished', 'abandoned']),
  endReason: z.enum(['completed', 'walkover', 'abandoned']).nullable(),
  version: positiveNumber,
  // Matches saved before rematches existed were each their room's first.
  matchNumber: positiveNumber.default(1),
  hostId: text,
  settings: settingsSchema,

  attributes: z.array(z.strictObject({ key: text, name: text, description: z.string(), weight: positiveNumber })).min(1),
  poolTotals: numberPerAttribute,
  poolSize: positiveNumber,
  // PRIVATE. The characters still to be dealt, next first, and the last few dealt.
  // Matches saved before there was a deck start a new one.
  deck: z.array(text).default([]),
  recentlyDealt: z.array(text).default([]),
  // A Mega draft's open cards, in the order they're shown, and when the look at them ends.
  // Matches saved before Mega draft existed have none.
  openCards: z.array(text).default([]),
  lookEndsAt: z.date().nullable().default(null),
  // Who plays first, second and so on in the first round. Matches saved before it was kept
  // get it from their seats again, as their mode decided it then.
  order: z.array(text).default([]),

  players: z
    .array(
      z.strictObject({
        playerId: text,
        username: text,
        seat: wholeNumber,
        status: z.enum(['active', 'forfeited']),
        tokenHash: text,
        // PRIVATE. Null for a guest, and for everyone in matches saved before there were accounts.
        accountId: text.nullable().default(null),
        forfeitedAt: z.date().nullable(),
        team: teamSchema.nullable().default(null),
      }),
    )
    .min(2),

  turn: z
    .strictObject({
      turnId: positiveNumber,
      playerId: text,
      // Null in a Mega draft, where the player chooses one of the open cards.
      character: wholeCharacterSchema.nullable(),
      pauseUsed: z.boolean(),
      // A teammate's suggestion in a Team duel. Matches saved before suggestions existed have none.
      suggestion: z.strictObject({ playerId: text, attributeKey: text }).nullable().default(null),
      // A teammate's suggested card in a Mega draft.
      suggestedCard: z.strictObject({ playerId: text, characterId: text }).nullable().default(null),
    })
    .nullable(),

  // PRIVATE. A Bid war's round. Matches saved before there was one have none.
  round: z
    .strictObject({
      stepId: positiveNumber,
      number: positiveNumber,
      step: roundStepSchema,
      open: wholeCharacterSchema,
      faceDown: wholeCharacterSchema,
      hint: text.nullable(),
      sides: z.tuple([savedSideSchema, savedSideSchema]),
      first: z.union([z.literal(0), z.literal(1)]).nullable(),
      isTie: z.boolean(),
      taken: roundCardSchema.nullable(),
    })
    .nullable()
    .default(null),
  // PRIVATE. Bid war: who had no coins left, and after which round, for a title. Matches
  // saved before there were titles have nobody.
  broke: z.array(z.strictObject({ playerId: text, round: positiveNumber })).default([]),

  selections: z.array(
    z.strictObject({
      turnId: positiveNumber,
      playerId: text,
      attributeKey: text,
      character: z.strictObject(characterFields),
      source: z.enum(['manual', 'auto']),
      rating: wholeNumber,
      ratingVersion: positiveNumber,
      pickedAt: z.date(),
    }),
  ),

  winnerIds: z.array(text),
  results: z.array(
    z.strictObject({
      playerId: text,
      rank: positiveNumber.nullable(),
      score: wholeNumber.nullable(),
      bestAttribute: text.nullable(),
      weakestAttribute: text.nullable(),
      // Clash rounds won. Null without a Clash, and in matches saved before there was one.
      roundsWon: wholeNumber.nullable().default(null),
    }),
  ),
  // Each team's result, best first. Null in a mode without teams.
  teamResults: z
    .array(
      z.strictObject({
        team: teamSchema,
        playerIds: z.array(text),
        rank: positiveNumber.nullable(),
        score: wholeNumber.nullable(),
        bestAttribute: text.nullable(),
        weakestAttribute: text.nullable(),
        roundsWon: wholeNumber.nullable().default(null),
      }),
    )
    .nullable()
    .default(null),
  // The Clash rounds, in the order they are fought. Null without a Clash.
  clashRounds: z
    .array(z.strictObject({ attributeKey: text, wonBy: z.array(text), label: clashLabelKeySchema }))
    .nullable()
    .default(null),
  // "Luck or skill?", as the results page shows it. Null when there was nothing to explain,
  // and in matches saved before there was one.
  luckOrSkill: luckOrSkillSchema.nullable().default(null),
  // PRIVATE. The match is over, and signed-in players may still wait for their XP. Once
  // everyone has it, this is false.
  xpDue: z.boolean().default(false),

  startedAt: z.date(),
  updatedAt: z.date(),
  completedAt: z.date().nullable(),
  expiresAt: z.date().nullable(),

  // While the results are shown: who pressed Play again, and the next match's settings,
  // players and teams. Kept apart from the fields above, which never change once the match
  // has ended. Matches saved before teams could change there have no lineup.
  rematch: z
    .strictObject({
      readyIds: z.array(text),
      settings: settingsSchema,
      lineup: z
        .array(z.strictObject({ playerId: text, team: teamSchema.nullable(), wantsToSwitch: z.boolean() }))
        .nullable()
        .default(null),
      activeAt: z.date(),
    })
    .nullable()
    .default(null),

  // The friends' vote after the last pick. Who voted for whom is kept only here, so that
  // a restart can carry on. Matches saved before votes existed have none.
  vote: z
    .strictObject({
      endsAt: z.date(),
      ballots: z.array(z.strictObject({ voterId: text, choiceId: text })),
      endedAt: z.date().nullable(),
    })
    .nullable()
    .default(null),

  // The Clash while it runs, so that a restart carries on at the same round.
  clash: z
    .strictObject({
      round: wholeNumber,
      phase: z.enum(['look', 'result']),
      phaseEndsAt: z.date(),
      skippedIds: z.array(text),
      endedAt: z.date().nullable(),
    })
    .nullable()
    .default(null),
});

export type SavedMatch = z.infer<typeof savedMatchFields>;

/**
 * A live match has a turn, in a Mega draft first the look at the cards, or in a Bid war a
 * round, and no ending. An ended match has an ending and none of them.
 */
export const savedMatchSchema = savedMatchFields
  .refine(
    ({ status, turn, lookEndsAt, round, endReason, completedAt, expiresAt }) => {
      const isLive = status === 'in_progress';
      const parts = [turn, lookEndsAt, round].filter((part) => part !== null).length;
      return parts === (isLive ? 1 : 0) && [endReason, completedAt, expiresAt].every((value) => (value === null) === isLive);
    },
    { message: 'the turn and the ending must fit the status', path: ['status'] },
  )
  .refine(({ status, rematch }) => rematch === null || status === 'finished', {
    message: 'only a finished match can have a rematch',
    path: ['rematch'],
  })
  .refine(({ status, xpDue }) => !xpDue || status === 'finished', { message: 'only a finished match gives XP', path: ['xpDue'] })
  .refine(({ status, vote, rematch }) => vote === null || (status === 'finished' && (vote.endedAt !== null || rematch === null)), {
    message: 'only a finished match can have a vote, and the rematch comes after it',
    path: ['vote'],
  })
  .refine(
    ({ status, clash, clashRounds, rematch }) =>
      clash === null ||
      (status === 'finished' && clashRounds !== null && clash.round < clashRounds.length && (clash.endedAt !== null || rematch === null)),
    { message: 'only a finished match with rounds can have a Clash, and the rematch comes after it', path: ['clash'] },
  );

/** A problem with a saved match. Its message never holds a value from the match, so it is safe to log. */
export class SavedMatchError extends Error {
  static from(error: z.ZodError): SavedMatchError {
    const paths = error.issues.map(({ path }) => path.join('.') || 'the top level');
    return new SavedMatchError(`The record has a problem at: ${paths.join(', ')}`);
  }
}

/** For the log, when a match can't be saved or loaded. The message could contain the match, so it is left out. */
export function describeError(error: unknown): string {
  if (error instanceof SavedMatchError) return error.message;
  if (!(error instanceof Error)) return 'Something that is not an Error was thrown.';
  return nameAndCode(error);
}

/** What a match shows for a player who has deleted their account. */
export const deletedName = 'Deleted player';

/** MongoDB deletes the match at this time. */
export const findExpiry = (endedAt: number): Date => new Date(endedAt + keepForMs);

/** Copies everything that a restarted server needs. Connections and countdowns start again, so they aren't saved. */
export function buildSavedMatch(room: Room, now: number): SavedMatch {
  const { match, settings, gameId, matchStartedAt, matchEndedAt, rematch, vote, clash } = room;
  if (!match || gameId === null || matchStartedAt === null) throw new SavedMatchError('This room has no match to save.');

  const record: SavedMatch = {
    _id: gameId,
    roomCode: room.roomCode,
    status: match.status,
    endReason: match.results?.endReason ?? null,
    version: room.version,
    matchNumber: room.matchNumber,
    hostId: room.hostId,
    settings: {
      mode: settings.mode,
      howToWin: settings.howToWin,
      maxPlayers: settings.maxPlayers,
      turnSeconds: settings.turnSeconds,
      animeCategories: [...settings.animeCategories],
    },
    attributes: match.attributes.map(({ key, name, description, weight }) => ({ key, name, description, weight })),
    poolTotals: { ...match.poolTotals },
    poolSize: match.poolSize,
    deck: [...match.deck],
    recentlyDealt: [...match.recentlyDealt],
    openCards: [...match.openCards],
    lookEndsAt: toDate(match.lookEndsAt),
    order: [...match.order],
    players: match.players.map(({ playerId, seat, status, forfeitedAt, team }) => {
      const player = room.players[seat];
      if (player?.playerId !== playerId) throw new SavedMatchError('The room and the match disagree about a seat.');
      const { username, tokenHash, accountId } = player;
      return { playerId, username, seat, status, tokenHash, accountId, forfeitedAt: toDate(forfeitedAt), team };
    }),
    turn: match.turn && {
      turnId: match.turn.turnId,
      playerId: match.turn.playerId,
      character: match.turn.character && copyCharacter(match.turn.character),
      pauseUsed: match.turn.pauseUsed,
      suggestion: match.turn.suggestion && { playerId: match.turn.suggestion.playerId, attributeKey: match.turn.suggestion.attributeKey },
      suggestedCard: match.turn.suggestedCard && { playerId: match.turn.suggestedCard.playerId, characterId: match.turn.suggestedCard.characterId },
    },
    round: match.round && {
      stepId: match.round.stepId,
      number: match.round.number,
      step: match.round.step,
      open: copyCharacter(match.round.open),
      faceDown: copyCharacter(match.round.faceDown),
      hint: match.round.hint,
      sides: [copySide(match.round.sides[0]), copySide(match.round.sides[1])],
      first: match.round.first,
      isTie: match.round.isTie,
      taken: match.round.taken,
    },
    broke: match.broke.map(({ playerId, round }) => ({ playerId, round })),
    selections: match.selections.map((selection) => ({
      turnId: selection.turnId,
      playerId: selection.playerId,
      attributeKey: selection.attributeKey,
      character: {
        characterId: selection.character.characterId,
        name: selection.character.name,
        title: selection.character.title,
        anime: selection.character.anime,
        imageUrl: selection.character.imageUrl,
      },
      source: selection.source,
      rating: selection.rating,
      ratingVersion: selection.ratingVersion,
      pickedAt: new Date(selection.pickedAt),
    })),
    winnerIds: [...(match.results?.winnerIds ?? [])],
    results: (match.results?.ranking ?? []).map(({ playerId, rank, score, bestAttribute, weakestAttribute, roundsWon }) => ({
      playerId,
      rank,
      score,
      bestAttribute,
      weakestAttribute,
      roundsWon,
    })),
    teamResults:
      match.results?.teams?.map(({ team, playerIds, rank, score, bestAttribute, weakestAttribute, roundsWon }) => ({
        team,
        playerIds: [...playerIds],
        rank,
        score,
        bestAttribute,
        weakestAttribute,
        roundsWon,
      })) ?? null,
    clashRounds:
      match.results?.rounds?.map(({ attributeKey, wonBy, label }) => ({ attributeKey, wonBy: [...wonBy], label })) ?? null,
    luckOrSkill: match.results?.luckOrSkill ? copyLuckOrSkill(match.results.luckOrSkill) : null,
    xpDue: room.isXpDue,
    startedAt: new Date(matchStartedAt),
    updatedAt: new Date(now),
    completedAt: toDate(matchEndedAt),
    expiresAt: matchEndedAt === null ? null : findExpiry(matchEndedAt),
    rematch: rematch && {
      readyIds: [...rematch.readyIds],
      settings: {
        mode: rematch.settings.mode,
        howToWin: rematch.settings.howToWin,
        maxPlayers: rematch.settings.maxPlayers,
        turnSeconds: rematch.settings.turnSeconds,
        animeCategories: [...rematch.settings.animeCategories],
      },
      lineup: rematch.lineup.map(({ playerId, team, wantsToSwitch }) => ({ playerId, team, wantsToSwitch })),
      activeAt: new Date(rematch.activeAt),
    },
    vote: vote && {
      endsAt: new Date(vote.endsAt),
      ballots: vote.ballots.map(({ voterId, choiceId }) => ({ voterId, choiceId })),
      endedAt: toDate(vote.endedAt),
    },
    clash: clash && {
      round: clash.round,
      phase: clash.phase,
      phaseEndsAt: new Date(clash.phaseEndsAt),
      skippedIds: [...clash.skippedIds],
      endedAt: toDate(clash.endedAt),
    },
  };

  const checked = savedMatchSchema.safeParse(record);
  if (checked.success) return checked.data;
  throw SavedMatchError.from(checked.error);
}

/**
 * The opposite of buildSavedMatch. Everyone is offline and a live turn is paused.
 * Throws a SavedMatchError if the match can't go on.
 */
export function restoreRoom(record: SavedMatch, catalogue: CharacterCatalogue): Room {
  const turnMs = record.settings.turnSeconds * 1_000 + timing.turnBufferMs;
  const { turn } = record;
  const pool = findPool(record, catalogue);
  const inPool = new Set(pool.map(({ slug }) => slug));
  const taken = new Set(record.selections.map(({ character }) => character.characterId));
  const mode = modeOf(record.settings.mode);
  const players = record.players.map(({ playerId, seat, status, forfeitedAt, team }): MatchPlayer => ({
    playerId,
    seat,
    status,
    connection: 'offline',
    graceEndsAt: null,
    forfeitedAt: forfeitedAt?.getTime() ?? null,
    team,
  }));
  const match: Match = {
    mode: record.settings.mode,
    howToWin: record.settings.howToWin,
    status: record.status,
    turnMs,
    attributes: record.attributes,
    pool,
    // These stay as they were, so best and weakest pick mean the same for every turn.
    poolTotals: record.poolTotals,
    poolSize: record.poolSize,
    // The same deck carries on. A character taken out of the game since then is skipped,
    // and one added since then joins the next deck.
    deck: record.deck.filter((id) => inPool.has(id)),
    recentlyDealt: record.recentlyDealt,
    // An open card taken out of the game since then leaves the grid, unless it was taken.
    openCards: record.openCards.filter((id) => inPool.has(id) || taken.has(id)),
    lookEndsAt: record.lookEndsAt?.getTime() ?? null,
    // The modes that saved no order decided it from the seats alone, so it comes out the same.
    order: record.order.length > 0 ? record.order : mode.orderOfPlay(players, () => 0),
    players,
    turn: turn && {
      turnId: turn.turnId,
      playerId: turn.playerId,
      character: turn.character && restoreCharacter(turn.character),
      deadlineAt: null,
      pausedRemainingMs: turnMs,
      pauseUsed: turn.pauseUsed,
      suggestion: turn.suggestion && { playerId: turn.suggestion.playerId, attributeKey: turn.suggestion.attributeKey },
      suggestedCard: turn.suggestedCard && { playerId: turn.suggestedCard.playerId, characterId: turn.suggestedCard.characterId },
    },
    round: record.round && {
      stepId: record.round.stepId,
      number: record.round.number,
      step: record.round.step,
      deadlineAt: null,
      pausedRemainingMs: turnMs,
      open: restoreCharacter(record.round.open),
      faceDown: restoreCharacter(record.round.faceDown),
      hint: record.round.hint,
      sides: [
        { ...copySide(record.round.sides[0]), pause: 'unused' },
        { ...copySide(record.round.sides[1]), pause: 'unused' },
      ],
      first: record.round.first,
      isTie: record.round.isTie,
      taken: record.round.taken,
    },
    broke: record.broke,
    selections: record.selections.map((selection) => ({ ...selection, pickedAt: selection.pickedAt.getTime() })),
    results: record.endReason && {
      endReason: record.endReason,
      winnerIds: record.winnerIds,
      ranking: record.results,
      teams: record.teamResults,
      rounds: record.clashRounds,
      luckOrSkill: record.luckOrSkill,
    },
  };

  if (match.turn) {
    const { playerId, suggestion, suggestedCard } = match.turn;
    const canPlay = findPlayer(match, playerId).status === 'active' && !hasFullProfile(match, playerId);
    if (!canPlay) throw new SavedMatchError('The turn belongs to a player who has no turns left.');
    // A suggestion that no longer fits is dropped. The turn can go on without it.
    const suggesters = mode.suggestersOf(match, playerId);
    const fits =
      suggestion !== null &&
      suggesters.includes(suggestion.playerId) &&
      unfilledAttributes(match, playerId).some(({ key }) => key === suggestion.attributeKey);
    if (!fits) match.turn.suggestion = null;
    const cardFits = suggestedCard !== null && suggesters.includes(suggestedCard.playerId) && freeCards(match).includes(suggestedCard.characterId);
    if (!cardFits) match.turn.suggestedCard = null;
  }
  if (match.status === 'in_progress' && mode.cards.from === 'open' && freeCards(match).length < countPicksLeft(match)) {
    throw new SavedMatchError('Too few open cards are left to finish the match.');
  }
  if (match.round) {
    const { round } = match;
    const roundsLeft = roundCountOf(match) - round.number;
    if (match.deck.length < roundsLeft * 2) throw new SavedMatchError('Too few characters are left to finish the match.');
    if (round.sides.some(({ playerId }) => unfilledAttributes(match, playerId).length !== roundsLeft + 1)) {
      throw new SavedMatchError('The round does not fit the picks.');
    }
  }

  const matchEndedAt = record.completedAt?.getTime() ?? null;
  return {
    roomCode: record.roomCode,
    version: record.version,
    hostId: record.hostId,
    settings: record.settings,
    // The server adds the ranks and titles, which only the accounts know.
    players: record.players.map(({ playerId, username, tokenHash, accountId, team }) => ({
      ...{ playerId, username, tokenHash, accountId, team, badge: null, graceEndsAt: null, wantsToSwitch: false },
    })),
    match,
    matchNumber: record.matchNumber,
    gameId: record._id,
    matchStartedAt: record.startedAt.getTime(),
    lobbyActiveAt: record.startedAt.getTime(),
    matchEndedAt,
    vote: restoreVote(record),
    clash: restoreClash(record),
    rematch: restoreRematch(record, matchEndedAt),
    isXpDue: record.xpDue,
    xpNews: new Map(),
  };
}

/** How many picks every build still needs, counting a team's build once. */
function countPicksLeft(match: Match): number {
  const counted = new Set<string>();
  let left = 0;
  for (const { playerId, status } of match.players) {
    if (status !== 'active' || counted.has(playerId)) continue;
    for (const builder of buildOf(match, playerId)) counted.add(builder);
    left += unfilledAttributes(match, playerId).length;
  }
  return left;
}

/** Only votes by and for players still in the ranking count. The service gives an open vote its time again. */
function restoreVote({ vote, players }: SavedMatch): Room['vote'] {
  if (!vote) return null;
  const isActive = (playerId: string) => players.some((player) => player.playerId === playerId && player.status === 'active');
  return {
    endsAt: vote.endsAt.getTime(),
    ballots: vote.ballots.filter(({ voterId, choiceId }) => isActive(voterId) && isActive(choiceId)),
    endedAt: vote.endedAt?.getTime() ?? null,
  };
}

/** The service starts the round on show again from its look. Only players still in the match can have skipped. */
function restoreClash({ clash, players }: SavedMatch): Room['clash'] {
  if (!clash) return null;
  const isActive = (playerId: string) => players.some((player) => player.playerId === playerId && player.status === 'active');
  return {
    round: clash.round,
    phase: clash.phase,
    phaseEndsAt: clash.phaseEndsAt.getTime(),
    skippedIds: clash.skippedIds.filter(isActive),
    endedAt: clash.endedAt?.getTime() ?? null,
  };
}

/** Today's characters in the match's categories. An ended match draws no more characters, so it needs none. */
function findPool({ status, settings, attributes }: SavedMatch, catalogue: CharacterCatalogue): DraftCharacter[] {
  if (status !== 'in_progress') return [];
  const pool = catalogue.characters.filter(
    ({ categoryKey, ratings }) =>
      settings.animeCategories.includes(categoryKey) && attributes.every(({ key }) => ratings[key] !== undefined),
  );
  if (pool.length < lobbyOptions.minPoolSize) {
    throw new SavedMatchError(`Only ${pool.length} characters are left in its categories.`);
  }
  return pool;
}

/**
 * A finished match saved before rematches existed gets an empty one, as if it had just ended.
 * Not while its vote or Clash is open. One saved before there was a lineup gets this match's players
 * in order, with their teams. Only players still in the ranking can be ready or in the lineup.
 */
function restoreRematch({ status, rematch, settings, players, vote, clash }: SavedMatch, endedAt: number | null): Room['rematch'] {
  if (status !== 'finished' || endedAt === null || vote?.endedAt === null || clash?.endedAt === null) return null;
  const nextSettings = rematch?.settings ?? settings;
  const hasTeams = modeOf(nextSettings.mode).hasTeams(nextSettings.maxPlayers);
  const canPlay = (playerId: string) => players.some((player) => player.playerId === playerId && player.status === 'active');
  const saved = rematch?.lineup ?? players.map(({ playerId, team }) => ({ playerId, team, wantsToSwitch: false }));
  const lineup = saved
    .filter(({ playerId }) => canPlay(playerId))
    .map(({ playerId, team, wantsToSwitch }) => ({ playerId, team: hasTeams ? team : null, wantsToSwitch: hasTeams && wantsToSwitch }));
  if (!rematch) return { readyIds: [], settings, lineup, activeAt: endedAt, hostMovesAt: null };
  const readyIds = rematch.readyIds.filter(canPlay);
  return { readyIds, settings: rematch.settings, lineup, activeAt: rematch.activeAt.getTime(), hostMovesAt: null };
}

const toDate = (time: number | null): Date | null => (time === null ? null : new Date(time));

type SavedSide = z.infer<typeof savedSideSchema>;

const copySide = ({ playerId, coins, bid, slot, isAutoSlot, isDone, suggestion }: SavedSide): SavedSide => ({
  playerId,
  coins,
  bid,
  slot,
  isAutoSlot,
  isDone,
  suggestion: suggestion && { playerId: suggestion.playerId, choice: copyChoice(suggestion.choice) },
});

const restoreCharacter = ({ characterId, name, title, anime, imageUrl, ratings, ratingVersion }: z.infer<typeof wholeCharacterSchema>): DraftCharacter => ({
  slug: characterId,
  name,
  title,
  anime,
  imageUrl,
  ratings,
  ratingVersion,
});

const copyCharacter = ({ slug, name, title, anime, imageUrl, ratings, ratingVersion }: DraftCharacter) => ({
  characterId: slug,
  name,
  title,
  anime,
  imageUrl,
  ratings: { ...ratings },
  ratingVersion,
});
