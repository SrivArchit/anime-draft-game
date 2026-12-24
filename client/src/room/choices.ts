import type { FlagDirection } from '@anime-draft/shared';

// What this tab chose about the match on screen: its flags on the results page, and its
// vote. room_state goes to everyone, so it never says what one player chose. The tab
// remembers it in sessionStorage, so a refresh shows it again.

export type Choices = {
  roomCode: string;
  matchNumber: number;
  /** The direction of each flagged pick, by its turn. */
  flags: Record<number, FlagDirection>;
  /** The player this one voted for. Null before they vote. */
  vote: string | null;
};

const key = 'anime-draft-choices';

export const noChoices = (roomCode: string, matchNumber: number): Choices => ({ roomCode, matchNumber, flags: {}, vote: null });

/** This match's choices, or none if the tab saved another match's. */
export function loadChoices(storage: Storage, roomCode: string, matchNumber: number): Choices {
  try {
    const saved = JSON.parse(storage.getItem(key) ?? 'null') as Partial<Choices> | null;
    if (saved?.roomCode !== roomCode || saved.matchNumber !== matchNumber) return noChoices(roomCode, matchNumber);
    const flags = Object.entries(saved.flags ?? {}).filter(([, direction]) => direction === 'better' || direction === 'worse');
    return { roomCode, matchNumber, flags: Object.fromEntries(flags), vote: typeof saved.vote === 'string' ? saved.vote : null };
  } catch {
    return noChoices(roomCode, matchNumber); // something that isn't choices
  }
}

export const saveChoices = (storage: Storage, choices: Choices): void => storage.setItem(key, JSON.stringify(choices));

export const deleteChoices = (storage: Storage): void => storage.removeItem(key);
