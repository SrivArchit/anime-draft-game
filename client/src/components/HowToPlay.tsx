import { useRef } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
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
      <dialog
        ref={dialog}
        aria-labelledby="how-to-play"
        // The inner box fills the dialog, so a click on the dialog itself is a click outside.
        onClick={(event) => event.target === event.currentTarget && close()}
        className="punched m-auto w-[min(440px,100vw-32px)] border-0 bg-card p-0 text-left backdrop:bg-bg/80"
      >
        <div className="px-6 pt-9 pb-6">
          <h2 id="how-to-play" className="m-0 text-[26px]">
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
          <div className="mt-6 grid">
            <ActionButton type="button" onClick={close}>
              Got it
            </ActionButton>
          </div>
        </div>
      </dialog>
    </>
  );
}
