import { useState, type FormEvent } from 'react';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { useAction } from '../components/useAction.ts';
import { checkCreate, checkJoin, noProblems, useRoom } from '../room/useRoom.ts';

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

  return (
    <>
      <PageHeading>Anime Attribute Draft</PageHeading>
      <p>Take turns picking one attribute from a random anime character. The best profile wins.</p>
      <form onSubmit={join} noValidate>
        <p>
          <label htmlFor="username">Your name</label>{' '}
          <input
            id="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="nickname"
            aria-invalid={problems.username !== null}
            aria-describedby="username-problem"
          />
        </p>
        <Problem id="username-problem" text={problems.username} />
        <p>
          <button type="button" disabled={!isConnected} onClick={create}>
            Create room
          </button>
        </p>
        <p>
          <label htmlFor="room-code">Room code</label>{' '}
          <input
            id="room-code"
            value={roomCode}
            onChange={(event) => setRoomCode(event.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={problems.roomCode !== null}
            aria-describedby="room-code-problem"
          />{' '}
          <button type="submit" disabled={!isConnected}>
            Join room
          </button>
        </p>
        <Problem id="room-code-problem" text={problems.roomCode} />
        <Problem text={problem} />
      </form>
    </>
  );
}
