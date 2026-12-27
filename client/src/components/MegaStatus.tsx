import type { RoomState } from '@anime-draft/shared';
import type { RefObject } from 'react';
import { useSecondsLeft } from '../room/useRoom.ts';
import type { Character } from './CharacterCard.tsx';
import { isTaken } from './Flight.tsx';
import { StatusLine } from './StatusLine.tsx';
import { picksOfBuild, teamOf } from './teams.ts';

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
 * looks at the cards.
 */
export function MegaStatus({ state, myId, chosen, isWide, heading }: MegaStatusProps) {
  const { turn, look } = state;
  const timer = turn ?? (look && { remainingMs: look.remainingMs, paused: false });
  const seconds = useSecondsLeft(timer?.remainingMs ?? 0, Boolean(timer && !timer.paused));
  // The last card is taken, and the results come next.
  const isLast = turn !== null && isTaken(state, turn);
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
    <StatusLine
      state={state}
      myId={myId}
      label={turn ? 'Turn' : 'Before the first turn'}
      title={title()}
      text={describe()}
      seconds={isLast ? null : seconds}
      isPaused={timer?.paused ?? false}
      heading={heading}
    />
  );
}
