// The only file in this folder that the pages use. Phase 5b can change every page
// without touching anything in here.

import { publicConfigSchema, showcasePath, showcaseSchema, type PublicConfig, type ShowcaseCharacter } from '@anime-draft/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { createAccountStore } from '../account/accountStore.ts';
import { isOnlyThisComputer, pathTo, readInviteCode } from './address.ts';
import { createConnectionCheck } from './connectionCheck.ts';
import { secondsLeft } from './countdown.ts';
import { createRest } from './rest.ts';
import { createRoomStore, replyLimitMs, type RoomStoreOptions } from './roomStore.ts';

export { checkCreate, checkJoin, noProblems } from './checkEntry.ts';
export { copyText } from './copyText.ts';
export type { ActionResult, Notice } from './roomStore.ts';

async function loadConfig(): Promise<PublicConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error(`The server replied with status ${response.status}.`);
  const config = publicConfigSchema.parse(await response.json());
  accounts.learn(config.accounts);
  return config;
}

async function loadShowcase(path: string): Promise<ShowcaseCharacter[]> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`The server replied with status ${response.status}.`);
  return showcaseSchema.parse(await response.json()).characters;
}

const showPath = (path: string): void => history.replaceState(null, '', path);

const socket: RoomStoreOptions['socket'] = io({
  autoConnect: false,
  // The default waits up to 5 seconds between tries, which is half of the 10
  // seconds a player has to return to a match.
  reconnectionDelayMax: 2_000,
  // A function, so that every reconnect sends the newest session.
  auth: (send) => send(store.read().session ?? {}),
});

/** The server read the cookie when this page connected. In a room that can wait: the seat has its own secret. */
let hasOldCookie = false;

function connectWithNewCookie(): void {
  hasOldCookie = store.read().session !== null;
  if (!hasOldCookie) socket.disconnect().connect();
}

async function renewSignIn(): Promise<boolean> {
  await accounts.load();
  if (!accounts.read().account) return false;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), replyLimitMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(true);
    });
    connectWithNewCookie();
  });
}

/** Who is signed in. Pages and components read it through account/useAccount.ts. */
export const accounts = createAccountStore({
  // Asked for each time, because a browser that blocks storage throws already here.
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
  },
  fetch: (...request) => fetch(...request),
  onNewCookie: () => connectWithNewCookie(),
  isResting: () => resting.isResting(),
});

// One connection and one store for the whole page.
const store = createRoomStore({
  socket,
  storage: sessionStorage,
  inviteCode: readInviteCode(location.pathname),
  loadConfig,
  showPath,
  now: () => performance.now(),
  isGuest: accounts.isGuest,
  renewSignIn,
});
// So that the profile and what this browser remembers have the new XP too.
socket.on('xp_update', ({ status }) => void (status === 'added' && accounts.load()));
// After leaving a room, the start page needs a connection that knows who is signed in.
store.subscribe(() => void (hasOldCookie && !store.read().session && connectWithNewCookie()));
/** Outside a room, a page that nobody uses closes its connection. */
export const resting = createRest({
  now: () => performance.now(),
  isInRoom: () => store.read().session !== null,
  rest: store.rest,
  wake: store.wake,
});
store.subscribe(resting.checkRoom);
for (const event of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) {
  window.addEventListener(event, resting.touch, { capture: true, passive: true });
}
resting.setHidden(document.visibilityState !== 'visible');
// A tab that is already in a room stays there. If another room's link was opened
// in it, OtherRoom.tsx asks what to do.
const savedSession = store.read().session;
if (savedSession) showPath(pathTo(savedSession.roomCode));
document.addEventListener('visibilitychange', () => {
  resting.setHidden(document.visibilityState !== 'visible');
  if (document.visibilityState !== 'visible') return;
  store.wakeUp();
  void accounts.load(); // the player may have signed in or out in another tab
});
// Before connecting, so that it times the first connection too.
const connection = createConnectionCheck({ socket, now: () => performance.now() });
store.start();

/** Runs this each time the page has connected. */
export const onConnect = (run: () => void): void => void socket.on('connect', run);

/** Everything a page can show and do. The component draws again after every change. */
export function useRoom() {
  const view = useSyncExternalStore(store.subscribe, store.read);
  return { ...view, ...store.actions };
}

/** True while the server takes a second or more to answer this page. It says nothing about the other players. */
export function useIsSlowConnection(): boolean {
  return useSyncExternalStore(connection.subscribe, connection.isSlow);
}

/**
 * Random characters for the landing page, or only from these anime for the lobby. Null
 * until the server has answered, and empty if that failed. They come from /api/showcase,
 * never from the room, so room messages never name a character before it is dealt.
 */
export function useShowcase(categories?: readonly string[]): ShowcaseCharacter[] | null {
  const { isConnected } = useRoom();
  const path = showcasePath(categories);
  const [found, setFound] = useState<{ path: string; characters: ShowcaseCharacter[] } | null>(null);
  // Characters for other anime are never shown, not even while the new ones load.
  const characters = found?.path === path ? found.characters : null;
  const isMissing = !characters?.length;
  useEffect(() => {
    if (!isConnected || !isMissing) return;
    let isOpen = true;
    const keep = (list: ShowcaseCharacter[]) => void (isOpen && setFound({ path, characters: list }));
    // A host often ticks several anime in a row. Only the last list is asked for.
    const timer = setTimeout(() => loadShowcase(path).then(keep, () => keep([])), path === showcasePath() ? 0 : 300);
    return () => {
      isOpen = false;
      clearTimeout(timer);
    };
  }, [isConnected, isMissing, path]);
  return characters;
}

/** Counts down from a time in the newest room_state. Only for showing: nothing happens at 0. */
export function useSecondsLeft(remainingMs: number, isRunning = true): number {
  const { stateAt } = useSyncExternalStore(store.subscribe, store.read);
  return useSecondsFrom(remainingMs, stateAt, isRunning);
}

/** The same for a time that came at another moment, such as a daily question's. */
export function useSecondsFrom(remainingMs: number, receivedAt: number, isRunning = true): number {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => redraw((count) => count + 1), 200);
    return () => clearInterval(timer);
  }, [isRunning]);
  return secondsLeft(remainingMs, receivedAt, isRunning ? performance.now() : receivedAt);
}

export const inviteLink = (roomCode: string): string => location.origin + pathTo(roomCode);

/** True when nobody else can open this page's address. */
export const isLinkOnlyForThisComputer = isOnlyThisComputer(location.hostname);

/** An address like http://192.168.1.5:5173. Everything on it crosses the network unencrypted. */
export const isPlainHttp = location.protocol === 'http:' && !isLinkOnlyForThisComputer;
