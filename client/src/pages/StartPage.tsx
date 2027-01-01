import type { Account, ErrorCode } from '@anime-draft/shared';
import { useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { openPage, useAccount } from '../account/useAccount.ts';
import { AccountButton } from '../components/AccountButton.tsx';
import { ActionButton } from '../components/ActionButton.tsx';
import { CardHand } from '../components/CardHand.tsx';
import { Divider } from '../components/Divider.tsx';
import { HowToPlay } from '../components/HowToPlay.tsx';
import { LinkButton } from '../components/LinkButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { PlayerPicture } from '../components/PlayerPicture.tsx';
import { FieldProblem, Problem } from '../components/Problem.tsx';
import { SignInWindow } from '../components/SignInWindow.tsx';
import { useAction } from '../components/useAction.ts';
import { checkCreate, checkJoin, noProblems, useRoom } from '../room/useRoom.ts';
import { useSpot } from '../scene/useSpot.ts';

const nameField = 'username';
const codeField = 'room-code';
/** The server's answers that are about who the player is, and about the room code. */
const aboutTheName: (ErrorCode | null)[] = ['USERNAME_TAKEN', 'ACCOUNT_IN_ROOM', 'SIGNED_OUT', 'ACCOUNT_NOT_CHECKED'];
const aboutTheCode: (ErrorCode | null)[] = ['ROOM_NOT_FOUND', 'ROOM_FULL', 'GAME_ALREADY_STARTED'];

export function StartPage() {
  const { isConnected, inviteCode, createRoom, joinRoom, dropInvite } = useRoom();
  const { isOn, account } = useAccount();
  const [isSigningIn, setIsSigningIn] = useState(false);
  /** A signed-in player who wants to be a guest this time, such as when a guest in the room has their name. */
  const [wantsGuest, setWantsGuest] = useState(false);
  const player = wantsGuest ? null : account;
  const [typedName, setTypedName] = useState('');
  const username = player?.username ?? typedName;
  const asGuest = account && wantsGuest ? true : undefined;
  const [typedCode, setTypedCode] = useState('');
  const [problems, setProblems] = useState(noProblems);
  const { problem, code: errorCode, run, forget } = useAction();
  const form = useRef<HTMLFormElement>(null);
  const roomCode = inviteCode || typedCode;

  // Every problem stands next to the field it is about. The rest go to the end of the form.
  const isAboutName = aboutTheName.includes(errorCode);
  const isAboutCode = !inviteCode && aboutTheCode.includes(errorCode); // an invite has no code field
  const nameProblem = problems.username ?? (isAboutName ? problem : null);
  const codeProblem = problems.roomCode ?? (isAboutCode ? problem : null);
  const otherProblem = isAboutName || isAboutCode ? null : problem;

  // On a small screen, or with the keyboard open, a new text can be outside the window.
  // The first one is moved into view last, in case they don't all fit.
  useLayoutEffect(() => {
    const texts = [...(form.current?.querySelectorAll('[role=alert]') ?? [])];
    for (const text of texts.reverse()) text.scrollIntoView({ block: 'nearest' });
  }, [problems, problem]);

  function create() {
    const found = checkCreate(username);
    setProblems(found);
    if (!found.username) void run(() => createRoom(username, asGuest));
  }

  function join() {
    const found = checkJoin(roomCode, username);
    setProblems(found);
    if (!found.username && !found.roomCode) void run(() => joinRoom(roomCode, username, asGuest));
  }

  // The Join button and the Enter key. Enter after a name means Create, the button
  // next to it. With a room code it means Join, so nobody creates a room by accident.
  function submit(event: FormEvent) {
    event.preventDefault();
    if (roomCode === '' && document.activeElement?.id === nameField) create();
    else join();
  }

  /** The normal form, with the code from the link ready to change. */
  function changeCode() {
    const code = inviteCode;
    flushSync(() => {
      dropInvite();
      setTypedCode(code);
      setProblems(noProblems);
    });
    document.getElementById(codeField)?.focus(); // the link it was on is gone
  }

  function playAsGuest(wants: boolean) {
    flushSync(() => {
      setWantsGuest(wants);
      setProblems(noProblems);
      forget();
    });
    document.getElementById(nameField)?.focus(); // the link it was on is gone
  }

  /** Beside the name, whichever way it shows. */
  const mainButton = inviteCode ? (
    <ActionButton type="submit" disabled={!isConnected}>
      Join room
    </ActionButton>
  ) : (
    <ActionButton type="button" disabled={!isConnected} onClick={create}>
      Create room
    </ActionButton>
  );

  const { horizon } = useSpot('landing');

  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <CardHand />
      <AccountButton onSignIn={() => setIsSigningIn(true)} />
      {isSigningIn && <SignInWindow onClose={() => setIsSigningIn(false)} />}
      {/* The sea starts at the horizon, and everything below stands in the middle of it. */}
      <div
        className="relative flex min-h-svh flex-col items-center justify-center px-4 pb-1 text-center"
        style={{ paddingTop: `calc(${horizon * 100}svh + 8px)` }}
      >
        <PageHeading className="text-[min(40px,10.2vw)] text-balance tablet:text-[clamp(44px,7.2vw,58px)]">Anime Attribute Draft</PageHeading>
        <p className="mt-2 text-balance tablet:text-[18px]">
          {inviteCode ? (
            <>
              You’re invited to room <strong className="font-display font-normal text-highlight">{inviteCode}</strong>.{' '}
              {/* The margins cancel the padding, so the link is easy to tap without making the line taller. */}
              <button
                type="button"
                onClick={changeCode}
                className="-my-3 cursor-pointer border-0 bg-transparent px-0 py-3 text-[15px] font-bold whitespace-nowrap text-highlight underline decoration-2 underline-offset-4 hover:text-text"
              >
                Use a different code
              </button>
            </>
          ) : (
            'Draw a character, take one attribute, and build a fighter better than your friends’.'
          )}
        </p>
        <form ref={form} onSubmit={submit} noValidate className="punched mt-3 w-full max-w-[560px] rounded-[3px] bg-card px-5 pt-6 pb-5 text-left">
          {player ? (
            <SignedInAs account={player} problem={isAboutName ? (errorCode === 'USERNAME_TAKEN' ? nameUsedByGuest : problem) : null} onPlayAsGuest={() => playAsGuest(true)}>
              {mainButton}
            </SignedInAs>
          ) : (
            <Field id={nameField} label="Your name" problem={nameProblem} value={typedName} onChange={setTypedName} autoComplete="nickname">
              {mainButton}
            </Field>
          )}
          {wantsGuest && account && (
            <div className="mt-1">
              <LinkButton type="button" onClick={() => playAsGuest(false)}>
                Play as {account.username} instead
              </LinkButton>
            </div>
          )}
          {inviteCode ? (
            <>
              <Divider>or</Divider>
              <div className="grid">
                <ActionButton type="button" outlined disabled={!isConnected} onClick={create}>
                  Create a new room
                </ActionButton>
              </div>
            </>
          ) : (
            <Field id={codeField} label="Have a room code?" isDivider placeholder="Room code" problem={codeProblem} value={typedCode} onChange={setTypedCode} autoComplete="off" autoCapitalize="characters" spellCheck={false}>
              <ActionButton type="submit" outlined disabled={!isConnected}>
                Join room
              </ActionButton>
            </Field>
          )}
          <div className="text-highlight not-empty:mt-3 *:scroll-mb-3">
            <Problem text={otherProblem} />
          </div>
          {/* Someone with an invite has a friend who waits. */}
          {!inviteCode && (
            <div className={`mt-3 ${withButton}`}>
              <span className="self-center leading-tight text-text-2">Nobody online?</span>
              <ActionButton type="button" outlined onClick={() => openPage('tower')}>
                <span className="-mx-2.5 block text-[15px] whitespace-nowrap tablet:text-[16px]">Climb the Tower</span>
              </ActionButton>
            </div>
          )}
        </form>
        <div className="mt-1 flex justify-center gap-x-[min(32px,6vw)] tablet:mt-2">
          <HowToPlay />
          {isOn && (
            <LinkButton type="button" onClick={() => (account ? openPage('daily') : setIsSigningIn(true))}>
              Daily questions
            </LinkButton>
          )}
          <LinkButton type="button" onClick={() => openPage('privacy')}>
            Privacy
          </LinkButton>
        </div>
      </div>
    </div>
  );
}

type FieldProps = Omit<ComponentProps<'input'>, 'onChange'> & {
  id: string;
  label: string;
  /** Draws the label as a divider between this field and the one above it. A phone has no room for it, so there the placeholder says what to type. */
  isDivider?: boolean;
  problem: string | null;
  onChange: (value: string) => void;
  /** The button beside the field. */
  children: ReactNode;
};

/** Something with its button, side by side. Every row of the form has the same two widths. */
const withButton = 'grid grid-cols-[minmax(0,1fr)_128px] gap-x-3 tablet:grid-cols-[minmax(0,1fr)_150px]';

/** A field with its button, side by side. `...input` is everything else, for the <input>. */
function Field({ id, label, isDivider = false, problem, onChange, children, ...input }: FieldProps) {
  const text = <label htmlFor={id}>{label}</label>;
  return (
    <>
      {isDivider ? (
        <>
          <div className="max-tablet:sr-only">
            <Divider>{text}</Divider>
          </div>
          <div aria-hidden className="h-3 tablet:hidden" />
        </>
      ) : (
        <div className="mb-2 text-[15px] text-text-2">{text}</div>
      )}
      <div className={withButton}>
        <input
          {...input}
          id={id}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-problem`}
          className="m-0 h-12 w-full min-w-0 bg-bg-2 text-[18px] font-bold placeholder:text-[16px] placeholder:font-medium placeholder:text-text-2 aria-invalid:border-highlight tablet:placeholder:text-transparent"
        />
        {children}
      </div>
      <FieldProblem id={id} text={problem} />
    </>
  );
}

/** The server's own text is for a guest, who can simply type another name. */
const nameUsedByGuest = 'A guest in that room is using your name.';

type SignedInAsProps = {
  account: Account;
  problem: string | null;
  onPlayAsGuest: () => void;
  /** The button beside the name. */
  children: ReactNode;
};

/** A signed-in player always has the account's name, so it takes the place of the field and is as tall. */
function SignedInAs({ account, problem, onPlayAsGuest, children }: SignedInAsProps) {
  return (
    <>
      <div className="mb-2 text-[15px] text-text-2">Playing as</div>
      <div className={withButton}>
        <div className="flex h-12 items-center gap-3">
          <span className="size-12 shrink-0">
            <PlayerPicture account={account} />
          </span>
          {/* A long name takes up to three lines, so none is ever cut off. */}
          <strong data-player className={`min-w-0 [overflow-wrap:anywhere] ${account.username.length > 8 ? 'text-[14px] leading-[1.1] tablet:text-[18px]' : 'text-[18px] leading-tight'}`}>
            {account.username}
          </strong>
        </div>
        {children}
      </div>
      <FieldProblem id="account" text={problem} />
      {problem !== null && (
        <LinkButton type="button" onClick={onPlayAsGuest}>
          Play as a guest
        </LinkButton>
      )}
    </>
  );
}
