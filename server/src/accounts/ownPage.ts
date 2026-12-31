// Only our own page may act for a signed-in player.
//
// A browser sends the cookie along with every request to this server, whichever page asked
// for it. But it also says which page that was, in the Origin header, and a page can't
// change that. So the Origin must be the very address that was called. No address has to be
// set up, and it also works on links that change every time.

import type { IncomingHttpHeaders } from 'node:http';

/** The page's address, if it is the one that was called. Otherwise null. */
export function readOwnPage({ origin, host }: IncomingHttpHeaders): URL | null {
  if (!origin || !host) return null;
  try {
    const page = new URL(origin); // throws for "null", which a page without an address sends
    const called = new URL(`${page.protocol}//${host}`); // leaves out :443 and :80, as an Origin does
    const isWeb = page.protocol === 'https:' || page.protocol === 'http:';
    return isWeb && page.origin === origin.toLowerCase() && page.host === called.host ? page : null;
  } catch {
    return null;
  }
}

/** The same three forms as in the page's own check, in client/src/room/address.ts. */
export const isThisComputer = (hostname: string): boolean =>
  hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || /^127(\.\d+){3}$/.test(hostname);

/** No password may cross a network in plain text. On this computer it crosses none. */
export const isSafeForPasswords = (page: URL): boolean => page.protocol === 'https:' || isThisComputer(page.hostname);

/**
 * For the socket's first request. A page's own first request has no Origin when it is a plain
 * GET, as Socket.IO's is. Another website's always has one, and so does every WebSocket.
 */
export function mayConnect(headers: IncomingHttpHeaders): boolean {
  if (headers.origin === undefined) return headers.upgrade === undefined;
  return readOwnPage(headers) !== null;
}
