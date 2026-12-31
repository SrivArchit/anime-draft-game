// Checks the account forms before they are sent. The checks themselves are the server's,
// from shared/. Only the explanations are here.

import { newPasswordSchema, passwordLength, recoveryCodeLength, recoveryCodeSchema } from '@anime-draft/shared';
import { checkCreate } from '../room/checkEntry.ts';

// Each returns what is wrong, or null.

/** For a new name. The same rules as for a guest's name. */
export const checkNewName = (username: string): string | null => checkCreate(username).username;

export function checkNewPassword(password: string): string | null {
  if (newPasswordSchema.safeParse(password).success) return null;
  return password.length > passwordLength.max ? `Use at most ${passwordLength.max} characters.` : `Use at least ${passwordLength.min} characters.`;
}

export const checkRecoveryCode = (code: string): string | null =>
  recoveryCodeSchema.safeParse(code).success ? null : `A recovery code has ${recoveryCodeLength} letters and numbers, in groups of four.`;

/** For something that exists already. Only the server can say whether it is right. */
export const checkFilled = (text: string, name: string): string | null => (text.trim() === '' ? `Enter your ${name}.` : null);
