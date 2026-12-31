// Starts, kills and restarts a real server process. The players are real Socket.IO
// clients that reconnect by themselves, as the page will.

import type { RoomState, Session, SessionEnded } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, createServer, type AddressInfo } from 'node:net';
import type { TestContext } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { io as connectClient } from 'socket.io-client';
import { readMatches, type Faults } from './fileDatabase.ts';

type Reply = { ok: boolean; data?: { session?: Session; state?: RoomState }; error?: { code: string } };

const serverFile = fileURLToPath(new URL('./serverProcess.ts', import.meta.url));
export const timeLimit = { timeout: 60_000 };

export async function waitFor(what: string, isReady: () => boolean): Promise<void> {
  const giveUpAt = Date.now() + 10_000;
  while (!isReady()) {
    assert.ok(Date.now() < giveUpAt, `waited too long for ${what}`);
    await wait(10);
  }
}

export function firstOf<T>(items: T[]): T {
  const [item] = items;
  assert.ok(item !== undefined);
  return item;
}

// --- Pages --------------------------------------------------------------------

/** Keeps its session, sends it on every connect, and deletes it after session_ended. */
function openPage(port: number, savedSession: Session | null = null, cookie = '') {
  let session = savedSession;
  const states: RoomState[] = [];
  const endings: SessionEnded[] = [];
  let failedTries = 0;

  const socket = connectClient(`http://127.0.0.1:${port}`, {
    forceNew: true,
    reconnectionDelay: 50,
    reconnectionDelayMax: 200,
    extraHeaders: cookie ? { cookie } : {},
    auth: (send) => send(session ?? {}),
  });
  socket.on('room_state', (state: RoomState) => void states.push(state));
  socket.on('connect_error', () => void (failedTries += 1));
  socket.on('session_ended', (ending: SessionEnded) => {
    endings.push(ending);
    session = null;
  });
  const ask = (event: string, payload: object = {}) =>
    socket.timeout(5_000).emitWithAck(event, payload) as Promise<Reply>;

  return {
    socket,
    states,
    endings,
    ask,
    failedTries: () => failedTries,
    async enter(event: string, payload: object): Promise<void> {
      const { data, error } = await ask(event, payload);
      assert.ok(data?.session && data.state, `could not enter: ${error?.code}`);
      session = data.session;
      states.push(data.state);
    },
    session(): Session {
      assert.ok(session, 'this page has no session any more');
      return session;
    },
    state(): RoomState {
      const state = states.at(-1);
      assert.ok(state);
      return state;
    },
  };
}

export type Page = ReturnType<typeof openPage>;

/** The active player picks their first free attribute. Returns once everyone has seen it. */
export async function pick(players: Page[]): Promise<void> {
  const { turn } = firstOf(players).state();
  assert.ok(turn);
  const active = players.find((page) => page.session().playerId === turn.playerId);
  assert.ok(active, 'expected the active player to have a page');
  const reply = await active.ask('select_attribute', { turnId: turn.turnId, attributeKey: turn.availableAttributes[0] });
  assert.equal(reply.error, undefined);
  await waitFor('the pick', () => players.every((page) => page.state().turn?.turnId !== turn.turnId));
}

/** Everyone still voting votes for themselves, and the results arrive. */
export async function voteAll(players: Page[]): Promise<void> {
  for (const page of players) {
    if (page.state().status !== 'voting') break; // the last vote has ended it
    const reply = await page.ask('cast_vote', { choiceId: page.session().playerId });
    assert.equal(reply.error, undefined);
  }
  await waitFor('the results', () => players.every((page) => page.state().status === 'finished'));
}

export const everyoneLeft = (players: Page[]) =>
  waitFor('the pages to notice', () => players.every(({ socket }) => !socket.connected));

/** Fails at once if the server ended this page's session. Otherwise returns true. */
export function hasSession(page: Page): boolean {
  assert.deepEqual(page.endings, [], 'the server sent session_ended, so this page deleted its session');
  return true;
}

/** Everyone is connected and the turn is running again. */
export const everyoneReturned = (players: Page[]) =>
  waitFor('everyone to return', () =>
    players.every((page) => hasSession(page) && page.socket.connected && page.state().turn?.paused === false),
  );

// --- Servers ------------------------------------------------------------------

/** Ends the process at once, as a crash or a power cut would. None of its own code runs. */
export async function kill(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}

export async function setUp(t: TestContext) {
  const folder = await mkdtemp(join(tmpdir(), 'anime-draft-'));
  const pages: Page[] = [];
  const children: ChildProcess[] = [];
  t.after(async () => {
    for (const { socket } of pages) socket.disconnect();
    for (const child of children) await kill(child);
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  /** Starts a process and doesn't wait for it. */
  function launch(port = 0, faults: Faults = {}) {
    const child = fork(serverFile, [folder, String(port), JSON.stringify(faults)], { silent: true });
    children.push(child);
    let output = '';
    child.stdout?.on('data', (data: Buffer) => void (output += data.toString()));
    child.stderr?.on('data', (data: Buffer) => void (output += data.toString()));
    const openPort = () => Number(/ready (\d+)/.exec(output)?.[1]);
    const isOpen = () => {
      assert.equal(child.exitCode, null, `the server stopped: ${output}`);
      return output.includes('ready ');
    };
    return { child, output: () => output, openPort, isOpen };
  }

  /** Returns once the process says that its port is open. */
  async function start(port = 0, faults: Faults = {}) {
    const server = launch(port, faults);
    await waitFor('the server to start', server.isOpen);
    return { ...server, port: server.openPort() };
  }

  /**
   * The host's part: one address for the players, whichever server is behind it. Connections
   * that are open stay with their server, as at the host.
   */
  async function openRouter(firstPort: number) {
    let target = firstPort;
    const router = createServer((player) => {
      const server = connect(target, '127.0.0.1');
      player.pipe(server).pipe(player);
      for (const [one, other] of [[player, server], [server, player]] as const) one.on('error', () => {}).on('close', () => other.destroy());
    });
    await new Promise<void>((resolve) => void router.listen(0, '127.0.0.1', resolve));
    t.after(() => router.close());
    return { port: (router.address() as AddressInfo).port, moveTo: (port: number) => void (target = port) };
  }

  function open(port: number, savedSession?: Session, cookie?: string): Page {
    const page = openPage(port, savedSession, cookie);
    pages.push(page);
    return page;
  }

  async function makeMatch(port: number, ...usernames: string[]): Promise<Page[]> {
    return enterMatch(usernames.map((username) => ({ username, page: open(port) })));
  }

  async function enterMatch(entrants: { username: string; page: Page }[]): Promise<Page[]> {
    const players: Page[] = [];
    for (const { username, page } of entrants) {
      const [host] = players;
      if (host) await page.enter('join_room', { roomCode: host.session().roomCode, username });
      else await page.enter('create_room', { username });
      players.push(page);
    }
    assert.ok((await firstOf(players).ask('update_lobby_settings', { turnSeconds: 20 })).ok);
    assert.ok((await firstOf(players).ask('start_game')).ok);
    await waitFor('the match to start', () => players.every((page) => page.state().turn !== null));
    return players;
  }

  /** Waits until the state that players see now is stored. */
  const untilSaved = (players: Page[]) =>
    waitFor('the save', () => readMatches(folder)[0]?.version === firstOf(players).state().version);

  return { folder, launch, start, openRouter, open, makeMatch, enterMatch, untilSaved };
}
