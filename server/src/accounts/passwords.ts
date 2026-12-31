// Hashes and checks passwords with Node's own scrypt.
//
// scrypt is slow and needs much memory on purpose, so that a stolen database can't be
// guessed quickly. Node runs it beside the game, not in between. But every one still uses
// a processor core, so only a few run at once and only a few more may wait.

import { usernameKey } from '@anime-draft/shared';
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { accountSettings } from '../config/game.ts';
import { commonPasswords } from './commonPasswords.ts';

/** PRIVATE. The settings are saved too, so that they can be made stronger later. */
export type SavedPassword = { hash: string; salt: string; N: number; r: number; p: number };

/** The line is full. */
export class BusyError extends Error {}

const hashBytes = 32;

export type Passwords = ReturnType<typeof createPasswords>;

export function createPasswords({ scrypt: strength, passwordsAtOnce, passwordsWaiting } = accountSettings) {
  let running = 0;
  const waiting: (() => void)[] = [];

  /** Runs one now, or puts it in line. The next one in line starts when one ends. */
  async function inLine<Result>(work: () => Promise<Result>): Promise<Result> {
    if (running >= passwordsAtOnce) {
      if (waiting.length >= passwordsWaiting) throw new BusyError('Too many password checks at once.');
      await new Promise<void>((start) => waiting.push(start)); // whoever ends hands over its place
    } else {
      running += 1;
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  }

  async function hash(password: string): Promise<SavedPassword> {
    const salt = randomBytes(16);
    const { N, r, p } = strength;
    const key = await inLine(() => derive(password, salt, { N, r, p }));
    return { hash: key.toString('base64'), salt: salt.toString('base64'), N, r, p };
  }

  /**
   * Null means that there is no such account, or that it has no password. It then takes just
   * as long, so that the time doesn't tell which names exist.
   */
  async function check(password: string, saved: SavedPassword | null): Promise<boolean> {
    const { salt, N, r, p } = saved ?? { salt: 'nobody', ...strength };
    const key = await inLine(() => derive(password, Buffer.from(salt, 'base64'), { N, r, p }));
    const expected = saved ? Buffer.from(saved.hash, 'base64') : Buffer.alloc(hashBytes);
    return timingSafeEqual(key, expected) && saved !== null;
  }

  return { hash, check };
}

function derive(password: string, salt: Buffer, { N, r, p }: Required<Pick<ScryptOptions, 'N' | 'r' | 'p'>>): Promise<Buffer> {
  // Two keyboards can write one letter in two ways. NFKC makes them the same.
  const text = password.normalize('NFKC');
  // Node refuses more than 32 MB by default, and this setting needs slightly more.
  const options = { N, r, p, maxmem: 256 * N * r };
  return new Promise((resolve, reject) => scrypt(text, salt, hashBytes, options, (error, key) => (error ? reject(error) : resolve(key))));
}

/** One of the first that anyone would guess: a common one, the player's own name, or one letter repeated. */
export function isWeakPassword(password: string, username: string): boolean {
  const key = password.normalize('NFKC').toLowerCase().trim();
  const name = usernameKey(username);
  // "password123!" is as easy to guess as "password".
  const withoutEnd = key.replace(/[\d\W_]+$/u, '');
  const isRepeated = new Set(key).size <= 2;
  return isRepeated || commonPasswords.has(key) || (withoutEnd.length >= 4 && commonPasswords.has(withoutEnd)) || key === name || withoutEnd === name;
}
