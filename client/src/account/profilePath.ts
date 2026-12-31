// The profile page's address, /profile. It opens from the start page as a step in the
// browser's history, so a phone's Back button closes it instead of leaving the game.

const profilePath = '/profile';
const listeners = new Set<() => void>();

function tell(): void {
  for (const listener of listeners) listener();
}

export function subscribeToPath(listener: () => void): () => void {
  if (listeners.size === 0) addEventListener('popstate', tell);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) removeEventListener('popstate', tell);
  };
}

export const isProfilePath = (): boolean => location.pathname === profilePath;

export function openProfile(): void {
  history.pushState({ fromStart: true }, '', profilePath);
  tell();
}

/** Back to where it was opened. Someone who came straight to /profile has nothing to go back to. */
export function closeProfile(startPath: string): void {
  if ((history.state as { fromStart?: boolean } | null)?.fromStart) return history.back();
  history.replaceState(null, '', startPath);
  tell();
}
