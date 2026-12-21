import type { ReactNode, RefObject } from 'react';

type DialogProps = {
  ref: RefObject<HTMLDialogElement | null>;
  /** The ID of its heading. */
  labelledBy: string;
  describedBy?: string;
  children: ReactNode;
};

/**
 * A panel in front of a darkened page. Open it with ref.current.showModal(). Escape
 * closes it, as every <dialog> does, and so does a click outside it.
 */
export function Dialog({ ref, labelledBy, describedBy, children }: DialogProps) {
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      // The inner box fills the dialog, so a click on the dialog itself is a click outside.
      onClick={(event) => event.target === event.currentTarget && ref.current?.close()}
      className="punched m-auto w-[min(440px,100vw-32px)] border-0 bg-card p-0 text-left text-text backdrop:bg-bg/80"
    >
      <div className="px-6 pt-9 pb-6">{children}</div>
    </dialog>
  );
}

/** The heading of a dialog or a panel. */
export const panelHeading = 'm-0 text-[26px] leading-[1.1]';
