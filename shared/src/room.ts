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
/** The vote lasts 30 seconds. A little room, so that a longer one can't break the game. */
const maxVoteMs = 120_000;

/** The ways to play. Each one's rules are in server/src/domain/modes/. */
export const modeKeySchema = z.enum(['normal', 'team-duel']);

/** Team 1 or Team 2, in a mode with teams. */
export const teamSchema = z.union([z.literal(1), z.literal(2)]);

const roomSettingsSchema = z.strictObject({
  mode: modeKeySchema,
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
    /** Null in a mode without teams. */
    team: teamSchema.nullable(),
    /** In a Team duel lobby: this player asked to switch, and the other team is full. */
    wantsToSwitch: z.boolean(),
  })
  .refine((player) => (player.graceRemainingMs !== null) === (player.connection === 'reconnecting'), {
    message: 'graceRemainingMs must be a number only while reconnecting',
    path: ['graceRemainingMs'],
  })
  .refine((player) => !player.wantsToSwitch || player.team !== null, {
    message: 'only a player in a team can want to switch',
    path: ['wantsToSwitch'],
  });

const publicCharacterSchema = z.strictObject({
  characterId: keySchema,
  name: z.string(),
  /** Empty if the character has none. */
  title: z.string(),
  anime: z.string(),
  imageUrl: z.url({ protocol: /^https?$/ }),
});

const publicTurnSchema = z
  .strictObject({
    turnId: positiveNumber,
    playerId: playerIdSchema,
    character: publicCharacterSchema,
    availableAttributes: z.array(keySchema).min(1),
    /** Without the hidden 1.5-second buffer, and never below 0. */
    remainingMs: wholeNumber,
    paused: z.boolean(),
    /** Who may suggest an attribute to this turn's player: in a Team duel, their teammate. Empty otherwise. */
    suggesterIds: z.array(playerIdSchema),
    /** A teammate's suggestion, which everyone sees. Null until there is one, and again in every new turn. */
    suggestion: z.strictObject({ playerId: playerIdSchema, attributeKey: keySchema }).nullable(),
  })
  .refine(({ suggestion, suggesterIds, availableAttributes }) => suggestion === null || (suggesterIds.includes(suggestion.playerId) && availableAttributes.includes(suggestion.attributeKey)), {
    message: 'only a teammate can suggest, and only a free attribute',
    path: ['suggestion'],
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
const rematchSchema = z
  .strictObject({
    readyIds: z.array(playerIdSchema),
    settings: roomSettingsSchema,
    /** The modes the host can choose for the next match now, its own first. See canChangeRematchMode on the server. */
    modes: z.array(modeKeySchema).min(1),
    /**
     * In a Team duel: the next match's teams, each player in their team's order, with who
     * wants to switch. Only players still here. Null when the next match has no teams.
     */
    teams: z.array(z.strictObject({ playerId: playerIdSchema, team: teamSchema, wantsToSwitch: z.boolean() })).nullable(),
  })
  .refine(({ settings, modes, teams }) => modes[0] === settings.mode && (teams !== null) === (settings.mode === 'team-duel'), {
    message: 'the next match’s own mode comes first, and only a Team duel has teams',
    path: ['teams'],
  });

/**
 * "Who do you think won?", between the last pick and the scores. While it is open it says
 * only who has voted, never for whom, and there are no results yet. Once it is over, it
 * says how many votes each player got, and whether most votes went to a winner.
 */
const voteSchema = z.discriminatedUnion('isOpen', [
  z.strictObject({
    isOpen: z.literal(true),
    remainingMs: wholeNumber.max(maxVoteMs),
    votedIds: z.array(playerIdSchema),
  }),
  z.strictObject({
    isOpen: z.literal(false),
    /** Everyone still in the match, in seat order. */
    counts: z.array(z.strictObject({ playerId: playerIdSchema, votes: wholeNumber })),
    /** none: nobody voted. split: as many votes went to a winner as to someone else. */
    verdict: z.enum(['right', 'wrong', 'split', 'none']),
  }),
]);

/** A team's result. Its players share one build, so they share its score and its best and weakest pick. */
const teamResultSchema = z.strictObject({
  team: teamSchema,
  /** Who played for the team, in its order, including anyone who forfeited. */
  playerIds: z.array(playerIdSchema),
  /** Null for a team that everyone left. */
  rank: positiveNumber.nullable(),
  /** Null after a walkover, as are the two attributes. */
  score: wholeNumber.nullable(),
  bestAttribute: keySchema.nullable(),
  weakestAttribute: keySchema.nullable(),
});

const matchResultsSchema = z.strictObject({
  endReason: endReasonSchema,
  /** Two or more IDs mean a draw, except in a mode with teams, where teammates win together. */
  winnerIds: z.array(playerIdSchema),
  ranking: z.array(rankingEntrySchema),
  /** Each team, best first. Null in a mode without teams. */
  teams: z.array(teamResultSchema).nullable(),
});

export const roomStateSchema = z
  .strictObject({
    version: wholeNumber,
    roomCode: roomCodeSchema,
    /** voting: every pick is made, and the results wait for the vote. */
    status: z.enum(['lobby', 'in_progress', 'voting', 'finished', 'abandoned']),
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
    /** Null if the match had no vote: before it ends, after a walkover, or after everyone left. */
    vote: voteSchema.nullable(),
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
  })
  .refine(({ status, vote }) => (vote?.isOpen === true) === (status === 'voting') && (vote === null || status !== 'in_progress'), {
    message: 'the vote is open only while the status is voting, and there is none during a match',
    path: ['vote'],
  })
  .refine(({ settings, players }) => players.every(({ team }) => (team !== null) === (settings.mode === 'team-duel')), {
    message: 'players have a team only in a Team duel',
    path: ['players'],
  })
  .refine(({ settings, turn }) => settings.mode === 'team-duel' || turn === null || (turn.suggesterIds.length === 0 && turn.suggestion === null), {
    message: 'only a Team duel has suggestions',
    path: ['turn'],
  })
  .refine(({ settings, results, vote }) => (results === null || (results.teams !== null) === (settings.mode === 'team-duel')) && (settings.mode !== 'team-duel' || vote === null), {
    message: 'only a Team duel has team results, and it has no vote',
    path: ['results'],
  });

export type RoomState = z.infer<typeof roomStateSchema>;
export type RoomSettings = z.infer<typeof roomSettingsSchema>;
export type ModeKey = z.infer<typeof modeKeySchema>;
export type Team = z.infer<typeof teamSchema>;
export type TeamResult = z.infer<typeof teamResultSchema>;
export type EndReason = z.infer<typeof endReasonSchema>;
export type RankingEntry = z.infer<typeof rankingEntrySchema>;
export type MatchResults = z.infer<typeof matchResultsSchema>;
export type RematchState = z.infer<typeof rematchSchema>;
export type VoteState = z.infer<typeof voteSchema>;
