import type { RoomState, RoundState, SideState } from '@anime-draft/shared';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { Problem } from './Problem.tsx';
import { coinsText, sideName, sidesFor, type RoundSide } from './rounds.ts';
import { useAction } from './useAction.ts';
import { useNextFocus } from './useNextFocus.ts';

type BidPanelProps = {
  state: RoomState;
  round: RoundState;
  myId: string;
  /** What only your side may see. */
  secret: SideState | null;
  nextFocus: RefObject<HTMLElement | null>;
};

/**
 * Both sides' coins and bids. While your side bids, the controls are under them. The other
 * side's amount isn't on this page until both have locked in: the server sends only that
 * they have. After that both bids stay here until the round ends.
 */
export function BidPanel({ state, round, myId, secret, nextFocus }: BidPanelProps) {
  const { mine, other } = sidesFor(round, myId);
  const isMyRound = mine.playerId === myId;
  const canSet = round.step === 'bid' && !mine.isDone && (isMyRound || mine.suggesterIds.includes(myId));
  return (
    <section aria-label="Bids" className="grid gap-1.5 bg-card p-1.5 tablet:gap-2 tablet:p-2 tall:p-3 desktop:p-3 short:gap-1 short:p-1.5">
      <div className="grid grid-cols-2 gap-1.5 tablet:gap-2">
        <SideBox state={state} round={round} myId={myId} side={mine} lockedBid={round.step === 'bid' && mine.isDone ? (secret?.bid ?? null) : mine.bid} />
        <SideBox state={state} round={round} myId={myId} side={other} lockedBid={other.bid} />
      </div>
      {/* New players don't know this, and in the last round it matters most. It has no room in the status line of a phone. */}
      {round.step === 'bid' && mine.coins > 0 && (round.number === 1 || round.number === round.roundCount) && (
        <p className="m-0 px-1 text-[14px] leading-tight short:text-[13px] [@media(width>=620px)_and_(500px<=height<560px)]:-my-1.5">Leftover coins are worth nothing.</p>
      )}
      {canSet ? (
        // The key starts every bid at the server's amount, also when a teammate takes over.
        <BidControls key={`${round.stepId} ${mine.playerId}`} round={round} side={mine} secret={secret} myId={myId} isMyRound={isMyRound} nextFocus={nextFocus} />
      ) : (
        round.step === 'bid' ? (
          // As tall as the controls were, so the cards don't change size when you lock in.
          <p role="status" className="m-0 grid min-h-[94px] place-content-center px-2 text-center text-[15px] leading-snug tablet:min-h-24 tablet:text-[17px] short:min-h-23 short:text-[14px]">
            {describeWaiting(state, round, myId)}
          </p>
        ) : (
          // Held sideways, a phone has room for one line of it over the slots' buttons.
          <p role="status" className={`m-0 px-1 text-[14px] leading-snug tablet:text-[16px] short:text-[13px] short:leading-tight ${round.step === 'place' ? 'short:line-clamp-1' : ''}`}>
            {describeBids(state, round, myId)}
          </p>
        )
      )}
    </section>
  );
}

/** Your side has nothing left to do in the bidding. It says why, so nobody thinks the game is stuck. */
function describeWaiting(state: RoomState, round: RoundState, myId: string): string {
  const { mine, other } = sidesFor(round, myId);
  const [name, rival] = [sideName(state, myId, mine), sideName(state, myId, other)];
  if (mine.coins === 0) return `${name} ${name === 'You' ? 'have' : 'has'} no coins left and can’t bid. The round goes on as soon as ${rival} has bid.`;
  return `Both bids show as soon as ${rival} has locked in too.`;
}

/** Who picks first, and why. */
function describeBids(state: RoomState, round: RoundState, myId: string): string {
  const { mine, other } = sidesFor(round, myId);
  const isMine = round.firstId === mine.playerId;
  const first = isMine ? mine : other;
  const name = sideName(state, myId, first);
  const [picks, pays] = name === 'You' ? ['pick', 'pay'] : ['picks', 'pays'];
  const price = first.bid ? `${pays} ${coinsText(first.bid)}` : `${pays} nothing`;
  if (!round.isTie) return `${name} ${picks} first and ${price}.`;
  // Both bids are 0 with no coins at all: nobody could bid, so the round went straight on.
  if (first.bid === 0 && round.sides.every(({ coins }) => coins === 0)) return `No side has coins left, so a coin flip decides: ${name === 'You' ? 'you' : name} ${picks} first.`;
  return `Equal bids. ${name} won the coin flip, ${picks} first and ${price}.`;
}

type SideBoxProps = { state: RoomState; round: RoundState; myId: string; side: RoundSide; lockedBid: number | null };

/** One side: its name, its coins, and its bid or what it is doing. */
function SideBox({ state, round, myId, side, lockedBid }: SideBoxProps) {
  const isBidding = round.step === 'bid';
  const isFirst = round.firstId === side.playerId;
  const player = state.players.find(({ playerId }) => playerId === side.playerId);
  const isAway = player?.connection !== 'connected' && !side.isDone;
  const name = sideName(state, myId, side);
  const hasNone = side.coins === 0;
  const doing = isAway ? 'Away' : !isBidding ? '' : hasNone ? 'Can’t bid' : side.isDone ? '✓ Locked in' : 'Bidding';
  return (
    <div
      role="group"
      aria-label={name === 'You' ? 'Your coins' : `${name}’s coins`}
      className={`min-w-0 border-[1.5px] bg-bg-2 px-2 [container-type:inline-size] py-1 leading-tight tablet:px-3 short:py-0.5 ${isFirst ? 'border-highlight' : 'border-line'}`}
    >
      <div className="flex items-baseline justify-between gap-2 text-[13px] tablet:text-[14px]">
        <p className="m-0 min-w-0 truncate font-bold">{name}</p>
        <p className={`m-0 shrink-0 ${side.isDone && isBidding && !hasNone ? 'text-highlight' : 'text-text-2'}`}>{doing}</p>
      </div>
      <div className="flex items-baseline justify-between gap-2 text-[13px] tablet:text-[14px]">
        {hasNone ? (
          <p className="m-0 py-0.5 font-bold whitespace-nowrap text-highlight">No coins left</p>
        ) : (
          <p className="m-0 whitespace-nowrap">
            <span className="font-display text-[20px] leading-none tablet:text-[24px] short:text-[18px]">{side.coins}</span>{' '}
            {/* A very narrow box needs the room for the bid. The box is called "Your coins" for a screen reader. */}
            <span className="[@container(width<136px)]:sr-only">{side.coins === 1 ? 'coin' : 'coins'}</span>
          </p>
        )}
        {/* Without coins there was no bid to show. */}
        {lockedBid !== null && !(hasNone && lockedBid === 0) && (
          <p className="m-0 whitespace-nowrap">
            Bid <span className={`font-display text-[20px] leading-none tablet:text-[24px] short:text-[18px] ${isFirst ? 'text-highlight' : ''}`}>{lockedBid}</span>
          </p>
        )}
      </div>
    </div>
  );
}

type BidControlsProps = {
  round: RoundState;
  side: RoundSide;
  secret: SideState | null;
  myId: string;
  isMyRound: boolean;
  nextFocus: RefObject<HTMLElement | null>;
};

/** Long enough that dragging the slider sends a few requests, not a hundred. */
const sendAfterMs = 150;
const small = 'm-0 h-11 min-w-0 shrink-0 cursor-pointer rounded-[3px] border-[1.5px] border-purple bg-transparent p-0 text-[15px] font-bold text-text enabled:hover:border-highlight enabled:hover:text-highlight disabled:cursor-not-allowed';

/**
 * The slider and its buttons. Your own amount goes to the server as you change it, so it
 * still counts if the time runs out. Your teammate can only suggest one. No amount is ever
 * proposed by the page, because that would hint at how good a character is.
 */
function BidControls({ round, side, secret, myId, isMyRound, nextFocus }: BidControlsProps) {
  const { isConnected, setBid, lockChoice, suggestChoice } = useRoom();
  const { problem, run } = useAction();
  const box = useRef<HTMLDivElement>(null);
  useNextFocus(box, nextFocus);
  const { stepId } = round;
  const saved = secret?.bid ?? 0;
  const [touched, setTouched] = useState<number | null>(null);
  // Until you change it: what the server has, such as after a refresh.
  const amount = Math.min(side.coins, touched ?? (isMyRound ? saved : 0));
  const change = (next: number) => setTouched(Math.min(side.coins, Math.max(0, next)));

  // It also sends again after a lost connection, if the server missed the last amount.
  const isUnsaved = isMyRound && isConnected && secret !== null && touched !== null && amount !== saved;
  useEffect(() => {
    if (!isUnsaved) return;
    const timer = setTimeout(() => void setBid(stepId, amount), sendAfterMs);
    return () => clearTimeout(timer);
  }, [isUnsaved, amount, stepId]);

  const suggestion = secret?.suggestion;
  const isMySuggestion = suggestion?.playerId === myId && suggestion.choice.step === 'bid' && suggestion.choice.amount === amount;
  const send = () =>
    isMyRound ? lockChoice(stepId, { step: 'bid', amount }) : suggestChoice(stepId, isMySuggestion ? null : { step: 'bid', amount });

  return (
    <div ref={box} role="group" aria-label={isMyRound ? 'Your bid' : 'A bid to suggest'} className="grid gap-1.5 tablet:gap-2 short:gap-1">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="1 less" disabled={amount === 0} onClick={() => change(amount - 1)} className={`${small} w-11`}>
          −
        </button>
        <input
          type="range"
          aria-label={isMyRound ? 'Your bid' : 'A bid to suggest'}
          aria-valuetext={coinsText(amount)}
          min={0}
          max={side.coins}
          step={1}
          value={amount}
          onChange={(event) => change(event.target.valueAsNumber)}
          className="m-0 h-11 min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 accent-purple"
        />
        <button type="button" aria-label="1 more" disabled={amount === side.coins} onClick={() => change(amount + 1)} className={`${small} w-11`}>
          +
        </button>
      </div>
      <div className="flex gap-1.5 tablet:gap-2">
        {[5, 10].map((step) => (
          <button key={step} type="button" disabled={amount === side.coins} onClick={() => change(amount + step)} className={`${small} w-12`}>
            +{step}
          </button>
        ))}
        <button type="button" disabled={amount === side.coins} onClick={() => change(side.coins)} className={`${small} w-15`}>
          All in
        </button>
        {/* It stays active at 0 seconds, because the server still accepts a bid for a moment. */}
        <button
          type="button"
          aria-pressed={isMyRound ? undefined : isMySuggestion}
          disabled={!isConnected}
          onClick={() => void run(send)}
          className="m-0 h-11 min-w-0 flex-1 cursor-pointer rounded-[3px] border-0 bg-purple px-2 py-0 font-bold whitespace-nowrap text-bg enabled:hover:bg-highlight disabled:cursor-not-allowed"
        >
          {isMyRound ? `Lock in ${amount}` : isMySuggestion ? 'Take back' : `Suggest ${amount}`}
        </button>
      </div>
      <div className="font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </div>
  );
}
