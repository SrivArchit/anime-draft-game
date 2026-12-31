import { roomStateSchema, xpUpdateSchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clashTiming, timing } from '../../src/config/game.ts';
import { startClash } from '../../src/domain/clash.ts';
import { disconnectPlayer, leaveMatch } from '../../src/domain/connection.ts';
import { startVote } from '../../src/domain/vote.ts';
import { buildRoomState, buildXpUpdate } from '../../src/rooms/publicView.ts';
import type { Room } from '../../src/rooms/room.ts';
import { startMatch } from '../../src/domain/turns.ts';
import { attributes, first, makeCharacter, pickAll, startTime } from '../domain/helpers.ts';

const host = 'p_8fK2mQx1Zb';
const guest = 'p_2-Lw_9RtYc';

const makeLobby = (): Room => ({
  roomCode: 'K7MPQ2',
  version: 3,
  hostId: host,
  settings: { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 10, animeCategories: ['naruto'] },
  players: [
    { playerId: host, username: 'Archit', tokenHash: 'hash-1', accountId: null, badge: null, graceEndsAt: null, team: null, wantsToSwitch: false },
    { playerId: guest, username: 'Rin', tokenHash: 'hash-2', accountId: null, badge: null, graceEndsAt: null, team: null, wantsToSwitch: false },
  ],
  match: null,
  matchNumber: 1,
  gameId: null,
  matchStartedAt: null,
  lobbyActiveAt: startTime,
  matchEndedAt: null,
  vote: null,
  clash: null,
  rematch: null,
  isXpDue: false,
  xpNews: new Map(),
});

function makeStartedRoom() {
  const room = makeLobby();
  const players = room.players.map(({ playerId }, seat) => ({ playerId, seat }));
  const pool = [makeCharacter('hero', 60, 50, 40)];
  const match = startMatch({ players, attributes, pool, turnSeconds: 10 }, startTime, first);
  room.match = match;
  return { room, match };
}

/** Builds the view and checks it with the real schema. */
function view(room: Room, now = startTime) {
  const state = buildRoomState(room, attributes, now);
  assert.deepEqual(roomStateSchema.parse(state), state);
  return state;
}

test('the view of a lobby has its players, settings and attributes', () => {
  assert.deepEqual(view(makeLobby()), {
    version: 3,
    roomCode: 'K7MPQ2',
    status: 'lobby',
    matchNumber: 1,
    hostId: host,
    settings: { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 10, animeCategories: ['naruto'] },
    attributes: attributes.map(({ key, name, description }) => ({ key, name, description })),
    players: [
      { playerId: host, username: 'Archit', seat: 0, team: null, wantsToSwitch: false, status: 'active', connection: 'connected', graceRemainingMs: null },
      { playerId: guest, username: 'Rin', seat: 1, team: null, wantsToSwitch: false, status: 'active', connection: 'connected', graceRemainingMs: null },
    ],
    turn: null,
    openCards: null,
    look: null,
    round: null,
    selections: [],
    results: null,
    rematch: null,
    vote: null,
    clash: null,
  });
});

test('with accounts on, a player has their rank and title, and a guest neither', () => {
  const room = makeLobby();
  const [first] = room.players;
  assert.ok(first);
  first.accountId = 'an account';
  first.badge = { rank: 'ace', title: 'no-mercy' };
  const state = buildRoomState(room, attributes, startTime, true);
  assert.deepEqual(roomStateSchema.parse(state), state);
  assert.deepEqual(state.players.map(({ rank, title }) => [rank, title]), [['ace', 'no-mercy'], [null, null]]);
  assert.ok(!JSON.stringify(state).includes('an account'));
  // With accounts off, both are missing, also for someone who was signed in before.
  for (const player of view(room).players) assert.ok(!('rank' in player) && !('title' in player));
});

test('the news about XP is copied field by field, and only for the player it belongs to', () => {
  const room = makeLobby();
  const level = { level: 1, rank: 'rookie', xp: 20, from: 0, to: 50 } as const;
  room.xpNews.set(guest, { status: 'added', gained: 20, reason: null, level: { ...level, accountId: 'x' } as typeof level, newTitles: [] });
  const update = buildXpUpdate(room, guest);
  assert.deepEqual(update, { roomCode: 'K7MPQ2', matchNumber: 1, status: 'added', gained: 20, reason: null, level, newTitles: [] });
  assert.deepEqual(xpUpdateSchema.parse(update), update);
  assert.equal(buildXpUpdate(room, host), null);
});

test('a dropped player in the lobby is shown as reconnecting', () => {
  const room = makeLobby();
  const [, rin] = room.players;
  assert.ok(rin);
  rin.graceEndsAt = startTime + 10_000;
  const { players } = view(room, startTime + 4_000);
  assert.deepEqual(
    players.map(({ connection, graceRemainingMs }) => [connection, graceRemainingMs]),
    [
      ['connected', null],
      ['reconnecting', 6_000],
    ],
  );
});

test('the view of a match has the turn and the picks, without ratings', () => {
  const { room, match } = makeStartedRoom();
  pickAll(match, 'speed', 'iq');
  const character = { characterId: 'hero', name: 'HERO', title: 'The Tester', anime: 'Test Anime', imageUrl: 'https://example.com/hero.png' };
  const { status, turn, selections } = view(room);
  assert.equal(status, 'in_progress');
  assert.deepEqual(turn, {
    turnId: 3,
    playerId: host,
    character,
    availableAttributes: ['strength', 'iq'],
    remainingMs: 10_000,
    paused: false,
    // Only teammates make suggestions.
    suggesterIds: [],
    suggestion: null,
    suggestedCard: null,
  });
  assert.deepEqual(selections, [
    { turnId: 1, playerId: host, attributeKey: 'speed', character, source: 'manual' },
    { turnId: 2, playerId: guest, attributeKey: 'iq', character, source: 'manual' },
  ]);
});

test('the time left never includes the buffer and never goes below 0', () => {
  const { room } = makeStartedRoom();
  const timeLeft = (passed: number) => view(room, startTime + passed).turn?.remainingMs;
  assert.equal(timeLeft(0), 10_000);
  assert.equal(timeLeft(4_000), 6_000);
  assert.equal(timeLeft(10_000), 0);
  assert.equal(timeLeft(11_000), 0); // the server still accepts picks here
  assert.equal(timeLeft(60_000), 0);
});

test('a paused turn and a countdown show the time that is left', () => {
  const { room, match } = makeStartedRoom();
  disconnectPlayer(match, host, startTime + 4_000);
  const state = view(room, startTime + 7_000);
  assert.equal(state.turn?.paused, true);
  assert.equal(state.turn?.remainingMs, 6_000);
  assert.equal(state.players[0]?.connection, 'reconnecting');
  assert.equal(state.players[0]?.graceRemainingMs, timing.graceMs - 3_000);
  assert.equal(view(room, startTime + 60_000).players[0]?.graceRemainingMs, 0);
});

test('a clock that is set back never shows more time than there is, so everyone still gets the state', () => {
  // A computer corrects its own clock now and then, sometimes backwards.
  const setBack = startTime - 5 * 60_000;
  const players = [host, guest].map((playerId, seat) => ({ playerId, seat }));
  const pool = Array.from({ length: 30 }, (_, index) => makeCharacter(`card-${index}`, 60, 50, 40));
  function start(options: Pick<Room['settings'], 'mode' | 'howToWin'>) {
    const room = makeLobby();
    room.settings = { ...room.settings, ...options, maxPlayers: 2 };
    const match = startMatch({ players, attributes, pool, turnSeconds: 10, ...options }, startTime, first);
    room.match = match;
    return { room, match };
  }

  const draft = start({ mode: 'mega-draft', howToWin: 'highest-score' });
  assert.equal(view(draft.room, setBack).look?.remainingMs, 15_000);

  const { room, match } = start({ mode: 'normal', howToWin: 'highest-score' });
  pickAll(match, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  disconnectPlayer(match, host, startTime); // on the results page, which holds a seat the longest
  assert.equal(view(room, setBack).players[0]?.graceRemainingMs, timing.resultsSeatMs);
  room.vote = startVote(startTime, timing.voteMs);
  const { vote } = view(room, setBack);
  assert.equal(vote?.isOpen && vote.remainingMs, timing.voteMs);

  const fight = start({ mode: 'normal', howToWin: 'clash' });
  pickAll(fight.match, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  fight.room.clash = startClash(fight.match, startTime, first);
  assert.equal(view(fight.room, setBack).clash?.remainingMs, clashTiming.lookMs);
});

test('the view of a finished match has the results', () => {
  const played = makeStartedRoom();
  pickAll(played.match, 'strength', 'strength', 'speed', 'speed', 'iq', 'iq');
  const completed = view(played.room);
  assert.equal(completed.status, 'finished');
  assert.equal(completed.turn, null);
  assert.deepEqual(completed.results, played.match.results);

  const left = makeStartedRoom();
  leaveMatch(left.match, host, startTime, first);
  const walkover = view(left.room);
  assert.equal(walkover.players[0]?.status, 'forfeited');
  assert.equal(walkover.results?.endReason, 'walkover');
});
