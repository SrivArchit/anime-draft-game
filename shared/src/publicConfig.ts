import { z } from 'zod';
import { modeKeySchema } from './room.ts';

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
    }),
  ),
  animeCategories: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
      characterCount: z.number().int(),
    }),
  ),
  /** The ways to play, in the order the lobby lists them. The first one is the default. */
  /** Every way to play, in the order the lobby lists them. The first is the default. */
  modes: z.array(
    z.strictObject({
      key: modeKeySchema,
      name: z.string(),
      description: z.string(),
      /** The lobby's seats: always this many, or null when the host chooses. */
      seats: z.number().int().nullable(),
      /** Connected players a match needs, at least and at most. */
      minPlayers: z.number().int(),
      maxPlayers: z.number().int(),
      /** Two teams that each build one character. */
      hasTeams: z.boolean(),
      /** "Who do you think won?" before the scores. */
      hasVote: z.boolean(),
    }),
  ),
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
});

// z.infer builds the TypeScript type from the schema, so the two never disagree.
export type PublicConfig = z.infer<typeof publicConfigSchema>;
export type AnimeCategory = PublicConfig['animeCategories'][number];
