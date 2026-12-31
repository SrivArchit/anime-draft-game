// Every change to a room goes through here, whether it starts from a click, a
// timer or a lost connection.
//
// No function here may contain an await. Each request then finishes before the
// next one starts, so two players can never take the same seat or start twice.

import {
  usernameKey,
  type CastVote,
  type CreateRoom,
  type ErrorCode,
  type JoinRoom,
  type LockChoice,
  type Reaction,
  type RoomNotice,
  type RoomSettings,
  type SelectAttribute,
  type SendReaction,
  type Session,
  type SetBid,
  type SetRematchReady,
  type SuggestAttribute,
  type SuggestCard,
  type SuggestChoice,
  type SwitchTeam,
  type TakeCard,
  type Team,
  type UpdateLobbySettings,
} from '@anime-draft/shared';
import { lobbyDefaults, lobbyOptions, reactions, roomTimes, timing, type Attribute } from '../config/game.ts';
import { completeStep, setBid as changeBid, suggestChoice as suggestInRound } from '../domain/bidWar.ts';
import {
  disconnectPlayer,
  expireGrace,
  holdResultsAfterRestart,
  leaveMatch,
  reconnectPlayer,
  resumeAfterRestart,
} from '../domain/connection.ts';
import {
  advanceClash,
  findClashOpponents,
  isClashSkipped,
  isInClash,
  restartRound,
  shouldHoldClash,
  skipClash as recordSkip,
  startClash,
  type Clash,
} from '../domain/clash.ts';
import { describeResult, explainMatch, hasDealtCards } from '../domain/luckOrSkill.ts';
import { buildOf, findPlayer, type ActionResult, type Match, type RandomInt, type RuleErrorCode } from '../domain/match.ts';
import { findMode, modeOf, rematchModes, teamSizeOf, type Mode } from '../domain/modes/index.ts';
import { findWinRule } from '../domain/winRules/index.ts';
import { completeTurn, openFirstTurn, startMatch, suggestAttribute as suggestToTeammate, suggestCard as suggestCardToTeammate } from '../domain/turns.ts';
import { castBallot, isInVote, isVoteOver, shouldHoldVote, startVote, type Vote } from '../domain/vote.ts';
import type { Entrant } from '../accounts/accountService.ts';
import { deletedName } from '../persistence/savedMatch.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import type { Flag } from '../persistence/flagStore.ts';
import type { XpNews } from '../xp/news.ts';
import { hashToken, makeGameId, makePlayerId, makeRoomCode, makeToken, tokenMatches } from './identity.ts';
import type { LuckTable } from './luckTable.ts';
import type { MatchSaver } from './matchSaver.ts';
import type { Badge, Rematch, Room, RoomPlayer, TeamSeat } from './room.ts';

/** How the service tells the outside world what happened. It knows nothing about sockets. */
export type RoomEvents = {
  roomChanged: (room: Room) => void;
  notice: (room: Room, notice: RoomNotice) => void;
  roomClosed: (room: Room) => void;
  /** A rematch started without these players. Their seats are free and their tokens no longer work. */
  leftOut: (room: Room, playerIds: string[]) => void;
  /** An emoji for everyone in the room. Only the socket server listens, so the rules' tests can leave it out. */
  reaction?: (room: Room, reaction: Reaction) => void;
  /**
   * Bid war: a side set something only it may see. The other side must not even learn that
   * something changed, so there is no new version and no room_state.
   */
  sideChanged?: (room: Room, playerIds: string[]) => void;
  /** There is news in xpNews for this player, and only for them. */
  xpChanged?: (room: Room, playerId: string) => void;
  /** Something threw. The service has already dealt with it, so this is only for the log. */
  failed: (action: string, error: unknown) => void;
};

/** Runs something later. Returns a function that cancels it. */
export type Schedule = (run: () => void, delayMs: number) => () => void;

export type RoomServiceOptions = {
  catalogue: CharacterCatalogue;
  attributes: Attribute[];
  now: () => number;
  schedule: Schedule;
  randomInt: RandomInt;
  saver: MatchSaver;
  /** How strong random cards are, for "Luck or skill?" on the results page. */
  luck: LuckTable;
  /** Hears of every match with signed-in players once its results are shown. Null while accounts are off. */
  xp?: { add: (room: Room) => void } | null;
  events: RoomEvents;
};

/** Says which player is asking. The caller must already have proved it. */
export type Member = { roomCode: string; playerId: string };

type Failure = { ok: false; code: ErrorCode };
export type EnterResult = { ok: true; session: Session; room: Room } | Failure;
export type RoomResult = { ok: true } | Failure;
/** Which pick a flag is about, and who flagged it. The caller adds the direction and the time. */
export type PickToFlag = Omit<Flag, 'direction' | 'flaggedAt'>;
export type FlagResult = { ok: true; pick: PickToFlag } | Failure;
/** A player who can't come back gets session_ended with the reason. */
export type ReconnectResult = { ok: true; room: Room } | { ok: false; reason: 'INVALID_SESSION' | 'FORFEITED' };

export type RoomService = ReturnType<typeof createRoomService>;

/** The next thing that happens in a room if nobody does anything. */
type Deadline =
  | { at: number; kind: 'turn'; turnId: number }
  | { at: number; kind: 'step'; stepId: number }
  | { at: number; kind: 'countdown'; playerId: string }
  | { at: number; kind: 'host' }
  | { at: number; kind: 'vote' }
  | { at: number; kind: 'clash' }
  | { at: number; kind: 'look' };

const maxRoomCodeTries = 100;

const done: RoomResult = { ok: true };
const refuse = (code: ErrorCode): Failure => ({ ok: false, code });

export function createRoomService(options: RoomServiceOptions) {
  const { catalogue, attributes, now, schedule, randomInt, saver, luck, xp = null, events } = options;
  const rooms = new Map<string, Room>();
  /** Each room has at most one timer, set for its next deadline. The value cancels it. */
  const timers = new Map<Room, () => void>();
  /** When each player last sent an emoji, by room. Never saved: after a restart everyone can send at once. */
  const reactedAt = new Map<string, Map<string, number>>();
  let isStopped = false;

  // --- Requests from players --------------------------------------------------

  /** `entrant` is a signed-in player, who always has the account's name. Null is a guest. */
  function createRoom(request: CreateRoom, entrant: Entrant | null = null): EnterResult {
    const { username } = entrant ?? request;
    const roomCode = findFreeRoomCode();
    const mode = modeOf(lobbyDefaults.mode);
    const { player, token } = makePlayer(username, mode.teamForNewcomer([], teamSizeOf(mode, lobbyDefaults.maxPlayers)), entrant);
    const room: Room = {
      roomCode,
      version: 1,
      hostId: player.playerId,
      settings: { ...lobbyDefaults, animeCategories: catalogue.categories.map(({ key }) => key) },
      players: [player],
      match: null,
      matchNumber: 1,
      gameId: null,
      matchStartedAt: null,
      lobbyActiveAt: now(),
      matchEndedAt: null,
      vote: null,
      clash: null,
      rematch: null,
      isXpDue: false,
      xpNews: new Map(),
    };
    rooms.set(roomCode, room);
    return { ok: true, session: { roomCode, playerId: player.playerId, token }, room };
  }

  function joinRoom({ roomCode, ...request }: JoinRoom, entrant: Entrant | null = null): EnterResult {
    const { username } = entrant ?? request;
    const room = rooms.get(roomCode);
    if (!room) return refuse('ROOM_NOT_FOUND');
    if (room.match) return refuse('GAME_ALREADY_STARTED');
    if (entrant && room.players.some(({ accountId }) => accountId === entrant.accountId)) return refuse('ACCOUNT_IN_ROOM');
    if (room.players.length >= room.settings.maxPlayers) return refuse('ROOM_FULL');

    const key = usernameKey(username);
    if (room.players.some((player) => usernameKey(player.username) === key)) return refuse('USERNAME_TAKEN');

    const mode = modeOf(room.settings.mode);
    const team = mode.teamForNewcomer(
      room.players.map((other) => other.team),
      teamSizeOf(mode, room.settings.maxPlayers),
    );
    const { player, token } = makePlayer(username, team, entrant);
    room.players.push(player);
    room.lobbyActiveAt = now();
    announceChange(room);
    events.notice(room, { type: 'player_joined', playerId: player.playerId });
    return { ok: true, session: { roomCode, playerId: player.playerId, token }, room };
  }

  /**
   * Changes every setting in the request, or none of them. On the results page it
   * changes the next match's settings. The rematch has only the players who are ready, and
   * its mode can change only as rematchModes allows. Its seat count stays as it was, except
   * in a mode that needs every seat filled: there it is the number of players still here.
   */
  function updateSettings(member: Member, changes: UpdateLobbySettings): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    if (room.hostId !== member.playerId) return refuse('NOT_HOST');
    const { rematch } = room;
    if (room.match && !rematch) return refuse('GAME_ALREADY_STARTED');

    const current = rematch?.settings ?? room.settings;
    const settings = rematch ? checkRematchSettings(room, rematch, changes) : checkSettings(current, changes, room.players.length);
    if (!settings) return refuse('INVALID_SETTINGS');
    const mode = modeOf(settings.mode);
    // A new mode, or a Mega draft that becomes 2 against 2 or 1 against 1, makes the teams again.
    const isNewMode = settings.mode !== current.mode;
    const hasNewTeams = isNewMode || teamSizeOf(mode, settings.maxPlayers) !== teamSizeOf(mode, current.maxPlayers);

    if (rematch) {
      if (hasNewTeams) rematch.lineup = arrangeLineup(room, rematch.lineup, mode, settings.maxPlayers);
      rematch.settings = settings;
      rematch.activeAt = now();
    } else {
      room.settings = settings;
      if (hasNewTeams) arrangeTeams(room.players, mode, settings.maxPlayers);
      room.lobbyActiveAt = now();
    }
    announceChange(room);
    return done;
  }

  /** The new settings, or null if one of them isn't an option. */
  function checkSettings(current: RoomSettings, changes: UpdateLobbySettings, playerCount: number): RoomSettings | null {
    const mode = findMode(changes.mode ?? current.mode);
    // Any way of winning works in every mode, also for a rematch.
    const winRule = findWinRule(changes.howToWin ?? current.howToWin);
    if (!mode || !winRule) return null;
    const isNewMode = mode.key !== current.mode;
    // A mode keeps the seat count if it has it. Otherwise it takes the next larger one it
    // has, so 3 seats become 4 in a Mega draft, and a Team duel always has 4.
    const keptSeats = mode.seats.includes(current.maxPlayers) ? current.maxPlayers : (mode.seats.find((seats) => seats >= current.maxPlayers) ?? mode.seats.at(-1));
    const maxPlayers = changes.maxPlayers ?? keptSeats ?? current.maxPlayers;
    // Choosing a mode can set its turn length, such as 20 seconds for a Mega draft. The host can change it again.
    const turnSeconds = changes.turnSeconds ?? (isNewMode && mode.turnSeconds !== null ? mode.turnSeconds : current.turnSeconds);
    const chosen = new Set(changes.animeCategories ?? current.animeCategories);
    const known = catalogue.categories.map(({ key }) => key);

    const seatsAreValid = mode.seats.includes(maxPlayers) && maxPlayers >= playerCount;
    const timerIsValid = lobbyOptions.turnSeconds.includes(turnSeconds);
    const categoriesAreValid = chosen.size > 0 && [...chosen].every((key) => known.includes(key));
    if (!seatsAreValid || !timerIsValid || !categoriesAreValid) return null;
    return { mode: mode.key, howToWin: winRule.key, maxPlayers, turnSeconds, animeCategories: known.filter((key) => chosen.has(key)) };
  }

  /**
   * The next match's settings on the results page, or null if they aren't allowed. Its mode
   * must fit the players still here (see rematchModes). A mode that needs every seat filled
   * gets as many seats as there are players here, when the host chooses it, and the host can
   * set that number again later, such as a Mega draft of 2 against 2 with only 2 left.
   * Every other mode has the seats of the match just played.
   */
  function checkRematchSettings(room: Room, rematch: Rematch, changes: UpdateLobbySettings): RoomSettings | null {
    const here = rematch.lineup.length;
    const mode = findMode(changes.mode ?? rematch.settings.mode);
    if (!mode) return null;
    if (changes.maxPlayers !== undefined && (!mode.fillsEverySeat || changes.maxPlayers !== here)) return null;
    const isNewMode = mode.key !== rematch.settings.mode;
    const seats = !mode.fillsEverySeat ? room.settings.maxPlayers : isNewMode ? here : rematch.settings.maxPlayers;
    // Not checked against the players here: someone may have come back since the host made it
    // 1 against 1. Then only the start needs the right number, and the host can still change the rest.
    const settings = checkSettings(rematch.settings, { ...changes, maxPlayers: changes.maxPlayers ?? seats }, 0);
    if (!settings || !rematchModes(rematch.settings.mode, here).includes(settings.mode)) return null;
    return settings;
  }

  /** Every character in the chosen anime. */
  const findPool = ({ animeCategories }: RoomSettings) =>
    catalogue.characters.filter(({ categoryKey }) => animeCategories.includes(categoryKey));

  /**
   * In a lobby with teams, or on the results page for a next match with teams: a player who
   * asks moves to the other team at once if it has a free seat. If it is full, they wait as
   * "Wants to switch" until someone there asks too, and then the two swap places.
   * wants: false cancels the wait.
   */
  function switchTeam(member: Member, { wants }: SwitchTeam): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match, rematch } = room;
    if (match && !rematch) return refuse('GAME_ALREADY_STARTED');
    const settings = rematch?.settings ?? room.settings;
    const teamSize = teamSizeOf(modeOf(settings.mode), settings.maxPlayers);
    if (teamSize === 0) return refuse('NOT_TEAM_DUEL');

    if (rematch) {
      // Someone who has left the results page, or forfeited, isn't in the next match.
      const seat = rematch.lineup.find(({ playerId }) => playerId === member.playerId);
      if (!seat || seat.team === null) return refuse('GAME_NOT_ACTIVE');
      // A second click, or a cancel with nothing to cancel, changes nothing.
      if (wants === seat.wantsToSwitch) return done;
      rematch.lineup = changeTeam(rematch.lineup, seat, wants, teamSize);
      rematch.activeAt = now();
    } else {
      const player = room.players.find(({ playerId }) => playerId === member.playerId);
      if (!player || player.team === null) return refuse('NOT_TEAM_DUEL');
      if (wants === player.wantsToSwitch) return done;
      room.players = changeTeam(room.players, player, wants, teamSize);
      room.lobbyActiveAt = now();
    }
    announceChange(room);
    return done;
  }

  function startGame(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    if (room.hostId !== member.playerId) return refuse('NOT_HOST');
    if (room.match) return refuse('GAME_ALREADY_STARTED');

    const reconnecting = room.players.filter(({ graceEndsAt }) => graceEndsAt !== null);
    const starters = room.players.map(({ team, graceEndsAt }) => ({ team, isConnected: graceEndsAt === null }));
    const mode = modeOf(room.settings.mode);
    const problem = mode.checkStart(starters, room.settings.maxPlayers);
    if (problem) return refuse(problem);

    const pool = findPool(room.settings);
    if (pool.length < mode.minPool) return refuse('POOL_TOO_SMALL');

    const time = now();
    // Nobody waits to switch teams once the match starts.
    for (const player of room.players) player.wantsToSwitch = false;
    const players = room.players.map(({ playerId, team }, seat) => ({ playerId, seat, team }));
    const { turnSeconds, howToWin } = room.settings;
    const match = startMatch({ mode: mode.key, howToWin, players, attributes, pool, turnSeconds }, time, randomInt);
    luck.prepare(match);

    // Someone who is reconnecting plays too, with a fresh 10 seconds to return.
    for (const player of reconnecting) {
      disconnectPlayer(match, player.playerId, time);
      player.graceEndsAt = null; // the match keeps the countdown from here on
    }
    room.match = match;
    room.gameId = makeGameId();
    room.matchStartedAt = time;
    announceChange(room);
    return done;
  }

  /** Play again, or undo it. Only on the results page of a finished match. */
  function setRematchReady(member: Member, { ready }: SetRematchReady): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match, rematch } = room;
    if (match?.status === 'in_progress') return refuse('GAME_ALREADY_STARTED');
    if (!match || !rematch || findPlayer(match, member.playerId).status !== 'active') return refuse('GAME_NOT_ACTIVE');

    const isReady = rematch.readyIds.includes(member.playerId);
    if (isReady === ready) return done; // a second click changes nothing
    rematch.readyIds = ready
      ? [...rematch.readyIds, member.playerId]
      : rematch.readyIds.filter((playerId) => playerId !== member.playerId);
    rematch.activeAt = now();
    announceChange(room);
    return done;
  }

  /**
   * Starts a new match in the same room, with the players who are ready and connected
   * right now, in the lineup's order and teams. Everyone else's seat is freed. There is no
   * await here, so a second click finds the new match already running and can't start another.
   */
  function startRematch(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match, rematch } = room;
    if (match?.status === 'in_progress') return refuse('GAME_ALREADY_STARTED');
    if (!match || !rematch) return refuse('GAME_NOT_ACTIVE');
    if (room.hostId !== member.playerId) return refuse('NOT_HOST');
    if (!rematch.readyIds.includes(member.playerId)) return refuse('NOT_READY');

    // New copies, so that the finished match below is saved with the room as it was.
    const playing = rematch.lineup.flatMap(({ playerId, team }) => {
      const player = room.players.find((candidate) => candidate.playerId === playerId);
      const isReady = rematch.readyIds.includes(playerId) && findPlayer(match, playerId).connection === 'connected';
      return player && isReady ? [{ ...player, team, wantsToSwitch: false, graceEndsAt: null }] : [];
    });
    const mode = modeOf(rematch.settings.mode);
    const problem = mode.checkStart(
      playing.map(({ team }) => ({ team, isConnected: true })),
      rematch.settings.maxPlayers,
    );
    if (problem) return refuse(problem);
    const pool = findPool(rematch.settings);
    if (pool.length < mode.minPool) return refuse('POOL_TOO_SMALL');

    const time = now();
    const players = playing.map(({ playerId, team }, seat) => ({ playerId, seat, team }));
    const { turnSeconds, howToWin } = rematch.settings;
    const { recentlyDealt } = match;
    const next = startMatch({ mode: mode.key, howToWin, players, attributes, pool, turnSeconds, recentlyDealt }, time, randomInt);
    luck.prepare(next);
    const isPlaying = (playerId: string) => playing.some((player) => player.playerId === playerId);
    const leftOut = room.players.filter(({ playerId }) => !isPlaying(playerId)).map(({ playerId }) => playerId);

    // The finished match is written as it is now, before anything of the new one.
    saver.finish(room);
    room.players = playing;
    room.settings = rematch.settings;
    room.match = next;
    room.matchNumber += 1;
    room.gameId = makeGameId();
    room.matchStartedAt = time;
    room.matchEndedAt = null;
    room.vote = null;
    room.clash = null;
    room.rematch = null;
    room.isXpDue = false;
    room.xpNews = new Map();
    // First, so that they don't get the new match's state.
    if (leftOut.length > 0) events.leftOut(room, leftOut);
    announceChange(room);
    return done;
  }

  /**
   * "This feels wrong" about a pick, on the results page. Checks that the player was in
   * the match and that the pick was really made. Changes nothing: flags are kept apart
   * from the match, and never reach a rating by themselves.
   */
  function findPickToFlag(member: Member, turnId: number): FlagResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match, gameId } = room;
    if (!match || match.status !== 'finished' || gameId === null || isVoteOpen(room) || isClashOpen(room)) return refuse('NOT_ON_RESULTS');
    const player = findPlayer(match, member.playerId);
    if (player.status !== 'active') return refuse('NOT_ON_RESULTS');
    const pick = match.selections.find((selection) => selection.turnId === turnId);
    if (!pick) return refuse('UNKNOWN_PICK');
    const { character, attributeKey } = pick;
    // After a Clash, the flag also says what the pick was up against, for the flag list.
    const clash = room.clash ? findClashOpponents(match, pick.playerId, attributeKey) : null;
    return { ok: true, pick: { characterId: character.characterId, attributeKey, gameId, turnId, seat: player.seat, clash } };
  }

  /** Skip in the Clash. It can't be undone. Once every connected player in it has pressed it, the results open. */
  function skipClash(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match, clash } = room;
    if (!match || !clash || clash.endedAt !== null || !isInClash(match, member.playerId)) return refuse('CLASH_OVER');
    // Pressing it again changes nothing. Otherwise this may be the last Skip, which ends it.
    if (recordSkip(clash, member.playerId)) announceChange(room);
    return done;
  }

  /**
   * An emoji for everyone in the room, during a match and on its results, at most one every
   * 2 seconds. Nothing is saved, and the room doesn't change, so no room_state goes out.
   */
  function sendReaction(member: Member, { emoji }: SendReaction): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');
    // Someone who forfeited is out of the room, even if a tab is still open.
    if (findPlayer(match, member.playerId).status !== 'active') return refuse('NOT_IN_ROOM');
    // The list's own string goes out, never what the browser sent.
    const known = reactions.emoji.find((candidate) => candidate === emoji);
    if (known === undefined) return refuse('INVALID_PAYLOAD');
    const sent = reactedAt.get(room.roomCode) ?? new Map<string, number>();
    const last = sent.get(member.playerId);
    if (last !== undefined && now() - last < reactions.gapMs) return refuse('RATE_LIMITED');
    sent.set(member.playerId, now());
    reactedAt.set(room.roomCode, sent);
    events.reaction?.(room, { playerId: member.playerId, emoji: known });
    return done;
  }

  /**
   * "Who do you think won?" between the last pick and the scores. A second vote replaces
   * the first. Everyone sees that this player voted, never for whom.
   */
  function castVote(member: Member, { choiceId }: CastVote): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match, vote } = room;
    // The timer may not have run yet, but the time is up.
    if (!match || !vote || vote.endedAt !== null || now() >= vote.endsAt) return refuse('VOTE_CLOSED');
    if (!isInVote(match, member.playerId)) return refuse('VOTE_CLOSED');
    if (!isInVote(match, choiceId)) return refuse('UNKNOWN_PLAYER');
    // The same vote again changes nothing. Otherwise this may be the last vote, which ends it.
    if (castBallot(vote, member.playerId, choiceId)) announceChange(room);
    return done;
  }

  function selectAttribute(member: Member, { turnId, attributeKey }: SelectAttribute): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');

    const request = { source: 'manual', turnId, playerId: member.playerId, attributeKey } as const;
    const result = changeMatch(room, 'A pick', () => completeTurn(match, request, now(), randomInt));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) announceChange(room);
    return done;
  }

  /** In a Mega draft: one of the open cards, into a free attribute of the player's build. */
  function takeCard(member: Member, { turnId, characterId, attributeKey }: TakeCard): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');

    const request = { source: 'manual', turnId, playerId: member.playerId, attributeKey, characterId } as const;
    const result = changeMatch(room, 'A pick', () => completeTurn(match, request, now(), randomInt));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) announceChange(room);
    return done;
  }

  /** In a Mega draft of 2 against 2: an open card suggested to the teammate who is picking, or null to take it back. */
  function suggestCard(member: Member, { turnId, characterId }: SuggestCard): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');

    const request = { turnId, playerId: member.playerId, characterId };
    const result = changeMatch(room, 'A suggestion', () => suggestCardToTeammate(match, request));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) announceChange(room);
    return done;
  }

  /** In a Team duel: a suggestion to the teammate who is picking, or null to take it back. */
  function suggestAttribute(member: Member, { turnId, attributeKey }: SuggestAttribute): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');

    const request = { turnId, playerId: member.playerId, attributeKey };
    const result = changeMatch(room, 'A suggestion', () => suggestToTeammate(match, request));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) announceChange(room);
    return done;
  }

  /** Bid war: the bid, the card or the slot of the player whose round it is. It can't be changed. */
  function lockChoice(member: Member, { stepId, choice }: LockChoice): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');

    const request = { source: 'manual', stepId, playerId: member.playerId, choice } as const;
    const picksBefore = match.selections.length;
    const result = changeMatch(room, 'A choice', () => completeStep(match, request, now(), randomInt));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) {
      announceChange(room);
      announceAutoPicks(room, match, picksBefore);
    }
    return done;
  }

  /** Bid war: the amount this player has set so far. Only their side hears of it. */
  const setBid = (member: Member, { stepId, amount }: SetBid): RoomResult =>
    changeInSecret(member, (match) => changeBid(match, { stepId, playerId: member.playerId, amount }));

  /** Bid war, 2 against 2: a suggestion to the teammate whose round it is. Only their side hears of it. */
  const suggestChoice = (member: Member, { stepId, choice }: SuggestChoice): RoomResult =>
    changeInSecret(member, (match) => suggestInRound(match, { stepId, playerId: member.playerId, choice }));

  /**
   * A change that only the player's own side may know of. The version stays, because the
   * other side could count it, and the timer stays, because no deadline has moved.
   */
  function changeInSecret(member: Member, change: (match: Match) => ActionResult): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { match } = room;
    if (!match) return refuse('GAME_NOT_ACTIVE');
    const result = changeMatch(room, 'A choice', () => change(match));
    if (!result) return refuse('SERVER_ERROR');
    if (!result.ok) return refuse(toPublicCode(result.code));
    if (result.changed) {
      saver.save(room);
      events.sideChanged?.(room, buildOf(match, member.playerId));
    }
    return done;
  }

  /** The player clicked Leave. There is no countdown. */
  function leaveRoom(member: Member): RoomResult {
    const room = findRoomOf(member);
    if (!room) return refuse('NOT_IN_ROOM');
    const { playerId } = member;
    const { match } = room;
    if (!match) {
      removeFromLobby(room, playerId);
      return done;
    }

    const result = changeMatch(room, 'Leaving', () => leaveMatch(match, playerId, now(), randomInt));
    if (!result) return refuse('SERVER_ERROR');
    if (result.ok && !result.changed) return done; // they had already left
    const hasForfeited = findPlayer(match, playerId).status === 'forfeited';
    announceDeparture(room, playerId, hasForfeited ? 'player_forfeited' : 'player_left');
    return done;
  }

  /** The player's connection was lost. They have 10 seconds to return. */
  function dropPlayer(member: Member): void {
    if (isStopped) return; // the server closed the connection itself
    const room = findRoomOf(member);
    if (!room) return;
    const { playerId } = member;
    const { match } = room;

    if (match) {
      const result = changeMatch(room, 'A lost connection', () => disconnectPlayer(match, playerId, now()));
      if (!result?.ok || !result.changed) return;
      // On the results page the host keeps their seat for 2 minutes, but the role moves after 10 seconds.
      if (room.rematch && room.hostId === playerId) room.rematch.hostMovesAt = now() + timing.graceMs;
    } else {
      const player = room.players.find((candidate) => candidate.playerId === playerId);
      if (!player || player.graceEndsAt !== null) return;
      player.graceEndsAt = now() + timing.graceMs;
    }

    announceChange(room);
    // A player with a full profile goes offline without a countdown.
    const isWaitedFor = !match || findPlayer(match, playerId).connection === 'reconnecting';
    if (isWaitedFor) events.notice(room, { type: 'player_reconnecting', playerId });
  }

  /** Lets a player back into their seat. Only the token proves who they are. */
  function reconnect({ roomCode, playerId, token }: Session): ReconnectResult {
    // A missing room, an unknown player and a wrong token all get the same answer.
    // Otherwise a script could find room codes here, without the limit on joining.
    const room = rooms.get(roomCode);
    const player = room?.players.find((candidate) => candidate.playerId === playerId);
    if (!room || !player || !tokenMatches(token, player.tokenHash)) return { ok: false, reason: 'INVALID_SESSION' };

    const { match, rematch } = room;
    let hostChanged = false;
    if (match) {
      const result = changeMatch(room, 'A reconnect', () => reconnectPlayer(match, playerId, now()));
      if (!result) return { ok: false, reason: 'INVALID_SESSION' }; // it broke, so the room is closed
      if (!result.ok) return { ok: false, reason: 'FORFEITED' };
      if (!result.changed) return { ok: true, room };
      // Someone who had left the results page is in the next match again.
      if (rematch) addToLineup(room, rematch, playerId);
      // A host who is back keeps the role. Someone else coming back may get it from a host who is away.
      if (rematch && room.hostId === playerId) rematch.hostMovesAt = null;
      else hostChanged = moveHostIfDue(room, now());
    } else {
      // A second tab, or a refresh that arrived before the old connection closed.
      if (player.graceEndsAt === null) return { ok: true, room };
      player.graceEndsAt = null;
    }

    announceChange(room);
    events.notice(room, { type: 'player_reconnected', playerId });
    if (hostChanged) events.notice(room, { type: 'host_changed', playerId: room.hostId });
    return { ok: true, room };
  }

  // --- Timers -----------------------------------------------------------------

  /** Replaces the room's timer with one for its next deadline, if it has one. */
  function setTimer(room: Room): void {
    clearTimer(room);
    if (isStopped) return;
    const deadline = findNextDeadline(room);
    if (!deadline) return;
    timers.set(room, schedule(() => onTimer(room, deadline), Math.max(0, deadline.at - now())));
  }

  function clearTimer(room: Room): void {
    timers.get(room)?.();
    timers.delete(room);
  }

  function onTimer(room: Room, deadline: Deadline): void {
    timers.delete(room);
    const time = now();
    try {
      const hasChanged =
        deadline.kind === 'turn'
          ? expireTurn(room, deadline.turnId, time)
          : deadline.kind === 'step'
          ? expireStep(room, deadline.stepId, time)
          : deadline.kind === 'countdown'
            ? expireCountdown(room, deadline.playerId, time)
            : deadline.kind === 'vote'
              ? expireVote(room, time)
              : deadline.kind === 'clash'
                ? expireClashPhase(room, time)
                : deadline.kind === 'look'
                ? expireLook(room, time)
                : expireHostAway(room, time);
      if (hasChanged) return; // announcing the change has set the next timer

      // Setting a due timer again would run it again at once, forever.
      if (time >= deadline.at) throw new Error(`The ${deadline.kind} timer was due, but it changed nothing.`);

      // It fired early, which real timers sometimes do by a millisecond. Without
      // a new timer, the match would wait here forever.
      setTimer(room);
    } catch (error) {
      failRoom(room, 'A timer', error);
    }
  }

  /** Returns false if it was too early. */
  function expireTurn(room: Room, turnId: number, time: number): boolean {
    const { match } = room;
    if (!match) return false;
    const result = completeTurn(match, { source: 'auto', turnId }, time, randomInt);
    if (!result.ok) return false;

    announceChange(room);
    const pick = match.selections.at(-1);
    if (pick) {
      const { playerId, attributeKey } = pick;
      events.notice(room, { type: 'auto_picked', playerId, attributeKey });
    }
    return true;
  }

  /** A Bid war's step is out of time, so the server chooses for whoever hasn't. Returns false if it was too early. */
  function expireStep(room: Room, stepId: number, time: number): boolean {
    const { match } = room;
    if (!match) return false;
    const picksBefore = match.selections.length;
    const result = completeStep(match, { source: 'auto', stepId }, time, randomInt);
    if (!result.ok) return false;
    announceChange(room);
    announceAutoPicks(room, match, picksBefore);
    return true;
  }

  /** Only once both sides have placed, so that it never tells one side about the other's slot. */
  function announceAutoPicks(room: Room, match: Match, picksBefore: number): void {
    for (const { playerId, attributeKey, source } of match.selections.slice(picksBefore)) {
      if (source === 'auto') events.notice(room, { type: 'auto_picked', playerId, attributeKey });
    }
  }

  /** Returns false if it was too early. */
  function expireCountdown(room: Room, playerId: string, time: number): boolean {
    if (room.match) {
      // On the results page, the player keeps their results and only loses their place for a rematch.
      const isOnResults = room.match.status !== 'in_progress';
      const result = expireGrace(room.match, playerId, time, randomInt);
      if (!result.ok || !result.changed) return false;
      announceDeparture(room, playerId, isOnResults ? 'player_left' : 'player_forfeited');
      return true;
    }

    const player = room.players.find((candidate) => candidate.playerId === playerId);
    if (!player || player.graceEndsAt === null || time < player.graceEndsAt) return false;
    removeFromLobby(room, playerId);
    return true;
  }

  /** The vote's time is up, so the results are shown. Returns false if it was too early. */
  function expireVote(room: Room, time: number): boolean {
    const { vote } = room;
    if (!vote || vote.endedAt !== null || time < vote.endsAt) return false;
    announceChange(room); // which ends the vote
    return true;
  }

  /** A Clash phase is over: the round's result shows, the next round starts, or the results open. Returns false if it was too early. */
  function expireClashPhase(room: Room, time: number): boolean {
    const { match, clash } = room;
    const roundCount = match?.results?.rounds?.length;
    if (!match || !clash || clash.endedAt !== null || roundCount === undefined || time < clash.phaseEndsAt) return false;
    if (advanceClash(clash, roundCount, time)) endClash(room, match, clash);
    announceChange(room);
    return true;
  }

  /** A Mega draft's look at the cards is over, so the first turn starts. Returns false if it was too early. */
  function expireLook(room: Room, time: number): boolean {
    const { match } = room;
    if (!match) return false;
    const result = changeMatch(room, 'Starting the first turn', () => openFirstTurn(match, time, randomInt));
    if (!result) return true; // it broke, so the room is closed
    if (!result.ok || !result.changed) return false;
    announceChange(room);
    return true;
  }

  /** The host has been away for 10 seconds. Returns false if it was too early. */
  function expireHostAway(room: Room, time: number): boolean {
    if (!moveHostIfDue(room, time)) return false;
    announceChange(room);
    events.notice(room, { type: 'host_changed', playerId: room.hostId });
    return true;
  }

  // --- Accounts ---------------------------------------------------------------

  /**
   * True while the account's player is in a lobby, in a match, or on its results page. Someone
   * who forfeited, or left the results, is not, though the match still shows their name.
   */
  function isAccountSeated(accountId: string): boolean {
    return [...rooms.values()].some(({ players, match }) => {
      const player = players.find((candidate) => candidate.accountId === accountId);
      if (!player) return false;
      if (!match) return true;
      const { status, connection } = findPlayer(match, player.playerId);
      if (status !== 'active') return false;
      return match.status === 'in_progress' || connection !== 'offline';
    });
  }

  /** The account was deleted, so nothing of it stays in a match that others are still in. */
  function forgetAccount(accountId: string): void {
    for (const room of [...rooms.values()]) {
      const player = room.players.find((candidate) => candidate.accountId === accountId);
      if (!player) continue;
      player.username = deletedName;
      player.accountId = null;
      player.badge = null;
      room.xpNews.delete(player.playerId);
      announceChange(room); // which also saves it
    }
  }

  /** The account has a new rank, or its player chose another title. */
  function updateBadge(accountId: string, { rank, title }: Badge): void {
    for (const room of [...rooms.values()]) {
      const player = room.players.find((candidate) => candidate.accountId === accountId);
      if (!player || (player.badge?.rank === rank && player.badge.title === title)) continue;
      player.badge = { rank, title };
      announceChange(room);
    }
  }

  const findRoomWith = (gameId: string): Room | undefined => [...rooms.values()].find((room) => room.gameId === gameId);

  /** What a match gave one of its players. Only while the room still shows that match. */
  function tellXp(gameId: string, playerId: string, news: XpNews): void {
    const room = findRoomWith(gameId);
    if (!room?.rematch || !room.players.some((player) => player.playerId === playerId)) return;
    room.xpNews.set(playerId, news);
    events.xpChanged?.(room, playerId);
  }

  /** Everyone in this match has their XP, so its next save says so. */
  function settleXp(gameId: string): void {
    const room = findRoomWith(gameId);
    if (room) room.isXpDue = false;
  }

  /** The match was over before a restart, but its vote or Clash goes on. Its XP waits, and starts from here. */
  const hidesResults = (gameId: string): boolean => {
    const room = findRoomWith(gameId);
    return room !== undefined && room.rematch === null;
  };

  // --- Closing ----------------------------------------------------------------

  /** Closes lobbies nobody uses and matches that ended a while ago. Called once a minute. */
  function closeExpiredRooms(): void {
    const time = now();
    for (const room of [...rooms.values()]) {
      const isIdleLobby = !room.match && time - room.lobbyActiveAt >= roomTimes.idleLobbyMs;
      // A rematch that players are getting ready for keeps the room open.
      const endedAt = room.rematch?.activeAt ?? room.matchEndedAt;
      const isOldMatch = endedAt !== null && time - endedAt >= roomTimes.endedMatchMs;
      if (isIdleLobby || isOldMatch) closeRoom(room);
    }
  }

  /** Never throws, so that a problem in one room can't reach another. */
  function closeRoom(room: Room): void {
    clearTimer(room);
    reactedAt.delete(room.roomCode);
    saver.forget(room);
    rooms.delete(room.roomCode);
    try {
      events.roomClosed(room);
    } catch (error) {
      events.failed('Telling players that their room closed', error);
    }
  }

  /**
   * Something threw while changing this room. The match may be half-changed, so
   * trying again isn't safe, and doing nothing could leave it frozen.
   */
  function failRoom(room: Room, action: string, error: unknown): void {
    events.failed(action, error);
    saver.abandon(room);
    closeRoom(room);
  }

  /**
   * Puts the saved rooms back when the server starts. This change is not saved. A
   * server that keeps crashing then still gives up on a match after 10 minutes.
   */
  function restore(savedRooms: Room[]): void {
    for (const room of savedRooms) {
      rooms.set(room.roomCode, room);
      const { match, rematch } = room;
      if (match?.status === 'in_progress') {
        const result = changeMatch(room, 'Resuming a match', () => resumeAfterRestart(match, now()));
        if (!result) continue; // the room is closed again
        luck.prepare(match);
      }
      if (match?.status === 'finished') {
        // Everyone in the vote or on the results page gets 2 minutes to return, and the host 10 seconds to keep the role.
        const result = changeMatch(room, 'Holding the results', () => holdResultsAfterRestart(match, now()));
        if (!result) continue;
        if (rematch) rematch.hostMovesAt = now() + timing.graceMs;
        // An open vote gets its full time again, as a turn does.
        if (room.vote && room.vote.endedAt === null) room.vote.endsAt = now() + timing.voteMs;
        // A Clash starts the round on show again, with the points so far.
        if (room.clash && room.clash.endedAt === null) restartRound(room.clash, now());
      }
      room.version += 1;
      setTimer(room);
    }
  }

  /** For when the server shuts down. From here on, only a player's request can change a match. */
  function stop(): void {
    isStopped = true;
    luck.stop();
    for (const room of [...timers.keys()]) clearTimer(room);
  }

  // --- Helpers ----------------------------------------------------------------

  /** There are 887 million codes, so a second try is already rare. A limit means a bug can't freeze the server. */
  function findFreeRoomCode(): string {
    for (let tries = 0; tries < maxRoomCodeTries; tries += 1) {
      const roomCode = makeRoomCode(randomInt);
      if (!rooms.has(roomCode)) return roomCode;
    }
    throw new Error(`No free room code after ${maxRoomCodeTries} tries.`);
  }

  function makePlayer(username: string, team: Team | null, entrant: Entrant | null): { player: RoomPlayer; token: string } {
    const token = makeToken();
    return {
      player: {
        ...{ playerId: makePlayerId(), username, tokenHash: hashToken(token), graceEndsAt: null, team, wantsToSwitch: false },
        ...{ accountId: entrant?.accountId ?? null, badge: entrant?.badge ?? null },
      },
      token,
    };
  }

  function findRoomOf({ roomCode, playerId }: Member): Room | undefined {
    const room = rooms.get(roomCode);
    return room?.players.some((player) => player.playerId === playerId) ? room : undefined;
  }

  /** Runs one change to a match. If it throws, the room is closed and the result is null. */
  function changeMatch(room: Room, action: string, change: () => ActionResult): ActionResult | null {
    try {
      return change();
    } catch (error) {
      failRoom(room, action, error);
      return null;
    }
  }

  /** Every change that players can see ends here, so the timer always fits the room. */
  function announceChange(room: Room): void {
    const { match } = room;
    if (match && match.status !== 'in_progress' && room.matchEndedAt === null) endMatch(room, match);
    // Any change may end the vote: the last vote, the time, or the last one who hadn't voted going away.
    const { vote } = room;
    if (match && vote && vote.endedAt === null && isVoteOver(vote, match, now())) endVote(room, match, vote);
    // And the Clash: everyone pressed Skip, or the last who hadn't went away.
    const { clash } = room;
    if (match && clash && clash.endedAt === null && isClashSkipped(clash, match)) endClash(room, match, clash);
    room.version += 1;
    setTimer(room);
    if (room.match) saver.save(room); // runs on its own, so nobody waits for it
    events.roomChanged(room);
  }

  /**
   * A match played to the end goes to the friends' vote or the Clash first, by its way to win.
   * After that, or straight after a walkover, the results page offers a rematch. An abandoned
   * match has nobody left to play.
   */
  function endMatch(room: Room, match: Match): void {
    const time = now();
    room.matchEndedAt = time;
    room.isXpDue = match.status === 'finished' && room.players.some(({ accountId }) => accountId !== null);
    explainResults(room, match);
    if (shouldHoldVote(match)) room.vote = startVote(time, timing.voteMs);
    else if (shouldHoldClash(match)) room.clash = startClash(match, time, randomInt);
    else if (match.status === 'finished') offerRematch(room, match, time);
  }

  /**
   * Adds "Luck or skill?" to the results. Cards that were dealt are compared with random
   * ones, whose strengths were worked out during the match. A mistake in here may only cost
   * the players this part, never their results.
   */
  function explainResults(room: Room, match: Match): void {
    let isLate = false;
    try {
      const { results } = match;
      const explanation = explainMatch(match);
      if (!results || !explanation) return;
      if (!hasDealtCards(match)) {
        results.luckOrSkill = describeResult(explanation, null);
        return;
      }
      luck.whenKnown(match, (randomStrengths) => {
        results.luckOrSkill = describeResult(explanation, randomStrengths);
        // Late only when the match was over almost at once, or a restart came just before its end.
        if (isLate) announceLate(room, match);
      });
    } catch (error) {
      events.failed('Explaining a result', error);
    }
    isLate = true;
  }

  /** Something was added to the results after they were sent. The room may have moved on since. */
  function announceLate(room: Room, match: Match): void {
    if (isStopped || rooms.get(room.roomCode) !== room || room.match !== match) return;
    try {
      announceChange(room);
    } catch (error) {
      failRoom(room, 'Adding to the results', error);
    }
  }

  /** The results are shown now, with the rematch. */
  function endClash(room: Room, match: Match, clash: Clash): void {
    const time = now();
    clash.endedAt = time;
    offerRematch(room, match, time);
  }

  /** The results are shown now, with the rematch. */
  function endVote(room: Room, match: Match, vote: Vote): void {
    const time = now();
    vote.endedAt = time;
    offerRematch(room, match, time);
  }

  /** The results are shown from here on, so nothing gives them away any more. */
  function offerRematch(room: Room, match: Match, time: number): void {
    const { mode, howToWin, maxPlayers, turnSeconds, animeCategories } = room.settings;
    const hostIsHere = findPlayer(match, room.hostId).connection === 'connected';
    room.rematch = {
      readyIds: [],
      settings: { mode, howToWin, maxPlayers, turnSeconds, animeCategories: [...animeCategories] },
      // Everyone still here, in this match's order and with its teams.
      lineup: room.players
        .filter(({ playerId }) => isHere(match, playerId))
        .map(({ playerId }) => ({ playerId, team: findPlayer(match, playerId).team, wantsToSwitch: false })),
      activeAt: time,
      hostMovesAt: hostIsHere ? null : time + timing.graceMs,
    };
    if (room.isXpDue) xp?.add(room);
  }

  /** Taking a player out of the list moves everyone behind them up one seat. Teams stay as they were. */
  function removeFromLobby(room: Room, playerId: string): void {
    room.players = takeOut(room.players, playerId);
    room.lobbyActiveAt = now();
    if (room.players.length === 0) closeRoom(room);
    else announceDeparture(room, playerId, 'player_left');
  }

  function announceDeparture(room: Room, playerId: string, type: 'player_left' | 'player_forfeited'): void {
    // Sent before the change, because room_state may no longer hold this player's name.
    events.notice(room, { type, playerId });
    const { rematch } = room;
    if (rematch) {
      rematch.readyIds = rematch.readyIds.filter((id) => id !== playerId);
      rematch.lineup = takeOut(rematch.lineup, playerId);
    }
    const isHost = room.hostId === playerId;
    const hostChanged = isHost && moveHost(room);
    // Nobody is here to take the role, so it moves to the first player who comes back.
    if (isHost && !hostChanged && rematch) rematch.hostMovesAt ??= now();
    announceChange(room);
    if (hostChanged) events.notice(room, { type: 'host_changed', playerId: room.hostId });
  }

  /** Gives the host role to the lowest seat that is connected. Returns false if it stays where it is. */
  function moveHost(room: Room): boolean {
    const next = room.match ? findNextMatchHost(room, room.match) : findNextLobbyHost(room);
    if (!next) return false;
    room.hostId = next.playerId;
    if (room.rematch) room.rematch.hostMovesAt = null;
    return true;
  }

  /** On the results page, the role moves once the host has been away for 10 seconds and someone else is here. */
  function moveHostIfDue(room: Room, time: number): boolean {
    const movesAt = room.rematch?.hostMovesAt ?? null;
    return movesAt !== null && time >= movesAt && moveHost(room);
  }

  return {
    createRoom,
    joinRoom,
    updateSettings,
    switchTeam,
    startGame,
    setRematchReady,
    startRematch,
    findPickToFlag,
    castVote,
    skipClash,
    sendReaction,
    selectAttribute,
    suggestAttribute,
    takeCard,
    suggestCard,
    lockChoice,
    setBid,
    suggestChoice,
    leaveRoom,
    dropPlayer,
    reconnect,
    closeExpiredRooms,
    restore,
    stop,
    isAccountSeated,
    forgetAccount,
    updateBadge,
    tellXp,
    settleXp,
    hidesResults,
    findRoom: (roomCode: string): Room | undefined => rooms.get(roomCode),
  };
}

const findNextMatchHost = (room: Room, match: Match): RoomPlayer | undefined =>
  room.players.find(({ playerId }) => {
    const { status, connection } = findPlayer(match, playerId);
    return status === 'active' && connection === 'connected';
  });

/** On the results page: still in the ranking, and hasn't left. Someone reconnecting keeps their place. */
function isHere(match: Match, playerId: string): boolean {
  const { status, connection } = findPlayer(match, playerId);
  return status === 'active' && connection !== 'offline';
}

/**
 * After the mode or the seat count changes: seats 1 and 2 go to Team 1, and 3 and 4 to
 * Team 2. Without teams, nobody has one.
 */
function arrangeTeams(seats: TeamSeat[], mode: Mode, seatCount: number): void {
  const teams: (Team | null)[] = [];
  const teamSize = teamSizeOf(mode, seatCount);
  for (const seat of seats) {
    seat.team = mode.teamForNewcomer(teams, teamSize);
    seat.wantsToSwitch = false;
    teams.push(seat.team);
  }
}

/** The lineup in the order the room lists its players, which is the finished match's seat order. */
const inRoomOrder = (room: Room, lineup: TeamSeat[]): TeamSeat[] =>
  room.players.flatMap(({ playerId }) => lineup.filter((seat) => seat.playerId === playerId));

/**
 * After the host changes the mode or the seat count on the results page. The players go
 * back to the finished match's order, and then into teams as arrangeTeams does in the lobby.
 */
function arrangeLineup(room: Room, lineup: TeamSeat[], mode: Mode, seatCount: number): TeamSeat[] {
  const seats = inRoomOrder(room, lineup);
  arrangeTeams(seats, mode, seatCount);
  return seats;
}

/** A player is back on the results page, so they're in the next match again. */
function addToLineup(room: Room, rematch: Rematch, playerId: string): void {
  const { lineup } = rematch;
  if (lineup.some((seat) => seat.playerId === playerId)) return;
  const { mode: key, maxPlayers } = rematch.settings;
  const mode = modeOf(key);
  const team = mode.teamForNewcomer(
    lineup.map((seat) => seat.team),
    teamSizeOf(mode, maxPlayers),
  );
  const added = [...lineup, { playerId, team, wantsToSwitch: false }];
  // With teams, they join the end of the team that has room. Without, nobody changes
  // places, so the next match keeps the finished one's order.
  rematch.lineup = mode.hasTeams(maxPlayers) ? added : inRoomOrder(room, added);
}

// The helpers below move players in the lobby and in the next match's lineup. <Seat extends
// TeamSeat> means each takes a list of anything with a playerId, team and wantsToSwitch,
// and gives back a list of the same kind: the lobby gets players, the results page seats.

/**
 * A player asks to switch teams, or cancels. They move at once if the other team has a
 * free place. If it is full, they swap with someone there who asked too, or else wait as
 * "Wants to switch". Returns the list in its new order.
 */
function changeTeam<Seat extends TeamSeat>(seats: Seat[], seat: Seat, wants: boolean, teamSize: number): Seat[] {
  if (!wants || seat.team === null) {
    seat.wantsToSwitch = false;
    return seats;
  }
  const other: Team = seat.team === 1 ? 2 : 1;
  const others = seats.filter(({ team }) => team === other);
  const partner = others.find(({ wantsToSwitch }) => wantsToSwitch);
  if (others.length < teamSize) return moveToTeam(seats, seat, other);
  if (partner) return swapTeams(seats, seat, partner);
  seat.wantsToSwitch = true;
  return seats;
}

/** Takes a player out of the list. Someone waiting to switch to their team takes the free place. */
function takeOut<Seat extends TeamSeat>(seats: Seat[], playerId: string): Seat[] {
  const leaving = seats.find((seat) => seat.playerId === playerId);
  const rest = seats.filter((seat) => seat !== leaving);
  const waiting = rest.find((seat) => seat.wantsToSwitch && seat.team !== leaving?.team);
  return leaving?.team && waiting ? moveToTeam(rest, waiting, leaving.team) : rest;
}

/** Into a free place in the other team, after whoever is already there. Returns the new order. */
function moveToTeam<Seat extends TeamSeat>(seats: Seat[], seat: Seat, team: Team): Seat[] {
  seat.team = team;
  seat.wantsToSwitch = false;
  return [...seats.filter((other) => other !== seat), seat];
}

/** Each takes the other's team and their place in its order. Returns the new order. */
function swapTeams<Seat extends TeamSeat>(seats: Seat[], a: Seat, b: Seat): Seat[] {
  [a.team, b.team] = [b.team, a.team];
  a.wantsToSwitch = false;
  b.wantsToSwitch = false;
  return seats.map((seat) => (seat === a ? b : seat === b ? a : seat));
}

/** A lobby always needs a host, so if everyone is reconnecting, the lowest seat gets the role. */
const findNextLobbyHost = ({ players }: Room): RoomPlayer | undefined =>
  players.find(({ graceEndsAt }) => graceEndsAt === null) ?? players[0];

/** While it is open, the results wait for the vote. */
const isVoteOpen = ({ vote }: Room): boolean => vote !== null && vote.endedAt === null;

/** And for the Clash. */
const isClashOpen = ({ clash }: Room): boolean => clash !== null && clash.endedAt === null;

/** Returns null when the room is waiting for nothing. */
function findNextDeadline({ match, players, rematch, hostId, vote, clash }: Room): Deadline | null {
  const deadlines: Deadline[] = [];
  // The turn comes first, so it wins a tie. Its auto-pick may fill the profile
  // of someone whose countdown ends at the same moment, and save their place.
  if (match?.turn && match.turn.deadlineAt !== null) {
    deadlines.push({ at: match.turn.deadlineAt, kind: 'turn', turnId: match.turn.turnId });
  }
  if (match?.round && match.round.deadlineAt !== null) {
    deadlines.push({ at: match.round.deadlineAt, kind: 'step', stepId: match.round.stepId });
  }
  for (const { playerId, graceEndsAt } of match?.players ?? players) {
    if (graceEndsAt !== null) deadlines.push({ at: graceEndsAt, kind: 'countdown', playerId });
  }
  // Only while someone else is here to take the role. Otherwise the timer would change nothing.
  const someoneCanHost = match?.players.some(
    ({ playerId, status, connection }) => playerId !== hostId && status === 'active' && connection === 'connected',
  );
  if (rematch && rematch.hostMovesAt !== null && someoneCanHost) deadlines.push({ at: rematch.hostMovesAt, kind: 'host' });
  if (vote && vote.endedAt === null) deadlines.push({ at: vote.endsAt, kind: 'vote' });
  if (clash && clash.endedAt === null) deadlines.push({ at: clash.phaseEndsAt, kind: 'clash' });
  if (match?.status === 'in_progress' && match.lookEndsAt !== null) deadlines.push({ at: match.lookEndsAt, kind: 'look' });
  const earliest = Math.min(...deadlines.map(({ at }) => at));
  return deadlines.find(({ at }) => at === earliest) ?? null;
}

/** A click can never cause the other codes, so seeing one here is a bug in the server. */
function toPublicCode(code: RuleErrorCode): ErrorCode {
  if (code === 'FORFEITED' || code === 'TURN_NOT_DUE' || code === 'GRACE_NOT_OVER') {
    throw new Error(`The internal code ${code} answered a player's pick.`);
  }
  return code;
}
