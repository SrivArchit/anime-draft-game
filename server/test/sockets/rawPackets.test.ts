// What a stranger can send without our client: broken packets, odd event names, and many
// connects at once. Whatever comes, the server must keep running and log nothing.
//
// On the wire, a message starts with "4". After it comes 0 to connect, 1 to disconnect, or
// 2 for an event: 42["create_room",{...}]. A number before the bracket asks for a reply.

import assert from 'node:assert/strict';
import { limits } from '../../src/config/game.ts';
import { done, makeRoom } from './players.ts';
import { socketTest, type World } from './socketTest.ts';

type RawConnection = {
  /** Sends exactly these messages, and waits until the server has read them. */
  send: (...messages: string[]) => Promise<void>;
  received: string[];
  isOpen: () => boolean;
  close: () => void;
};

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 25));

/** Waits for something that must happen, also on a busy computer. Without it, the test goes on after 2 seconds and says what is wrong. */
async function until(hasHappened: () => boolean): Promise<void> {
  for (let tries = 0; tries < 80 && !hasHappened(); tries += 1) await settle();
}

async function openRaw({ url }: World): Promise<RawConnection> {
  const socket = new WebSocket(`${url.replace('http', 'ws')}/socket.io/?EIO=4&transport=websocket`);
  const received: string[] = [];
  socket.onmessage = ({ data }) => void received.push(String(data));
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error('could not connect'));
  });
  return {
    async send(...messages) {
      for (const message of messages) if (socket.readyState === WebSocket.OPEN) socket.send(message);
      await settle();
    },
    received,
    isOpen: () => socket.readyState === WebSocket.OPEN,
    close: () => socket.close(),
  };
}

const connectionsOf = ({ server }: World) => server.io.sockets.sockets.size;
const check = (id: number) => `42${id}["check_connection",{"lastMs":null}]`;

socketTest('disconnecting and connecting again on the same connection gives no new count of events', async (world) => {
  const { host } = await makeRoom(world, 'Archit');
  const raw = await openRaw(world);
  await raw.send('40');
  const { max } = limits.eventsPerConnection;
  const countAnswers = () => raw.received.filter((text) => text.includes('"ok":true')).length;
  for (let round = 1; round <= 3 && raw.isOpen(); round += 1) {
    await raw.send(...Array.from({ length: max }, (_, id) => check(id)));
    await until(() => countAnswers() >= round * max);
    await raw.send('41');
    await raw.send('40');
    await until(() => !raw.isOpen());
  }
  assert.equal(countAnswers(), max, 'the clock stands still, so this is one second');
  assert.equal(raw.isOpen(), false, 'a second connect ends the connection');
  assert.deepEqual(await host.client.ask('request_sync'), done, 'nobody else notices');
}, { limits });

socketTest('thousands of connects in one request don’t fill the memory', async (world) => {
  const { host } = await makeRoom(world, 'Archit');
  // Without a WebSocket, one request can carry many messages, with this character between them.
  const poll = `${world.url}/socket.io/?EIO=4&transport=polling`;
  const { sid } = JSON.parse((await (await fetch(poll)).text()).slice(1)) as { sid: string };
  const body = Array.from({ length: 3_000 }, () => '40').join('\u001e');
  // The server may cut the request off, which is fine too.
  await fetch(`${poll}&sid=${sid}`, { method: 'POST', body, headers: { 'content-type': 'text/plain;charset=UTF-8' } }).catch(() => null);
  await settle();
  assert.equal(connectionsOf(world), 1, 'only the player is left');

  const socket = await openRaw(world);
  await socket.send(...Array.from({ length: 500 }, () => '40'));
  assert.equal(connectionsOf(world), 1, 'only the player is left');
  assert.equal(world.server.io.engine.clientsCount, 1, 'and both connections are gone');
  assert.deepEqual(await host.client.ask('request_sync'), done);
});

const oddMessages: Record<string, string[]> = {
  'an event called "error"': ['42["error","x"]'],
  'events with the names that Socket.IO uses itself': ['42["disconnect"]', '42["disconnecting"]', '42["connect"]', '42["newListener","x"]'],
  'events named after parts of an object': ['421["__proto__",{}]', '422["constructor",{}]', '423["toString",{}]'],
  'a number, an object or nothing as the event': ['42[1,2]', '42[{"a":1}]', '42[]'],
  'broken JSON': ['42["create_room"'],
  'a reply that nobody asked for': ['43999["x"]'],
  'an error that only a server sends': ['44{"message":"x"}'],
  'a message with a thousand files': ['451000-["create_room",{"_placeholder":true,"num":0}]'],
  'files that never come': ['4510-["create_room",{"_placeholder":true,"num":0}]', check(1)],
  'unknown kinds of message': ['49', '9', 'x', ''],
  'lists inside lists, 4,000 deep': [`421["create_room",${'['.repeat(4_000)}${']'.repeat(4_000)}]`],
  'a reply number too big to count': [`42${'9'.repeat(26)}["check_connection",{"lastMs":null}]`],
  'more than 10 KB': [`421["create_room",{"username":"${'x'.repeat(11_000)}"}]`],
};

const oddConnects: Record<string, string[]> = {
  'a session that is a list, a text or null': ['40[1,2]', '40"x"', '40null'],
  'a session with database commands in it': ['40{"__proto__":{"roomCode":"ABCDEF"},"roomCode":{"$ne":null},"playerId":{"$gt":""},"token":{"$gt":""}}'],
  'a session 900 levels deep': [`40${'{"a":'.repeat(900)}1${'}'.repeat(900)}`],
  'fields that ask Socket.IO to restore a connection': ['40{"pid":"x","offset":"y"}'],
  'another part of Socket.IO': ['40/admin,', '40/admin,{"token":"x"}', '40/__proto__,'],
  'an event before the connect': ['42["create_room",{"username":"Archit"}]'],
};

socketTest('no odd message stops the server, logs anything or changes a room', async (world) => {
  const { host, roomCode } = await makeRoom(world, 'Archit', 'Rin');
  const version = () => world.server.rooms.findRoom(roomCode)?.version;
  const before = version();
  for (const [name, messages] of [
    ...Object.entries(oddMessages).map(([name, list]) => [name, list.map((message) => ['40', message])] as const),
    ...Object.entries(oddConnects).map(([name, list]) => [name, list.map((message) => [message])] as const),
  ]) {
    for (const each of messages) {
      const raw = await openRaw(world);
      for (const message of each) await raw.send(message);
      assert.ok(!raw.received.some((text) => text.includes('"token"')), `${name}: no room was made`);
      raw.close();
    }
    assert.deepEqual(world.errors, [], `${name}: the server logged it`);
    assert.equal((await host.client.ask('request_sync')).ok, true, `${name}: the server still answers`);
  }
  await settle();
  assert.equal(version(), before);
  assert.equal(connectionsOf(world), 2, 'only the two players are left');
});

socketTest('the server doesn’t hand out Socket.IO’s own browser file, because the page brings its own', async (world) => {
  await makeRoom(world, 'Archit');
  for (const file of ['socket.io.js', 'socket.io.min.js', 'socket.io.esm.min.js', 'socket.io.js.map']) {
    const { status, body } = await world.visit(`/socket.io/${file}`);
    assert.equal(status, 400, file);
    assert.ok(body.length < 100, `${file} has ${body.length} characters`);
  }
});
