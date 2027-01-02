// The words about XP, ranks and titles. The server sends only keys and numbers. What a rank or
// a title is called comes from /api/config. Only the title `secret` isn't there: its name comes
// with whoever has it.

import type { NoXpReason, PublicConfig, RankKey, RoomState, TitleKey, XpUpdate } from '@anime-draft/shared';

type Badge = Pick<RoomState['players'][number], 'rank' | 'title' | 'secretTitle'>;

/** Empty until /api/config has arrived. */
export const rankName = (config: PublicConfig | null, key: RankKey): string => config?.accounts?.ranks.find((rank) => rank.key === key)?.name ?? '';
export const titleName = (config: PublicConfig | null, key: TitleKey, secretTitle = ''): string =>
  key === 'secret' ? secretTitle : (config?.accounts?.titles.find((title) => title.key === key)?.name ?? '');

/** Somebody in this room is signed in, so ranks show by the names. Never with accounts off. */
export const hasBadges = ({ players }: RoomState): boolean => players.some(({ rank }) => rank);

/** "Challenger, By a Hair", or only the rank. Empty for a guest. */
export const describeBadge = (config: PublicConfig | null, { rank, title, secretTitle }: Badge): string =>
  [rank && rankName(config, rank), title && titleName(config, title, secretTitle)].filter(Boolean).join(', ');

const noXp: Record<NoXpReason, string> = {
  'no-opponent': 'No XP: it needs a signed-in opponent.',
  'too-short': 'No XP: the match ended too early.',
  idle: 'No XP: the server placed most of your cards.',
  'too-many': 'No more XP today against the same players.',
};

/** What a match gave, in a few words: "+50 XP", or why there is none (yet). Null means that the server hasn't said. */
export function describeXp(update: XpUpdate | null): string {
  if (!update) return 'Adding your XP…';
  if (update.reason) return noXp[update.reason];
  return update.status === 'later' ? 'Your XP can’t be saved yet. It comes later.' : `+${update.gained} XP`;
}

/** The match brought the player to a new level. */
export const isLevelUp = ({ gained, level }: XpUpdate): boolean => level !== null && gained > 0 && level.xp - gained < level.from;

/** "New title: By a Hair. Choose it on your profile." Empty without one. */
export const describeNewTitles = (config: PublicConfig | null, { newTitles }: XpUpdate): string => titleNews(config, newTitles);

export function titleNews(config: PublicConfig | null, newTitles: TitleKey[], secretTitle?: string): string {
  const names = newTitles.map((key) => titleName(config, key, secretTitle)).filter(Boolean);
  if (names.length === 0) return '';
  if (names.length === 1) return `New title: ${names[0]}. Choose it on your profile.`;
  return `New titles: ${names.slice(0, -1).join(', ')} and ${names.at(-1)}. Choose one on your profile.`;
}
