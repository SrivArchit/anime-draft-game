import type { ToggleEvent } from 'react';

const margin = 8;

/**
 * A popover stands above everything, so it is placed beside its button as it opens: below
 * the button or above it, on the side with more room, lined up on the right. It is never
 * taller than that room. If it needs more, it moves over its button once it is open and
 * takes the window's height, so on a phone held sideways the emoji are never cut off.
 * Only a window too short for the whole panel makes it scroll inside, from its top.
 */
export function placeBeside(event: ToggleEvent<HTMLElement>, button: HTMLElement | null): void {
  const from = button?.getBoundingClientRect();
  if (event.newState !== 'open' || !from) return;
  const panel = event.currentTarget;
  const { style } = panel;
  const height = document.documentElement.clientHeight;
  const roomBelow = height - from.bottom - margin * 2;
  const roomAbove = from.top - margin * 2;
  const isBelow = roomBelow >= roomAbove;
  style.right = `${Math.max(margin, document.documentElement.clientWidth - from.right)}px`;
  style.top = isBelow ? `${from.bottom + margin}px` : 'auto';
  style.bottom = isBelow ? 'auto' : `${height - from.top + margin}px`;
  style.maxHeight = `${isBelow ? roomBelow : roomAbove}px`;
  style.overflowY = 'auto';
  // Measured once it shows. It is hidden until then, so its height isn't known here.
  panel.addEventListener('toggle', () => fitInWindow(panel), { once: true });
}

/** A panel taller than the room beside its button moves over the button, as little as it can. */
function fitInWindow(panel: HTMLElement): void {
  if (!panel.matches(':popover-open') || panel.scrollHeight <= panel.clientHeight) return;
  const height = document.documentElement.clientHeight;
  const needed = panel.offsetHeight - panel.clientHeight + panel.scrollHeight; // with its border
  const tallest = height - margin * 2;
  const { top } = panel.getBoundingClientRect();
  const { style } = panel;
  style.top = `${Math.max(margin, Math.min(top, height - margin - Math.min(needed, tallest)))}px`;
  style.bottom = 'auto';
  style.maxHeight = `${tallest}px`;
}
