// The daily questions of signed-in players. It knows nothing about HTTP or cookies:
// http/daily.ts does that. The rules are in daily.ts.
//
// Never log or send a right answer. The player gets only what describeDaily copies.

import type { Daily, DailyErrorCode } from '@anime-draft/shared';
import { randomInt as cryptoRandomInt } from 'node:crypto';
import type { AccountService } from '../accounts/accountService.ts';
import { accountSettings, attributes } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import { errorText } from '../errorText.ts';
import type { SavedAccount } from '../persistence/accountStore.ts';
import type { CharacterCatalogue } from '../persistence/characterCatalogue.ts';
import type { ChangeDaily, DailyStore } from '../persistence/dailyStore.ts';
import type { Badge } from '../rooms/room.ts';
import type { Schedule } from '../rooms/roomService.ts';
import { withTimeLimit } from '../timeLimit.ts';
import { dayOf } from '../xp/levels.ts';
import { badgeOf } from '../xp/news.ts';
import { answerQuestion, closeLate, dailyIdOf, describeDaily, flagQuestion, makeDaily, openQuestion, type SavedDaily } from './daily.ts';
import { drawQuestions } from './questions.ts';
import { countAnswer, countFlag, type StatChange } from './stats.ts';

export type DailyServiceOptions = {
  store: DailyStore;
  accounts: Pick<AccountService, 'allowRequest' | 'findSignedIn' | 'isDeleted'>;
  catalogue: CharacterCatalogue;
  isDatabaseConnected: () => boolean;
  /** The player may sit in a room, in another tab. Its rank can change with the XP. */
  updateBadge: (accountId: string, badge: Badge) => void;
  schedule: Schedule;
  now?: () => number;
  /** Only tests pass this. */
  randomInt?: RandomInt;
};

export type DailyResult = { ok: true; daily: Daily } | { ok: false; code: DailyErrorCode };
type QuestionKey = { date: string; number: number };

export type DailyService = ReturnType<typeof createDailyService>;

class Refusal extends Error {
  code: DailyErrorCode;
  constructor(code: DailyErrorCode) {
    super(code);
    this.code = code;
  }
}

export function createDailyService(options: DailyServiceOptions) {
  const { store, accounts, catalogue, isDatabaseConnected, updateBadge, schedule, now = Date.now, randomInt = (max) => cryptoRandomInt(max) } = options;
  const ask = <Result>(work: Promise<Result>): Promise<Result> => withTimeLimit(work, accountSettings.databaseLimitMs, schedule);

  /** Runs one request of a signed-in player. Whatever goes wrong, they get a reason and the log gets nothing private. */
  async function run(address: string, token: string | null, work: (account: SavedAccount) => Promise<Daily>): Promise<DailyResult> {
    if (!accounts.allowRequest(address)) return { ok: false, code: 'TOO_MANY_TRIES' };
    if (token === null) return { ok: false, code: 'NOT_SIGNED_IN' };
    if (!isDatabaseConnected()) return { ok: false, code: 'TRY_AGAIN' };
    try {
      const account = await accounts.findSignedIn(token);
      if (!account || accounts.isDeleted(account._id)) throw new Refusal('NOT_SIGNED_IN');
      return { ok: true, daily: await work(account) };
    } catch (error) {
      if (error instanceof Refusal) return { ok: false, code: error.code };
      console.error('A request about the daily questions failed.', errorText(error));
      return { ok: false, code: 'TRY_AGAIN' };
    }
  }

  const today = (): string => dayOf(new Date(now()));

  /** A page that was open at midnight must not start or answer another day's questions by accident. */
  function mustBeToday(date: string): void {
    if (date !== today()) throw new Refusal('DAY_OVER');
  }

  const show = (daily: SavedDaily | null, account: SavedAccount): Daily => describeDaily(daily, account.xp ?? 0, daily?.day ?? today(), now());

  async function change({ _id }: SavedAccount, day: string, decide: ChangeDaily): Promise<{ daily: SavedDaily; account: SavedAccount }> {
    const changed = await ask(store.change(dailyIdOf(day, _id), _id, decide));
    if (!changed) throw new Refusal(accounts.isDeleted(_id) ? 'NOT_SIGNED_IN' : 'DAY_OVER');
    return changed;
  }

  /** The player doesn't wait for this. Losing a count now and then does no harm. */
  function count(changes: StatChange[]): void {
    if (changes.length === 0) return;
    ask(store.addStats(changes)).catch((error: unknown) => console.error('Counting an answer failed.', errorText(error)));
  }

  return {
    /** Counts one request that never gets as far as the functions below. */
    allowRequest: accounts.allowRequest,

    /** What the page shows when it opens. It starts no time, and saves nothing. */
    read: (address: string, token: string | null) =>
      run(address, token, async (account) => show(await ask(store.find(dailyIdOf(today(), account._id))), account)),

    /** Shows this question. The first of the day draws all of them, and saves them with their answers. */
    next: (address: string, token: string | null, { date, number }: QuestionKey) =>
      run(address, token, async (account) => {
        mustBeToday(date);
        if (!(await ask(store.find(dailyIdOf(date, account._id))))) {
          const questions = drawQuestions(catalogue.characters, attributes, randomInt);
          if (!questions) throw new Refusal('NO_QUESTIONS');
          await ask(store.create(makeDaily(date, account._id, questions, now())));
        }
        const opened = await change(account, date, (daily) => {
          const next = openQuestion(daily, number, now());
          return next === daily ? null : { daily: next, progress: null };
        });
        return show(opened.daily, opened.account);
      }),

    /** The first answer counts. A second tab, or an answer that comes too late, gets what is saved. */
    answer: (address: string, token: string | null, { date, number, characterId }: QuestionKey & { characterId: string }) =>
      run(address, token, async (account) => {
        mustBeToday(date);
        let stats: StatChange[] = [];
        const answered = await change(account, date, (saved, progress) => {
          const question = saved.questions[number - 1];
          // Only about a question that the player has seen. Otherwise the refusal would tell
          // who is in the next ones, and someone could look them up without any hurry.
          const isUnknown = question?.openedAt && !question.characters.some((character) => character.characterId === characterId);
          if (isUnknown) throw new Refusal('INVALID_REQUEST');
          const result = answerQuestion(saved, progress, number, characterId, now());
          stats = result.question ? countAnswer(result.question) : [];
          return result.daily === saved ? null : result;
        });
        count(stats);
        if (stats.length > 0) updateBadge(account._id, badgeOf(answered.account));
        return show(answered.daily, answered.account);
      }),

    /** "This feels wrong": it should be the other way round. */
    feelsWrong: (address: string, token: string | null, { date, number, feelsWrong }: QuestionKey & { feelsWrong: boolean }) =>
      run(address, token, async (account) => {
        mustBeToday(date);
        let stats: StatChange[] = [];
        const changed = await change(account, date, (saved) => {
          const flagged = flagQuestion(closeLate(saved, now()), number, feelsWrong);
          if (!flagged) throw new Refusal('NOT_ANSWERED');
          const isNew = saved.questions[number - 1]?.feelsWrong !== feelsWrong;
          stats = isNew ? countFlag(flagged.questions[number - 1]!) : [];
          return isNew ? { daily: flagged, progress: null } : null;
        });
        count(stats);
        return show(changed.daily, changed.account);
      }),
  };
}
