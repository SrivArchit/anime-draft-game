// Accounts: what the page sends to /api/account and what comes back.
//
// These go over HTTP, because the cookie that keeps a player signed in is set in an
// HTTP answer. The game itself goes over the socket, as before.

import { z } from 'zod';
import { modeKeySchema } from './room.ts';
import { usernameSchema } from './username.ts';
import { levelSchema, secretTitleSchema, titleKeySchema } from './xp.ts';

/** Every reason why a request about an account fails. */
export const accountErrorCodeSchema = z.enum([
  'INVALID_REQUEST',
  'WRONG_PAGE',
  'NOT_SECURE',
  'NOT_SIGNED_IN',
  // Never says which of the two was wrong.
  'WRONG_SIGN_IN',
  'WRONG_PASSWORD',
  'WRONG_RECOVERY',
  'WEAK_PASSWORD',
  'NAME_TAKEN',
  // The first time with Google: the player still has to choose a username.
  'NEEDS_USERNAME',
  'WRONG_GOOGLE',
  'GOOGLE_TAKEN',
  'LAST_WAY',
  'UNKNOWN_PICTURE',
  'TITLE_NOT_EARNED',
  'IN_ROOM',
  'TOO_MANY_TRIES',
  // The short line for password checks is full.
  'BUSY',
  // The database, or Google, can't be reached.
  'TRY_AGAIN',
]);

// --- Requests ---------------------------------------------------------------

export const passwordLength = { min: 8, max: 128 };
/** Spaces count, also at the ends, so a password is never trimmed. */
export const newPasswordSchema = z.string().min(passwordLength.min).max(passwordLength.max);
/** An existing password or name. Anything else is simply wrong, so it is only kept short. */
const typedPasswordSchema = z.string().min(1).max(passwordLength.max);
const typedNameSchema = z.string().trim().min(1).max(100);

/** Without 0, O, 1, I and L, because they look alike. */
export const codeCharacters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const recoveryCodeLength = 16;
/** As a player sees it: K7MP-Q2AB-… is easier to copy by hand. */
export const formatRecoveryCode = (code: string): string => code.replace(/.{4}(?=.)/g, '$&-');
/** Accepts "k7mp-q2ab-…" with any spaces or dashes. */
export const recoveryCodeSchema = z
  .string()
  .max(60)
  .transform((text) => text.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(new RegExp(`^[${codeCharacters}]{${recoveryCodeLength}}$`)));

/** The ID token that Google's button gives to the page. */
const googleTokenSchema = z.string().min(1).max(5_000);

export const signUpSchema = z.strictObject({ username: usernameSchema, password: newPasswordSchema });
export const signInSchema = z.strictObject({ username: typedNameSchema, password: typedPasswordSchema });
export const googleSignInSchema = z.strictObject({
  credential: googleTokenSchema,
  /** For a new account. Without it, a Google account that isn't known yet gets NEEDS_USERNAME. */
  username: usernameSchema.optional(),
});
export const recoverSchema = z.strictObject({ username: typedNameSchema, code: recoveryCodeSchema, password: newPasswordSchema });
export const choosePictureSchema = z.strictObject({ characterId: z.string().min(1).max(100).nullable() });
/** One that the player has earned. Null shows none. */
export const chooseTitleSchema = z.strictObject({ title: titleKeySchema.nullable() });
/** With the password until now. An account made with Google has none yet, so its first one comes with Google's answer. */
export const changePasswordSchema = z.union([
  z.strictObject({ current: typedPasswordSchema, password: newPasswordSchema }),
  z.strictObject({ credential: googleTokenSchema, password: newPasswordSchema }),
]);
export const newRecoveryCodeSchema = z.strictObject({ password: typedPasswordSchema });
/** With the password, or anyone at a signed-in device could add their own Google account. */
export const connectGoogleSchema = z.strictObject({ credential: googleTokenSchema, password: typedPasswordSchema });
/** One of the two, to be sure that it's really the owner. */
export const deleteAccountSchema = z.union([
  z.strictObject({ password: typedPasswordSchema }),
  z.strictObject({ credential: googleTokenSchema }),
]);
export const emptyRequestSchema = z.strictObject({});

// --- Replies ----------------------------------------------------------------

export const accountPictureSchema = z.strictObject({
  characterId: z.string(),
  name: z.string(),
  anime: z.string(),
  imageUrl: z.string(),
});

/** What a signed-in player sees of their own account. Nobody else gets it. */
export const accountSchema = z.strictObject({
  username: z.string(),
  picture: accountPictureSchema.nullable(),
  hasPassword: z.boolean(),
  hasGoogle: z.boolean(),
  level: levelSchema,
  /** The title that shows by the name. Null for none. */
  title: titleKeySchema.nullable(),
  /** Every title earned so far. */
  titles: z.array(titleKeySchema),
  secretTitle: secretTitleSchema,
  /** Every finished match, also against guests, for each mode in the lobby's order. */
  record: z.array(z.strictObject({ mode: modeKeySchema, matches: z.number().int().min(0), wins: z.number().int().min(0) })),
  /** Floors cleared in the best climb of the Tower, and how many climbs there were. */
  tower: z.strictObject({ bestFloor: z.number().int().min(0), runs: z.number().int().min(0) }),
}).refine(({ titles, secretTitle }) => titles.includes('secret') === (secretTitle !== undefined), { message: 'the name comes only with the title', path: ['secretTitle'] });

const failedAccountReplySchema = z.strictObject({
  ok: z.literal(false),
  error: z.strictObject({ code: accountErrorCodeSchema, message: z.string() }),
});

/** The answer to every account request but the list of pictures. */
export const accountReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    data: z.strictObject({
      /** Null for a guest. */
      account: accountSchema.nullable(),
      /** Shown once, right after it was made. Only its hash is saved. */
      recoveryCode: z.string().nullable(),
    }),
  }),
  failedAccountReplySchema,
]);

export const picturesReplySchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), data: z.strictObject({ pictures: z.array(accountPictureSchema) }) }),
  failedAccountReplySchema,
]);

export type AccountErrorCode = z.infer<typeof accountErrorCodeSchema>;
export type Account = z.infer<typeof accountSchema>;
export type AccountPicture = z.infer<typeof accountPictureSchema>;
export type AccountReply = z.infer<typeof accountReplySchema>;
export type PicturesReply = z.infer<typeof picturesReplySchema>;
export type ChangePassword = z.infer<typeof changePasswordSchema>;
export type DeleteAccount = z.infer<typeof deleteAccountSchema>;
