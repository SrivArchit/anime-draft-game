import type { Daily, RoomState, TowerRound } from '@anime-draft/shared';
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useDaily } from '../daily/useDaily.ts';
import { useSecondsFrom, useSecondsLeft } from '../room/useRoom.ts';
import { applySettings, duckMusic, lengthOf, play, setMusicLevel, startLoading } from './soundEngine.ts';
import { eventsIn, leaversSince, matchLevel, musicLevelFor, tickEvent } from './soundEvents.ts';
import type { useTower } from '../tower/useTower.ts';
import { openPlayedList, readSettings, saveSettings, type SoundSettings } from './soundSettings.ts';

// --- The player's choices, shared by the engine and the sound button -----------------

/** Some private windows refuse storage altogether. The game then forgets, but works. */
function storageOf(name: 'localStorage' | 'sessionStorage'): Storage | null {
  try {
    return window[name];
  } catch {
    return null;
  }
}
const noStorage = { getItem: () => null, setItem: () => {} };
const saved = storageOf('localStorage') ?? noStorage;

let settings = readSettings(saved);
const listeners = new Set<() => void>();

export function changeSoundSettings(changes: Partial<SoundSettings>): void {
  settings = { ...settings, ...changes };
  saveSettings(saved, settings);
  applySettings(settings);
  for (const listener of listeners) listener();
}

export function useSoundSettings(): SoundSettings {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => settings,
  );
}

/** The click of a button, so the player hears the Effects volume they chose. */
export const playButtonSound = (): void => play('button');

// --- What the room does ---------------------------------------------------------------

const endings = new Set(['win', 'lose', 'tie']);

/**
 * Plays the sound for everything new in the room, once. Used once, by App. `state` is the
 * room as the page shows it, so the last pick sounds before the results do.
 */
export function useSounds(state: RoomState | null, myId: string | null, isConnected: boolean): void {
  useEffect(() => {
    applySettings(settings);
    startLoading();
  }, []);

  // Every button clicks, except those that make a sound of their own, such as a slot.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const button = event.target instanceof Element ? event.target.closest('button') : null;
      if (button && !button.disabled && !button.closest('[data-own-sound]')) play('button');
    };
    document.addEventListener('click', onClick, { capture: true });
    return () => document.removeEventListener('click', onClick, { capture: true });
  }, []);

  // Only a new status changes the theme's level, not every room_state.
  const status = state?.status ?? null;
  useEffect(() => setMusicLevel(musicLevelFor(state)), [status]);

  const roomCode = state?.roomCode ?? null;
  const played = useMemo(
    () => (roomCode && myId ? openPlayedList(storageOf('sessionStorage') ?? noStorage, roomCode, myId) : null),
    [roomCode, myId],
  );

  const previous = useRef<RoomState | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!state || !myId || !played) return;
    for (const { sound } of played.takeNew([...leaversSince(before, state, myId), ...eventsIn(state, myId)])) {
      play(sound);
      if (endings.has(sound)) duckMusic(lengthOf(sound) + 0.3);
    }
  }, [state, myId, played]);

  // A tick is due when the shown second changes, not when anything else does.
  const turn = state?.turn ?? state?.round;
  const seconds = useSecondsLeft(turn?.remainingMs ?? 0, Boolean(turn && !turn.paused));
  useEffect(() => {
    const tick = myId ? tickEvent(state, myId, seconds, isConnected) : null;
    if (tick && played) for (const { sound } of played.takeNew([tick])) play(sound);
  }, [seconds]);
}

/** The daily questions: the last 5 seconds tick, and an answer sounds as a point does in a Clash. Nothing sounds for what was there before. */
export function useDailySounds({ open, closed }: Daily): void {
  const { receivedAt } = useDaily();
  const seconds = useSecondsFrom(open?.remainingMs ?? 0, receivedAt, open !== null);
  useEffect(() => void (open && seconds > 0 && seconds <= 5 && play('timer-tick')), [seconds]);

  const heard = useRef(closed.length);
  const newest = closed.at(-1);
  useEffect(() => {
    if (newest && closed.length > heard.current) play(newest.isRight ? 'pick' : newest.chosenId === null ? 'time-up' : 'friend-pick');
    heard.current = closed.length;
  }, [closed.length]);
}

/**
 * The Tower sounds like a match. A climb starts, a card arrives and is placed, and each floor's
 * opponents appear. Nothing sounds for what was there before, such as after a reload. The
 * rounds of a fight have useFightSounds.
 */
export function useTowerSounds({ tower, isFighting, hasMovedOn }: ReturnType<typeof useTower>): void {
  const run = tower?.run ?? null;
  const isClimbing = run !== null && (run.phase !== 'over' || isFighting);
  useEffect(() => {
    if (!isClimbing) return;
    setMusicLevel(matchLevel);
    return () => setMusicLevel(musicLevelFor(null));
  }, [isClimbing]);

  const before = useRef({ tower, isFighting, hasMovedOn });
  useEffect(() => {
    const last = before.current;
    before.current = { tower, isFighting, hasMovedOn };
    if (!run || !last.tower) return; // the page has just opened
    const isSame = last.tower.run?.runId === run.runId;
    if (!isSame && run.step === 0) play('match-start');
    if (isSame && run.build.length > last.tower.run!.build.length) play('pick');
    const hasNewCard = run.card !== null && run.card.characterId !== last.tower.run?.card?.characterId;
    const hasOpponents = run.phase === 'choose' && hasMovedOn && !isFighting;
    const hadOpponents = last.tower.run?.phase === 'choose' && last.hasMovedOn && !last.isFighting;
    if (hasNewCard || (hasOpponents && !hadOpponents)) play('card-reveal');
    // A fight is over, after its last round or a Skip.
    if (!last.isFighting || isFighting) return;
    if (run.phase !== 'over') return play(run.lastFight?.prize === 'taken' ? 'pick' : 'your-turn');
    const ending = run.end === 'beaten' ? 'win' : 'lose';
    play(ending);
    duckMusic(lengthOf(ending) + 0.3);
  }, [run, isFighting, hasMovedOn]);
}

/** Each round sounds as in a match's Clash: the cards, then the point, and a Neg diff on top. */
export function useFightSounds(round: TowerRound, isLook: boolean): void {
  useEffect(() => {
    if (isLook) return play('card-reveal');
    if (round.wonBy !== null) play(round.wonBy === 'you' ? 'pick' : 'friend-pick');
    if (round.label === 'neg') play('time-up');
  }, [round, isLook]);
}
