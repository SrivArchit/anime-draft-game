import type { RoomState } from '@anime-draft/shared';
import { useRef, type ReactNode } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

/** Leaving costs something only during a match. Otherwise there is nothing to warn about. */
export function findLeaveWarning({ status, selections, attributes }: RoomState, myId: string): string | null {
  if (status !== 'in_progress') return null;
  const picks = selections.filter(({ playerId }) => playerId === myId).length;
  return picks === attributes.length
    ? 'You’ll still be ranked, but you can’t come back to see the results.'
    : 'You’ll forfeit and can’t come back.';
}

type LeaveButtonProps = {
  label: ReactNode;
  warning?: string | null;
  /** A button with an outline instead of a link. */
  isOutlined?: boolean;
};

/** With a warning, it asks first. Stay is the first button, so Enter never leaves by accident. */
export function LeaveButton({ label, warning = null, isOutlined = false }: LeaveButtonProps) {
  const { leave, isConnected } = useRoom();
  const { problem, run } = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  const open = () => (warning === null ? void run(leave) : dialog.current?.showModal());

  return (
    <>
      {isOutlined ? (
        <ActionButton type="button" outlined disabled={!isConnected} onClick={open}>
          {label}
        </ActionButton>
      ) : (
        <LinkButton type="button" disabled={!isConnected} onClick={open}>
          {label}
        </LinkButton>
      )}
      {warning === null && <Problem text={problem} />}
      {warning !== null && (
        <Dialog ref={dialog} labelledBy="leave-title" describedBy="leave-warning">
          <h2 id="leave-title" className={panelHeading}>
            Leave the match?
          </h2>
          <p id="leave-warning" className="mt-3">
            {warning}
          </p>
          <div className="text-highlight not-empty:mt-3">
            <Problem text={problem} />
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3">
            <ActionButton type="button" onClick={() => dialog.current?.close()}>
              Stay
            </ActionButton>
            <ActionButton type="button" outlined disabled={!isConnected} onClick={() => void run(leave)}>
              Leave
            </ActionButton>
          </div>
        </Dialog>
      )}
    </>
  );
}
