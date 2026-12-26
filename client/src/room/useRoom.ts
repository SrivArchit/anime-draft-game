// The only file in this folder that the pages use. Phase 5b can change every page
// without touching anything in here.

import { publicConfigSchema, showcasePath, showcaseSchema, type PublicConfig, type ShowcaseCharacter } from '@anime-draft/shared';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { io } from 'socket.io-client';
import { isOnlyThisComputer, pathTo, readInviteCode } from './address.ts';
import { createConnectionCheck } from './connectionCheck.ts';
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
// Before connecting, so that it times the first connection too.
const connection = createConnectionCheck({ socket, now: () => performance.now() });
socket.connect();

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
