import type { AccountErrorCode } from '@anime-draft/shared';
import { useAccount } from '../account/useAccount.ts';
import { GoogleButton } from './GoogleButton.tsx';

/** Asks Google who it is, for something that only the owner may do. Its answer alone does nothing: the window's own button comes after it. */
export function ConfirmGoogle({ credential, onCredential }: { credential: string; onCredential: (credential: string) => void }) {
  const { googleClientId } = useAccount();
  if (!googleClientId) return <p className="text-text-2">Google doesn’t work on this address. Open the game’s main address to do this.</p>;
  return credential ? <p role="status">Google has confirmed that it’s you.</p> : <GoogleButton text="continue_with" onCredential={onCredential} />;
}

/** For an account that Google is connected to already. The server's own text can't say which account it wants. */
export const explainGoogle = (code: AccountErrorCode | null, problem: string | null): string | null =>
  code === 'WRONG_GOOGLE' ? 'That didn’t work. Use the Google account that belongs to this player.' : problem;
