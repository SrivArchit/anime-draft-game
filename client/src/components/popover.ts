import type { ToggleEvent } from 'react';

const margin = 8;

/**
 * A popover stands above everything, so it is placed beside its button as it opens: below
 * the button, or above it in the lower half of the window, lined up on the right. It is
 * never taller than the room on that side. A long one, such as the sound panel with the
 * emoji on a phone, scrolls inside.
 */
export function placeBeside(event: ToggleEvent<HTMLElement>, button: HTMLElement | null): void {
  const from = button?.getBoundingClientRect();
  if (event.newState !== 'open' || !from) return;
  const { style } = event.currentTarget;
  const height = document.documentElement.clientHeight;
  const isBelow = from.bottom < height / 2;
  style.right = `${Math.max(margin, document.documentElement.clientWidth - from.right)}px`;
  style.top = isBelow ? `${from.bottom + margin}px` : 'auto';
  style.bottom = isBelow ? 'auto' : `${height - from.top + margin}px`;
  style.maxHeight = `${(isBelow ? height - from.bottom : from.top) - margin * 2}px`;
  style.overflowY = 'auto';
}
