import { useLayoutEffect, type RefObject } from 'react';

/** A keyboard user whose button goes away would start again at the top of the page. This moves the focus instead. */
export function useNextFocus(box: RefObject<HTMLElement | null>, nextFocus: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const buttons = box.current;
    return () => {
      if (buttons?.contains(document.activeElement)) nextFocus.current?.focus();
    };
  }, [box, nextFocus]);
}
