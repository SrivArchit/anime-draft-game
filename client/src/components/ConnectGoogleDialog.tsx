import type { Account } from '@anime-draft/shared';
import { useState, type FormEvent } from 'react';
import { checkFilled, useAccount } from '../account/useAccount.ts';
import { ActionButton } from './ActionButton.tsx';
import { ConfirmGoogle } from './ConfirmGoogle.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { PasswordField } from './TextField.tsx';
import { useAccountAction } from './useAccountAction.ts';

/** Adds Google as a second way in. It asks for the password, or anyone at a signed-in device could add their own. */
export function ConnectGoogleDialog({ account, onDone, onClose }: { account: Account; onDone: () => void; onClose: () => void }) {
  const { connectGoogle } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [password, setPassword] = useState('');
  const [credential, setCredential] = useState('');
  const [missing, setMissing] = useState<{ password: string | null; google: string | null }>({ password: null, google: null });
  const ref = useOpenDialog();
  const isAboutPassword = code === 'WRONG_PASSWORD';

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = { password: checkFilled(password, 'password'), google: credential === '' ? 'Choose your Google account first.' : null };
    setMissing(found);
    if (found.password || found.google) return;
    let isAboutGoogle = false;
    const isDone = await run(async () => {
      const result = await connectGoogle(credential, password);
      isAboutGoogle = !result.ok && (result.code === 'WRONG_GOOGLE' || result.code === 'GOOGLE_TAKEN');
      return result;
    });
    if (isAboutGoogle) setCredential(''); // so that the player can choose another one
    if (!isDone) return;
    ref.current?.close();
    onDone();
  }

  return (
    <Dialog ref={ref} labelledBy="connect-title" describedBy="connect-text" onClose={onClose}>
      <h2 id="connect-title" tabIndex={-1} className={panelHeading}>
        Connect Google
      </h2>
      <p id="connect-text" className="mt-3">
        You can then sign in without your password. The game gets only an ID from Google, not your name, email or photo.
      </p>
      <form onSubmit={(event) => void submit(event)} noValidate>
        {/* So that a password manager knows whose password this is. */}
        <input type="text" autoComplete="username" value={account.username} readOnly hidden />
        <PasswordField id="connect-password" label="Your password" problem={missing.password ?? (isAboutPassword ? problem : null)} value={password} onChange={setPassword} autoComplete="current-password" />
        <div className="mt-4">
          <ConfirmGoogle credential={credential} onCredential={setCredential} />
        </div>
        <div className="text-[15px] text-highlight not-empty:mt-3">
          <Problem text={(credential ? null : missing.google) ?? (isAboutPassword ? null : problem)} />
        </div>
        <div className="mt-5 grid">
          <ActionButton type="submit">{isRunning ? 'Connecting…' : 'Connect Google'}</ActionButton>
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
