// Gives the players of finished matches their XP, one match at a time.
//
// A match waits here until every account in it has its XP. Its saved copy says so too
// (xpDue), so a restart can't lose it. When the database can't be reached, the match is tried
// again later, also after its room has closed. The rules are in awards.ts.
//
// Account IDs are PRIVATE, and nothing here may reach a player but the news and the badge.

import { saving, xpSettings } from '../config/game.ts';
import { buildSavedMatch, describeError, type SavedMatch } from '../persistence/savedMatch.ts';
import type { XpStore } from '../persistence/xpStore.ts';
import type { Badge, Room } from '../rooms/room.ts';
import type { Schedule } from '../rooms/roomService.ts';
import { withTimeLimit } from '../timeLimit.ts';
import { addAward, eventIdOf, findAwards, type Award } from './awards.ts';
import { badgeOf, newsOf, type XpNews } from './news.ts';

type XpServiceOptions = {
  store: XpStore;
  isDatabaseConnected: () => boolean;
  /** Its ID must not be saved again, not even with the XP of an opponent. */
  isDeleted: (accountId: string) => boolean;
  now: () => number;
  schedule: Schedule;
  /** The room may have closed, or play a rematch by now. Then these change nothing in it. */
  rooms: {
    tellXp: (gameId: string, playerId: string, news: XpNews) => void;
    updateBadge: (accountId: string, badge: Badge) => void;
    settleXp: (gameId: string) => void;
  };
};

/** One match, and what its accounts still wait for. */
type Job = { gameId: string; awards: Award[]; failures: number };

export type XpService = ReturnType<typeof createXpService>;

export function createXpService({ store, isDatabaseConnected, isDeleted, now, schedule, rooms }: XpServiceOptions) {
  /** Next in line first. Two matches at once could both be a player's tenth of the day. */
  const line: Job[] = [];
  /** Waiting for their next try. The value cancels it. */
  const resting = new Map<Job, () => void>();
  /** Matches whose "Luck or skill?" is still being worked out. */
  const waitingForLuck = new Set<() => void>();
  let running: Promise<void> | null = null;
  let isStopped = false;

  /**
   * Call this when the results of a match are shown. A mistake in here may cost its players
   * the XP, but never the results, so it throws nothing.
   */
  function add(room: Room): void {
    try {
      const record = buildSavedMatch(room, now());
      const results = room.match?.results;
      if (record.endReason !== 'completed' || record.luckOrSkill !== null) return start(record);
      // Two titles need it. It is late only when a match ends very soon after the server starts.
      const cancel = schedule(() => {
        waitingForLuck.delete(cancel);
        start({ ...record, luckOrSkill: results?.luckOrSkill ?? null });
      }, xpSettings.luckWaitMs);
      waitingForLuck.add(cancel);
    } catch (error) {
      console.error(`Room ${room.roomCode} could not give XP: ${describeError(error)}`);
    }
  }

  /** Also for matches that a server before this one didn't get to. */
  function start(match: SavedMatch): void {
    line.push({ gameId: match._id, awards: findAwards(match), failures: 0 });
    runNext();
  }

  function runNext(): void {
    if (running || isStopped) return;
    const job = line.shift();
    if (!job) return;
    running = giveAll(job).then(() => {
      running = null;
      runNext();
    });
  }

  /** Never throws. */
  async function giveAll(job: Job): Promise<void> {
    const { gameId } = job;
    try {
      for (const award of [...job.awards]) {
        await give(gameId, award);
        if (isStopped) return; // the next server goes on
        job.awards = job.awards.filter((other) => other !== award);
      }
      rooms.settleXp(gameId);
      await withTimeLimit(store.settle(gameId), saving.timeLimitMs, schedule);
    } catch (error) {
      tryLater(job, error);
    }
  }

  async function give(gameId: string, award: Award): Promise<void> {
    const { accountId, playerId, day } = award;
    if (!isDatabaseConnected()) throw new Error('The database is not connected.');
    const eventId = eventIdOf(gameId, accountId);
    const given = await withTimeLimit(
      store.give({ eventId, accountId, day }, (saved, today) => {
        const { progress, xp, reason, newTitles } = addAward(saved, award, today);
        const opponentIds = award.opponentIds.filter((id) => !isDeleted(id));
        const expiresAt = new Date(now() + xpSettings.keepMs);
        return { progress, event: { _id: eventId, accountId, day, opponentIds, xp, reason, newTitles, expiresAt } };
      }),
      saving.timeLimitMs,
      schedule,
    );
    // Null means that the account was deleted. A server that stops leaves its rooms as they are.
    if (!given || isStopped) return;
    rooms.updateBadge(accountId, badgeOf(given.account));
    const news = newsOf(given.event, given.account);
    if (news) rooms.tellXp(gameId, playerId, news);
  }

  function tryLater(job: Job, error: unknown): void {
    if (isStopped) return;
    job.failures += 1;
    // Only the first time, or a database that is away for an hour would fill the log.
    if (job.failures === 1) {
      console.error(`The XP of match ${job.gameId} could not be saved yet: ${describeError(error)}`);
      for (const { playerId, reason } of job.awards) rooms.tellXp(job.gameId, playerId, { status: 'later', gained: 0, reason, level: null, newTitles: [] });
    }
    const delayMs = Math.min(saving.firstRetryMs * 2 ** (job.failures - 1), saving.longestRetryMs);
    const cancel = schedule(() => {
      resting.delete(job);
      line.push(job);
      runNext();
    }, delayMs);
    resting.set(job, cancel);
  }

  /** For a server that is shutting down. What isn't done stays due, and the next server does it. */
  async function stop(): Promise<void> {
    isStopped = true;
    for (const cancel of [...waitingForLuck, ...resting.values()]) cancel();
    waitingForLuck.clear();
    resting.clear();
    line.length = 0;
    await running;
  }

  return { add, start, stop, countWaiting: () => line.length + resting.size + waitingForLuck.size + (running ? 1 : 0) };
}
