import { openPage, useAccount } from '../account/useAccount.ts';
import { PlayerPicture } from './PlayerPicture.tsx';

/**
 * On the start page: "Sign in", or the player's picture and name, which open the profile. At
 * the top left on a phone, so that a long name has room, and beside the sound button on
 * everything larger. On a phone held sideways the cards leave room for the picture only.
 */
export function AccountButton({ onSignIn }: { onSignIn: () => void }) {
  const { isOn, account } = useAccount();
  if (!isOn) return null;
  return (
    <button
      type="button"
      data-account
      aria-label={account ? `${account.username}, your profile` : undefined}
      onClick={account ? () => openPage('profile') : onSignIn}
      className={`absolute top-3 left-3 z-10 m-0 flex h-11 max-w-[calc(100vw-80px)] cursor-pointer items-center gap-2 rounded-[3px] border border-line bg-card py-0 text-[15px] font-bold text-text hover:border-line-2 tablet:right-[68px] tablet:left-auto short:right-auto short:left-3 ${account ? 'pr-3 pl-1.5 short:px-1.5' : 'px-3'}`}
    >
      {account ? (
        <>
          <span className="size-8 shrink-0">
            <PlayerPicture account={account} />
          </span>
          <span className="truncate short:hidden">{account.username}</span>
        </>
      ) : (
        'Sign in'
      )}
    </button>
  );
}
