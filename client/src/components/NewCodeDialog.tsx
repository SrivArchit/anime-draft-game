import type { Account } from '@anime-draft/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { checkFilled, useAccount } from '../account/useAccount.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { PasswordField } from './TextField.tsx';
import { useAccountAction } from './useAccountAction.ts';

/** For a player who lost the recovery code. The new one then shows in its own window, RecoveryCodeWindow. */
export function NewCodeDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const { renewRecoveryCode, recoveryCode } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [password, setPassword] = useState('');
  const [missing, setMissing] = useState<string | null>(null);
  const ref = useOpenDialog();
  const isAboutPassword = code === 'WRONG_PASSWORD';
  // Done. It closes before the code's window opens, so that the focus can go back to the page after both.
  useEffect(() => void (recoveryCode && ref.current?.close()), [recoveryCode, ref]);

  function submit(event: FormEvent) {
    event.preventDefault();
    const found = checkFilled(password, 'password');
    setMissing(found);
    if (!found) void run(() => renewRecoveryCode(password));
  }

  return (
    <Dialog ref={ref} labelledBy="new-code-title" describedBy="new-code-text" onClose={onClose}>
      <h2 id="new-code-title" tabIndex={-1} className={panelHeading}>
        Get a new recovery code
      </h2>
      <p id="new-code-text" className="mt-3">
        For when you lost the one you saved. The old code then stops working.
      </p>
      <form onSubmit={submit} noValidate>
        {/* So that a password manager knows whose password this is. */}
        <input type="text" autoComplete="username" value={account.username} readOnly hidden />
        <PasswordField id="new-code-password" label="Your password" problem={missing ?? (isAboutPassword ? problem : null)} value={password} onChange={setPassword} autoComplete="current-password" />
        <div className="text-[15px] text-highlight not-empty:mt-3">
          <Problem text={isAboutPassword ? null : problem} />
        </div>
        <div className="mt-5 grid">
          <ActionButton type="submit">{isRunning ? 'Making a code…' : 'Get a new code'}</ActionButton>
        </div>
      </form>
      <div className="mt-3">
        <LinkButton type="button" onClick={() => ref.current?.close()}>
          Cancel
        </LinkButton>
      </div>
    </Dialog>
  );
}
