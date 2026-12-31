import type { ComponentProps } from 'react';

type LinkButtonProps = ComponentProps<'button'> & {
  /**
   * Inside a line of text. The line stays as tall as its text, and the button still takes a
   * 44px tap: an invisible area around it, which takes no room. It reaches only 8px below the
   * link, because a button or the end of the panel comes right after it, and further up.
   */
  isInline?: boolean;
  /** The same, but its area reaches 20px below: for a link with something close above it and nothing to tap below. */
  reachesDown?: boolean;
};

/** A quieter button that looks like a link. It takes everything that a normal <button> takes. */
export function LinkButton({ isInline = false, reachesDown = false, ...props }: LinkButtonProps) {
  const height = isInline
    ? `relative after:absolute after:inset-x-0 after:h-11 after:content-[''] ${reachesDown ? 'after:-bottom-5' : 'after:-bottom-2'}`
    : 'min-h-8 text-left max-tablet:min-h-11 max-tablet:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';
  return (
    <button
      {...props}
      className={`m-0 cursor-pointer border-0 bg-transparent p-0 font-bold text-highlight underline decoration-2 underline-offset-4 not-disabled:hover:text-text disabled:cursor-not-allowed max-tablet:text-[min(15px,3.75vw)] ${height}`}
    />
  );
}
