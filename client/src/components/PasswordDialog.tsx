import type { Account } from '@anime-draft/shared';
import { useEffect, useState, type FormEvent } from 'react';
import { checkFilled, checkNewPassword, useAccount } from '../account/useAccount.ts';
import { ActionButton } from './ActionButton.tsx';
import { ConfirmGoogle, explainGoogle } from './ConfirmGoogle.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { PasswordField } from './TextField.tsx';
import { useAccountAction } from './useAccountAction.ts';

/** Changes the password, or adds the first one to an account made with Google. Then Google has to confirm it. */
export function PasswordDialog({ account, onDone, onClose }: { account: Account; onDone: () => void; onClose: () => void }) {
  const { changePassword, recoveryCode } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [credential, setCredential] = useState('');
  const [wrong, setWrong] = useState<{ current: string | null; password: string | null; google: string | null }>({ current: null, password: null, google: null });
  // Fixed while it is open: once the first password is saved, the account already has one.
  const [isFirst] = useState(!account.hasPassword);
  const ref = useOpenDialog();
  const isAboutCurrent = code === 'WRONG_PASSWORD';
  const isAboutNew = code === 'WEAK_PASSWORD';
  // The first password comes with a code. This closes before the code's window opens, so that the focus can go back to the page after both.
  useEffect(() => void (recoveryCode && ref.current?.close()), [recoveryCode, ref]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = {
      current: isFirst ? null : checkFilled(current, 'current password'),
      password: checkNewPassword(password),
      google: isFirst && credential === '' ? 'Confirm with Google first.' : null,
    };
    setWrong(found);
    if (found.current || found.password || found.google) return;
    let isAboutGoogle = false;
    const isDone = await run(async () => {
      const result = await changePassword(isFirst ? { credential, password } : { current, password });
      isAboutGoogle = !result.ok && result.code === 'WRONG_GOOGLE';
      return result;
    });
    if (isAboutGoogle) setCredential(''); // so that the player can choose another one
    if (!isDone) return;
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
        {isFirst && (
          <div className="mt-4">
            <ConfirmGoogle credential={credential} onCredential={setCredential} />
          </div>
        )}
        <div className="text-[15px] text-highlight not-empty:mt-3">
          <Problem text={(credential ? null : wrong.google) ?? (isAboutCurrent || isAboutNew ? null : explainGoogle(code, problem))} />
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
