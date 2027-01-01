// The addresses of the pages beside the game: /profile and /daily, which only a signed-in player
// has, and /tower and /privacy, which are for everyone. They open from the start page as a step
// in the browser's history, so a phone's Back button closes them instead of leaving the game.

export type SidePage = 'profile' | 'daily' | 'tower' | 'privacy';
const pages: SidePage[] = ['profile', 'daily', 'tower', 'privacy'];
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

/** Which of them the address bar says. Null for every other address. */
export const readSidePage = (): SidePage | null => pages.find((page) => location.pathname === `/${page}`) ?? null;

export function openPage(page: SidePage): void {
  history.pushState({ fromStart: true }, '', `/${page}`);
  tell();
}

/** Back to where it was opened. Someone who came straight to the address has nothing to go back to. */
export function closePage(startPath: string): void {
  if ((history.state as { fromStart?: boolean } | null)?.fromStart) return history.back();
  history.replaceState(null, '', startPath);
  tell();
}
