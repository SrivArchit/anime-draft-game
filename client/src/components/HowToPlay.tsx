import { useRef } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';

/** A link that opens the rules in three steps. Escape closes it too: every <dialog> does that. */
export function HowToPlay() {
  const { config } = useRoom();
  const dialog = useRef<HTMLDialogElement>(null);
  const close = () => dialog.current?.close();
  const steps = [
    'A random character appears each turn.',
    'Take one attribute from them for your build.',
    `When everyone has filled all ${config ? `${config.attributes.length} attributes` : 'their attributes'}, the strongest build wins. Ratings stay hidden.`,
  ];

  return (
    <>
      <LinkButton type="button" onClick={() => dialog.current?.showModal()}>
        How to play
      </LinkButton>
      <Dialog ref={dialog} labelledBy="how-to-play">
        <h2 id="how-to-play" className={panelHeading}>
          How to play
        </h2>
        <ol className="mt-4 grid gap-3">
          {steps.map((text, index) => (
            <li key={index} className="grid grid-cols-[32px_1fr] items-start gap-3">
              <span aria-hidden className="grid h-8 place-items-center rounded-[3px] bg-bg-2 font-display text-highlight">
                {index + 1}
              </span>
              <span className="pt-1">{text}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 leading-snug text-text-2">
          Nobody online? “Climb the Tower” is for you alone: build a fighter from random cards, and see how many floors you can clear.
        </p>
        <div className="mt-6 grid">
          <ActionButton type="button" onClick={close}>
            Got it
          </ActionButton>
        </div>
      </Dialog>
    </>
  );
}
