import type { RoomState, RoundState, SideState } from '@anime-draft/shared';
import type { RefObject } from 'react';
import { useSecondsLeft } from '../room/useRoom.ts';
import { characterOfSide, isLastLook, sideName, sidesFor, usernameOf } from './rounds.ts';
import { StatusLine } from './StatusLine.tsx';

type BidStatusProps = {
  state: RoomState;
  round: RoundState;
  myId: string;
  /** What only your side may see. */
  secret: SideState | null;
  isWide: boolean;
  heading: RefObject<HTMLHeadingElement | null>;
};

/** What happens now in a Bid war's round, whom it waits for, and how long it still takes. */
export function BidStatus({ state, round, myId, secret, isWide, heading }: BidStatusProps) {
  const isOver = state.selections.length === 2 * round.roundCount;
  const isTimed = !isOver && !isLastLook(round);
  const seconds = useSecondsLeft(round.remainingMs, isTimed && !round.paused);
  const { title, text } = isOver ? { title: 'Cards placed', text: 'The results come next.' } : describeStep(state, round, myId, secret, isWide);
  return (
    <StatusLine
      state={state}
      myId={myId}
      label="Round"
      above={`Round ${round.number} of ${round.roundCount}`}
      title={title}
      text={text}
      seconds={isTimed ? seconds : null}
      isPaused={round.paused}
      heading={heading}
    />
  );
}

/** The titles hold no names, so each fits on one line of the smallest phone. */
function describeStep(state: RoomState, round: RoundState, myId: string, secret: SideState | null, isWide: boolean): { title: string; text: string } {
  const { mine, other } = sidesFor(round, myId);
  const isMyRound = mine.playerId === myId;
  const teammate = usernameOf(state, mine.playerId);
  const rival = usernameOf(state, other.playerId);
  const tap = isWide ? 'Click' : 'Tap';
  const suggestion = secret?.suggestion ?? null;
  const suggester = suggestion && (suggestion.playerId === myId ? 'You suggest' : `${usernameOf(state, suggestion.playerId)} suggests`);
  const choice = suggestion?.choice;

  if (round.step === 'bid') {
    if (mine.coins === 0) return { title: 'No coins left', text: `Waiting for ${rival} to bid.` };
    if (mine.isDone) return { title: 'Bid locked in', text: `Waiting for ${rival}.` };
    const tip = suggester && choice?.step === 'bid' ? `${suggester} ${choice.amount}.` : null;
    if (!isMyRound) return { title: 'Suggest a bid', text: tip ?? `${teammate} bids this round.` };
    return { title: 'Set your bid', text: tip ?? (other.coins === 0 ? `${sideName(state, myId, other)} can’t bid: no coins left.` : 'The higher bid picks first.') };
  }

  if (round.step === 'pick') {
    if (round.firstId !== mine.playerId) return { title: 'They pick first', text: `${rival} is choosing a card. You get the other one.` };
    const tip = suggester && choice?.step === 'pick' ? `${suggester} ${choice.card === 'open' ? round.open.name : 'the face-down card'}.` : null;
    if (!isMyRound) return { title: 'Suggest a card', text: tip ?? `You pick first. ${teammate} takes the card.` };
    return { title: 'You pick first', text: tip ?? `${tap} the card you want.` };
  }

  const name = characterOfSide(round, mine)?.name ?? 'your card';
  if (isLastLook(round)) return { title: 'The last cards', text: 'Each goes into the last free slot.' };
  if (mine.isDone) return { title: 'Card placed', text: `Waiting for ${rival}.` };
  const tipped = choice?.step === 'place' ? state.attributes.find(({ key }) => key === choice.attributeKey)?.name : undefined;
  const tip = suggester && tipped ? `${suggester} ${tipped}.` : null;
  if (!isMyRound) return { title: 'Suggest a slot', text: tip ?? `${teammate} places your card.` };
  return { title: 'Pick a slot', text: tip ?? `${tap} a slot for ${name}.` };
}
