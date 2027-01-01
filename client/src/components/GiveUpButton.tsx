import { useRef } from 'react';
import { useTower } from '../tower/useTower.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

/** Ends the climb, after it has asked. Leaving the page needs no question: the climb waits. */
export function GiveUpButton() {
  const { giveUp } = useTower();
  const { problem, run } = useAction<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <LinkButton type="button" onClick={() => dialog.current?.showModal()}>
        Give up
      </LinkButton>
      <Dialog ref={dialog} labelledBy="give-up-title" describedBy="give-up-text">
        <h2 id="give-up-title" className={panelHeading}>
          Give up this climb?
        </h2>
        <p id="give-up-text" className="mt-3">
          It ends here, and you keep what you reached. To take a break, just close the page: your climb waits for you.
        </p>
        <div className="text-highlight not-empty:mt-3">
          <Problem text={problem} />
        </div>
        <div className="mt-6 grid grid-cols-2 gap-3">
          <ActionButton type="button" onClick={() => dialog.current?.close()}>
            Keep climbing
          </ActionButton>
          <ActionButton type="button" outlined onClick={() => void run(giveUp)}>
            Give up
          </ActionButton>
        </div>
      </Dialog>
    </>
  );
}
