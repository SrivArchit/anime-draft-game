import { z } from 'zod';

// The room_state payload: everything players may see.
//
// The server builds it by copying named fields, then checks it with
// roomStateSchema before sending. z.strictObject rejects any field that is not
// listed, so a rating, weight or token added by mistake never leaves the server.
// The browser uses only the types.

export const roomCodeSchema = z.string().regex(/^[A-Z0-9]{6}$/);
export const playerIdSchema = z.string().regex(/^p_[A-Za-z0-9_-]{10}$/);

const keySchema = z.string().min(1).max(100);
const wholeNumber = z.number().int().min(0);
const positiveNumber = z.number().int().min(1);

/** The longest countdown is the 2 minutes that the results page holds a seat for a rematch. */
const maxGraceMs = 120_000;

const roomSettingsSchema = z.strictObject({
  maxPlayers: positiveNumber,
  turnSeconds: positiveNumber,
  animeCategories: z.array(keySchema),
});

const publicAttributeSchema = z.strictObject({
  key: keySchema,
  name: z.string(),
  description: z.string(),
});

const publicPlayerSchema = z
  .strictObject({
    playerId: playerIdSchema,
    username: z.string(),
    seat: wholeNumber,
    status: z.enum(['active', 'forfeited']),
    connection: z.enum(['connected', 'reconnecting', 'offline']),
    graceRemainingMs: wholeNumber.max(maxGraceMs).nullable(),
  })
  .refine((player) => (player.graceRemainingMs !== null) === (player.connection === 'reconnecting'), {
    message: 'graceRemainingMs must be a number only while reconnecting',
    path: ['graceRemainingMs'],
  });

const publicCharacterSchema = z.strictObject({
  characterId: keySchema,
  name: z.string(),
  /** Empty if the character has none. */
  title: z.string(),
  anime: z.string(),
  imageUrl: z.url({ protocol: /^https?$/ }),
});

const publicTurnSchema = z.strictObject({
  turnId: positiveNumber,
  playerId: playerIdSchema,
  character: publicCharacterSchema,
  availableAttributes: z.array(keySchema).min(1),
  /** Without the hidden 1.5-second buffer, and never below 0. */
  remainingMs: wholeNumber,
  paused: z.boolean(),
});

const publicSelectionSchema = z.strictObject({
  turnId: positiveNumber,
  playerId: playerIdSchema,
  attributeKey: keySchema,
  character: publicCharacterSchema,
  source: z.enum(['manual', 'auto']),
});

const endReasonSchema = z.enum(['completed', 'walkover', 'abandoned']);

const rankingEntrySchema = z.strictObject({
  playerId: playerIdSchema,
  /** Null for forfeited players. */
  rank: positiveNumber.nullable(),
  /** Null for forfeited players and for a walkover, as are the two attributes. */
  score: wholeNumber.nullable(),
  bestAttribute: keySchema.nullable(),
  weakestAttribute: keySchema.nullable(),
});

/** While the results are shown: who pressed Play again, and the settings for the next match. */
const rematchSchema = z.strictObject({
  readyIds: z.array(playerIdSchema),
  settings: roomSettingsSchema,
});

const matchResultsSchema = z.strictObject({
  endReason: endReasonSchema,
  /** Two or more IDs mean a draw. */
  winnerIds: z.array(playerIdSchema),
  ranking: z.array(rankingEntrySchema),
});

export const roomStateSchema = z
  .strictObject({
    version: wholeNumber,
    roomCode: roomCodeSchema,
    status: z.enum(['lobby', 'in_progress', 'finished', 'abandoned']),
    /** 1 for the room's first match, 2 for its first rematch, and so on. */
    matchNumber: positiveNumber,
    hostId: playerIdSchema,
    /** The settings of this match, or of the lobby. A rematch's settings are in rematch. */
    settings: roomSettingsSchema,
    attributes: z.array(publicAttributeSchema),
    players: z.array(publicPlayerSchema),
    /** Null outside a live match. */
    turn: publicTurnSchema.nullable(),
    selections: z.array(publicSelectionSchema),
    /** Null until the match ends. */
    results: matchResultsSchema.nullable(),
    /** Only while the results of a finished match are shown. */
    rematch: rematchSchema.nullable(),
  })
  .refine(({ status, turn }) => (turn !== null) === (status === 'in_progress'), {
    message: 'there must be a turn only while the match is in progress',
    path: ['turn'],
  })
  .refine(({ status, results }) => (results !== null) === (status === 'finished' || status === 'abandoned'), {
    message: 'there must be results only after the match ends',
    path: ['results'],
  })
  .refine(({ status, rematch }) => rematch === null || status === 'finished', {
    message: 'there can be a rematch only after a finished match',
    path: ['rematch'],
  });

export type RoomState = z.infer<typeof roomStateSchema>;
export type RoomSettings = z.infer<typeof roomSettingsSchema>;
export type EndReason = z.infer<typeof endReasonSchema>;
export type RankingEntry = z.infer<typeof rankingEntrySchema>;
export type MatchResults = z.infer<typeof matchResultsSchema>;
export type RematchState = z.infer<typeof rematchSchema>;
