// The cookie that keeps a player signed in. It holds a random token and nothing else.
//
// HttpOnly: no script on the page can read it. SameSite=Lax: other websites' requests go
// without it. Secure: only over https. The __Host- at the start of the name makes the browser
// refuse it from anywhere but this exact address, over https.

import type { IncomingHttpHeaders } from 'node:http';
import { isThisComputer } from './ownPage.ts';

const secureName = '__Host-anime-draft';
/** Browsers accept a Secure cookie only over https, which this computer doesn't have. */
const localName = 'anime-draft-local';

export type SignInCookie = { token: string; isSecure: boolean };

/** Null if there is none, or none that this server could have set. */
export function readCookie({ cookie = '', host = '' }: IncomingHttpHeaders): SignInCookie | null {
  const find = (name: string) => {
    const text = cookie.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
    const token = text?.slice(name.length + 1);
    return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
  };
  const secure = find(secureName);
  if (secure) return { token: secure, isSecure: true };
  const local = isThisComputer(host.replace(/:\d+$/, '').toLowerCase()) ? find(localName) : null;
  return local ? { token: local, isSecure: false } : null;
}

export function writeCookie({ token, isSecure }: SignInCookie, forMs: number): string {
  const name = isSecure ? secureName : localName;
  const parts = [`${name}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(forMs / 1_000)}`];
  return [...parts, ...(isSecure ? ['Secure'] : [])].join('; ');
}

/** Makes the browser forget it. */
export const clearCookie = (isSecure: boolean): string => writeCookie({ token: '', isSecure }, 0);
