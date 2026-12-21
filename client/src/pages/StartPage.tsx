import type { ErrorCode } from '@anime-draft/shared';
import { useLayoutEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ActionButton } from '../components/ActionButton.tsx';
import { CardHand } from '../components/CardHand.tsx';
import { HowToPlay } from '../components/HowToPlay.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { useAction } from '../components/useAction.ts';
import { checkCreate, checkJoin, noProblems, useRoom } from '../room/useRoom.ts';
import { useSpot } from '../scene/useSpot.ts';

const nameField = 'username';
const codeField = 'room-code';
/** The server's answers that are about the room code. */
const aboutTheCode: (ErrorCode | null)[] = ['ROOM_NOT_FOUND', 'ROOM_FULL', 'GAME_ALREADY_STARTED'];

export function StartPage() {
  const { isConnected, inviteCode, createRoom, joinRoom, dropInvite } = useRoom();
  const [username, setUsername] = useState('');
  const [typedCode, setTypedCode] = useState('');
  const [problems, setProblems] = useState(noProblems);
  const { problem, code: errorCode, run } = useAction();
  const form = useRef<HTMLFormElement>(null);
  const roomCode = inviteCode || typedCode;

  // Every problem stands next to the field it is about. The rest go to the end of the form.
  const isAboutName = errorCode === 'USERNAME_TAKEN';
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
    if (!found.username) void run(() => createRoom(username));
  }

  function join() {
    const found = checkJoin(roomCode, username);
    setProblems(found);
    if (!found.username && !found.roomCode) void run(() => joinRoom(roomCode, username));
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

  const { horizon } = useSpot('landing');

  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <CardHand />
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
          <Field id={nameField} label="Your name" problem={nameProblem} value={username} onChange={setUsername} autoComplete="nickname">
            {inviteCode ? (
              <ActionButton type="submit" disabled={!isConnected}>
                Join room
              </ActionButton>
            ) : (
              <ActionButton type="button" disabled={!isConnected} onClick={create}>
                Create room
              </ActionButton>
            )}
          </Field>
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
            <Field id={codeField} label="Have a room code?" isDivider problem={codeProblem} value={typedCode} onChange={setTypedCode} autoComplete="off" autoCapitalize="characters" spellCheck={false}>
              <ActionButton type="submit" outlined disabled={!isConnected}>
                Join room
              </ActionButton>
            </Field>
          )}
          <div className="text-highlight not-empty:mt-3 *:scroll-mb-3">
            <Problem text={otherProblem} />
          </div>
        </form>
        <div className="mt-1 tablet:mt-2">
          <HowToPlay />
        </div>
      </div>
    </div>
  );
}

type FieldProps = Omit<ComponentProps<'input'>, 'onChange'> & {
  id: string;
  label: string;
  /** Draws the label as a divider between this field and the one above it. */
  isDivider?: boolean;
  problem: string | null;
  onChange: (value: string) => void;
  /** The button beside the field. */
  children: ReactNode;
};

/** A field with its button, side by side. `...input` is everything else, for the <input>. */
function Field({ id, label, isDivider = false, problem, onChange, children, ...input }: FieldProps) {
  const text = <label htmlFor={id}>{label}</label>;
  return (
    <>
      {isDivider ? <Divider>{text}</Divider> : <div className="mb-2 text-[15px] text-text-2">{text}</div>}
      <div className="grid grid-cols-[minmax(0,1fr)_128px] gap-x-3 tablet:grid-cols-[minmax(0,1fr)_150px]">
        <input
          {...input}
          id={id}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={problem !== null}
          aria-describedby={`${id}-problem`}
          className="m-0 h-12 w-full min-w-0 bg-bg-2 text-[18px] font-bold aria-invalid:border-highlight"
        />
        {children}
      </div>
      <FieldProblem id={id} text={problem} />
    </>
  );
}

/** What is wrong with the field above it. When it moves into view, the margins bring the field along. */
const FieldProblem = ({ id, text }: { id: string; text: string | null }) => (
  <div className="text-[15px] text-highlight not-empty:mt-2 *:scroll-mt-20 *:scroll-mb-3">
    <Problem id={`${id}-problem`} text={text} />
  </div>
);

/** A line with a few words in the middle. */
const Divider = ({ children }: { children: ReactNode }) => (
  <div className="my-3 flex items-center gap-3 text-[15px] text-text-2 before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
    {children}
  </div>
);
