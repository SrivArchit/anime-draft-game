import type { Account } from '@anime-draft/shared';
import { useState, type FormEvent } from 'react';
import { checkFilled, useAccount } from '../account/useAccount.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { Divider } from './Divider.tsx';
import { GoogleButton } from './GoogleButton.tsx';
import { Problem } from './Problem.tsx';
import { PasswordField } from './TextField.tsx';
import { useAccountAction } from './useAccountAction.ts';

/** Asks for the password or Google again. Google alone deletes nothing: the last click is always on "Delete my account". */
export function DeleteDialog({ account, onClose }: { account: Account; onClose: () => void }) {
  const { deleteAccount, googleClientId } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [password, setPassword] = useState('');
  const [credential, setCredential] = useState('');
  const [missing, setMissing] = useState<string | null>(null);
  const ref = useOpenDialog();
  const canUseGoogle = account.hasGoogle && googleClientId !== null;
  const isAboutPassword = code === 'WRONG_PASSWORD';

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (credential === '') {
      const found = account.hasPassword ? checkFilled(password, 'password') : 'Confirm with Google first.';
      setMissing(found);
      if (found) return;
    }
    // Once it is deleted, nobody is signed in, and the start page takes over.
    await run(() => deleteAccount(credential ? { credential } : { password }));
    setCredential(''); // Google's answer may have been too old
  }

  return (
    <Dialog ref={ref} labelledBy="delete-title" describedBy="delete-text" onClose={onClose}>
      <h2 id="delete-title" tabIndex={-1} className={panelHeading}>
        Delete your account?
      </h2>
      <p id="delete-text" className="mt-3">
        This removes your username, your picture and your ways to sign in. Your old matches then say “Deleted player”. It can’t be undone.
      </p>
      <form onSubmit={(event) => void submit(event)} noValidate>
        <input type="text" autoComplete="username" value={account.username} readOnly hidden />
        {account.hasPassword && (
          <PasswordField id="delete-password" label="Your password" problem={missing ?? (isAboutPassword ? problem : null)} value={password} onChange={setPassword} autoComplete="current-password" />
        )}
        {canUseGoogle && (
          <div className="mt-4">
            {account.hasPassword && <Divider>or</Divider>}
            {credential ? <p role="status">Google has confirmed that it’s you.</p> : <GoogleButton text="continue_with" onCredential={setCredential} />}
          </div>
        )}
        {!account.hasPassword && !canUseGoogle && <p className="mt-4 text-text-2">Google doesn’t work on this address. Open the game’s main address to do this.</p>}
        <div className="text-[15px] text-highlight not-empty:mt-3">
          <Problem text={isAboutPassword ? null : (problem ?? (account.hasPassword ? null : missing))} />
        </div>
        <div className="mt-6 grid gap-3 tablet:grid-cols-2">
          <ActionButton type="button" onClick={() => ref.current?.close()}>
            Keep my account
          </ActionButton>
          <ActionButton type="submit" outlined>
            {isRunning ? 'Deleting…' : 'Delete my account'}
          </ActionButton>
        </div>
      </form>
    </Dialog>
  );
}
