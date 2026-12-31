import type { Account } from '@anime-draft/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { checkFilled, checkNewPassword, useAccount } from '../account/useAccount.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { PasswordField } from './TextField.tsx';
import { useAccountAction } from './useAccountAction.ts';

/** Changes the password, or adds the first one to an account made with Google. */
export function PasswordDialog({ account, onDone, onClose }: { account: Account; onDone: () => void; onClose: () => void }) {
  const { changePassword, recoveryCode } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState<{ current: string | null; password: string | null }>({ current: null, password: null });
  // Fixed while it is open: once the first password is saved, the account already has one.
  const [isFirst] = useState(!account.hasPassword);
  const ref = useOpenDialog();
  const isAboutCurrent = code === 'WRONG_PASSWORD';
  const isAboutNew = code === 'WEAK_PASSWORD';
  // The first password comes with a code. This closes before the code's window opens, so that the focus can go back to the page after both.
  useEffect(() => void (recoveryCode && ref.current?.close()), [recoveryCode, ref]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { current: isFirst ? null : checkFilled(current, 'current password'), password: checkNewPassword(password) };
    setWrong(found);
    if (found.current || found.password) return;
    if (!(await run(() => changePassword(isFirst ? null : current, password)))) return;
    ref.current?.close();
    onDone();
  }

  return (
    <Dialog ref={ref} labelledBy="password-title" onClose={onClose}>
      <h2 id="password-title" tabIndex={-1} className={panelHeading}>
        {isFirst ? 'Add a password' : 'Change your password'}
      </h2>
      <p className="mt-3">{isFirst ? 'You can then sign in with your username too, also where Google doesn’t work.' : 'Every other device is signed out.'}</p>
      <form onSubmit={(event) => void submit(event)} noValidate>
        {/* So that a password manager knows whose password this is. */}
        <input type="text" autoComplete="username" value={account.username} readOnly hidden />
        {!isFirst && (
          <PasswordField id="current-password" label="Current password" problem={wrong.current ?? (isAboutCurrent ? problem : null)} value={current} onChange={setCurrent} autoComplete="current-password" />
        )}
        <PasswordField id="new-password" label="New password" hint="At least 8 characters. A few random words are strong and easy to remember." problem={wrong.password ?? (isAboutNew ? problem : null)} value={password} onChange={setPassword} autoComplete="new-password" />
        <div className="text-[15px] text-highlight not-empty:mt-3">
          <Problem text={isAboutCurrent || isAboutNew ? null : problem} />
        </div>
        <div className="mt-5 grid">
          <ActionButton type="submit">{isRunning ? 'Saving…' : 'Save password'}</ActionButton>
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
