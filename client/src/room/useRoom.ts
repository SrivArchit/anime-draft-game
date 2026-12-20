// The only file in this folder that the pages use. Phase 5b can change every page
// without touching anything in here.

import { publicConfigSchema, showcaseSchema, type PublicConfig, type ShowcaseCharacter } from '@anime-draft/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { isOnlyThisComputer, pathTo, readInviteCode } from './address.ts';
import { secondsLeft } from './countdown.ts';
import { createRoomStore, type RoomStoreOptions } from './roomStore.ts';

export { checkCreate, checkJoin, noProblems } from './checkEntry.ts';
export { copyText } from './copyText.ts';
export type { ActionResult, Notice } from './roomStore.ts';

async function loadConfig(): Promise<PublicConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) throw new Error(`The server replied with status ${response.status}.`);
  return publicConfigSchema.parse(await response.json());
}

async function loadShowcase(): Promise<ShowcaseCharacter[]> {
  const response = await fetch('/api/showcase');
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

// One connection and one store for the whole page.
const store = createRoomStore({
  socket,
  storage: sessionStorage,
  inviteCode: readInviteCode(location.pathname),
  loadConfig,
  showPath,
  now: () => performance.now(),
});
// A tab that is already in a room stays there. If another room's link was opened
// in it, OtherRoom.tsx asks what to do.
const savedSession = store.read().session;
if (savedSession) showPath(pathTo(savedSession.roomCode));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') store.wakeUp();
});
socket.connect();

/** Everything a page can show and do. The component draws again after every change. */
export function useRoom() {
  const view = useSyncExternalStore(store.subscribe, store.read);
  return { ...view, ...store.actions };
}

/** Random characters for the landing page. Null until the server has answered, and empty if that failed. */
export function useShowcase(): ShowcaseCharacter[] | null {
  const { isConnected } = useRoom();
  const [characters, setCharacters] = useState<ShowcaseCharacter[] | null>(null);
  const isMissing = !characters?.length;
  useEffect(() => {
    if (!isConnected || !isMissing) return;
    let isOpen = true;
    const keep = (found: ShowcaseCharacter[]) => void (isOpen && setCharacters(found));
    loadShowcase().then(keep, () => keep([]));
    return () => void (isOpen = false);
  }, [isConnected, isMissing]);
  return characters;
}

/** Counts down from a time in the newest room_state. Only for showing: nothing happens at 0. */
export function useSecondsLeft(remainingMs: number, isRunning = true): number {
  const { stateAt } = useSyncExternalStore(store.subscribe, store.read);
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => redraw((count) => count + 1), 200);
    return () => clearInterval(timer);
  }, [isRunning]);
  return secondsLeft(remainingMs, stateAt, isRunning ? performance.now() : stateAt);
}

export const inviteLink = (roomCode: string): string => location.origin + pathTo(roomCode);

/** True when nobody else can open this page's address. */
export const isLinkOnlyForThisComputer = isOnlyThisComputer(location.hostname);
