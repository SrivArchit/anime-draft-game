import { useRef, useState } from 'react';
import type { ErrorCode } from '@anime-draft/shared';
import type { ActionResult } from '../room/useRoom.ts';

/**
 * Runs a request and keeps its error text. Clicks are ignored while it waits for
 * the answer. The button isn't disabled for that, because it would lose the focus.
 */
export function useAction() {
  const [problem, setProblem] = useState<{ code: ErrorCode | null; message: string } | null>(null);
  const isWaiting = useRef(false);

  async function run(action: () => Promise<ActionResult>): Promise<boolean> {
    if (isWaiting.current) return false;
    isWaiting.current = true;
    setProblem(null);
    const result = await action();
    isWaiting.current = false;
    // The turn ended first. The new state already shows the server's pick.
    if (!result.ok && result.code !== 'TURN_ENDED') setProblem(result);
    return result.ok;
  }

  return { problem: problem?.message ?? null, code: problem?.code ?? null, run };
}
