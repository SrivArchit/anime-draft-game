// The daily questions: what the page sends to /api/daily and what comes back. Only for
// signed-in players, over HTTP like everything about an account.
//
// Nothing here ever holds a rating, a gap or how hard a question is. Before the player has
// answered, nothing may depend on the right answer either.

import { z } from 'zod';
import { levelSchema, titleKeySchema } from './xp.ts';

/** Every reason why a request about the daily questions fails. */
export const dailyErrorCodeSchema = z.enum([
  'INVALID_REQUEST',
  'WRONG_PAGE',
  'NOT_SECURE',
  'NOT_SIGNED_IN',
  // Midnight in India has passed since the page asked.
  'DAY_OVER',
  // "This feels wrong" about a question without an answer.
  'NOT_ANSWERED',
  // Too few characters in the game, or their ratings are too close together.
  'NO_QUESTIONS',
  'TOO_MANY_TRIES',
  // The database can't be reached.
  'TRY_AGAIN',
]);

// --- Requests ---------------------------------------------------------------

/** A day in India, such as 2027-01-05. */
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
/** 1 is the first question. */
const numberSchema = z.number().int().min(1).max(20);
/** Which question it is about. So a page that is behind, or a message that comes twice, changes nothing. */
const questionKey = { date: dateSchema, number: numberSchema };

/** Shows this question and starts its time, unless that has happened before. */
export const nextQuestionSchema = z.strictObject(questionKey);
export const answerQuestionSchema = z.strictObject({ ...questionKey, characterId: z.string().min(1).max(100) });
/** "This feels wrong": it should be the other way round. False takes it back. */
export const feelsWrongSchema = z.strictObject({ ...questionKey, feelsWrong: z.boolean() });

// --- Replies ----------------------------------------------------------------

export const dailyCharacterSchema = z.strictObject({
  characterId: z.string(),
  name: z.string(),
  anime: z.string(),
  imageUrl: z.string(),
});

const shownQuestion = {
  number: numberSchema,
  /** For its kanji, from /api/config. */
  attributeKey: z.string(),
  /** Such as "Who has more Speed?" */
  text: z.string(),
  /** The two to choose from, in a random order. */
  characters: z.tuple([dailyCharacterSchema, dailyCharacterSchema]),
};

/** The one that is waiting for an answer. */
export const openQuestionSchema = z.strictObject({ ...shownQuestion, remainingMs: z.number().int().min(0) });

export const closedQuestionSchema = z
  .strictObject({
    ...shownQuestion,
    /** Whom the player chose. Null if the time ran out. */
    chosenId: z.string().nullable(),
    isRight: z.boolean(),
    feelsWrong: z.boolean(),
  })
  .refine(({ chosenId, isRight, feelsWrong }) => chosenId !== null || (!isRight && !feelsWrong), { message: 'no answer can’t be right', path: ['chosenId'] });

/** A player's own daily questions. Nobody else gets them. */
export const dailySchema = z
  .strictObject({
    date: dateSchema,
    /** Until midnight in India, when the next ones come. */
    endsInMs: z.number().int().min(0),
    /** How many questions there are. */
    count: z.number().int().min(1),
    /** Those that are over, in order. */
    closed: z.array(closedQuestionSchema),
    /** Null before the first one, between two, and after the last. */
    open: openQuestionSchema.nullable(),
    /** The XP they gave so far. */
    xp: z.number().int().min(0),
    level: levelSchema,
    /** Titles that these questions brought. */
    newTitles: z.array(titleKeySchema),
  })
  .refine(({ closed, open, count }) => closed.length + (open ? 1 : 0) <= count, { message: 'more questions than there are', path: ['closed'] })
  .refine(({ closed, open }) => !open || open.number === closed.length + 1, { message: 'the open question must be the next one', path: ['open'] });

/** The answer to every request about the daily questions. */
export const dailyReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), data: z.strictObject({ daily: dailySchema }) }),
  z.strictObject({ ok: z.literal(false), error: z.strictObject({ code: dailyErrorCodeSchema, message: z.string() }) }),
]);

export type DailyErrorCode = z.infer<typeof dailyErrorCodeSchema>;
export type Daily = z.infer<typeof dailySchema>;
export type DailyCharacter = z.infer<typeof dailyCharacterSchema>;
export type OpenQuestion = z.infer<typeof openQuestionSchema>;
export type ClosedQuestion = z.infer<typeof closedQuestionSchema>;
export type DailyReply = z.infer<typeof dailyReplySchema>;
