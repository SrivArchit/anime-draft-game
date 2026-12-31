// Random players at many tables of one server, for soak.test.ts and secrets.test.ts.
//
// A player here knows only what a page knows: room_state, and their own side_state. So a
// move that the page offers must work, and the same messages always lead to the same moves.

import {
  castVoteSchema,
  flagPickSchema,
  lockChoiceSchema,
  roomNoticeSchema,
  roomStateSchema,
  selectAttributeSchema,
  sendReactionSchema,
  setBidSchema,
  setRematchReadySchema,
  sideStateSchema,
  skipClashSchema,
  startGameSchema,
  startRematchSchema,
  suggestAttributeSchema,
  suggestCardSchema,
  suggestChoiceSchema,
  switchTeamSchema,
  takeCardSchema,
  updateLobbySettingsSchema,
  xpUpdateSchema,
  type RoomNotice,
  type RoomState,
  type RoundChoice,
  type Session,
  type SideState,
} from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import type { z } from 'zod';
import { attributes as configured, reactions, roomTimes, type Attribute } from '../../src/config/game.ts';
import type { RandomInt } from '../../src/domain/match.ts';
import { buildCatalogue, type CharacterCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { createMongoMatchStore } from '../../src/persistence/matchStore.ts';
import { loadRooms } from '../../src/rooms/loadRooms.ts';
import { createLuckTable } from '../../src/rooms/luckTable.ts';
import { createMatchSaver, type MatchStore } from '../../src/rooms/matchSaver.ts';
import type { Entrant } from '../../src/accounts/accountService.ts';
import { buildRoomState, buildXpUpdate } from '../../src/rooms/publicView.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService, type Member, type RoomResult, type RoomService } from '../../src/rooms/roomService.ts';
import { buildSideState } from '../../src/rooms/sideView.ts';
import type { XpStore } from '../../src/persistence/xpStore.ts';
import { addBadges, loadDueMatches } from '../../src/xp/loadXp.ts';
import { badgeOf } from '../../src/xp/news.ts';
import { createXpService, type XpService } from '../../src/xp/xpService.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { makeMemoryAccounts } from '../restart/fileAccounts.ts';
import { makeFakeClock } from './fakeClock.ts';
import { makeFakeCollection } from './fakeStores.ts';

/** 48 characters. Hunter has so few that a Bid war's face-down card may not name it. */
export function makeCatalogue(rate: (index: number, column: number) => number): CharacterCatalogue {
  const sizes = { Naruto: 17, Bleach: 14, Trigun: 13, Hunter: 4 };
  let index = 0;
  return buildCatalogue(
    Object.entries(sizes).flatMap(([anime, size]) =>
      Array.from({ length: size }, (_, number) => {
        index += 1;
        const row = index;
        return {
          slug: `${anime.toLowerCase()}-${number}`,
          name: `${anime} ${number}`,
          title: 'The Tester',
          anime,
          imageUrl: 'https://example.com/a.png',
          ratings: Object.fromEntries(configured.map(({ key }, column) => [key, rate(row, column)])),
          ratingVersion: 1,
        };
      }),
    ),
  );
}

// --- Requests ------------------------------------------------------------------

export type Move = { event: string; payload: object };
type Ask = (service: RoomService, member: Member, payload: unknown) => RoomResult;

/** Checks the payload first, as the socket handler does. */
const on =
  <T>(schema: z.ZodType<T>, run: (service: RoomService, member: Member, payload: T) => RoomResult): Ask =>
  (service, member, payload) => {
    const checked = schema.safeParse(payload);
    return checked.success ? run(service, member, checked.data) : { ok: false, code: 'INVALID_PAYLOAD' };
  };

const requests: Record<string, Ask> = {
  update_lobby_settings: on(updateLobbySettingsSchema, (service, member, payload) => service.updateSettings(member, payload)),
  switch_team: on(switchTeamSchema, (service, member, payload) => service.switchTeam(member, payload)),
  start_game: on(startGameSchema, (service, member) => service.startGame(member)),
  select_attribute: on(selectAttributeSchema, (service, member, payload) => service.selectAttribute(member, payload)),
  suggest_attribute: on(suggestAttributeSchema, (service, member, payload) => service.suggestAttribute(member, payload)),
  take_card: on(takeCardSchema, (service, member, payload) => service.takeCard(member, payload)),
  suggest_card: on(suggestCardSchema, (service, member, payload) => service.suggestCard(member, payload)),
  set_bid: on(setBidSchema, (service, member, payload) => service.setBid(member, payload)),
  lock_choice: on(lockChoiceSchema, (service, member, payload) => service.lockChoice(member, payload)),
  suggest_choice: on(suggestChoiceSchema, (service, member, payload) => service.suggestChoice(member, payload)),
  cast_vote: on(castVoteSchema, (service, member, payload) => service.castVote(member, payload)),
  skip_clash: on(skipClashSchema, (service, member) => service.skipClash(member)),
  set_rematch_ready: on(setRematchReadySchema, (service, member, payload) => service.setRematchReady(member, payload)),
  start_rematch: on(startRematchSchema, (service, member) => service.startRematch(member)),
  send_reaction: on(sendReactionSchema, (service, member, payload) => service.sendReaction(member, payload)),
  flag_pick: on(flagPickSchema, (service, member, { turnId }) => {
    const found = service.findPickToFlag(member, turnId);
    return found.ok ? { ok: true } : found;
  }),
};

const pickOne = <Item>(items: readonly Item[], random: RandomInt): Item => {
  assert.ok(items.length > 0, 'nothing to choose from');
  return items[random(items.length)] as Item;
};

/** A move that the page offers this player during a match, or null when it's for others to act. It must work. */
export function matchMove(state: RoomState, side: SideState | null, myId: string, random: RandomInt): Move | null {
  const { turn, round, vote } = state;
  if (state.status === 'voting') {
    if (!vote?.isOpen || vote.votedIds.includes(myId)) return null;
    const voters = state.players.filter(({ status }) => status === 'active');
    return { event: 'cast_vote', payload: { choiceId: pickOne(voters, random).playerId } };
  }
  if (state.status === 'clash') return state.clash?.skippedIds.includes(myId) ? null : { event: 'skip_clash', payload: {} };
  if (turn) {
    const { turnId } = turn;
    const freeCards = state.openCards?.filter(({ characterId }) => !state.selections.some(({ character }) => character.characterId === characterId));
    const attributeKey = pickOne(turn.availableAttributes, random);
    if (turn.playerId === myId) {
      return freeCards
        ? { event: 'take_card', payload: { turnId, characterId: pickOne(freeCards, random).characterId, attributeKey } }
        : { event: 'select_attribute', payload: { turnId, attributeKey } };
    }
    if (!turn.suggesterIds.includes(myId)) return null;
    const isTakenBack = random(5) === 0;
    return freeCards
      ? { event: 'suggest_card', payload: { turnId, characterId: isTakenBack ? null : pickOne(freeCards, random).characterId } }
      : { event: 'suggest_attribute', payload: { turnId, attributeKey: isTakenBack ? null : attributeKey } };
  }
  const mine = round?.sides.find(({ playerIds }) => playerIds.includes(myId));
  if (!round || !mine || mine.isDone) return null;
  const { stepId, step } = round;
  const choice: RoundChoice =
    step === 'bid'
      ? { step, amount: random(4) === 0 ? mine.coins : random(Math.min(mine.coins, 12) + 1) }
      : step === 'pick'
        ? { step, card: pickOne(['open', 'face-down'] as const, random) }
        : { step, attributeKey: pickOne(mine.availableAttributes, random) };
  if (mine.playerId === myId) {
    if (choice.step === 'bid' && random(3) === 0) return { event: 'set_bid', payload: { stepId, amount: choice.amount } };
    // Side_state says what is set and suggested. A page may use either.
    if (side?.stepId === stepId && side.suggestion && random(2) === 0) return { event: 'lock_choice', payload: { stepId, choice: side.suggestion.choice } };
    return { event: 'lock_choice', payload: { stepId, choice } };
  }
  return mine.suggesterIds.includes(myId) ? { event: 'suggest_choice', payload: { stepId, choice: random(5) === 0 ? null : choice } } : null;
}

const modeSeats: Record<string, number[]> = { normal: [2, 3, 4], 'team-duel': [4], 'mega-draft': [2, 4], 'bid-war': [2, 4] };
export const modeKeys = Object.keys(modeSeats);
export const waysToWin = ['highest-score', 'clash', 'lowest-score'];

/** Settings that a lobby with this many seats taken accepts, with enough characters for the mode. */
export function randomSettings(random: RandomInt, mode = pickOne(modeKeys, random), howToWin = pickOne(waysToWin, random)): { mode: string; howToWin: string; maxPlayers: number; turnSeconds: number; animeCategories: string[] } {
  const bigEnough = [['naruto', 'bleach'], ['naruto', 'bleach', 'trigun'], ['naruto', 'trigun'], ['naruto', 'bleach', 'trigun', 'special-mentions']];
  const small = [['naruto'], ['bleach'], ['trigun', 'special-mentions']];
  const needsMany = mode === 'mega-draft' || mode === 'bid-war';
  return {
    mode,
    howToWin,
    maxPlayers: pickOne(modeSeats[mode] ?? [], random),
    turnSeconds: pickOne([10, 15, 20], random),
    animeCategories: pickOne(needsMany ? bigEnough : [...bigEnough, ...small], random),
  };
}

/** Values that a cheater or a broken page could send in any field. */
const oddValues: unknown[] = [
  ...[-1, 0, 1, 2, 50, 100, 101, 1.5, 1e21, -0, NaN, Infinity, '1', '', ' ', 'speed', 'iq', 'aura'],
  ...['open', 'face-down', 'bid', 'normal', 'bid-war', '__proto__', 'constructor', 'naruto-1', 'x'.repeat(5_000)],
  ...[null, undefined, true, false, [], [[]], {}, { $ne: null }, { step: 'bid', amount: -5 }, { step: 'bid', amount: 1e9 }, { step: 'pick', card: 'both' }],
  ...[['naruto', 'naruto'], ['one-piece'], Array.from({ length: 200 }, () => 'naruto')],
];
const fieldNames = ['turnId', 'stepId', 'attributeKey', 'characterId', 'amount', 'choice', 'choiceId', 'ready', 'wants', 'mode', 'howToWin', 'maxPlayers', 'turnSeconds', 'animeCategories', 'emoji', 'direction', 'playerId', 'extra'];

/** A real move with something wrong in it, a move for another moment, or nonsense. */
function wrongMove(state: RoomState, random: RandomInt): { event: string; payload: unknown } {
  const event = pickOne(Object.keys(requests), random);
  const { turn, round } = state;
  const others = state.players.map(({ playerId }) => playerId);
  const base: Record<string, unknown> = {
    turnId: (turn?.turnId ?? 1) + random(3) - 1,
    stepId: (round?.stepId ?? 1) + random(3) - 1,
    attributeKey: pickOne(configured, random).key,
    characterId: state.openCards?.length ? pickOne(state.openCards, random).characterId : (turn?.character?.characterId ?? 'naruto-0'),
    amount: random(120),
    choice: pickOne([{ step: 'bid', amount: random(120) }, { step: 'pick', card: 'open' }, { step: 'place', attributeKey: pickOne(configured, random).key }], random),
    choiceId: pickOne([...others, 'p_nobody'], random),
    ready: random(2) === 0,
    wants: random(2) === 0,
    emoji: pickOne([...reactions.emoji, '🍕'], random),
    direction: pickOne(['better', 'worse', null, 'best'], random),
  };
  const fieldsOf: Record<string, string[]> = {
    select_attribute: ['turnId', 'attributeKey'],
    suggest_attribute: ['turnId', 'attributeKey'],
    take_card: ['turnId', 'characterId', 'attributeKey'],
    suggest_card: ['turnId', 'characterId'],
    set_bid: ['stepId', 'amount'],
    lock_choice: ['stepId', 'choice'],
    suggest_choice: ['stepId', 'choice'],
    cast_vote: ['choiceId'],
    set_rematch_ready: ['ready'],
    switch_team: ['wants'],
    send_reaction: ['emoji'],
    flag_pick: ['turnId', 'direction'],
  };
  const payload = Object.fromEntries((fieldsOf[event] ?? []).map((field) => [field, base[field]]));
  // Half of them only come from the wrong player or at the wrong moment.
  if (random(2) === 0) return { event, payload };
  if (random(12) === 0) return { event, payload: pickOne(oddValues, random) };
  const field = random(3) === 0 || Object.keys(payload).length === 0 ? pickOne(fieldNames, random) : pickOne(Object.keys(payload), random);
  return { event, payload: { ...payload, [field]: pickOne(oddValues, random) } };
}

// --- The server ------------------------------------------------------------------

export type Seat = { session: Session; isOnline: boolean };
export type Table = { roomCode: string; seats: Seat[]; state: RoomState };

type Options = {
  random: RandomInt;
  /** The match's own chance. Apart from `random`, so that a test can keep the two the same. */
  matchRandom: RandomInt;
  catalogue: CharacterCatalogue;
  /** For a test that changes the weights. */
  attributes?: Attribute[];
  /** One in this many saves fails. 0 for none. */
  failedSaves?: number;
  /** How strong random cards are is known after two of these. */
  luckStepMs?: number;
  /** Hears of everything that is sent, for a test that compares two runs. */
  onSent?: (to: string, message: unknown) => void;
  /** Accounts are on, and these names have one. Everyone else is a guest. */
  accounts?: string[];
};

export type Tables = Awaited<ReturnType<typeof openTables>>;

export async function openTables({ random, matchRandom, catalogue, attributes = configured, failedSaves = 0, luckStepMs = 20_000, onSent = () => {}, accounts }: Options) {
  const tables = new Map<string, Table>();
  /** Every code there ever was, to check at the end that no room is left. */
  const codes = new Set<string>();
  const seen = new Map<string, number>();
  const { collection, documents } = makeFakeCollection();
  const mongoStore = createMongoMatchStore(collection);
  // With accounts, a chance of its own, so that they never change a match.
  const xpRandom = seededRandom(2);
  const mayFail = (chance: RandomInt) => {
    if (failedSaves > 0 && chance(failedSaves) === 0) throw Object.assign(new Error('down on purpose'), { name: 'MongoNetworkError' });
  };
  const store: MatchStore = {
    ...mongoStore,
    save: async (record) => {
      mayFail(random);
      return mongoStore.save(record);
    },
  };
  const memory = makeMemoryAccounts();
  for (const name of accounts ?? []) {
    await memory.store.create({ ...{ _id: `a_${name}`, username: name, usernameKey: name.toLowerCase(), password: null, recoveryHash: null, pictureId: null, createdAt: new Date(0) } });
  }
  const xpStore: XpStore = {
    ...memory.xp,
    async give(key, decide) {
      mayFail(xpRandom); // nothing was saved
      const given = await memory.xp.give(key, decide);
      mayFail(xpRandom); // it was saved, but the answer never came
      return given;
    },
    findDue: async () => [...documents.values()].filter(({ xpDue }) => xpDue === true) as Awaited<ReturnType<XpStore['findDue']>>,
    async settle(gameId) {
      mayFail(xpRandom);
      Object.assign(documents.get(gameId) ?? {}, { xpDue: false });
    },
  };
  /** Someone who is signed in, as a room gets to know them. */
  const entrantOf = (name: string): Entrant | null => {
    const account = memory.read().accounts.find(({ username }) => username === name);
    return account ? { accountId: account._id, username: name, badge: badgeOf(account) } : null;
  };
  let clock = makeFakeClock();
  clock.now = 1_800_000_000_000;

  const count = (situation: string) => void seen.set(situation, (seen.get(situation) ?? 0) + 1);
  const viewOf = (room: Room): RoomState => {
    const state = roomStateSchema.parse(buildRoomState(room, attributes, clock.now, accounts !== undefined));
    checkNamesNoHiddenCard(state, catalogue);
    return state;
  };

  function sideOf(room: Room, playerId: string): SideState | null {
    const side = buildSideState(room, playerId);
    return side && sideStateSchema.parse(side);
  }

  const events = {
    roomChanged(room: Room) {
      const table = tables.get(room.roomCode);
      if (!table) return; // it is being made
      const state = viewOf(room);
      assert.ok(state.version > table.state.version, 'the version goes up with every change');
      const before = table.state;
      table.state = state;
      onSent(room.roomCode, state);
      if (before.status === 'in_progress' && state.status !== 'in_progress') {
        const ended = room.match?.results?.endReason;
        count(`${state.settings.mode}, ${state.settings.howToWin}: ${ended}`);
      }
      const explained = state.results?.luckOrSkill;
      if (explained && !before.results?.luckOrSkill) {
        count(`${state.settings.mode}: explained`);
        count(`explained as ${explained.verdict}`);
        if (before.results && before.matchNumber === state.matchNumber) count('explained late');
      }
    },
    notice(room: Room, notice: RoomNotice) {
      onSent(room.roomCode, roomNoticeSchema.parse(notice));
    },
    roomClosed({ roomCode }: Room) {
      tables.delete(roomCode);
    },
    leftOut({ roomCode }: Room, playerIds: string[]) {
      const table = tables.get(roomCode);
      if (table) table.seats = table.seats.filter(({ session }) => !playerIds.includes(session.playerId));
    },
    sideChanged(room: Room, playerIds: string[]) {
      for (const playerId of playerIds) onSent(playerId, sideOf(room, playerId));
    },
    xpChanged(room: Room, playerId: string) {
      const update = xpUpdateSchema.parse(buildXpUpdate(room, playerId));
      assert.ok(room.rematch, 'XP never comes before the results');
      onSent(playerId, update);
      count(`XP: ${update.status}${update.reason ? `, ${update.reason}` : ''}`);
      for (const title of update.newTitles) count(`title: ${title}`);
    },
    reaction: () => {},
    failed: (action: string, error: unknown) => {
      throw new Error(`${action} failed: ${error instanceof Error ? error.stack : error}`);
    },
  };

  /** Each start has a clock of its own, because a server that stops takes its timers with it. */
  function startServer(now: number) {
    const own = makeFakeClock();
    own.now = now;
    clock = own;
    const time = { now: () => own.now, schedule: own.schedule };
    const saver = createMatchSaver({ store, ...time });
    // So slow and forgetful that some matches end before it is done. Its chance is its own, so
    // that it never changes a match.
    const runSoon = (run: () => void) => void own.schedule(run, luckStepMs);
    const luck = createLuckTable({ randomInt: seededRandom(1), sets: 12, maxChoices: 2, runSoon, failed: events.failed });
    const xp: XpService | null = accounts
      ? createXpService({
          ...{ store: xpStore, ...time, isDatabaseConnected: () => true, isDeleted: () => false },
          rooms: {
            tellXp: (gameId, playerId, news) => service.tellXp(gameId, playerId, news),
            updateBadge: (accountId, badge) => service.updateBadge(accountId, badge),
            settleXp: (gameId) => service.settleXp(gameId),
          },
        })
      : null;
    const service: RoomService = createRoomService({ catalogue, attributes, ...time, randomInt: matchRandom, saver, luck, xp, events });
    return { saver, service, xp };
  }
  let server = startServer(clock.now);

  /** Lets the saves that are on their way land. */
  const settle = async () => {
    for (let round = 0; round < 3; round += 1) await nextTick();
  };

  let nextCleanUp = clock.now;
  /** In steps of at most a second, so that saves land in between, as they do in real time. */
  async function wait(milliseconds: number): Promise<void> {
    for (let left = milliseconds; left > 0; left -= 1_000) {
      clock.advance(Math.min(left, 1_000));
      await settle();
    }
    if (clock.now < nextCleanUp) return;
    server.service.closeExpiredRooms(); // once a minute, as on the real server
    nextCleanUp = clock.now + roomTimes.checkEveryMs;
  }

  const roomOf = ({ roomCode }: Table): Room => {
    const room = server.service.findRoom(roomCode);
    assert.ok(room, 'the table is open, so the server has its room');
    return room;
  };

  /** Opens a room with one player for each name. */
  function open(names: string[]): Table {
    const host = server.service.createRoom({ username: names[0] ?? 'Host' }, entrantOf(names[0] ?? 'Host'));
    assert.ok(host.ok);
    const { room, session } = host;
    const table: Table = { roomCode: room.roomCode, seats: [{ session, isOnline: true }], state: viewOf(room) };
    tables.set(room.roomCode, table);
    codes.add(room.roomCode);
    for (const username of names.slice(1)) join(table, username);
    return table;
  }

  function join(table: Table, username: string): RoomResult {
    const guest = server.service.joinRoom({ roomCode: table.roomCode, username }, entrantOf(username));
    if (guest.ok) table.seats.push({ session: guest.session, isOnline: true });
    return guest.ok ? { ok: true } : guest;
  }

  const ask = (seat: Seat, { event, payload }: { event: string; payload: unknown }): RoomResult => {
    const { roomCode, playerId } = seat.session;
    const request = requests[event];
    assert.ok(request, `there is no ${event}`);
    return request(server.service, { roomCode, playerId }, payload);
  };

  /** Plays what the page offers this seat, if it offers anything. The server must accept it. */
  function play(table: Table, seat: Seat): boolean {
    const { playerId } = seat.session;
    const room = roomOf(table);
    // As on the page: the newest state, which may be behind only by the time that passed.
    const move = matchMove(table.state, sideOf(room, playerId), playerId, random);
    if (!move) return false;
    const before = table.state;
    const answer = ask(seat, move);
    assert.deepEqual(answer, { ok: true }, `${move.event} ${JSON.stringify(move.payload)} was refused in ${describe(before)}`);
    count(move.event);
    return true;
  }

  /** Something the server should refuse. If it does, nothing may have changed. */
  function cheat(table: Table, seat: Seat): void {
    const room = roomOf(table);
    const before = JSON.stringify(room);
    const move = wrongMove(table.state, random);
    const answer = ask(seat, move);
    if (answer.ok) return count('odd request that was fine');
    count(answer.code);
    assert.equal(JSON.stringify(server.service.findRoom(table.roomCode)), before, `${answer.code} changed the room: ${JSON.stringify(move)}`);
  }

  function drop(seat: Seat): void {
    seat.isOnline = false;
    server.service.dropPlayer(seat.session);
  }

  function comeBack(table: Table, seat: Seat): void {
    const answer = server.service.reconnect(seat.session);
    if (answer.ok) seat.isOnline = true;
    else {
      count(`back too late: ${answer.reason}`);
      table.seats = table.seats.filter((other) => other !== seat);
    }
  }

  function leave(table: Table, seat: Seat): void {
    assert.deepEqual(server.service.leaveRoom(seat.session), { ok: true });
    table.seats = table.seats.filter((other) => other !== seat);
  }

  /** The server stops, properly or by a crash, and starts again from the database. */
  async function restart({ isCrash = false } = {}): Promise<void> {
    for (const table of tables.values()) count(`restart: ${describe(table.state)}`);
    server.service.stop();
    const stoppingXp = server.xp?.stop();
    if (!isCrash) {
      let isSaved = false;
      const saving = Promise.all([server.saver.saveAll(), stoppingXp]).then(() => void (isSaved = true));
      while (!isSaved) {
        await settle();
        if (!isSaved) clock.advance(500);
      }
      await saving;
    }
    await settle();
    server = startServer(clock.now);
    const savedRooms = await loadRooms({ store, catalogue, now: clock.now });
    if (accounts) await addBadges(xpStore, savedRooms);
    const dueMatches = accounts ? await loadDueMatches(xpStore) : [];
    server.service.restore(savedRooms);
    for (const match of dueMatches) if (!server.service.hidesResults(match._id)) server.xp?.start(match);
    for (const table of [...tables.values()]) {
      const room = server.service.findRoom(table.roomCode);
      if (!room) tables.delete(table.roomCode); // a lobby, or a match that ended long ago
      else {
        for (const seat of table.seats) seat.isOnline = false;
        table.state = viewOf(room);
      }
    }
    await settle();
  }

  return {
    ...{ tables, codes, seen, documents, count, settle, wait, roomOf, sideOf, open, join, ask, play, cheat, drop, comeBack, leave, restart },
    clock: () => clock,
    /** What the accounts have, and how many matches still wait to give their XP. */
    accounts: memory.read,
    countWaitingXp: () => server.xp?.countWaiting() ?? 0,
    hasRoom: (roomCode: string) => server.service.findRoom(roomCode) !== undefined,
  };
}

/** The moment a room is in, for counting what a test has covered. */
export function describe({ status, look, turn, round, clash, settings, rematch }: RoomState): string {
  if (look) return `${settings.mode}, the look at the cards`;
  if (turn) return `${settings.mode}, a ${turn.paused ? 'paused ' : ''}turn`;
  if (round) return `${settings.mode}, ${round.paused ? 'paused ' : ''}${round.step}${round.number === round.roundCount && round.step === 'place' ? ' (last look)' : ''}`;
  if (clash) return `clash, ${clash.phase}`;
  return status === 'finished' && rematch && rematch.readyIds.length > 0 ? 'results, someone ready' : status;
}

/** A state may name only cards that are dealt, open or picked. The rest of the deck is secret. */
function checkNamesNoHiddenCard(state: RoomState, { characters }: CharacterCatalogue): void {
  const { turn, round, openCards, selections } = state;
  const shown = new Set([
    ...(turn?.character ? [turn.character.characterId] : []),
    ...(openCards ?? []).map(({ characterId }) => characterId),
    ...selections.map(({ character }) => character.characterId),
    ...(round ? [round.open.characterId] : []),
    ...(round?.faceDown.character ? [round.faceDown.character.characterId] : []),
  ]);
  if (round && round.taken === null) assert.equal(round.faceDown.character, null);
  if (round && round.firstId === null) assert.ok(round.sides.every(({ bid }) => bid === null));
  const text = JSON.stringify(state);
  for (const { slug } of characters) assert.ok(shown.has(slug) || !text.includes(`"${slug}"`), `${slug} is still secret`);
}

// --- What happens at a table ----------------------------------------------------

/** One thing happens at this table: a move, a wrong request, a lost connection, or time passes. */
export async function act(world: Tables, table: Table, random: RandomInt): Promise<void> {
  const { wait } = world;
  const here = table.seats.filter(({ isOnline }) => isOnline);
  const away = table.seats.filter(({ isOnline }) => !isOnline);
  const seat = here[random(here.length)];
  const roll = random(100);

  // Someone who dropped usually comes back. If everyone has gone for good, only time is left.
  const missing = away[random(away.length)];
  if (missing && (roll < 25 || !seat)) return random(12) === 0 ? wait(random(12_000)) : world.comeBack(table, missing);
  if (!seat) return wait(random(60_000));
  if (roll < 40) return world.cheat(table, seat);
  if (roll < 42) return world.drop(seat);
  if (roll === 42 && random(8) === 0) return world.leave(table, seat);
  if (roll === 43) return world.comeBack(table, seat); // a second tab of someone who is here
  if (roll === 44) return void world.ask(seat, { event: 'send_reaction', payload: { emoji: reactions.emoji[random(reactions.emoji.length)] } });
  if (roll < 50) return wait(random(4_000));
  if (roll === 50) return world.clock().pending().length > 0 ? world.clock().fireEarly(random(20)) : undefined;

  const { status, hostId } = table.state;
  const host = here.find(({ session }) => session.playerId === hostId);
  if (status === 'lobby') return void (host && random(3) === 0 && world.ask(host, { event: 'start_game', payload: {} }));
  if (status === 'finished') return onResults(world, table, seat, host, random);
  // If nobody here has a move, the match waits for its timer, or for someone away.
  const players = [...here].sort(() => random(3) - 1);
  if (!players.some((player) => world.play(table, player))) await wait(random(3_000));
}

/** The results page: play again with other settings, flag a pick, or go. */
function onResults(world: Tables, table: Table, seat: Seat, host: Seat | undefined, random: RandomInt): void {
  const { state } = table;
  const roll = random(12);
  if (state.matchNumber >= 3 || roll === 0) return world.leave(table, seat);
  if (roll < 6) return assert.deepEqual(world.ask(seat, { event: 'set_rematch_ready', payload: { ready: random(6) > 0 } }), { ok: true });
  if (roll === 6) return void world.ask(seat, { event: 'switch_team', payload: { wants: random(3) > 0 } });
  if (roll === 7) return void world.ask(seat, { event: 'flag_pick', payload: { turnId: 1 + random(20), direction: 'worse' } });
  if (!host || !state.rematch) return;
  if (roll < 10) {
    const { modes } = state.rematch;
    const { howToWin, turnSeconds, animeCategories } = randomSettings(random, 'mega-draft');
    const payload = { mode: modes[random(modes.length)], howToWin, turnSeconds, animeCategories };
    return assert.deepEqual(world.ask(host, { event: 'update_lobby_settings', payload }), { ok: true }, 'a mode on offer must work');
  }
  world.ask(host, { event: 'start_rematch', payload: {} });
}
