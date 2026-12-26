import type { RoomState } from '@anime-draft/shared';
import type { RefObject } from 'react';
import { useRoom, useSecondsLeft } from '../room/useRoom.ts';
import { lastSeconds } from '../scene/moon.ts';
import type { Character } from './CharacterCard.tsx';
import { isTaken } from './Flight.tsx';
import { findLeaveWarning, LeaveButton } from './LeaveButton.tsx';
import { SoundAndReactions } from './SoundAndReactions.tsx';
import { picksOfBuild, teamOf } from './teams.ts';
import { WinNotice } from './WinNotice.tsx';

type MegaStatusProps = {
  state: RoomState;
  myId: string;
  /** On a laptop: the open card you chose, while nobody has taken it. */
  chosen: Character | null;
  /** A laptop: choose a card, then a slot. A smaller window opens a card in a panel. */
  isWide: boolean;
  /** The focus comes here when the slots of a turn go away. */
  heading: RefObject<HTMLHeadingElement | null>;
};

/** "You", or the player's name. */
const nameOf = (state: RoomState, myId: string, playerId: string): string =>
  playerId === myId ? 'You' : (state.players.find((player) => player.playerId === playerId)?.username ?? '');

/** Who takes the first turn, said while everyone looks at the cards. */
export function describeStarter(state: RoomState, myId: string, starterId: string): string {
  if (starterId === myId) return 'You start.';
  const name = nameOf(state, myId, starterId);
  const team = teamOf(state, starterId);
  if (team === null) return `${name} starts.`;
  return team === teamOf(state, myId) ? `Your team starts: ${name} goes first.` : `Team ${team} starts: ${name} goes first.`;
}

/**
 * Whose turn it is in a Mega draft and how long it still takes, or how long everyone still
 * looks at the cards. Below a laptop's width it is the line at the top of the page, with the
 * moon in a square at its left end (see megaMoon in moon.ts). On a laptop it is a panel on
 * the right, like the draft's, and the moon is behind the chosen card.
 */
export function MegaStatus({ state, myId, chosen, isWide, heading }: MegaStatusProps) {
  const { isConnected } = useRoom();
  const { turn, look } = state;
  const timer = turn ?? (look && { remainingMs: look.remainingMs, paused: false });
  const seconds = useSecondsLeft(timer?.remainingMs ?? 0, Boolean(timer && !timer.paused));
  // The last card is taken, and the results come next.
  const isLast = turn !== null && isTaken(state, turn);
  const isEnding = isConnected && !isLast && seconds <= lastSeconds;
  const picker = turn ? nameOf(state, myId, turn.playerId) : '';
  const cardName = (characterId: string) => state.openCards?.find((card) => card.characterId === characterId)?.name ?? '';

  function title(): string {
    if (!turn) return 'Look at the cards';
    if (isLast) return 'Last card taken';
    return turn.playerId === myId ? 'Your turn' : `${picker} is picking`;
  }

  function describe(): string {
    if (!turn) return look ? describeStarter(state, myId, look.starterId) : '';
    if (isLast) return 'The results come next.';
    // A teammate's suggestion to the picker, which everyone sees.
    const suggested = turn.suggestedCard;
    const tip = suggested ? `${nameOf(state, myId, suggested.playerId)} ${suggested.playerId === myId ? 'suggest' : 'suggests'} ${cardName(suggested.characterId)}.` : '';
    if (turn.playerId === myId) {
      const how = isWide ? (chosen ? `Choose a slot for ${chosen.name}.` : 'Choose a card, then a slot.') : 'Tap a card, then an attribute.';
      return [tip, how].filter(Boolean).join(' ');
    }
    if (picksOfBuild(state, myId).length === state.attributes.length) {
      return teamOf(state, myId) === null ? 'You have picked everything. Wait here for the results.' : 'Your team has picked everything. Wait here for the results.';
    }
    if (turn.suggesterIds.includes(myId) && !suggested) return `${isWide ? 'Choose' : 'Tap'} a card to suggest it to ${picker}.`;
    return tip || 'Choosing one of the open cards.';
  }

  return (
    <section aria-label={turn ? 'Turn' : 'Before the first turn'} className="flex h-(--box) tablet:h-(--box-tablet) short:h-(--box-short) desktop:h-auto">
      {/* The moon shows through this square. On a laptop it is behind the chosen card. */}
      <div aria-hidden className="w-(--box) shrink-0 tablet:w-(--box-tablet) short:w-(--box-short) desktop:hidden" />
      <div
        className={`flex min-w-0 flex-1 items-center gap-x-3 pr-1 pl-3 tablet:gap-x-5 tablet:px-5 short:gap-x-2 short:px-2 desktop:flex-col desktop:items-stretch desktop:gap-y-3 desktop:px-5 desktop:pt-4 desktop:pb-3 ${isEnding ? 'bg-crimson' : 'bg-card'}`}
      >
        <div role="status" className="min-w-0 flex-1 py-1.5 tablet:py-3 short:py-1 desktop:py-0">
          <h2
            ref={heading}
            tabIndex={-1}
            className="m-0 line-clamp-2 text-[16px] leading-[1.1] wrap-anywhere tablet:text-[28px] short:line-clamp-1 short:text-[15px] desktop:text-[28px]"
          >
            {title()}
          </h2>
          <p className="mt-0.5 line-clamp-2 text-[14px] leading-tight tablet:mt-1.5 tablet:text-[16px] short:line-clamp-1 short:text-[13px] desktop:mt-1 desktop:min-h-[2lh] desktop:text-[16px]">
            <WinNotice state={state} />
            {describe()}
          </p>
        </div>
        {/* On a laptop the buttons go under the seconds when the panel is too narrow for both. */}
        <div className="flex shrink-0 items-center gap-x-3 tablet:gap-x-5 short:gap-x-2 desktop:flex-wrap desktop:items-end desktop:justify-between desktop:gap-x-4">
          {/* Without a connection, the page can't know the time. */}
          {isConnected && !isLast && (
            <p role="timer" className="text-center text-[13px] leading-tight desktop:text-left desktop:text-[14px]">
              <span className="block font-display text-[30px] leading-none tablet:text-[56px] short:text-[26px] desktop:inline desktop:text-[88px]">{seconds}</span>
              {timer?.paused ? <span className="block desktop:inline"> Paused</span> : <span className="sr-only desktop:not-sr-only"> seconds left</span>}
            </p>
          )}
          <div className={`flex flex-col items-center tablet:flex-row tablet:gap-3 short:flex-row short:gap-2 desktop:gap-3 ${isEnding ? '[&>button]:text-text' : ''}`}>
            {/* "Leave match" where there is room: on a tablet held upright and on a laptop. */}
            <LeaveButton
              label={
                <span>
                  <span className="tablet:hidden short:inline">Leave</span>
                  <span className="max-tablet:hidden short:hidden">Leave match</span>
                </span>
              }
              warning={findLeaveWarning(state, myId)}
            />
            <SoundAndReactions />
          </div>
        </div>
      </div>
    </section>
  );
}
