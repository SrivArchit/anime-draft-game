import type { RoomState } from '@anime-draft/shared';
import { useRef } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

/** Leaving costs something only during a match. Otherwise there is nothing to warn about. */
export function findLeaveWarning({ status, selections, attributes }: RoomState, myId: string): string | null {
  if (status !== 'in_progress') return null;
  const picks = selections.filter(({ playerId }) => playerId === myId).length;
  return picks === attributes.length
    ? "You'll still be ranked, but you can't come back to see the results."
    : "You'll forfeit and can't come back.";
}

/** With a warning, it asks first. */
export function LeaveButton({ label, warning = null }: { label: string; warning?: string | null }) {
  const { leave, isConnected } = useRoom();
  const { problem, run } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <LinkButton
        type="button"
        disabled={!isConnected}
        onClick={() => (warning === null ? void run(leave) : dialog.current?.showModal())}
      >
        {label}
      </LinkButton>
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
