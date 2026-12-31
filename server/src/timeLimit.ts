import type { Schedule } from './rooms/roomService.ts';

export class SaveTimeoutError extends Error {
  override name = 'SaveTimeoutError';
}

/** Stops waiting for the database after a while. The work itself may still finish later. */
export function withTimeLimit<Result>(work: Promise<Result>, limitMs: number, schedule: Schedule): Promise<Result> {
  return new Promise((resolve, reject) => {
    const cancel = schedule(() => reject(new SaveTimeoutError()), limitMs);
    void work.then(resolve, reject).finally(cancel);
  });
}
