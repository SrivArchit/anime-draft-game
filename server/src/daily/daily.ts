// The rules of a player's daily questions: opening one, answering it, running out of time, and
// what each gives. Plain functions: the time is passed in, and nothing here saves anything.
//
// A saved daily is PRIVATE, because it has the right answers, also of the questions that are
// still to come. Only describeDaily says what the player may see.

import type { Daily, TitleKey } from '@anime-draft/shared';
import { dailyCount, dailySettings } from '../config/game.ts';
import { countFeats, type Progress } from '../xp/awards.ts';
import { describeLevel, untilNextDay } from '../xp/levels.ts';
import { isKnownTitle } from '../xp/news.ts';
import type { DrawnQuestion } from './questions.ts';

export type SavedQuestion = DrawnQuestion & {
  /** When the player first got it. Null until then. */
  openedAt: Date | null;
  /** When it was answered, or its time ran out. */
  closedAt: Date | null;
  /** Null until there is an answer, and for good if the time ran out. */
  chosenId: string | null;
  /** The player says that it should be the other way round. */
  feelsWrong: boolean;
};

/** One account's questions for one day. */
export type SavedDaily = {
  /** The day and the account, so there can only be one. */
  _id: string;
  accountId: string;
  day: string;
  questions: SavedQuestion[];
  /** What they gave so far. It is saved together with the account's XP. */
  xp: number;
  newTitles: TitleKey[];
  /** MongoDB deletes it at this time. */
  expiresAt: Date;
};

export const dailyIdOf = (day: string, accountId: string): string => `${day}:${accountId}`;

export function makeDaily(day: string, accountId: string, questions: DrawnQuestion[], now: number): SavedDaily {
  return {
    ...{ _id: dailyIdOf(day, accountId), accountId, day, xp: 0, newTitles: [] },
    questions: questions.map((question) => ({ ...question, openedAt: null, closedAt: null, chosenId: null, feelsWrong: false })),
    expiresAt: new Date(now + dailySettings.keepMs),
  };
}

// --- Changes. Each returns the same object when there is nothing to change ----------------

const change = (daily: SavedDaily, number: number, changes: Partial<SavedQuestion>): SavedDaily => ({
  ...daily,
  questions: daily.questions.map((question, index) => (index === number - 1 ? { ...question, ...changes } : question)),
});

/** Ends the open question if its time is over. That counts as wrong. */
export function closeLate(daily: SavedDaily, now: number): SavedDaily {
  const index = daily.questions.findIndex(({ openedAt, closedAt }) => openedAt !== null && closedAt === null);
  const openedAt = daily.questions[index]?.openedAt?.getTime();
  if (openedAt === undefined) return daily;
  const endsAt = openedAt + dailySettings.seconds * 1_000 + dailySettings.bufferMs;
  return now > endsAt ? change(daily, index + 1, { closedAt: new Date(endsAt) }) : daily;
}

/**
 * Starts the time of this question, but only if it is the next one and none is open. So a
 * reload, a second tab or a message that comes twice never starts it again or skips one.
 */
export function openQuestion(before: SavedDaily, number: number, now: number): SavedDaily {
  const daily = closeLate(before, now);
  const next = daily.questions.findIndex(({ closedAt }) => closedAt === null);
  if (number !== next + 1 || daily.questions[next]?.openedAt !== null) return daily;
  return change(daily, number, { openedAt: new Date(now) });
}

type Answered = { daily: SavedDaily; /** What the account has now. Null if nothing changed. */ progress: Progress | null; /** The question that this answer closed. */ question: SavedQuestion | null };

/** Only the first answer counts, and only while the question is open. Everything else changes nothing. */
export function answerQuestion(before: SavedDaily, progress: Progress, number: number, chosenId: string, now: number): Answered {
  const daily = closeLate(before, now);
  const question = daily.questions[number - 1];
  if (!question || question.openedAt === null || question.closedAt !== null) return { daily, progress: null, question: null };

  const answered = change(daily, number, { closedAt: new Date(now), chosenId });
  const closed = answered.questions[number - 1]!;
  if (!isRight(closed)) return { daily: answered, progress: null, question: closed };
  const hasAll = answered.questions.every(isRight);
  const xp = dailySettings.xpPerRight + (hasAll ? dailySettings.xpForAll : 0);
  const { titleCounts, newTitles } = countFeats(progress, hasAll ? ['big-brain'] : []);
  return {
    daily: { ...answered, xp: answered.xp + xp, newTitles },
    progress: { ...progress, xp: progress.xp + xp, titleCounts, titles: [...progress.titles, ...newTitles] },
    question: closed,
  };
}

const isRight = ({ chosenId, answerId }: SavedQuestion): boolean => chosenId === answerId;

/** Null if there is no answer that could feel wrong. A question without an answer never says who was right. */
export function flagQuestion(daily: SavedDaily, number: number, feelsWrong: boolean): SavedDaily | null {
  const question = daily.questions[number - 1];
  if (!question || question.chosenId === null) return null;
  return question.feelsWrong === feelsWrong ? daily : change(daily, number, { feelsWrong });
}

// --- What the player sees ------------------------------------------------------------------

/** Copies the fields by name. Until a question is closed, nothing here depends on its right answer. */
export function describeDaily(saved: SavedDaily | null, xp: number, day: string, now: number): Daily {
  const daily = saved && closeLate(saved, now);
  const shown = (question: SavedQuestion, index: number) => {
    const { attributeKey, text, characters } = question;
    const [left, right] = characters.map(({ characterId, name, anime, imageUrl }) => ({ characterId, name, anime, imageUrl }));
    return { number: index + 1, attributeKey, text, characters: [left!, right!] as Daily['closed'][number]['characters'] };
  };
  const questions = daily?.questions ?? [];
  const openIndex = questions.findIndex(({ openedAt, closedAt }) => openedAt !== null && closedAt === null);
  const open = questions[openIndex];
  return {
    ...{ date: day, endsInMs: untilNextDay(now), count: questions.length || dailyCount },
    closed: questions.flatMap((question, index) =>
      question.closedAt === null ? [] : [{ ...shown(question, index), chosenId: question.chosenId, isRight: isRight(question), feelsWrong: question.feelsWrong }],
    ),
    open: open ? { ...shown(open, openIndex), remainingMs: Math.max(0, open.openedAt!.getTime() + dailySettings.seconds * 1_000 - now) } : null,
    ...{ xp: daily?.xp ?? 0, level: describeLevel(xp), newTitles: (daily?.newTitles ?? []).filter(isKnownTitle) },
  };
}
