// What a finished match gives each account that played in it: XP, matches and wins, and steps
// towards titles. Plain functions that read a saved match, so a match that ended a moment ago
// and one that the server finds after a restart follow the same rules.

import type { ModeKey, NoXpReason, TitleKey } from '@anime-draft/shared';
import { titles, xpSettings } from '../config/game.ts';
import type { SavedMatch } from '../persistence/savedMatch.ts';
import { dayOf } from './levels.ts';
import { findFeats } from './titles.ts';

/** One account's part of one match. PRIVATE: it has account IDs. */
export type Award = {
  accountId: string;
  playerId: string;
  mode: ModeKey;
  isWin: boolean;
  /** The day the match ended. The daily limit counts for it, also when the XP comes later. */
  day: string;
  /** Signed-in opponents. Empty when there was none. */
  opponentIds: string[];
  /** Before the daily limit. */
  xp: number;
  /** Why it is 0. Null when it isn't, and for someone who left the match and hears nothing of it. */
  reason: NoXpReason | null;
  /** The titles this match counts for. */
  feats: TitleKey[];
};

/** What an account has from all its matches. */
export type Progress = {
  xp: number;
  /** For each mode the player has played. It counts every finished match, also against guests. */
  record: Partial<Record<ModeKey, { matches: number; wins: number }>>;
  /** Those earned, the first one first. */
  titles: TitleKey[];
  /** PRIVATE. How often the player did what each title asks for. */
  titleCounts: Partial<Record<TitleKey, number>>;
};

/** Reads an account's own. One that hasn't finished a match since there is XP has none of it. */
export const progressOf = ({ xp = 0, record = {}, titles = [], titleCounts = {} }: Partial<Progress>): Progress => ({ xp, record, titles, titleCounts });

/** What one match gave one account. PRIVATE. The database keeps it, so that no match counts twice. */
export type XpEvent = {
  _id: string;
  accountId: string;
  day: string;
  opponentIds: string[];
  xp: number;
  reason: NoXpReason | null;
  newTitles: TitleKey[];
  /** MongoDB deletes it at this time. */
  expiresAt: Date;
};

/** One match can give one account only one event. */
export const eventIdOf = (gameId: string, accountId: string): string => `${gameId}:${accountId}`;

/** Nothing when everyone left, because such a match was never finished. */
export function findAwards(match: SavedMatch): Award[] {
  const { status, players, winnerIds, settings, completedAt } = match;
  if (status !== 'finished' || completedAt === null) return [];

  return players.flatMap(({ playerId, accountId, team, status: playerStatus }): Award[] => {
    if (accountId === null) return [];
    // Also those who left: they were there, signed in.
    const isOpponent = (other: SavedMatch['players'][number]) => other.playerId !== playerId && (team === null || other.team !== team);
    const opponentIds = players.filter(isOpponent).flatMap((other) => (other.accountId === null || other.accountId === accountId ? [] : [other.accountId]));
    const hasLeft = playerStatus === 'forfeited';
    const isWin = !hasLeft && winnerIds.includes(playerId);
    const reason = hasLeft ? null : findReason(match, playerId, opponentIds);
    const counts = !hasLeft && reason === null;
    return [
      {
        ...{ accountId, playerId, mode: settings.mode, isWin, day: dayOf(completedAt), opponentIds, reason },
        xp: counts ? xpSettings.finished + (isWin ? xpSettings.won : 0) : 0,
        feats: counts ? findFeats(match, playerId) : [],
      },
    ];
  });
}

/** Why someone who played to the end gets no XP and no titles, or null when they do. */
function findReason({ players, selections, attributes }: SavedMatch, playerId: string, opponentIds: string[]): NoXpReason | null {
  if (opponentIds.length === 0) return 'no-opponent';
  const team = players.find((player) => player.playerId === playerId)?.team ?? null;
  const builders = players.filter((player) => player.playerId === playerId || (team !== null && player.team === team)).map((player) => player.playerId);
  const filled = selections.filter((pick) => builders.includes(pick.playerId)).length;
  if (filled * 2 < attributes.length) return 'too-short';
  const own = selections.filter((pick) => pick.playerId === playerId);
  const placedByServer = own.filter(({ source }) => source === 'auto').length;
  return placedByServer * 2 > own.length ? 'idle' : null;
}

/** One more time for each of these feats, and the titles that it brings. */
export function countFeats(progress: Progress, feats: TitleKey[]): Pick<Progress, 'titleCounts'> & { newTitles: TitleKey[] } {
  const titleCounts = { ...progress.titleCounts };
  for (const title of feats) titleCounts[title] = (titleCounts[title] ?? 0) + 1;
  const isNew = ({ key, times }: (typeof titles)[number]) => feats.includes(key) && !progress.titles.includes(key) && (titleCounts[key] ?? 0) >= times;
  return { titleCounts, newTitles: titles.filter(isNew).map(({ key }) => key) };
}

/**
 * Adds an award to an account. `today` is what the account already has from that day.
 * After 10 matches against the same account it gives no more XP, but titles and the record
 * still count. With several opponents, one who is under 10 is enough.
 */
export function addAward(progress: Progress, award: Award, today: XpEvent[]): { progress: Progress; xp: number; reason: NoXpReason | null; newTitles: TitleKey[] } {
  const { mode, isWin, opponentIds, feats } = award;
  // Only matches that gave XP use up the 10.
  const matchesAgainst = (id: string) => today.filter((event) => event.xp > 0 && event.opponentIds.includes(id)).length;
  const isLimited = award.xp > 0 && opponentIds.length > 0 && opponentIds.every((id) => matchesAgainst(id) >= xpSettings.matchesPerOpponent);
  const xp = isLimited ? 0 : award.xp;

  const { titleCounts, newTitles } = countFeats(progress, feats);
  const { matches, wins } = progress.record[mode] ?? { matches: 0, wins: 0 };
  return {
    progress: {
      xp: progress.xp + xp,
      record: { ...progress.record, [mode]: { matches: matches + 1, wins: wins + (isWin ? 1 : 0) } },
      titles: [...progress.titles, ...newTitles],
      titleCounts,
    },
    xp,
    reason: isLimited ? 'too-many' : award.reason,
    newTitles,
  };
}
