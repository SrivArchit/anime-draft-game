// Small helpers that the socket tests share.

import type { RoomState, Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { attributes } from '../../src/config/game.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import type { Client, Reply, World } from './socketTest.ts';

export const done = { ok: true, data: {} };
export const codeOf = (reply: Reply) => reply.error?.code;

export type Player = { client: Client; session: Session; state: RoomState };

export async function enter(client: Client, event: string, payload: object): Promise<Player> {
  const reply = await client.ask(event, payload);
  const { session, state } = reply.data ?? {};
  assert.ok(session && state, `expected to get into the room, but got ${codeOf(reply)}`);
  return { client, session, state };
}

export async function makeRoom({ connect }: World, hostName: string, ...guestNames: string[]) {
  const host = await enter(await connect(), 'create_room', { username: hostName });
  const { roomCode } = host.session;
  const guests: Player[] = [];
  for (const username of guestNames) {
    guests.push(await enter(await connect(), 'join_room', { roomCode, username }));
  }
  return { host, guests, roomCode, players: [host, ...guests] };
}

export function firstOf<T>(items: T[]): T {
  const [item] = items;
  assert.ok(item !== undefined);
  return item;
}

export function lastState({ client }: Player): RoomState {
  const state = client.states().at(-1);
  assert.ok(state, 'expected a room_state');
  return state;
}

/** For looking only at the messages that arrive after a certain moment. */
export const countMessages = (client: Client) => client.messages.length;
export const since = (client: Client, start: number) => client.messages.slice(start);

export async function sync(player: Player): Promise<RoomState> {
  assert.deepEqual(await player.client.ask('request_sync'), done);
  return lastState(player);
}

/** The server notices a closed connection a moment later, so this asks again until it has. */
export async function waitFor(isReady: () => Promise<boolean>): Promise<void> {
  const giveUpAt = Date.now() + 3_000;
  while (!(await isReady())) {
    assert.ok(Date.now() < giveUpAt, 'waited too long');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** What everyone would see now, read straight from the server so that no message is sent. */
export function viewOf(world: World, roomCode: string): RoomState {
  const room = world.server.rooms.findRoom(roomCode);
  assert.ok(room, 'expected the room to be open');
  return buildRoomState(room, [], world.clock.now);
}

export const playerIn = (world: World, { roomCode, playerId }: Session) =>
  viewOf(world, roomCode).players.find((player) => player.playerId === playerId);

/** Closes a player's connection and waits until the server has noticed. */
export async function drop(world: World, { client, session }: Player): Promise<void> {
  await client.disconnect();
  await waitFor(async () => playerIn(world, session)?.connection !== 'connected');
}

/** Connects with a saved session, as a refreshed page does. */
export async function comeBack(world: World, session: Session): Promise<Player> {
  const client = await world.connect(session);
  await client.flush();
  const [state] = client.states();
  assert.ok(state, `expected room_state, but got ${JSON.stringify(client.endings())}`);
  assert.equal(client.messages[0]?.event, 'room_state');
  return { client, session, state };
}

/** Every pick, then everyone votes, so that the results show. */
export async function playToTheEnd(world: World, players: Player[]): Promise<void> {
  await playAllPicks(world, players);
  await voteToTheEnd(world, players);
}

/** The player whose turn it is picks their first free attribute, until every pick is made. */
export async function playAllPicks(world: World, players: Player[], { beforeEach = () => {} } = {}): Promise<void> {
  const { roomCode } = firstOf(players).session;
  for (;;) {
    const match = world.server.rooms.findRoom(roomCode)?.match;
    const turn = match?.turn;
    if (!match || !turn) break;
    const player = players.find(({ session }) => session.playerId === turn.playerId);
    assert.ok(player, 'the player whose turn it is has no connection in this test');
    const filled = match.selections.filter((pick) => pick.playerId === turn.playerId).map((pick) => pick.attributeKey);
    const attributeKey = attributes.find(({ key }) => !filled.includes(key))?.key ?? '';
    beforeEach();
    assert.deepEqual(await player.client.ask('select_attribute', { turnId: turn.turnId, attributeKey }), done);
  }
  for (const { client } of players) if (client.isConnected()) await client.flush();
}

/** Everyone connected votes for themselves, which ends the vote and shows the results. */
export async function voteToTheEnd(world: World, players: Player[]): Promise<void> {
  const { roomCode } = firstOf(players).session;
  const room = world.server.rooms.findRoom(roomCode);
  if (!room?.vote || room.vote.endedAt !== null) return;
  for (const { client, session } of players) {
    if (room.vote.endedAt !== null) break;
    const player = room.match?.players.find(({ playerId }) => playerId === session.playerId);
    if (!client.isConnected() || player?.connection !== 'connected') continue;
    assert.deepEqual(await client.ask('cast_vote', { choiceId: session.playerId }), done);
  }
  for (const { client } of players) if (client.isConnected()) await client.flush();
}

export async function finishMatch(world: World, ...names: string[]) {
  const table = await makeRoom(world, ...(names as [string, ...string[]]));
  assert.deepEqual(await table.host.client.ask('start_game'), done);
  await playToTheEnd(world, table.players);
  assert.equal(lastState(table.host).status, 'finished');
  return table;
}
