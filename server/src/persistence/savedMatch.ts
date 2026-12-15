// The record of one match in the games collection.
//
// It holds private ratings, weights and token hashes. It is never sent to a
// player and never logged.

import { z } from 'zod';
import type { DraftCharacter } from '../domain/match.ts';
import type { Room } from '../rooms/room.ts';

const keepForMs = 30 * 24 * 60 * 60_000;

const text = z.string().min(1);
const wholeNumber = z.number().int().min(0);
const positiveNumber = z.number().int().min(1);
/** One whole number for each attribute key. */
const numberPerAttribute = z.record(text, wholeNumber);

const characterFields = { characterId: text, name: text, anime: text, imageUrl: text };

const savedMatchFields = z.strictObject({
  _id: text,
  roomCode: text,
  status: z.enum(['in_progress', 'finished', 'abandoned']),
  endReason: z.enum(['completed', 'walkover', 'abandoned']).nullable(),
  version: positiveNumber,
  hostId: text,
  settings: z.strictObject({ maxPlayers: positiveNumber, turnSeconds: positiveNumber, animeCategories: z.array(text) }),

  attributes: z.array(z.strictObject({ key: text, name: text, description: z.string(), weight: positiveNumber })).min(1),
  poolTotals: numberPerAttribute,
  poolSize: positiveNumber,

  players: z
    .array(
      z.strictObject({
        playerId: text,
        username: text,
        seat: wholeNumber,
        status: z.enum(['active', 'forfeited']),
        tokenHash: text,
        forfeitedAt: z.date().nullable(),
      }),
    )
    .min(2),

  turn: z
    .strictObject({
      turnId: positiveNumber,
      playerId: text,
      // The whole character, so an import before a restart can't change it.
      character: z.strictObject({ ...characterFields, ratings: numberPerAttribute, ratingVersion: positiveNumber }),
      pauseUsed: z.boolean(),
    })
    .nullable(),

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
    }),
  ),

  startedAt: z.date(),
  updatedAt: z.date(),
  completedAt: z.date().nullable(),
  expiresAt: z.date().nullable(),
});

export type SavedMatch = z.infer<typeof savedMatchFields>;

/** A live match has a turn and no ending. An ended match has an ending and no turn. */
export const savedMatchSchema = savedMatchFields.refine(
  ({ status, turn, endReason, completedAt, expiresAt }) => {
    const isLive = status === 'in_progress';
    return (turn !== null) === isLive && [endReason, completedAt, expiresAt].every((value) => (value === null) === isLive);
  },
  { message: 'the turn and the ending must fit the status', path: ['status'] },
);

/** Its message names only the field, so it is safe to log. */
export class SavedMatchError extends Error {}

/** MongoDB deletes the match at this time. */
export const findExpiry = (endedAt: number): Date => new Date(endedAt + keepForMs);

/** Copies everything that a restarted server needs. Connections and countdowns start again, so they aren't saved. */
export function buildSavedMatch(room: Room, now: number): SavedMatch {
  const { match, settings, gameId, matchStartedAt, matchEndedAt } = room;
  if (!match || gameId === null || matchStartedAt === null) throw new SavedMatchError('This room has no match to save.');

  const record: SavedMatch = {
    _id: gameId,
    roomCode: room.roomCode,
    status: match.status,
    endReason: match.results?.endReason ?? null,
    version: room.version,
    hostId: room.hostId,
    settings: {
      maxPlayers: settings.maxPlayers,
      turnSeconds: settings.turnSeconds,
      animeCategories: [...settings.animeCategories],
    },
    attributes: match.attributes.map(({ key, name, description, weight }) => ({ key, name, description, weight })),
    poolTotals: { ...match.poolTotals },
    poolSize: match.poolSize,
    players: match.players.map(({ playerId, seat, status, forfeitedAt }) => {
      const player = room.players[seat];
      if (player?.playerId !== playerId) throw new SavedMatchError('The room and the match disagree about a seat.');
      const { username, tokenHash } = player;
      return { playerId, username, seat, status, tokenHash, forfeitedAt: toDate(forfeitedAt) };
    }),
    turn: match.turn && {
      turnId: match.turn.turnId,
      playerId: match.turn.playerId,
      character: copyCharacter(match.turn.character),
      pauseUsed: match.turn.pauseUsed,
    },
    selections: match.selections.map((selection) => ({
      turnId: selection.turnId,
      playerId: selection.playerId,
      attributeKey: selection.attributeKey,
      character: {
        characterId: selection.character.characterId,
        name: selection.character.name,
        anime: selection.character.anime,
        imageUrl: selection.character.imageUrl,
      },
      source: selection.source,
      rating: selection.rating,
      ratingVersion: selection.ratingVersion,
      pickedAt: new Date(selection.pickedAt),
    })),
    winnerIds: [...(match.results?.winnerIds ?? [])],
    results: (match.results?.ranking ?? []).map(({ playerId, rank, score, bestAttribute, weakestAttribute }) => ({
      playerId,
      rank,
      score,
      bestAttribute,
      weakestAttribute,
    })),
    startedAt: new Date(matchStartedAt),
    updatedAt: new Date(now),
    completedAt: toDate(matchEndedAt),
    expiresAt: matchEndedAt === null ? null : findExpiry(matchEndedAt),
  };

  const checked = savedMatchSchema.safeParse(record);
  if (checked.success) return checked.data;
  // Only the field names. The values could be private.
  const paths = checked.error.issues.map(({ path }) => path.join('.') || 'the top level');
  throw new SavedMatchError(`The record has a problem at: ${paths.join(', ')}`);
}

const toDate = (time: number | null): Date | null => (time === null ? null : new Date(time));

const copyCharacter = ({ slug, name, anime, imageUrl, ratings, ratingVersion }: DraftCharacter) => ({
  characterId: slug,
  name,
  anime,
  imageUrl,
  ratings: { ...ratings },
  ratingVersion,
});
