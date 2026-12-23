// What the player chose with the sound button, kept between visits, and which sounds
// this tab has already played, so that a reload or a reconnect never plays them again.

import type { SoundEvent } from './soundEvents.ts';

/** Both volumes go from 0 to 100. */
export type SoundSettings = { music: number; effects: number; muted: boolean };

export const defaultSettings: SoundSettings = { music: 100, effects: 100, muted: false };
const settingsKey = 'anime-draft-sound';

const volume = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : fallback;

/** A broken or missing entry gives the defaults. Storage that can't be read too, as in some private windows. */
export function readSettings(storage: Pick<Storage, 'getItem'>): SoundSettings {
  try {
    const saved: unknown = JSON.parse(storage.getItem(settingsKey) ?? 'null');
    if (typeof saved !== 'object' || saved === null) return defaultSettings;
    const { music, effects, muted } = saved as Partial<Record<keyof SoundSettings, unknown>>;
    return {
      music: volume(music, defaultSettings.music),
      effects: volume(effects, defaultSettings.effects),
      muted: typeof muted === 'boolean' ? muted : defaultSettings.muted,
    };
  } catch {
    return defaultSettings;
  }
}

export function saveSettings(storage: Pick<Storage, 'setItem'>, settings: SoundSettings): void {
  try {
    storage.setItem(settingsKey, JSON.stringify(settings));
  } catch {
    // Full or blocked storage. The choice still holds until the page closes.
  }
}

/** The most keys kept for one room. A 4-player match with 10 attributes has about 150. */
const mostKeys = 600;

/**
 * The sounds that this tab has played in one room. The first time the tab sees the room,
 * nothing plays: what is already there happened before the player arrived.
 */
export function openPlayedList(storage: Pick<Storage, 'getItem' | 'setItem'>, roomCode: string, playerId: string) {
  const key = `anime-draft-played:${roomCode}:${playerId}`;
  let saved: string[] | null = null;
  try {
    const found: unknown = JSON.parse(storage.getItem(key) ?? 'null');
    if (Array.isArray(found)) saved = found.filter((item): item is string => typeof item === 'string');
  } catch {
    saved = null;
  }
  const played = new Set(saved ?? []);
  let isFirstLook = saved === null;

  /** Of these events, the ones to play now. All of them count as played from here on. */
  function takeNew(events: SoundEvent[]): SoundEvent[] {
    const fresh = events.filter(({ key: eventKey }) => !played.has(eventKey));
    const wasFirstLook = isFirstLook;
    isFirstLook = false;
    if (fresh.length === 0 && !wasFirstLook) return [];
    for (const { key: eventKey } of fresh) played.add(eventKey);
    try {
      storage.setItem(key, JSON.stringify([...played].slice(-mostKeys)));
    } catch {
      // Without storage, a reload may play a sound again. The game still works.
    }
    return wasFirstLook ? [] : fresh;
  }
  return { takeNew };
}
