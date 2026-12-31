import type { ComponentProps } from 'react';
import { linkStyle } from './linkStyle.ts';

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
  return <button {...props} className={linkStyle({ isInline, reachesDown })} />;
}
