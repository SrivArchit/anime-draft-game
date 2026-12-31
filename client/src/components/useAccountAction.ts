import type { AccountErrorCode } from '@anime-draft/shared';
import { useState } from 'react';
import type { AccountResult } from '../account/useAccount.ts';
import { useAction } from './useAction.ts';

/** useAction for a request about an account. Checking a password takes a moment, so `isRunning` lets the button say so. */
export function useAccountAction() {
  const { problem, code, run: runOnce } = useAction<AccountErrorCode>();
  const [isRunning, setIsRunning] = useState(false);

  async function run(action: () => Promise<AccountResult>): Promise<boolean> {
    if (isRunning) return false;
    setIsRunning(true);
    const isDone = await runOnce(action);
    setIsRunning(false);
    return isDone;
  }

  return { problem, code, isRunning, run };
}
