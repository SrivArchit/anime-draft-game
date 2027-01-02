// The Tower: a climb for one player. What the page sends to /api/tower and what comes back,
// over HTTP like the daily questions. Guests can play too, also with accounts off.
//
// Nothing here ever holds a rating, a weight or a total. Before a fight, nothing may depend on
// a rating either, except which part of the list of characters the opponents come from, and who
// is in a boss above the normal floors. Nothing says how many floors there are above them.

import { z } from 'zod';
import { clashLabelKeySchema, keySchema, publicAttributeSchema, publicCharacterSchema } from './room.ts';
import { levelSchema, secretTitleSchema, titleKeySchema } from './xp.ts';

/** Every reason why a request about the Tower fails. */
export const towerErrorCodeSchema = z.enum([
  'INVALID_REQUEST',
  'WRONG_PAGE',
  // Only for a signed-in player: their cookie must not cross a network in plain text.
  'NOT_SECURE',
  'NOT_SIGNED_IN',
  // Too few characters in the game for a whole run.
  'TOO_FEW_CHARACTERS',
  // This address started too many runs.
  'TOO_MANY_RUNS',
  'TOO_MANY_TRIES',
  // The database can't be reached.
  'TRY_AGAIN',
]);

// --- Requests ---------------------------------------------------------------

/**
 * A guest's secret, made in the browser. The page sends it in this header and never in an
 * address, and the database has only its hash. Without the header, the cookie says who it is.
 */
export const towerTokenHeader = 'x-tower-token';
export const towerTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const runIdSchema = z.string().regex(/^[A-Za-z0-9_-]{16}$/);
const wholeNumber = z.number().int().min(0);
/** Which move it is about. So a page that is behind, or a request that comes twice, changes nothing. */
const moveKey = { runId: runIdSchema, step: wholeNumber.max(1_000) };

/** Null if the page knows of none. A start that names another run than the saved one changes nothing. */
export const startRunSchema = z.strictObject({ replaces: runIdSchema.nullable() });
export const placeCardSchema = z.strictObject({ ...moveKey, attributeKey: keySchema });
/** `opponent` counts from 0, as in the reply. `prizeKey` is null on a floor without a prize. */
export const startFightSchema = z.strictObject({ ...moveKey, opponent: wholeNumber.max(20), prizeKey: keySchema.nullable() });
export const giveUpSchema = z.strictObject(moveKey);

// --- Replies ----------------------------------------------------------------

/** One character, or several that fight as one. */
const fighterSchema = z.array(publicCharacterSchema).min(1);

const towerRoundSchema = z.strictObject({
  attributeKey: keySchema,
  own: publicCharacterSchema,
  /** The one of a fusion that fought this round. */
  other: publicCharacterSchema,
  /** Null if the ratings were equal. */
  wonBy: z.enum(['you', 'tower']).nullable(),
  label: clashLabelKeySchema,
});

const pointsSchema = z.strictObject({ you: wholeNumber, tower: wholeNumber });

export const towerFightSchema = z
  .strictObject({
    floor: z.number().int().min(1),
    opponent: fighterSchema,
    isWon: z.boolean(),
    points: pointsSchema,
    /** With equal points the higher weighted score decides, and if that is equal too, the player wins. */
    decidedBy: z.enum(['points', 'score', 'equal']),
    /** In the order they are fought. */
    rounds: z.array(towerRoundSchema).min(1),
    /** Null on a floor without a prize. */
    prizeKey: keySchema.nullable(),
    /** Null after a lost fight, and on a floor without a prize. equal: both are as good, so the player keeps their own. */
    prize: z.enum(['taken', 'own-was-better', 'equal']).nullable(),
  })
  .refine(({ rounds, points }) => (['you', 'tower'] as const).every((side) => rounds.filter(({ wonBy }) => wonBy === side).length === points[side]), {
    message: 'the points must be those of the rounds',
    path: ['points'],
  })
  .refine(({ prize, prizeKey, isWon }) => (prize !== null) === (isWon && prizeKey !== null), { message: 'only a won fight has a prize', path: ['prize'] });

export const towerRunSchema = z
  .strictObject({
    runId: runIdSchema,
    step: wholeNumber,
    phase: z.enum(['draft', 'choose', 'over']),
    attributes: z.array(publicAttributeSchema).min(1),
    /** The player's characters, in the order of the attributes. */
    build: z.array(z.strictObject({ attributeKey: keySchema, character: publicCharacterSchema })),
    /** The card to place now. Null after the draft. The later ones stay on the server. */
    card: publicCharacterSchema.nullable(),
    /** The floor the player stands on, from 1. */
    floor: z.number().int().min(1),
    floorsCleared: wholeNumber,
    /** Who waits on this floor: three to choose from, or one boss. Empty in the draft and after the run. */
    opponents: z.array(fighterSchema),
    /** The next boss of the normal floors, who can be on this floor. Null above them and after the run. Nothing else is known of later floors. */
    nextBoss: z.strictObject({ floor: z.number().int().min(1), characters: fighterSchema }).nullable(),
    /** Whether a win on this floor gives a prize. False after the run. */
    hasPrize: z.boolean(),
    lastFight: towerFightSchema.nullable(),
    /** Null while the run goes on. */
    end: z.enum(['beaten', 'lost', 'given-up']).nullable(),
    /** What this run gave so far. Always 0 for a guest. */
    xp: wholeNumber,
    /** From the last fight. */
    newTitles: z.array(titleKeySchema),
    secretTitle: secretTitleSchema,
  })
  .refine(({ newTitles, secretTitle }) => newTitles.includes('secret') === (secretTitle !== undefined), { message: 'the name comes only with the title', path: ['secretTitle'] })
  .refine(({ phase, card }) => (phase === 'draft') === (card !== null), { message: 'only the draft has a card', path: ['card'] })
  .refine(({ phase, opponents }) => (phase === 'choose') === opponents.length > 0, { message: 'opponents wait only when there is a fight to choose', path: ['opponents'] })
  .refine(({ phase, end, nextBoss, hasPrize }) => (phase === 'over') === (end !== null) && (end === null || (nextBoss === null && !hasPrize)), { message: 'only a run that is over has an end, and then nothing waits', path: ['end'] });

/** All that the page knows. Every request gets the whole of it back. */
export const towerSchema = z
  .strictObject({
    /** Null if there is none. A run that is over stays until the next one, or until it is deleted. */
    run: towerRunSchema.nullable(),
    /** The normal floors, from the lowest. The Tower can go on above them, and nothing here says so. */
    floors: z.array(z.strictObject({ isBoss: z.boolean(), fighters: z.number().int().min(1) })).min(1),
    /** How long the page shows a round's characters, and then its result. */
    lookMs: wholeNumber,
    resultMs: wholeNumber,
    /** Null for a guest. Then the browser keeps the record. */
    account: z.strictObject({ bestFloor: wholeNumber, runs: wholeNumber, level: levelSchema }).nullable(),
  })
  .refine(({ run, floors }) => !run || run.end !== null || (run.nextBoss === null) === run.floor > floors.length, { message: 'every normal floor has a next boss, and no other', path: ['run', 'nextBoss'] })
  .refine(({ run, account }) => account !== null || !run || (run.xp === 0 && run.newTitles.length === 0), { message: 'a guest gets no XP', path: ['run'] });

/** The answer to every request about the Tower. */
export const towerReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), data: z.strictObject({ tower: towerSchema }) }),
  z.strictObject({ ok: z.literal(false), error: z.strictObject({ code: towerErrorCodeSchema, message: z.string() }) }),
]);

export type TowerErrorCode = z.infer<typeof towerErrorCodeSchema>;
export type Tower = z.infer<typeof towerSchema>;
export type TowerRun = z.infer<typeof towerRunSchema>;
export type TowerFight = z.infer<typeof towerFightSchema>;
export type TowerRound = z.infer<typeof towerRoundSchema>;
export type TowerReply = z.infer<typeof towerReplySchema>;
export type StartFight = z.infer<typeof startFightSchema>;
export type PlaceCard = z.infer<typeof placeCardSchema>;
