// XP, ranks and titles, which only signed-in players have. The levels, the limits and how a
// title is earned are on the server, in server/src/config/game.ts and server/src/xp/.

import { z } from 'zod';

const wholeNumber = z.number().int().min(0);

/** A rank comes with the level. Lowest first. */
export const rankKeySchema = z.enum(['rookie', 'challenger', 'rival', 'ace', 'captain', 'master', 'legend', 'mythic']);

/**
 * For feats in matches, and the last three for the daily questions and the Tower. A player
 * chooses which one shows by their name. /api/config has the names of all but `secret`.
 */
export const titleKeySchema = z.enum(['unlucky-genius', 'perfect-fit', 'broke-billionaire', 'no-mercy', 'trash-collector', 'by-a-hair', 'so-close', 'big-brain', 'final-boss', 'secret']);

/**
 * The name of the title `secret`. It comes only together with that title: to a player who has
 * it, and to a room where someone shows it. Everywhere else the field is missing.
 */
export const secretTitleSchema = z.string().min(1).optional();

/** Where a player stands. Only they get this: others see the rank and the title, never XP or a level. */
export const levelSchema = z
  .strictObject({
    level: z.number().int().min(1),
    rank: rankKeySchema,
    /** All XP so far. */
    xp: wholeNumber,
    /** The XP that this level and the next one start at. */
    from: wholeNumber,
    to: wholeNumber,
  })
  .refine(({ xp, from, to }) => from <= xp && xp < to, { message: 'the XP must lie inside the level', path: ['xp'] });

/** Why a match gave no XP. */
export const noXpReasonSchema = z.enum([
  // Every opponent was a guest
  'no-opponent',
  // Someone left before half of the player's slots were filled
  'too-short',
  // The server placed more than half of the player's cards
  'idle',
  // The first 10 matches of the day against the same account are over
  'too-many',
]);

export type RankKey = z.infer<typeof rankKeySchema>;
export type TitleKey = z.infer<typeof titleKeySchema>;
export type Level = z.infer<typeof levelSchema>;
export type NoXpReason = z.infer<typeof noXpReasonSchema>;
