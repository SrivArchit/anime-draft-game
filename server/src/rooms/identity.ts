import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { RandomInt } from '../domain/match.ts';

/** Without 0, O, 1, I and L, because they look alike. */
const roomCodeCharacters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const roomCodeLength = 6;

export const makeRoomCode = (randomInt: RandomInt): string =>
  Array.from({ length: roomCodeLength }, () => roomCodeCharacters[randomInt(roomCodeCharacters.length)]).join('');

/** Public. Everyone in the room sees it, so it proves nothing. */
export const makePlayerId = (): string => `p_${randomBytes(8).toString('base64url').slice(0, 10)}`;

/** Private. The ID of a saved match in the database. */
export const makeGameId = (): string => `g_${randomBytes(12).toString('base64url')}`;

/** Secret. Whoever holds it is that player, so only their browser may have it. */
export const makeToken = (): string => randomBytes(32).toString('base64url');

/** A token can't be worked out from its hash, so a leaked room or database gives nobody a way in. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex');

/**
 * timingSafeEqual always takes the same time. A normal === stops at the first
 * difference, so the time it takes would give away how much of a guess is right.
 */
export const tokenMatches = (token: string, tokenHash: string): boolean =>
  timingSafeEqual(Buffer.from(hashToken(token), 'hex'), Buffer.from(tokenHash, 'hex'));
