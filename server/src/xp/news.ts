// What players see of XP: the badge by a name, and the news about a match.

import type { TitleKey, XpUpdate } from '@anime-draft/shared';
import { titles } from '../config/game.ts';
import type { SavedAccount } from '../persistence/accountStore.ts';
import type { Badge } from '../rooms/room.ts';
import type { XpEvent } from './awards.ts';
import { describeLevel, rankOf } from './levels.ts';

/** An xp_update without the room, which adds its own code and match number. */
export type XpNews = Omit<XpUpdate, 'roomCode' | 'matchNumber'>;

/** A newer version of the game may have saved a title that this one doesn't know. Such a one isn't shown. */
export const isKnownTitle = (title: TitleKey): boolean => titles.some(({ key }) => key === title);

export const badgeOf = ({ xp = 0, title = null }: Pick<SavedAccount, 'xp' | 'title'>): Badge => ({
  rank: rankOf(xp),
  title: title !== null && isKnownTitle(title) ? title : null,
});

/** Null for someone who left the match, because they are gone from its room. */
export function newsOf({ xp: gained, reason, newTitles }: XpEvent, account: Pick<SavedAccount, 'xp'>): XpNews | null {
  if (gained === 0 && reason === null) return null;
  return { status: 'added', gained, reason, level: describeLevel(account.xp ?? 0), newTitles: newTitles.filter(isKnownTitle) };
}
