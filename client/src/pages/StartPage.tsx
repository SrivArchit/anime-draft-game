import { useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { ActionButton } from '../components/ActionButton.tsx';
import { CardFan } from '../components/CardFan.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { useAction } from '../components/useAction.ts';
import { checkCreate, checkJoin, noProblems, useRoom } from '../room/useRoom.ts';
import { useSpot } from '../scene/useSpot.ts';

export function StartPage() {
  const { isConnected, inviteCode, createRoom, joinRoom } = useRoom();
  const [username, setUsername] = useState('');
  const [roomCode, setRoomCode] = useState(inviteCode);
  const [problems, setProblems] = useState(noProblems);
  const { problem, run } = useAction();

  function create() {
    const found = checkCreate(username);
    setProblems(found);
    if (!found.username) void run(() => createRoom(username));
  }

  // Enter always means Join, so that nobody creates a room by accident.
  function join(event: FormEvent) {
    event.preventDefault();
    const found = checkJoin(roomCode, username);
    setProblems(found);
    if (!found.username && !found.roomCode) void run(() => joinRoom(roomCode, username));
  }

  const { horizon } = useSpot('landing');

  return (
    <div data-designed className="absolute inset-x-0 top-0 min-h-svh">
      <CardFan />
      {/* The sea starts at the horizon, and everything below stands in the middle of it. */}
      <div
        className="relative flex min-h-svh flex-col items-center justify-center px-4 pb-3 text-center"
        style={{ paddingTop: `calc(${horizon * 100}svh + 8px)` }}
      >
        <PageHeading className="text-[min(40px,10.2vw)] text-balance tablet:text-[clamp(44px,7.2vw,72px)]">Anime Attribute Draft</PageHeading>
        <p className="mt-2 text-balance tablet:text-[18px]">
          Draw a character, take one attribute, and build a fighter better than your friends’.
        </p>
        <form onSubmit={join} noValidate className="punched mt-4 w-full max-w-[560px] rounded-[3px] bg-card px-5 pt-7 pb-4 text-left tablet:mt-5 tablet:pb-5">
          <Row
            id="username"
            label="Your name"
            problem={problems.username}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="nickname"
          >
            <ActionButton type="button" disabled={!isConnected} onClick={create}>
              Create room
            </ActionButton>
          </Row>
          <div className="h-3 tablet:h-4" />
          <Row
            id="room-code"
            label="Room code"
            problem={problems.roomCode}
            value={roomCode}
            onChange={(event) => setRoomCode(event.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          >
            <ActionButton type="submit" disabled={!isConnected}>
              Join room
            </ActionButton>
          </Row>
          <div className="text-highlight not-empty:mt-3">
            <Problem text={problem} />
          </div>
        </form>
      </div>
    </div>
  );
}

type RowProps = ComponentProps<'input'> & { id: string; label: string; problem: string | null; children: ReactNode };

/** A field with its button, side by side. On a phone the button goes below. `...input` is everything else, for the <input>. */
function Row({ id, label, problem, children, ...input }: RowProps) {
  return (
    <div className="grid gap-x-3 gap-y-2 tablet:grid-cols-[1fr_150px]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[15px] tablet:col-span-2">
        <label htmlFor={id} className="text-text-2">
          {label}
        </label>
        <div className="text-highlight">
          <Problem id={`${id}-problem`} text={problem} />
        </div>
      </div>
      <input
        {...input}
        id={id}
        aria-invalid={problem !== null}
        aria-describedby={`${id}-problem`}
        className="m-0 h-12 w-full min-w-0 bg-bg-2 text-[18px] font-bold aria-invalid:border-highlight"
      />
      {children}
    </div>
  );
}
