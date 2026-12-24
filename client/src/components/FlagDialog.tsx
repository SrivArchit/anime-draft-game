import type { FlagDirection, RoomState } from '@anime-draft/shared';
import type { RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

type Pick = RoomState['selections'][number];

type FlagDialogProps = {
  ref: RefObject<HTMLDialogElement | null>;
  /** The card that was chosen. Null before the first one. */
  pick: Pick | null;
  attributeName: string;
  /** "your team" or "Rin’s team". */
  team: string;
};

/**
 * "This feels wrong" about one pick, on any team. The server only says that the flag is
 * saved. It never sends a rating, and a flag never changes one by itself.
 */
export function FlagDialog({ ref, pick, attributeName, team }: FlagDialogProps) {
  const { choices, flagPick, isConnected } = useRoom();
  const { problem, run } = useAction();
  const current = pick ? choices?.flags[pick.turnId] : undefined;

  async function choose(direction: FlagDirection | null) {
    if (!pick) return;
    if (await run(() => flagPick(pick.turnId, direction))) ref.current?.close();
  }

  const option = (direction: FlagDirection, label: string) => (
    <ActionButton
      type="button"
      outlined={current !== direction}
      aria-pressed={current === direction}
      disabled={!isConnected}
      onClick={() => void choose(direction)}
    >
      {label}
    </ActionButton>
  );

  return (
    <Dialog ref={ref} labelledBy="flag-title" describedBy="flag-pick">
      <h2 id="flag-title" className={panelHeading}>
        Does this feel wrong?
      </h2>
      <p id="flag-pick" className="mt-3">
        {pick && (
          <>
            <strong>{attributeName}:</strong> {pick.character.name}, on {team}.
          </>
        )}
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        {option('better', 'Should be better')}
        {option('worse', 'Should be worse')}
      </div>
      <div className="text-highlight not-empty:mt-3">
        <Problem text={problem} />
      </div>
      <p className="mt-4 text-[14px] leading-snug text-text-2">Flags help whoever keeps the ratings. They never change a score by themselves.</p>
      <div className="mt-4 flex flex-wrap justify-between gap-x-6 gap-y-2">
        <LinkButton type="button" onClick={() => ref.current?.close()}>
          Close
        </LinkButton>
        {current && (
          <LinkButton type="button" disabled={!isConnected} onClick={() => void choose(null)}>
            Take my flag back
          </LinkButton>
        )}
      </div>
    </Dialog>
  );
}
