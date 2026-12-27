// Plays whole matches at a human pace, and checks what each client received.

import type { RoomState } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import type { Pick } from './expectedResults.ts';
import { done, enter, firstOf, type Player } from './players.ts';
import type { Client, Message, Reply, World } from './socketTest.ts';

/** One room and everything that happened in it, as the test saw it. */
export type Table = {
  roomCode: string;
  /** In seat order. */
  players: Player[];
  /** Every connection these players had, closed ones included. */
  clients: Client[];
  picks: Pick[];
};

/** People take about this long to do something. */
export const think = (world: World) => world.clock.advance(2_000);

/** The first name is the host. */
export async function openTable(world: World, names: string[], settings: object): Promise<Table> {
  const players: Player[] = [];
  for (const username of names) {
    const client = await world.connect();
    const roomCode = players[0]?.session.roomCode;
    const player = roomCode
      ? await enter(client, 'join_room', { roomCode, username })
      : await enter(client, 'create_room', { username });
    players.push(player);
    think(world);
    if (!roomCode) assert.deepEqual(await client.ask('update_lobby_settings', settings), done);
  }
  const { session } = firstOf(players);
  return { roomCode: session.roomCode, players, clients: players.map(({ client }) => client), picks: [] };
}

export async function start(table: Table): Promise<void> {
  assert.deepEqual(await firstOf(table.players).client.ask('start_game'), done);
}

/** Waits until everyone at the table has everything that was sent, then gives the newest state. */
export async function look({ roomCode, clients }: Table): Promise<RoomState> {
  const connected = clients.filter((client) => client.isConnected());
  for (const client of connected) await client.flush();
  const states = connected.flatMap((client) => client.states());
  assert.ok(states.every((state) => state.roomCode === roomCode), "a client received another room's state");
  return states.reduce((newest, state) => (state.version > newest.version ? state : newest));
}

/**
 * After the last pick: everyone still connected votes for the first player still in the
 * match, which shows the results. Someone who left or dropped doesn't hold the vote up.
 */
export async function vote(table: Table): Promise<void> {
  for (const { client, session } of table.players) {
    const state = await look(table);
    if (state.status !== 'voting') break; // the last vote has ended it
    const voter = state.players.find(({ playerId }) => playerId === session.playerId);
    if (!client.isConnected() || voter?.connection !== 'connected') continue;
    const choiceId = state.players.find(({ status }) => status === 'active')?.playerId;
    assert.deepEqual(await client.ask('cast_vote', { choiceId }), done);
  }
  assert.notEqual((await look(table)).status, 'voting', 'everyone here has voted, so the vote must be over');
}

export async function lookAtTurn(table: Table) {
  const { turn } = await look(table);
  assert.ok(turn, 'expected a match in progress');
  const player = table.players.find(({ session }) => session.playerId === turn.playerId);
  assert.ok(player);
  return { turn, player };
}

/** The active player picks one of their free attributes, not always the first. */
export async function takeTurn(table: Table, wanted?: string): Promise<void> {
  const { turn, player } = await lookAtTurn(table);
  const { turnId, character, availableAttributes } = turn;
  const attributeKey = wanted ?? availableAttributes[(turnId * 3) % availableAttributes.length];
  assert.ok(attributeKey);
  assert.ok(character, 'this mode deals a card each turn');
  assert.deepEqual(await player.client.ask('select_attribute', { turnId, attributeKey }), done);
  table.picks.push({ playerId: turn.playerId, characterId: character.characterId, attributeKey });
}

/** Replaces a player's connection after they came back. */
export function reseat(table: Table, back: Player): void {
  table.players = table.players.map((player) => (player.session.playerId === back.session.playerId ? back : player));
  table.clients.push(back.client);
}

// --- Checks on everything the clients received -------------------------------------

const asState = ({ event, payload }: Message): RoomState | undefined =>
  event === 'room_state' ? (payload as RoomState) : event === null ? (payload as Reply).data?.state : undefined;

const withoutTimes = (state: RoomState) => ({
  ...state,
  players: state.players.map((player) => ({ ...player, graceRemainingMs: player.graceRemainingMs === null ? null : 0 })),
  turn: state.turn && { ...state.turn, remainingMs: 0 },
  round: state.round && { ...state.round, remainingMs: 0 },
  clash: state.clash && { ...state.clash, remainingMs: 0 },
});

/**
 * Everyone must see the same state for the same version, and miss no version. A
 * state that is sent again later may only have less time left. Returns how many
 * versions were compared, and how many states were sent again.
 */
export function checkSameStates({ clients }: Table) {
  const byVersion = new Map<number, RoomState>();
  const sentAgain: RoomState[] = [];
  let compared = 0;

  for (const { messages } of clients) {
    let last: number | null = null;
    for (const state of messages.flatMap((message) => asState(message) ?? [])) {
      if (state.version === last) {
        sentAgain.push(state);
        continue;
      }
      if (last !== null) assert.equal(state.version, last + 1, 'a client missed a version');
      last = state.version;

      const known = byVersion.get(state.version);
      if (known) {
        assert.deepEqual(state, known, `two players saw version ${state.version} differently`);
        compared += 1;
      }
      byVersion.set(state.version, state);
    }
  }

  for (const state of sentAgain) {
    const known = byVersion.get(state.version);
    assert.ok(known);
    assert.deepEqual(withoutTimes(state), withoutTimes(known), 'a state changed when it was sent again');
    assert.ok((state.turn?.remainingMs ?? 0) <= (known.turn?.remainingMs ?? 0));
  }
  return { compared, sentAgain: sentAgain.length };
}

/** Nothing may hint at a score, or say who is ahead, until the match is over. */
export function checkNoEarlyResults({ clients }: Table): void {
  for (const state of clients.flatMap(({ messages }) => messages.flatMap((message) => asState(message) ?? []))) {
    const isOver = state.status === 'finished' || state.status === 'abandoned';
    assert.equal(state.results !== null, isOver, 'results must arrive at the end, and only then');
  }
}

/** Normal play must never reach a limit. */
export function checkNothingBlocked({ clients }: Table): void {
  assert.ok(!JSON.stringify(clients.map(({ messages }) => messages)).includes('RATE_LIMITED'), 'a player was blocked');
}

/** No client of the first table may have received anything about the second one. */
export function checkApart(clients: Client[], other: Table): void {
  const received = JSON.stringify(clients.map(({ messages }) => messages));
  const names = other.players.flatMap(({ session, state }) => [
    session.playerId,
    ...state.players.map(({ username }) => username),
  ]);
  for (const text of [other.roomCode, ...names]) {
    assert.ok(!received.includes(text), "a client received another room's message");
  }
}
