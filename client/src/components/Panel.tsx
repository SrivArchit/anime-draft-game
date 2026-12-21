import type { ReactNode } from 'react';

/** A card in the middle of the window, for a page that has only a message. */
export function Panel({ children }: { children: ReactNode }) {
  return (
    <div data-designed className="absolute inset-x-0 top-0 grid min-h-svh place-items-center p-4">
      <div className="punched w-full max-w-[440px] rounded-[3px] bg-card px-6 pt-9 pb-6">{children}</div>
    </div>
  );
}
