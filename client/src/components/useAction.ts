import { useRef, useState } from 'react';
import type { ActionResult } from '../room/useRoom.ts';

/**
 * Runs a request and keeps its error text. Clicks are ignored while it waits for
 * the answer. The button isn't disabled for that, because it would lose the focus.
 */
export function useAction() {
  const [problem, setProblem] = useState<string | null>(null);
  const isWaiting = useRef(false);

  async function run(action: () => Promise<ActionResult>): Promise<boolean> {
    if (isWaiting.current) return false;
    isWaiting.current = true;
    setProblem(null);
    const result = await action();
    isWaiting.current = false;
    // The turn ended first. The new state already shows the server's pick.
    if (!result.ok && result.code !== 'TURN_ENDED') setProblem(result.message);
    return result.ok;
  }

  return { problem, run };
}
