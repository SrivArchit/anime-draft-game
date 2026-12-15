// Small helpers that the socket tests share.

import type { RoomState, Session } from '@anime-draft/shared';
import assert from 'node:assert/strict';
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
