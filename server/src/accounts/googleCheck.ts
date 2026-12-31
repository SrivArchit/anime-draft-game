// Apart from google.ts, so that a server without Google never loads Google's library.

/** The account ID, or null if the token isn't a valid one for this game. */
export type CheckGoogle = (credential: string) => Promise<string | null>;

/** Google can't be reached, so nobody can say whether the token is real. */
export class GoogleUnreachableError extends Error {}
