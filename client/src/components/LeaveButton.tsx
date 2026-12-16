import { useRef } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

/** With a warning, it asks first. */
export function LeaveButton({ label, warning = null }: { label: string; warning?: string | null }) {
  const { leave, isConnected } = useRoom();
  const { problem, run } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        disabled={!isConnected}
        onClick={() => (warning === null ? void run(leave) : dialog.current?.showModal())}
      >
        {label}
      </button>
      {warning === null && <Problem text={problem} />}
      {warning !== null && (
        <dialog ref={dialog} aria-labelledby="leave-title" aria-describedby="leave-warning">
          <h2 id="leave-title">Leave the match?</h2>
          <p id="leave-warning">{warning}</p>
          <Problem text={problem} />
          <button type="button" onClick={() => dialog.current?.close()}>
            Stay
          </button>{' '}
          <button type="button" disabled={!isConnected} onClick={() => void run(leave)}>
            Leave
          </button>
        </dialog>
      )}
    </>
  );
}
