import { sessionSchema, type Session } from '@anime-draft/shared';

// sessionStorage belongs to one tab. So it survives a refresh, and each tab can be
// a different player. The session holds the secret token: never show or log it.

const key = 'anime-draft-session';

export function loadSession(storage: Storage): Session | null {
  try {
    return sessionSchema.parse(JSON.parse(storage.getItem(key) ?? 'null'));
  } catch {
    return null; // nothing saved, or something that isn't a session
  }
}

export const saveSession = (storage: Storage, session: Session): void => storage.setItem(key, JSON.stringify(session));

export const deleteSession = (storage: Storage): void => storage.removeItem(key);
