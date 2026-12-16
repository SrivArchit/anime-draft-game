// Checks the start page's form before it is sent. The checks themselves are the
// server's, from shared/. Only the explanations are here.

import { createRoomSchema, joinRoomSchema, usernameSchema } from '@anime-draft/shared';

/** What is wrong with each field, or null. */
export type EntryProblems = { username: string | null; roomCode: string | null };

export const noProblems: EntryProblems = { username: null, roomCode: null };

export const checkCreate = (username: string): EntryProblems =>
  explain(createRoomSchema.safeParse({ username }).error?.issues);

export const checkJoin = (roomCode: string, username: string): EntryProblems =>
  explain(joinRoomSchema.safeParse({ roomCode, username }).error?.issues);

type Issue = { code?: string; path: PropertyKey[]; message: string };

function explain(issues: Issue[] = []): EntryProblems {
  const name = issues.find(({ path }) => path[0] === 'username');
  const code = issues.find(({ path }) => path[0] === 'roomCode');
  const isLength = name?.code === 'too_small' || name?.code === 'too_big';
  const length = `Your name must have ${usernameSchema.minLength} to ${usernameSchema.maxLength} characters.`;
  return {
    // The other messages are written in shared/, such as "must contain a letter or a number".
    username: name ? (isLength ? length : `Your name ${name.message}.`) : null,
    roomCode: code ? 'A room code has 6 letters and numbers, such as K7MPQ2.' : null,
  };
}
