import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

type DialogProps = {
  ref: RefObject<HTMLDialogElement | null>;
  /** The ID of its heading. */
  labelledBy: string;
  describedBy?: string;
  /** For a grid of pictures. */
  isWide?: boolean;
  /** Only its own button closes it, for something that never shows again. */
  isLocked?: boolean;
  onClose?: () => void;
  children: ReactNode;
};

/**
 * A panel in front of a darkened page. Open it with ref.current.showModal(). Escape
 * closes it, as every <dialog> does, and so does a click outside it.
 */
export function Dialog({ ref, labelledBy, describedBy, isWide = false, isLocked = false, onClose, children }: DialogProps) {
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onClose={onClose}
      closedby={isLocked ? 'none' : undefined}
      // For browsers that don't know closedby yet.
      onCancel={(event) => isLocked && event.preventDefault()}
      // The inner box fills the dialog, so a click on the dialog itself is a click outside.
      onClick={(event) => !isLocked && event.target === event.currentTarget && ref.current?.close()}
      className={`punched m-auto border-0 bg-card p-0 text-left text-text backdrop:bg-bg/80 ${isWide ? 'w-[min(600px,100vw-32px)]' : 'w-[min(440px,100vw-32px)]'}`}
    >
      <div className="px-6 pt-9 pb-6">{children}</div>
    </dialog>
  );
}

/** The heading of a dialog or a panel. */
export const panelHeading = 'm-0 text-[26px] leading-[1.1]';

/**
 * For a dialog that is on the page only while it is open: it opens by itself. With a mouse
 * the first field is ready to type in. On a touch screen that would bring up the keyboard,
 * which covers half of the dialog, so the heading takes the focus there. `step` starts this
 * again when the dialog changes what it shows.
 */
export function useOpenDialog(step = '') {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const field = matchMedia('(pointer: fine)').matches ? dialog.querySelector('input:not([hidden])') : null;
    ((field ?? dialog.querySelector('h2')) as HTMLElement | null)?.focus();
  }, [step]);
  return ref;
}
