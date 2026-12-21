import { useEffect, useRef, type ReactNode } from 'react';

/** Moves the focus here when a page opens, so a keyboard or a screen reader starts at the top. */
export function PageHeading({ children, className }: { children: ReactNode; className?: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <h1 ref={heading} tabIndex={-1} className={className}>
      {children}
    </h1>
  );
}
