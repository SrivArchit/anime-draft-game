import { z } from 'zod';

const letterOrNumber = /[\p{L}\p{N}]/u;
/** Control characters and line breaks. */
const controlOrLineBreak = /[\p{Cc}\u2028\u2029]/u;
/** These can make the text around a name read backwards. */
const directionControl = /[\u202A-\u202E\u2066-\u2069]/u;

// Other invisible characters are allowed, because some Indian-language names
// need them. usernameKey stops them being used to copy someone's name.
export const usernameSchema = z
  .string()
  .trim()
  .min(2)
  .max(16)
  .regex(letterOrNumber, 'must contain a letter or a number')
  .refine((name) => !controlOrLineBreak.test(name), 'must not contain control characters or line breaks')
  .refine((name) => !directionControl.test(name), 'must not contain direction-control characters');

/**
 * The form used to compare two names: equal keys mean the name is taken.
 * Never show it to players.
 *
 * NFKC turns variants such as full-width letters into the normal ones.
 * \p{Cf} matches invisible formatting characters.
 */
export const usernameKey = (name: string): string =>
  name
    .trim()
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .toLowerCase()
    .trim(); // again, because a space can hide next to an invisible character
