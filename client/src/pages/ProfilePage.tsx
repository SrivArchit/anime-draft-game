import type { Account } from '@anime-draft/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { closePage, useAccount } from '../account/useAccount.ts';
import { ActionButton } from '../components/ActionButton.tsx';
import { ConnectGoogleDialog } from '../components/ConnectGoogleDialog.tsx';
import { DeleteDialog } from '../components/DeleteDialog.tsx';
import { LinkButton } from '../components/LinkButton.tsx';
import { NewCodeDialog } from '../components/NewCodeDialog.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { PasswordDialog } from '../components/PasswordDialog.tsx';
import { PictureDialog } from '../components/PictureDialog.tsx';
import { PlayerPicture } from '../components/PlayerPicture.tsx';
import { Problem } from '../components/Problem.tsx';
import { LevelPart, RecordPart, TitlesPart } from '../components/Progress.tsx';
import { useAccountAction } from '../components/useAccountAction.ts';
import { describeBadge } from '../components/xp.ts';
import { useRoom } from '../room/useRoom.ts';

/** Whoever knew the old password could have got a recovery code with it, or connected their own Google account. Both would still work. */
const passwordChanged = 'Your password is changed. Every other device is signed out. If someone else knew the old one, get a new recovery code too.';
const aboutGoogle = 'If you didn’t connect Google yourself, disconnect it.';

/**
 * Only the player sees it. Its panel stands where the lobby's does and is as wide, and so does
 * the moon behind it. From 680px, the titles stand beside the matches and the ways to sign in.
 */
export function ProfilePage({ account }: { account: Account }) {
  const { config } = useRoom();
  const { googleClientId, refresh, signOut, signOutEverywhere, disconnectGoogle } = useAccount();
  const { problem, run } = useAccountAction();
  const [open, setOpen] = useState<'picture' | 'password' | 'new-code' | 'google' | 'delete' | null>(null);
  const [news, setNews] = useState('');
  const { username, picture, hasPassword, hasGoogle, level, title, titles, secretTitle, record, tower } = account;

  // The XP of a match can come after its player has left the room.
  useEffect(() => void refresh(), [refresh]);

  async function change(action: Parameters<typeof run>[0], done: string) {
    setNews('');
    if (await run(action)) setNews(done);
  }

  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <div className="relative flex min-h-svh flex-col px-4 pt-[19svh] pb-4 tablet:px-8 tablet:pt-[29svh] short:px-[68px] short:pt-4 desktop:justify-center desktop:py-2 desktop:pl-[min(4.2vw,64px)]">
        <div data-profile className="punched @container w-full rounded-[3px] bg-card px-5 pt-8 pb-5 max-desktop:mx-auto max-desktop:max-w-[700px] tablet:px-9 tablet:pb-7 desktop:w-[min(60vw,850px)] desktop:pt-7 desktop:pb-4">
          <div className={sideBySide}>
            <div className="flex items-center gap-4 tablet:gap-6">
              <div className="size-24 shrink-0 border border-line-2 tablet:size-28">
                <PlayerPicture account={account} />
              </div>
              <div className="min-w-0">
                <PageHeading className="m-0 text-[clamp(20px,6.4vw,34px)] leading-[1.15] [overflow-wrap:anywhere] @min-[680px]:text-[26px]">{username}</PageHeading>
                {/* As the others see it by the name, in the lobby and on the results. */}
                <p data-badge className="mt-1 leading-tight empty:hidden">
                  {describeBadge(config, { rank: level.rank, title, secretTitle })}
                </p>
                <div className="mt-1">
                  <LinkButton type="button" onClick={() => setOpen('picture')}>
                    {picture ? 'Change picture' : 'Choose a picture'}
                  </LinkButton>
                  {picture && <span className="sr-only">Now it’s {picture.name}.</span>}
                </div>
              </div>
            </div>
            <LevelPart level={level} />
          </div>

          <div className={sideBySide}>
            <TitlesPart title={title} titles={titles} secretTitle={secretTitle} />
            <div>
              <RecordPart record={record} tower={tower} />
              <h2 className="mt-6 mb-2 text-[20px] desktop:mt-5">Ways to sign in</h2>
              <ul>
                <Way name="Password" state={hasPassword ? 'Set' : 'Not set'}>
                  <LinkButton type="button" onClick={() => setOpen('password')}>
                    {hasPassword ? 'Change password' : 'Add a password'}
                  </LinkButton>
                </Way>
                {hasPassword && (
                  <Way name="Recovery code">
                    <LinkButton type="button" onClick={() => setOpen('new-code')}>
                      New recovery code
                    </LinkButton>
                  </Way>
                )}
                {(hasGoogle || googleClientId) && (
                  <Way name="Google" state={hasGoogle ? 'Connected' : 'Not connected'}>
                    {hasGoogle && hasPassword && (
                      <LinkButton type="button" onClick={() => void change(disconnectGoogle, 'Google is disconnected.')}>
                        Disconnect
                      </LinkButton>
                    )}
                    {hasGoogle && !hasPassword && <span className="text-[15px] text-text-2">Your only way in</span>}
                    {!hasGoogle && (
                      <LinkButton type="button" onClick={() => setOpen('google')}>
                        Connect Google
                      </LinkButton>
                    )}
                  </Way>
                )}
              </ul>
            </div>
          </div>

          <p role="status" className="text-[15px] not-empty:mt-3">
            {news}
          </p>
          <div className="text-[15px] text-highlight not-empty:mt-3">
            <Problem text={problem} />
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 desktop:mt-4">
            <ActionButton type="button" onClick={() => closePage('/')}>
              Back to start
            </ActionButton>
            <ActionButton type="button" outlined onClick={() => void run(signOut)}>
              Sign out
            </ActionButton>
          </div>
          <div className="mt-3 flex flex-wrap justify-between gap-x-6 desktop:mt-1">
            <LinkButton type="button" onClick={() => void run(signOutEverywhere)}>
              Sign out everywhere
            </LinkButton>
            <LinkButton type="button" onClick={() => setOpen('delete')}>
              Delete my account
            </LinkButton>
          </div>
        </div>
      </div>
      {open === 'picture' && <PictureDialog current={picture?.characterId ?? null} onClose={() => setOpen(null)} />}
      {open === 'password' && (
        <PasswordDialog
          account={account}
          onDone={() => setNews(!hasPassword ? 'Your password is saved.' : hasGoogle ? `${passwordChanged} ${aboutGoogle}` : passwordChanged)}
          onClose={() => setOpen(null)}
        />
      )}
      {open === 'new-code' && <NewCodeDialog account={account} onClose={() => setOpen(null)} />}
      {open === 'google' && <ConnectGoogleDialog account={account} onDone={() => setNews('Google is connected.')} onClose={() => setOpen(null)} />}
      {open === 'delete' && <DeleteDialog account={account} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Two parts beside each other in a wide panel, and below each other in any other. */
const sideBySide = '@min-[680px]:grid @min-[680px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @min-[680px]:gap-x-10';

/** One way to sign in: its name, whether it is there, and what the player can do about it. */
const Way = ({ name, state, children }: { name: string; state?: string; children: ReactNode }) => (
  <li className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 border-t border-line py-1 last:border-b">
    <span className="py-1">
      <strong>{name}</strong> {state && <span className="ml-2 text-[15px] text-text-2">{state}</span>}
    </span>
    {children}
  </li>
);
