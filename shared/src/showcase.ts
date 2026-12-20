import { z } from 'zod';

// What GET /api/showcase returns: a few random characters for the cards on the
// landing page. z.strictObject rejects any other field, such as a rating or a title.
export const showcaseSchema = z.strictObject({
  characters: z.array(
    z.strictObject({
      characterId: z.string().min(1),
      name: z.string(),
      anime: z.string(),
      imageUrl: z.url({ protocol: /^https?$/ }),
    }),
  ),
});

export type Showcase = z.infer<typeof showcaseSchema>;
export type ShowcaseCharacter = Showcase['characters'][number];
