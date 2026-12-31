import { formatRecoveryCode } from '@anime-draft/shared';
import { useRef, useState } from 'react';
import { useAccount } from '../account/useAccount.ts';
import { copyText } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';

/**
 * A new recovery code, the only time it ever shows. So Escape and a click outside don't close
 * it, only the button that says it's saved.
 */
export function RecoveryCodeWindow({ code }: { code: string }) {
  const { forgetRecoveryCode, account, googleClientId } = useAccount();
  const [copied, setCopied] = useState<boolean | null>(null);
  const ref = useOpenDialog(code);
  const isSaved = useRef(false);
  const text = formatRecoveryCode(code);

  function close() {
    isSaved.current = true;
    ref.current?.close();
  }

  /** Some browsers close every dialog when Escape is pressed twice. This one then opens again. */
  function handleClose() {
    if (isSaved.current) forgetRecoveryCode();
    else ref.current?.showModal();
  }

  return (
    <Dialog ref={ref} labelledBy="code-title" describedBy="code-text" isLocked onClose={handleClose}>
      <h2 id="code-title" tabIndex={-1} className={panelHeading}>
        Save your recovery code
      </h2>
      <p id="code-text" className="mt-3">
        If you forget your password, this code is the only way back into your account. It shows only this once, so write it down or save it now.
      </p>
      {googleClientId && account && !account.hasGoogle && (
        <p className="mt-2 text-[15px] text-text-2">You can also connect Google on your profile. Then you can always get in without the password.</p>
      )}
      {/* Two groups on a line. The dashes are part of the text, for anyone who copies it by hand. */}
      <p data-code className="mt-4 grid grid-cols-2 justify-items-center gap-y-1 rounded-[3px] border border-line bg-bg-2 px-2 py-4 font-display text-[clamp(24px,7.6vw,32px)] leading-[1.15] text-highlight select-all">
        {text.split(/(?<=-)/).map((group) => (
          <span key={group}>{group}</span>
        ))}
      </p>
      <p role="status" className="mt-2 min-h-6 text-[15px]">
        {copied === true && 'Code copied.'}
        {copied === false && 'Your browser blocked copying. Write the code down.'}
      </p>
      <div className="mt-2 grid gap-3 tablet:grid-cols-2">
        <ActionButton type="button" outlined onClick={() => void copyText(text).then(setCopied)}>
          Copy code
        </ActionButton>
        <ActionButton type="button" onClick={close}>
          I’ve saved it
        </ActionButton>
      </div>
    </Dialog>
  );
}
