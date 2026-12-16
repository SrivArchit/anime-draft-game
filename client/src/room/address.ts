// The address of a room is /room/CODE. Everything else is the start page.

/** Returns an empty text if the address has no room code. */
export const readInviteCode = (path: string): string =>
  (/^\/room\/([A-Za-z0-9]{6})\/?$/.exec(path)?.[1] ?? '').toUpperCase();

export const pathTo = (roomCode: string | null): string => (roomCode === null ? '/' : `/room/${roomCode}`);

/** An address such as localhost means "this computer", so it leads nowhere on a phone. */
export const isOnlyThisComputer = (hostname: string): boolean =>
  hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || hostname.startsWith('127.');
