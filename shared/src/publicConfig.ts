import { z } from 'zod';
import { emojiSchema } from './events.ts';
import { clashLabelKeySchema, modeKeySchema, winRuleKeySchema } from './room.ts';
import { rankKeySchema, titleKeySchema } from './xp.ts';

// What GET /api/config returns.
//
// z.strictObject rejects any field that is not listed, so a rating or a weight
// added by mistake causes an error on the server instead of reaching players.
export const publicConfigSchema = z.strictObject({
  attributes: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      description: z.string(),
      /** One kanji, as decoration. The English name is always shown too. */
      kanji: z.string().regex(/^\p{Script=Han}$/u),
      /** 2 or 3 capital letters, such as STR, where the name can't fit. */
      short: z.string().regex(/^[A-Z]{2,3}$/),
      /** Said during this attribute's Clash round, such as for Trash Bin, where the more useless character wins. Null for most. */
      clashNote: z.string().nullable(),
    }),
  ),
  animeCategories: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      characterCount: z.number().int(),
    }),
  ),
  /** Every way to play, in the order the lobby lists them. The first is the default. */
  modes: z.array(
    z.strictObject({
      key: modeKeySchema,
      name: z.string(),
      description: z.string(),
      /** The seat counts the host can choose. With only one, it is fixed. */
      seats: z.array(z.number().int()).min(1),
      /** True when a match needs every seat filled by a connected player. */
      fillsEverySeat: z.boolean(),
      /** Connected players a match needs, at least and at most. */
      minPlayers: z.number().int(),
      maxPlayers: z.number().int(),
      /** "Who do you think won?" before the scores. */
      hasVote: z.boolean(),
      /** A match needs at least this many characters in its chosen anime. */
      minPool: z.number().int(),
      /** Mega draft: how long everyone looks at the open cards before the first turn. Null in a mode that deals its cards. */
      lookSeconds: z.number().int().nullable(),
    }),
  ),
  /** Every way to win, in the order the lobby lists them. The first is the default. Any of them works in every mode. */
  winRules: z.array(
    z.strictObject({
      key: winRuleKeySchema,
      name: z.string(),
      description: z.string(),
      /** A short line shown on every turn, such as "Lowest score wins". Null for the usual way. */
      notice: z.string().nullable(),
    }),
  ),
  /** The emoji a player can send during a match and on its results, and how long they wait between two. */
  reactions: z.strictObject({ emoji: z.array(emojiSchema), gapSeconds: z.number().int() }),
  /** How close a Clash round was, in order from the widest gap. Only names: the limits stay on the server. */
  clashLabels: z.array(z.strictObject({ key: clashLabelKeySchema, name: z.string(), phrase: z.string() })),
  lobbyOptions: z.strictObject({
    maxPlayers: z.array(z.number().int()),
    turnSeconds: z.array(z.number().int()),
    minPoolSize: z.number().int(),
  }),
  /** How long a lost player's seat is held. After a server restart it is longer. */
  reconnectSeconds: z.number().int(),
  /** How long the results page holds a lost player's place for a rematch. */
  rematchSeatSeconds: z.number().int(),
  /** How long the friends' vote after the last pick lasts, at most. */
  voteSeconds: z.number().int(),
  /** Missing when the server has accounts off. */
  accounts: z
    .strictObject({
      /** Google's public ID for this game. Null where its button can't work, such as on a link that changes. */
      googleClientId: z.string().nullable(),
      /** What each rank is called, lowest first. */
      ranks: z.array(z.strictObject({ key: rankKeySchema, name: z.string() })),
      /** Every title, and how to earn it, in the order of the profile. */
      titles: z.array(z.strictObject({ key: titleKeySchema, name: z.string(), how: z.string() })),
      /** The daily questions: how many, how long each lasts, and the XP for each right answer and on top for all of them. */
      daily: z.strictObject({ questions: z.number().int(), seconds: z.number().int(), xpPerRight: z.number().int(), xpForAll: z.number().int() }),
    })
    .optional(),
});

// z.infer builds the TypeScript type from the schema, so the two never disagree.
export type PublicConfig = z.infer<typeof publicConfigSchema>;
export type AnimeCategory = PublicConfig['animeCategories'][number];
