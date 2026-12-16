import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { NoticeText } from '../components/NoticeText.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { Profiles } from '../components/Profiles.tsx';
import { useAction } from '../components/useAction.ts';
import { useRoom, useSecondsLeft } from '../room/useRoom.ts';

type Turn = NonNullable<RoomState['turn']>;

const leaveWarnings = {
  stillPicking: "You'll forfeit and can't come back.",
  allPicked: "You'll still be ranked, but you can't come back to see the results.",
};

export function DraftPage({ state, turn, myId }: { state: RoomState; turn: Turn; myId: string }) {
  const { isConnected } = useRoom();
  const turnHeading = useRef<HTMLHeadingElement>(null);

  const { character } = turn;
  const isMyTurn = turn.playerId === myId;
  const player = state.players.find(({ playerId }) => playerId === turn.playerId);
  const myPicks = state.selections.filter(({ playerId }) => playerId === myId).length;
  const hasAllPicks = myPicks === state.attributes.length;

  return (
    <>
      <PageHeading>Draft</PageHeading>
      <div role="status">
        <h2 ref={turnHeading} tabIndex={-1}>
          {isMyTurn ? 'Your turn' : `${player?.username}'s turn`}: {character.name}
        </h2>
      </div>
      <p>From {character.anime}</p>
      {isConnected && <TimeLeft turn={turn} username={player?.username ?? ''} />}
      <img key={character.imageUrl} src={character.imageUrl} alt={character.name} width="180" height="240" />

      {/* The key gives every turn new buttons, without the last turn's error. */}
      {isMyTurn && <PickButtons key={turn.turnId} state={state} turn={turn} nextFocus={turnHeading} />}
      {hasAllPicks && <p>You have picked everything. Wait here for the results.</p>}
      <NoticeText />

      <h2>Profiles</h2>
      <Profiles state={state} myId={myId} />
      <LeaveButton label="Leave match" warning={hasAllPicks ? leaveWarnings.allPicked : leaveWarnings.stillPicking} />
    </>
  );
}

type PickButtonsProps = { state: RoomState; turn: Turn; nextFocus: RefObject<HTMLElement | null> };

function PickButtons({ state, turn, nextFocus }: PickButtonsProps) {
  const { isConnected, pick } = useRoom();
  const { problem, run } = useAction();
  const section = useRef<HTMLElement>(null);

  // The buttons go away with the turn. If one had the focus, a keyboard user
  // would start again at the top of the page, so the focus moves to the heading.
  useLayoutEffect(() => {
    const buttons = section.current;
    return () => {
      if (buttons?.contains(document.activeElement)) nextFocus.current?.focus();
    };
  }, [nextFocus]);

  return (
    <section ref={section} aria-label="Pick one attribute">
      <h3>Pick one attribute</h3>
      {/* These stay active at 0 seconds, because the server still accepts a pick for a moment. */}
      <ul>
        {state.attributes
          .filter(({ key }) => turn.availableAttributes.includes(key))
          .map(({ key, name, description }) => (
            <li key={key}>
              <button type="button" disabled={!isConnected} onClick={() => void run(() => pick(turn.turnId, key))}>
                {name}
              </button>{' '}
              {description}
            </li>
          ))}
      </ul>
      <Problem text={problem} />
    </section>
  );
}

function TimeLeft({ turn, username }: { turn: Turn; username: string }) {
  const seconds = useSecondsLeft(turn.remainingMs, !turn.paused);
  return (
    <p role="timer">
      {turn.paused ? `Paused at ${seconds} seconds, while ${username} reconnects` : `${seconds} seconds left`}
    </p>
  );
}
