import { z } from 'zod';

const letterOrNumber = /[\p{L}\p{N}]/u;
/** Control characters and line breaks. */
const controlOrLineBreak = /[\p{Cc}\u2028\u2029]/u;
/** These can make the text around a name read backwards. */
const directionControl = /[\u202A-\u202E\u2066-\u2069]/u;

/**
 * Characters that show nothing. The last one, a blank Braille cell, isn't in Unicode's lists.
 * Some of the others count as letters, such as the Korean filler U+3164.
 */
const invisible = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * The form used to compare two names: equal keys mean the name is taken.
 * Never show it to players.
 *
 * NFKC turns variants such as full-width letters into the normal ones. It comes after
 * the invisible characters are gone, because one of them can keep an "e" and its accent
 * apart. The page shows several spaces as one, so they count as one.
 */
export const usernameKey = (name: string): string =>
  name.replace(invisible, '').normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();

// Other invisible characters are allowed, because some Indian-language names
// need them. usernameKey stops them being used to copy someone's name.
//
// Every page calls its own player "You". If a player with that name won, the others would
// read "You win".
export const usernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(16)
  .refine((name) => letterOrNumber.test(name.replace(invisible, '')), 'must contain a letter or a number')
  .refine((name) => !controlOrLineBreak.test(name), 'must not contain control characters or line breaks')
  .refine((name) => !directionControl.test(name), 'must not contain direction-control characters')
  .refine((name) => usernameKey(name) !== 'you', 'can’t be “You”, because the game already calls you that');
