import type { RoomState } from '@anime-draft/shared';
import type { RefObject } from 'react';
import { useRoom, useSecondsLeft } from '../room/useRoom.ts';
import { lastSeconds } from '../scene/moon.ts';
import { isTaken } from './Flight.tsx';
import { findLeaveWarning, LeaveButton } from './LeaveButton.tsx';
import type { Character } from './CharacterCard.tsx';
import { ReactionButton } from './Reactions.tsx';
import { SoundButton } from './SoundButton.tsx';
import { modeOf, picksOfBuild, teamOf } from './teams.ts';
import { WinNotice } from './WinNotice.tsx';

type TurnPanelProps = {
  state: RoomState;
  turn: NonNullable<RoomState['turn']>;
  /** The card this turn dealt. */
  character: Character;
  myId: string;
  /** The focus comes here when the slots of a turn go away. */
  heading: RefObject<HTMLHeadingElement | null>;
};

/**
 * A tablet's turn area is as tall as the space between the friends and the slots. With
 * four players in a window about 700px tall, that is only about 200px, so the panel
 * gets smaller there, like on a short phone.
 */
const whenShort = 'tablet:max-desktop:[@container(height<300px)]:sr-only';

/** The last card of the match is flying, and the vote or the results come next. */
function LastPick({ state, hasVote }: { state: RoomState; hasVote: boolean }) {
  return (
    <section aria-label="Turn" className="bg-card px-3 py-2.5 tablet:max-desktop:p-6 short:px-3 short:py-2 desktop:px-5 desktop:py-4">
      <div role="status">
        <h2 className="m-0 text-[21px] leading-[1.1] tablet:text-[28px] short:text-[20px]">Last card taken</h2>
        <p className="mt-1 text-[14px] leading-tight tablet:text-[16px] short:text-[14px]">
          <WinNotice state={state} />
          {hasVote ? 'Now, who do you think won?' : 'The results come next.'}
        </p>
      </div>
    </section>
  );
}

/** On a phone only the word "Paused" fits, and on a short one it stands beside the seconds. The list of friends says who is reconnecting. */
function PausedText({ username }: { username: string }) {
  return (
    <>
      <span className={`max-tablet:[@media(height<760px)]:sr-only ${whenShort} short:sr-only`}>seconds left. </span>Paused<span className={`wrap-anywhere max-tablet:sr-only ${whenShort} short:sr-only`}> while {username} reconnects.</span>
    </>
  );
}

/** Whose turn it is, and how long it still takes. */
export function TurnPanel({ state, turn, character, myId, heading }: TurnPanelProps) {
  const { isConnected, config } = useRoom();
  const seconds = useSecondsLeft(turn.remainingMs, !turn.paused);
  const isEnding = isConnected && seconds <= lastSeconds;

  const username = state.players.find(({ playerId }) => playerId === turn.playerId)?.username ?? '';
  const isMine = turn.playerId === myId;
  const isLong = !isMine && username.length > 10;
  // On a short phone the panel has room for three lines of a small heading, or two of a larger one.
  const shortPhoneSize = isMine ? '' : username.length > 6 ? 'max-tablet:[@media(height<760px)]:text-[15px]' : 'max-tablet:[@media(height<760px)]:text-[18px]';
  // In a Team duel, your team's build.
  const myPicks = picksOfBuild(state, myId).length;
  const hasTeam = teamOf(state, myId) !== null;

  if (isTaken(state, turn)) return <LastPick state={state} hasVote={modeOf(config, state.settings.mode)?.hasVote ?? true} />;

  // In a Team duel, a teammate's suggestion to the picker, which everyone sees.
  const { suggestion } = turn;
  const suggester = suggestion && (suggestion.playerId === myId ? 'You' : (state.players.find(({ playerId }) => playerId === suggestion.playerId)?.username ?? ''));
  const suggested = suggestion && (state.attributes.find(({ key }) => key === suggestion.attributeKey)?.name ?? '');

  function describe(): string {
    if (isMine) return `${suggestion ? `${suggester} suggests ${suggested}. ` : ''}Take one attribute from ${character.name}.`;
    if (myPicks === state.attributes.length) {
      return hasTeam ? 'Your team has picked everything. Wait here for the results.' : 'You have picked everything. Wait here for the results.';
    }
    if (turn.suggesterIds.includes(myId)) {
      return suggestion?.playerId === myId ? `You suggest ${suggested}. Tap it again to take it back.` : `Tap a free slot to suggest it to ${username}.`;
    }
    return `From ${character.name}.${suggestion ? ` ${suggester} suggests ${suggested}.` : ''}`;
  }

  return (
    <section
      aria-label="Turn"
      className={`flex flex-col px-3 py-2.5 max-tablet:[@media(height<760px)]:py-2 tablet:max-desktop:min-h-[92cqh] tablet:max-desktop:justify-between tablet:max-desktop:p-6 tablet:max-desktop:[@container(height<300px)]:p-3 short:min-h-0 short:px-3 short:py-2 desktop:px-5 desktop:pt-4 desktop:pb-3 ${isEnding ? 'bg-crimson' : 'bg-card'}`}
    >
      <div role="status">
        <h2
          ref={heading}
          tabIndex={-1}
          className={`m-0 leading-[1.1] ${isLong ? 'text-[15px] tablet:text-[22px] tablet:max-desktop:[@container(height<300px)]:line-clamp-2 tablet:max-desktop:[@container(height<300px)]:text-[17px] short:line-clamp-2 short:text-[15px]' : 'text-[21px] tablet:text-[28px] tablet:max-desktop:text-[clamp(21px,9cqh,36px)] short:text-[20px]'} ${shortPhoneSize} wrap-anywhere`}
        >
          {isMine ? 'Your turn' : `${username} is picking`}
        </h2>
        <p className={`mt-1 max-tablet:[@media(height<760px)]:mt-0.5 text-[14px] leading-tight tablet:text-[16px] tablet:max-desktop:mt-2 tablet:max-desktop:text-[18px] tablet:max-desktop:[@container(height<300px)]:mt-1 tablet:max-desktop:[@container(180px<=height<300px)]:line-clamp-2 tablet:max-desktop:[@container(height<300px)]:text-[16px] tablet:max-desktop:[@container(height<180px)]:line-clamp-1 short:mt-0.5 short:text-[14px] desktop:min-h-[2lh] max-tablet:[@media(height<760px)]:line-clamp-2 ${isLong ? 'short:line-clamp-1' : 'short:line-clamp-2'}`}>
          <WinNotice state={state} />
          {describe()}
        </p>
      </div>
      <div className="mt-1.5 max-tablet:[@media(height<760px)]:mt-0 flex flex-wrap items-end justify-between gap-x-3 short:mt-0.5 desktop:mt-3 desktop:gap-x-4">
        {/* Without a connection, the page can't know the time. A short phone has no room for the words. On a tablet the
            seconds grow with the panel's height, but less in a short or narrow panel, so a long name or tip above still fits. */}
        {isConnected && (
          <p role="timer" className={`text-[14px] leading-tight ${turn.paused ? 'max-tablet:[@media(height<760px)]:flex max-tablet:[@media(height<760px)]:items-baseline max-tablet:[@media(height<760px)]:gap-2' : ''}`}>
            <span className="block font-display text-[56px] leading-none tablet:max-desktop:text-[clamp(44px,42cqh,168px)] tablet:max-desktop:[@container(width<300px)_and_(height>=400px)]:text-[clamp(44px,32cqh,168px)] tablet:max-desktop:[@container(width>=300px)_and_(300px<=height<400px)]:text-[clamp(44px,32cqh,168px)] tablet:max-desktop:[@container(width<300px)_and_(300px<=height<400px)]:text-[clamp(44px,26cqh,168px)] tablet:max-desktop:[@container(height<300px)]:text-[clamp(40px,26cqh,168px)] desktop:text-[88px] max-tablet:[@media(height<760px)]:text-[44px] short:text-[44px]">{seconds}</span>{' '}
            {turn.paused ? <PausedText username={username} /> : <span className={`max-tablet:[@media(height<760px)]:sr-only ${whenShort} short:sr-only`}>seconds left</span>}
          </p>
        )}
        <div className={`flex items-center gap-3 ${isEnding ? '[&>button]:text-text' : ''}`}>
          <LeaveButton label="Leave match" warning={findLeaveWarning(state, myId)} />
          {/* Below a laptop's width this panel has no room for it, so the draft puts it at the end of the news line. */}
          <ReactionButton className="max-desktop:hidden" />
          <SoundButton />
        </div>
      </div>
    </section>
  );
}
