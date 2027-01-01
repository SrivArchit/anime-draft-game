import type { ReactNode } from 'react';
import { closePage, useAccount } from '../account/useAccount.ts';
import { ActionButton } from '../components/ActionButton.tsx';
import { linkStyle } from '../components/linkStyle.ts';
import { PageHeading } from '../components/PageHeading.tsx';

const owner = 'https://github.com/SrivArchit';
const issues = `${owner}/anime-draft-game/issues`;

/**
 * What the game saves and who is involved, for everyone, also without an account. Every
 * sentence here must be true of the code: change this page together with what is saved. The
 * parts about accounts and Google show only where the game has them.
 */
export function PrivacyPage() {
  const { isOn, googleClientId } = useAccount();
  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <div className="relative flex min-h-svh flex-col px-4 pt-[19svh] pb-4 tablet:px-8 tablet:pt-[29svh] short:px-[68px] short:pt-4 desktop:py-8 desktop:pl-[min(4.2vw,64px)]">
        <div data-privacy className="punched w-full rounded-[3px] bg-card px-5 pt-8 pb-5 leading-normal max-desktop:mx-auto max-desktop:max-w-[700px] tablet:px-9 tablet:pb-7 desktop:w-[min(60vw,720px)]">
          <PageHeading className="m-0 text-[26px] tablet:text-[34px]">Privacy</PageHeading>
          <p className="mt-3">
            This is an unofficial fan project, run by Archit (<Out to={owner}>github.com/SrivArchit</Out>). No anime studio or publisher is part of it. There are no ads and no tracking.
          </p>

          <Part title="When you play">
            <li>Each match is saved with your name in it, your picks, your vote and the result, so that it can go on after the server restarts. It is deleted 30 days after it ends.</li>
            <li>A climb in the Tower is saved without your name, so that you can go on after a reload. It is deleted {isOn ? '1 day after a guest’s last move, or 7 days after the last move of a player with an account' : '1 day after your last move'}.</li>
            <li>If you say “This feels wrong” about a pick, that is kept to improve the game, without your name.</li>
            <li>To stop abuse, the server counts requests for each network address (IP). It does so only in its memory, and never saves or logs an address.</li>
            <li>Your browser remembers your seat until you close the tab, and your sound and emoji settings until you clear them. As a guest in the Tower, it also keeps a random key to your climb and your best floor.</li>
          </Part>

          {isOn && (
            <Part title="If you make an account">
              <li>Until you delete the account, the game keeps your username, picture and title, your XP, titles, matches, wins and record in the Tower, and the day you signed up.</li>
              <li>Your password and recovery code are saved only in a scrambled form (a hash). The game can check them, but nobody can read them.</li>
              {googleClientId && <li>If you use Google, the game keeps only an ID from it. Google also sends your name, email address and photo when you sign in, but the game doesn’t save them.</li>}
              <li>For 30 days it keeps which matches gave you XP, and your daily questions with your answers, so that nothing counts twice. After that only totals are left, which don’t say who answered.</li>
              <li>There is one cookie. It only keeps you signed in. The cookie and its entry in the database end about 30 days after your last visit. Your browser also remembers your profile, so that your name shows at once.</li>
            </Part>
          )}

          <Part title="Who else is involved">
            <li>Render runs the server, so every request goes through it.</li>
            <li>MongoDB Atlas stores everything that this page says is saved.</li>
            <li>Cloudinary delivers the pictures of the characters. Your browser loads them from there, so Cloudinary sees your network address.</li>
            {googleClientId && <li>Google draws its own sign-in button. It loads only when a window with that button opens, and Google then knows about it.</li>}
          </Part>

          {isOn && (
            <Part title="Delete your account">
              <li>Sign in, open your profile and choose “Delete my account”. It removes your account, your XP, your daily questions and your climb in the Tower at once, and signs you out everywhere.</li>
              <li>Your old matches then say “Deleted player”. A random number that stood for your account can stay in other players’ XP records for up to 30 days, but it leads to nobody.</li>
            </Part>
          )}

          <h2 className="mt-6 mb-2 text-[20px]">Questions</h2>
          <p>
            Ask on the <Out to={issues}>Issues page on GitHub</Out>. Everyone can read it, so don’t write anything private there.
          </p>

          <div className="mt-6 grid tablet:w-64">
            <ActionButton type="button" onClick={() => closePage('/')}>
              Back to start
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
  );
}

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <>
    <h2 className="mt-6 mb-2 text-[20px]">{title}</h2>
    <ul className="grid list-disc gap-2 pl-5 marker:text-highlight">{children}</ul>
  </>
);

/** Another website, in a tab of its own. */
const Out = ({ to, children }: { to: string; children: ReactNode }) => (
  <a href={to} target="_blank" rel="noopener noreferrer" className={linkStyle({ isInline: true })}>
    {children}
  </a>
);
