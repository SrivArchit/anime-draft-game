// Builds room_state, the only view of a room that players get.
//
// Copy every field by name. Spreading a player, character, selection or
// attribute would also copy its token hash, ratings or weight.

import type { RoomSettings, RoomState, XpUpdate } from '@anime-draft/shared';
import { clashTiming, timing, type Attribute } from '../config/game.ts';
import { clashSides, countRoundsWon, type Clash } from '../domain/clash.ts';
import { isLastLook, roundCountOf, suggestersOfSide } from '../domain/bidWar.ts';
import { copyLuckOrSkill } from '../domain/luckOrSkill.ts';
import { buildOf, unfilledAttributes, type DraftCharacter, type Match, type MatchPlayer, type Round, type Turn } from '../domain/match.ts';
import { modeOf, rematchModes } from '../domain/modes/index.ts';
import { countVotes, type Vote } from '../domain/vote.ts';
import { showTitles } from '../xp/news.ts';
import type { Badge, Rematch, Room } from './room.ts';

/**
 * How long is left until endsAt: never less than 0, and never more than the whole time.
 * Without that limit, a computer that sets its clock back would show more time than the
 * strict schema allows, and then nobody at the table would get the state.
 */
const countdown = (endsAt: number, now: number, wholeMs: number): number => Math.min(wholeMs, Math.max(0, endsAt - now));

/** What others see by a name. Both are null for a guest. */
function viewBadge(badge: Badge | null, secretTitle: string | null) {
  const { titles, name } = showTitles(badge?.title ? [badge.title] : [], secretTitle);
  return { rank: badge?.rank ?? null, title: titles[0] ?? null, ...name };
}

/**
 * `hasAccounts`: without them, nothing in the state says that there could be ranks.
 * `secretTitle` is PRIVATE. It goes only into the room of a player who shows that title.
 */
export function buildRoomState(room: Room, lobbyAttributes: Attribute[], now: number, hasAccounts = false, secretTitle: string | null = null): RoomState {
  const { match, settings, rematch, vote, clash } = room;
  // Until the vote or the Clash is over, nobody gets a score, a rank, the winner or a best or weakest pick.
  const isVoting = vote !== null && vote.endedAt === null;
  const isClashing = clash !== null && clash.endedAt === null;
  return {
    version: room.version,
    roomCode: room.roomCode,
    status: isVoting ? 'voting' : isClashing ? 'clash' : (match?.status ?? 'lobby'),
    matchNumber: room.matchNumber,
    hostId: room.hostId,
    settings: copySettings(settings),
    // A match keeps the attributes it started with.
    attributes: (match?.attributes ?? lobbyAttributes).map(({ key, name, description }) => ({ key, name, description })),
    players: room.players.map(({ playerId, username, graceEndsAt, team, wantsToSwitch, badge }, seat) => ({
      playerId,
      username,
      seat,
      ...statusOf(match?.players[seat] ?? lobbyStatus(graceEndsAt), now),
      team,
      wantsToSwitch,
      ...(hasAccounts ? viewBadge(badge, secretTitle) : {}),
    })),
    turn: match?.turn ? viewTurn(match, match.turn, now) : null,
    openCards: match && modeOf(match.mode).cards.from === 'open' ? viewOpenCards(match) : null,
    look: match ? viewLook(match, now) : null,
    round: match?.round ? viewRound(match, match.round, now) : null,
    selections: (match?.selections ?? []).map(({ turnId, playerId, attributeKey, character, source }) => ({
      turnId,
      playerId,
      attributeKey,
      character: {
        characterId: character.characterId,
        name: character.name,
        title: character.title,
        anime: character.anime,
        imageUrl: character.imageUrl,
      },
      source,
    })),
    results: match?.results && !isVoting && !isClashing ? viewResults(match.results) : null,
    rematch: rematch && viewRematch(rematch),
    vote: match && vote ? viewVote(vote, match, now) : null,
    clash: match && clash && isClashing ? viewClash(clash, match, now) : null,
  };
}

/** What the finished match gave this player, for them alone. Null when there is nothing to say (yet). */
export function buildXpUpdate({ roomCode, matchNumber, xpNews }: Room, playerId: string): XpUpdate | null {
  const news = xpNews.get(playerId);
  if (!news) return null;
  const { status, gained, reason, level, newTitles } = news;
  return {
    ...{ roomCode, matchNumber, status, gained, reason },
    level: level && { level: level.level, rank: level.rank, xp: level.xp, from: level.from, to: level.to },
    newTitles: [...newTitles],
  };
}

/**
 * The Clash's round on show, and the rounds before it. A round's winner and label only once
 * its look is over, and never a later round: their order is chosen so that the result stays
 * open, so even the next attribute would say too much.
 */
function viewClash(clash: Clash, match: Match, now: number): RoomState['clash'] {
  const rounds = match.results?.rounds;
  const current = rounds?.[clash.round];
  if (!rounds || !current) throw new Error('A Clash needs its rounds.');
  const shown = rounds.slice(0, clash.phase === 'result' ? clash.round + 1 : clash.round);
  const copyRound = ({ attributeKey, wonBy, label }: (typeof rounds)[number]) => ({ attributeKey, wonBy: [...wonBy], label });
  return {
    round: clash.round + 1,
    roundCount: rounds.length,
    phase: clash.phase,
    remainingMs: countdown(clash.phaseEndsAt, now, clash.phase === 'result' ? clashTiming.resultMs : clashTiming.lookMs),
    attributeKey: current.attributeKey,
    wonBy: clash.phase === 'result' ? [...current.wonBy] : null,
    label: clash.phase === 'result' ? current.label : null,
    past: rounds.slice(0, clash.round).map(copyRound),
    points: clashSides(match).map(({ playerIds, builderId }) => ({ playerIds: [...playerIds], points: countRoundsWon(shown, builderId) })),
    skippedIds: [...clash.skippedIds],
  };
}

/** The next match: who is ready, its settings, the modes the host can choose, and with teams its teams. */
function viewRematch({ readyIds, settings, lineup }: Rematch): RoomState['rematch'] {
  const hasTeams = modeOf(settings.mode).hasTeams(settings.maxPlayers);
  return {
    readyIds: [...readyIds],
    settings: copySettings(settings),
    modes: rematchModes(settings.mode, lineup.length),
    // Inside each team, the player earlier in the list goes first.
    teams: hasTeams ? lineup.flatMap(({ playerId, team, wantsToSwitch }) => (team === null ? [] : [{ playerId, team, wantsToSwitch }])) : null,
  };
}

/** While it is open: who has voted, never for whom. Once it is over: how many votes each player got. */
function viewVote(vote: Vote, match: Match, now: number): RoomState['vote'] {
  if (vote.endedAt === null) {
    return { isOpen: true, remainingMs: countdown(vote.endsAt, now, timing.voteMs), votedIds: vote.ballots.map(({ voterId }) => voterId) };
  }
  const { counts, verdict } = countVotes(vote, match);
  return { isOpen: false, counts: counts.map(({ playerId, votes }) => ({ playerId, votes })), verdict };
}

const copySettings = ({ mode, howToWin, maxPlayers, turnSeconds, animeCategories }: RoomSettings): RoomSettings => ({
  mode,
  howToWin,
  maxPlayers,
  turnSeconds,
  animeCategories: [...animeCategories],
});

type PlayerStatus = Pick<RoomState['players'][number], 'status' | 'connection' | 'graceRemainingMs'>;

type StatusSource = Pick<MatchPlayer, 'status' | 'connection' | 'graceEndsAt'>;

/** A lobby has no match players yet. */
const lobbyStatus = (graceEndsAt: number | null): StatusSource => ({
  status: 'active',
  connection: graceEndsAt === null ? 'connected' : 'reconnecting',
  graceEndsAt,
});

function statusOf({ status, connection, graceEndsAt }: StatusSource, now: number): PlayerStatus {
  return { status, connection, graceRemainingMs: graceEndsAt === null ? null : countdown(graceEndsAt, now, timing.resultsSeatMs) };
}

/** The public part of a character: never its ratings. */
const viewCharacter = ({ slug, name, title, anime, imageUrl }: DraftCharacter) => ({ characterId: slug, name, title, anime, imageUrl });

function viewTurn(match: Match, turn: Turn, now: number): RoomState['turn'] {
  const { turnId, playerId, character, deadlineAt, pausedRemainingMs, suggestion, suggestedCard } = turn;
  const timeLeft = deadlineAt === null ? (pausedRemainingMs ?? 0) : deadlineAt - now;
  return {
    turnId,
    playerId,
    character: character && viewCharacter(character),
    availableAttributes: unfilledAttributes(match, playerId).map(({ key }) => key),
    remainingMs: Math.max(0, timeLeft - timing.turnBufferMs), // players never see the buffer
    paused: deadlineAt === null,
    suggesterIds: modeOf(match.mode).suggestersOf(match, playerId),
    suggestion: suggestion && { playerId: suggestion.playerId, attributeKey: suggestion.attributeKey },
    suggestedCard: suggestedCard && { playerId: suggestedCard.playerId, characterId: suggestedCard.characterId },
  };
}

/**
 * A Bid war's round, the same for everyone. The bids show once both are locked in, the
 * face-down card once it has turned over, and never a slot, a suggestion or an amount
 * someone is still setting. A side sees its own in side_state (see sideView.ts).
 */
function viewRound(match: Match, round: Round, now: number): RoomState['round'] {
  const { stepId, number, step, deadlineAt, pausedRemainingMs, open, faceDown, hint, sides, first, isTie, taken } = round;
  const timeLeft = deadlineAt === null ? (pausedRemainingMs ?? 0) : deadlineAt - now;
  const areBidsShown = first !== null;
  return {
    stepId,
    number,
    roundCount: roundCountOf(match),
    step,
    // Players never see the buffer. The look at the last cards has none.
    remainingMs: Math.max(0, timeLeft - (isLastLook(match, round) ? 0 : timing.turnBufferMs)),
    paused: deadlineAt === null,
    open: viewCharacter(open),
    faceDown: { anime: hint, character: taken === null ? null : viewCharacter(faceDown) },
    sides: sides.map((side) => ({
      playerId: side.playerId,
      playerIds: buildOf(match, side.playerId),
      suggesterIds: suggestersOfSide(match, side),
      coins: side.coins,
      bid: areBidsShown ? side.bid : null,
      isDone: side.isDone,
      availableAttributes: unfilledAttributes(match, side.playerId).map(({ key }) => key),
    })),
    firstId: first === null ? null : sides[first].playerId,
    isTie,
    taken,
  };
}

/**
 * A Mega draft's open cards, in the order they're shown, taken or not. Only these: the rest
 * of the pool never leaves the server. A taken card comes from its pick, which keeps it even
 * if it has left the game since.
 */
function viewOpenCards({ openCards, pool, selections }: Match): NonNullable<RoomState['openCards']> {
  return openCards.flatMap((id) => {
    const inPool = pool.find(({ slug }) => slug === id);
    if (inPool) return [viewCharacter(inPool)];
    const taken = selections.find(({ character }) => character.characterId === id)?.character;
    return taken ? [{ characterId: taken.characterId, name: taken.name, title: taken.title, anime: taken.anime, imageUrl: taken.imageUrl }] : [];
  });
}

/** While everyone looks at a Mega draft's cards: the time left, and who takes the first turn. */
function viewLook(match: Match, now: number): RoomState['look'] {
  const { cards, nextPlayer } = modeOf(match.mode);
  if (match.status !== 'in_progress' || match.lookEndsAt === null || cards.from !== 'open') return null;
  return { remainingMs: countdown(match.lookEndsAt, now, cards.lookSeconds * 1_000), starterId: nextPlayer(match, null).playerId };
}

const viewResults = ({ endReason, winnerIds, ranking, teams, rounds, luckOrSkill }: NonNullable<Match['results']>): RoomState['results'] => ({
  endReason,
  winnerIds: [...winnerIds],
  ranking: ranking.map(({ playerId, rank, score, bestAttribute, weakestAttribute, roundsWon }) => ({
    playerId,
    rank,
    score,
    bestAttribute,
    weakestAttribute,
    roundsWon,
  })),
  teams:
    teams?.map(({ team, playerIds, rank, score, bestAttribute, weakestAttribute, roundsWon }) => ({
      team,
      playerIds: [...playerIds],
      rank,
      score,
      bestAttribute,
      weakestAttribute,
      roundsWon,
    })) ?? null,
  rounds: rounds?.map(({ attributeKey, wonBy, label }) => ({ attributeKey, wonBy: [...wonBy], label })) ?? null,
  luckOrSkill: luckOrSkill && copyLuckOrSkill(luckOrSkill),
});
