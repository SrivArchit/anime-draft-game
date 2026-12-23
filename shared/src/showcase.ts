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

// The lobby asks only for the anime that the room has ticked, as a list of category
// keys joined with commas: /api/showcase?categories=naruto,special-mentions

/** The address of the showcase. Without categories, it has characters from every anime. */
export function showcasePath(categories?: readonly string[]): string {
  if (categories === undefined) return '/api/showcase';
  return `/api/showcase?categories=${categories.map(encodeURIComponent).join(',')}`;
}

/** The longest list the server reads. The game has far fewer anime than this. */
const maxCategoriesText = 2_000;

/**
 * The category keys in a request, or null for every anime. A list that can't be read
 * gives no keys at all, so a broken request never shows anime that weren't ticked.
 */
export function readShowcaseCategories(value: unknown): Set<string> | null {
  if (value === undefined) return null;
  if (typeof value !== 'string' || value.length > maxCategoriesText) return new Set();
  return new Set(value.split(',').map((key) => key.trim()).filter((key) => key !== ''));
}
