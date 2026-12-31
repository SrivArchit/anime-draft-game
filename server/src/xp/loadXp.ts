// What a server that starts has to know about XP. It waits for the database like everything
// else that is loaded then, so an error here means that it tries again.

import { describeError, type SavedMatch } from '../persistence/savedMatch.ts';
import type { XpStore } from '../persistence/xpStore.ts';
import { readRecord } from '../rooms/loadRooms.ts';
import type { Room } from '../rooms/room.ts';
import { eventIdOf } from './awards.ts';
import { badgeOf, newsOf } from './news.ts';

/** Matches that still owe someone XP. One that can't be read is left alone. */
export async function loadDueMatches(store: XpStore): Promise<SavedMatch[]> {
  return (await store.findDue()).flatMap((document) => {
    try {
      return [readRecord(document)];
    } catch (error) {
      console.warn(`The XP of match ${document._id} can't be worked out: ${describeError(error)}`);
      return [];
    }
  });
}

/** The ranks and titles of everyone in these rooms, and what their finished matches gave them. */
export async function addBadges(store: XpStore, rooms: Room[]): Promise<void> {
  const seats = rooms.flatMap((room) => room.players.flatMap((player) => (player.accountId === null ? [] : [{ room, player, accountId: player.accountId }])));
  if (seats.length === 0) return;
  const accounts = await store.findAccounts([...new Set(seats.map(({ accountId }) => accountId))]);
  // Not while a vote or a Clash is open, because the XP would say who won.
  const shown = seats.flatMap(({ room, accountId }) => (room.rematch && room.gameId !== null ? [eventIdOf(room.gameId, accountId)] : []));
  const events = await store.findEvents(shown);
  for (const { room, player, accountId } of seats) {
    const account = accounts.find(({ _id }) => _id === accountId);
    if (!account) continue;
    player.badge = badgeOf(account);
    const event = events.find(({ _id }) => _id === eventIdOf(room.gameId ?? '', accountId));
    const news = event && newsOf(event, account);
    if (news) room.xpNews.set(player.playerId, news);
  }
}
