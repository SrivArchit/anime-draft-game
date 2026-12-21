import type { RoomState } from '@anime-draft/shared';
import type { RefObject } from 'react';
import { useRoom, useSecondsLeft } from '../room/useRoom.ts';
import { lastSeconds } from '../scene/moon.ts';
import { isTaken } from './Flight.tsx';
import { findLeaveWarning, LeaveButton } from './LeaveButton.tsx';

type TurnPanelProps = {
  state: RoomState;
  turn: NonNullable<RoomState['turn']>;
  myId: string;
  /** The focus comes here when the slots of a turn go away. */
  heading: RefObject<HTMLHeadingElement | null>;
};

/** The last card of the match is flying, and the results come next. */
function LastPick() {
  return (
    <section aria-label="Turn" className="bg-card px-3 py-2.5 tablet:max-desktop:p-6 desktop:px-5 desktop:py-4">
      <div role="status">
        <h2 className="m-0 text-[21px] leading-[1.1] tablet:text-[28px]">Last card taken</h2>
        <p className="mt-1 text-[14px] leading-tight tablet:text-[16px]">Now the results.</p>
      </div>
    </section>
  );
}

/** Whose turn it is, and how long it still takes. */
export function TurnPanel({ state, turn, myId, heading }: TurnPanelProps) {
  const { isConnected } = useRoom();
  const seconds = useSecondsLeft(turn.remainingMs, !turn.paused);
  const isEnding = isConnected && seconds <= lastSeconds;

  const username = state.players.find(({ playerId }) => playerId === turn.playerId)?.username ?? '';
  const isLong = username.length > 10;
  const myPicks = state.selections.filter(({ playerId }) => playerId === myId).length;

  if (isTaken(state, turn)) return <LastPick />;

  function describe(): string {
    if (turn.playerId === myId) return `Take one attribute from ${turn.character.name}.`;
    if (myPicks === state.attributes.length) return 'You have picked everything. Wait here for the results.';
    return `From ${turn.character.name}.`;
  }

  return (
    <section
      aria-label="Turn"
      className={`flex flex-col px-3 py-2.5 tablet:max-desktop:min-h-[92cqh] tablet:max-desktop:justify-between tablet:max-desktop:p-6 desktop:px-5 desktop:pt-4 desktop:pb-3 ${isEnding ? 'bg-crimson' : 'bg-card'}`}
    >
      <div role="status">
        <h2
          ref={heading}
          tabIndex={-1}
          className={`m-0 leading-[1.1] ${isLong ? 'text-[17px] tablet:text-[22px]' : 'text-[21px] tablet:text-[28px] tablet:max-desktop:text-[clamp(21px,9cqh,36px)]'}`}
        >
          {turn.playerId === myId ? 'Your turn' : `${username} is picking`}
        </h2>
        <p className="mt-1 text-[14px] leading-tight tablet:text-[16px] tablet:max-desktop:mt-2 tablet:max-desktop:text-[18px] desktop:min-h-[2lh] max-tablet:[@media(height<720px)]:line-clamp-2">{describe()}</p>
      </div>
      <div className="mt-1.5 flex flex-wrap items-end justify-between gap-x-4 desktop:mt-3">
        {/* Without a connection, the page can't know the time. A short phone has no room for the words. */}
        {isConnected && (
          <p role="timer" className="text-[14px] leading-tight">
            <span className="block font-display text-[56px] leading-none tablet:max-desktop:text-[clamp(44px,42cqh,168px)] desktop:text-[88px] max-tablet:[@media(height<720px)]:text-[44px]">{seconds}</span>{' '}
            {turn.paused ? `seconds left. Paused while ${username} reconnects.` : <span className="max-tablet:[@media(height<720px)]:sr-only">seconds left</span>}
          </p>
        )}
        <div className={isEnding ? '[&>button]:text-text' : ''}>
          <LeaveButton label="Leave match" warning={findLeaveWarning(state, myId)} />
        </div>
      </div>
    </section>
  );
}
