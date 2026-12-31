import type { ReactNode } from 'react';

/** A line with a few words in the middle. */
export const Divider = ({ children }: { children: ReactNode }) => (
  <div className="my-3 flex items-center gap-3 text-[15px] text-text-2 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
    {children}
  </div>
);
