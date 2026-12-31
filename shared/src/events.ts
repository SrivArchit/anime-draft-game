import { z } from 'zod';
import { errorCodeSchema } from './errors.ts';
import { keySchema, playerIdSchema, roomCodeSchema, roomStateSchema, roundCardSchema, type RoomState } from './room.ts';
import { usernameSchema } from './username.ts';
import { levelSchema, noXpReasonSchema, titleKeySchema } from './xp.ts';

// --- Client to server -------------------------------------------------------
//
// These check only the shape of a request. The server then checks it against the
// room, such as whether a turn timer of 12 seconds is one of the options.

const emptySchema = z.strictObject({});

/** Accepts " k7mpq2 " as "K7MPQ2". */
const typedRoomCodeSchema = z.string().trim().toUpperCase().pipe(roomCodeSchema);

/**
 * With accounts on, a signed-in player enters with the account's name, whatever the message
 * says. A page that shows no account, or a player who wants none, asks to be a guest.
 */
const asGuestSchema = z.literal(true).optional();

export const createRoomSchema = z.strictObject({ username: usernameSchema, asGuest: asGuestSchema });

export const joinRoomSchema = z.strictObject({ roomCode: typedRoomCodeSchema, username: usernameSchema, asGuest: asGuestSchema });

export const updateLobbySettingsSchema = z
  .strictObject({
    mode: z.string().min(1).max(40).optional(),
    howToWin: z.string().min(1).max(40).optional(),
    maxPlayers: z.number().int().optional(),
    turnSeconds: z.number().int().optional(),
    animeCategories: z.array(z.string().min(1).max(100)).max(500).optional(),
  })
  .refine((settings) => Object.values(settings).some((value) => value !== undefined), 'must change something');

export const startGameSchema = emptySchema;

export const selectAttributeSchema = z.strictObject({
  turnId: z.number().int().min(1),
  attributeKey: z.string().min(1).max(100),
});

/**
 * In a Team duel lobby, or on its results page before the rematch: switch to the other
 * team, or cancel. If the other team is full, the player waits until someone in it asks
 * too, and then the two swap.
 */
export const switchTeamSchema = z.strictObject({ wants: z.boolean() });

/**
 * In a Team duel, while a teammate picks: suggest one of the team's free attributes to
 * them, or null to take the suggestion back. The picker decides.
 */
export const suggestAttributeSchema = z.strictObject({
  turnId: z.number().int().min(1),
  attributeKey: z.string().min(1).max(100).nullable(),
});

/** Mega draft, on your turn: take one of the open cards into a free attribute of your build. */
export const takeCardSchema = z.strictObject({
  turnId: z.number().int().min(1),
  characterId: z.string().min(1).max(100),
  attributeKey: z.string().min(1).max(100),
});

/**
 * Mega draft, 2 against 2, while a teammate picks: suggest one of the open cards to them, or
 * null to take the suggestion back. The picker decides.
 */
export const suggestCardSchema = z.strictObject({
  turnId: z.number().int().min(1),
  characterId: z.string().min(1).max(100).nullable(),
});

const stepIdSchema = z.number().int().min(1);
/** Whole coins. The server checks that the side has them. */
const coinsSchema = z.number().int().min(0).max(1_000_000);

/** Bid war: what a side does in one step of a round. The step must be the one being played. */
export const roundChoiceSchema = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('bid'), amount: coinsSchema }),
  z.strictObject({ step: z.literal('pick'), card: roundCardSchema }),
  z.strictObject({ step: z.literal('place'), attributeKey: keySchema }),
]);

/** Bid war, while you bid: the amount you have set so far. It counts if the time runs out. */
export const setBidSchema = z.strictObject({ stepId: stepIdSchema, amount: coinsSchema });

/** Bid war: your bid, the card you take, or the slot you place it in. It can't be changed. */
export const lockChoiceSchema = z.strictObject({ stepId: stepIdSchema, choice: roundChoiceSchema });

/** Bid war, 2 against 2: suggest any of these to the teammate whose round it is, or null to take it back. */
export const suggestChoiceSchema = z.strictObject({ stepId: stepIdSchema, choice: roundChoiceSchema.nullable() });

/** Play again, or undo it. Only on the results page. */
export const setRematchReadySchema = z.strictObject({ ready: z.boolean() });

export const startRematchSchema = emptySchema;

/**
 * "This feels wrong" about one pick, on the results page. Null takes the flag back.
 * The pick is named by its turn, because one character can be dealt twice in a match.
 */
export const flagPickSchema = z.strictObject({
  turnId: z.number().int().min(1),
  direction: z.enum(['better', 'worse']).nullable(),
});

/** "Who do you think won?" after the last pick. A second vote replaces the first. */
export const castVoteSchema = z.strictObject({ choiceId: playerIdSchema });

/** During a Clash: go straight to the results, once every connected player has pressed it. */
export const skipClashSchema = emptySchema;

/**
 * One of the emoji in /api/config's reactions, during a match or on its results. A few
 * characters at most: one emoji can be several code points. The server checks the list.
 */
export const emojiSchema = z.string().min(1).max(16);
export const sendReactionSchema = z.strictObject({ emoji: emojiSchema });

export const leaveRoomSchema = emptySchema;
export const requestSyncSchema = emptySchema;

/**
 * Every few seconds the page asks, to time how quickly the server answers. It says how long
 * its last check took, or null before the first one. The server changes nothing; only the
 * status line of npm run dev:phone prints it.
 */
export const checkConnectionSchema = z.strictObject({ lastMs: z.number().int().min(0).max(600_000).nullable() });

/**
 * Proves who a player is. The server sends it once, in the reply to create_room
 * or join_room, and the browser sends it back each time it connects.
 * The token is 32 random bytes as base64url text. It must never be in room_state.
 */
export const sessionSchema = z.strictObject({
  roomCode: roomCodeSchema,
  playerId: playerIdSchema,
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});

// --- Replies ----------------------------------------------------------------

const failedReplySchema = z.strictObject({
  ok: z.literal(false),
  error: z.strictObject({ code: errorCodeSchema, message: z.string() }),
});

/** The reply to create_room and join_room. */
export const roomReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    data: z.strictObject({ session: sessionSchema, state: roomStateSchema }),
  }),
  failedReplySchema,
]);

/** The reply to every other event. The new state arrives as room_state. */
export const emptyReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), data: emptySchema }),
  failedReplySchema,
]);

// --- Server to client -------------------------------------------------------

export const roomNoticeSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.enum([
      'player_joined',
      'player_left',
      'player_reconnecting',
      'player_reconnected',
      'player_forfeited',
      'host_changed',
    ]),
    playerId: playerIdSchema,
  }),
  z.strictObject({
    type: z.literal('auto_picked'),
    playerId: playerIdSchema,
    attributeKey: z.string().min(1).max(100),
  }),
]);

/** Someone in the room sent an emoji. Only who and which: nothing else, and nothing is saved. */
export const reactionSchema = z.strictObject({ playerId: playerIdSchema, emoji: emojiSchema });

/**
 * Bid war: what your side has set in this step, sent only to your side. It is apart from
 * room_state, which everyone gets, so that a bid can never reach the other side by mistake.
 */
export const sideStateSchema = z.strictObject({
  roomCode: roomCodeSchema,
  matchNumber: z.number().int().min(1),
  stepId: stepIdSchema,
  /** The amount set so far, or locked in. */
  bid: coinsSchema,
  /** The slot your side has locked in, while the other side still places. */
  slot: keySchema.nullable(),
  /** From your teammate, or yours to them. */
  suggestion: z.strictObject({ playerId: playerIdSchema, choice: roundChoiceSchema }).nullable(),
});

/**
 * What a finished match gave a signed-in player, sent only to them once its results are
 * shown. Everyone else sees at most a new rank by their name, in room_state.
 */
export const xpUpdateSchema = z
  .strictObject({
    roomCode: roomCodeSchema,
    matchNumber: z.number().int().min(1),
    /** later: the database can't be reached. The server keeps trying, and then sends this again. */
    status: z.enum(['added', 'later']),
    /** 0 with a reason, and while it comes later. */
    gained: z.number().int().min(0),
    reason: noXpReasonSchema.nullable(),
    /** With the XP from this match. Null while it comes later. */
    level: levelSchema.nullable(),
    newTitles: z.array(titleKeySchema),
  })
  .refine(({ status, gained, reason, level, newTitles }) => (status === 'added' ? level !== null && (gained === 0) === (reason !== null) : level === null && gained === 0 && newTitles.length === 0), {
    message: 'XP that is added has a level, and either an amount or a reason why there is none',
    path: ['status'],
  });

export const sessionEndedSchema = z.strictObject({
  // REMATCH_STARTED: the host started a rematch without this player, so their seat is free.
  reason: z.enum(['FORFEITED', 'ROOM_CLOSED', 'INVALID_SESSION', 'REPLACED', 'REMATCH_STARTED']),
});

// --- Types ------------------------------------------------------------------

export type CreateRoom = z.infer<typeof createRoomSchema>;
export type JoinRoom = z.infer<typeof joinRoomSchema>;
export type UpdateLobbySettings = z.infer<typeof updateLobbySettingsSchema>;
export type SelectAttribute = z.infer<typeof selectAttributeSchema>;
export type SetRematchReady = z.infer<typeof setRematchReadySchema>;
export type SwitchTeam = z.infer<typeof switchTeamSchema>;
export type SuggestAttribute = z.infer<typeof suggestAttributeSchema>;
export type TakeCard = z.infer<typeof takeCardSchema>;
export type SuggestCard = z.infer<typeof suggestCardSchema>;
export type RoundChoice = z.infer<typeof roundChoiceSchema>;
export type SetBid = z.infer<typeof setBidSchema>;
export type LockChoice = z.infer<typeof lockChoiceSchema>;
export type SuggestChoice = z.infer<typeof suggestChoiceSchema>;
export type SideState = z.infer<typeof sideStateSchema>;
export type XpUpdate = z.infer<typeof xpUpdateSchema>;
export type FlagPick = z.infer<typeof flagPickSchema>;
export type FlagDirection = NonNullable<FlagPick['direction']>;
export type CastVote = z.infer<typeof castVoteSchema>;
export type SendReaction = z.infer<typeof sendReactionSchema>;
export type CheckConnection = z.infer<typeof checkConnectionSchema>;
export type Reaction = z.infer<typeof reactionSchema>;
export type EmptyPayload = z.infer<typeof emptySchema>;
export type Session = z.infer<typeof sessionSchema>;
export type RoomReply = z.infer<typeof roomReplySchema>;
export type EmptyReply = z.infer<typeof emptyReplySchema>;
export type RoomNotice = z.infer<typeof roomNoticeSchema>;
export type SessionEnded = z.infer<typeof sessionEndedSchema>;

/**
 * Socket.IO uses these two types to check event names and payloads in our code.
 * They promise nothing about what really arrives, so the server must still parse
 * every payload with its schema.
 */
export type ClientToServerEvents = {
  create_room: (payload: CreateRoom, reply: (result: RoomReply) => void) => void;
  join_room: (payload: JoinRoom, reply: (result: RoomReply) => void) => void;
  update_lobby_settings: (payload: UpdateLobbySettings, reply: (result: EmptyReply) => void) => void;
  switch_team: (payload: SwitchTeam, reply: (result: EmptyReply) => void) => void;
  start_game: (payload: EmptyPayload, reply: (result: EmptyReply) => void) => void;
  select_attribute: (payload: SelectAttribute, reply: (result: EmptyReply) => void) => void;
  suggest_attribute: (payload: SuggestAttribute, reply: (result: EmptyReply) => void) => void;
  take_card: (payload: TakeCard, reply: (result: EmptyReply) => void) => void;
  suggest_card: (payload: SuggestCard, reply: (result: EmptyReply) => void) => void;
  set_bid: (payload: SetBid, reply: (result: EmptyReply) => void) => void;
  lock_choice: (payload: LockChoice, reply: (result: EmptyReply) => void) => void;
  suggest_choice: (payload: SuggestChoice, reply: (result: EmptyReply) => void) => void;
  set_rematch_ready: (payload: SetRematchReady, reply: (result: EmptyReply) => void) => void;
  start_rematch: (payload: EmptyPayload, reply: (result: EmptyReply) => void) => void;
  flag_pick: (payload: FlagPick, reply: (result: EmptyReply) => void) => void;
  cast_vote: (payload: CastVote, reply: (result: EmptyReply) => void) => void;
  skip_clash: (payload: EmptyPayload, reply: (result: EmptyReply) => void) => void;
  send_reaction: (payload: SendReaction, reply: (result: EmptyReply) => void) => void;
  leave_room: (payload: EmptyPayload, reply: (result: EmptyReply) => void) => void;
  request_sync: (payload: EmptyPayload, reply: (result: EmptyReply) => void) => void;
  check_connection: (payload: CheckConnection, reply: (result: EmptyReply) => void) => void;
};

export type ServerToClientEvents = {
  room_state: (state: RoomState) => void;
  side_state: (state: SideState) => void;
  xp_update: (update: XpUpdate) => void;
  room_notice: (notice: RoomNotice) => void;
  reaction: (reaction: Reaction) => void;
  session_ended: (ended: SessionEnded) => void;
};
