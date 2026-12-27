import type { RoomState, RoundCard, RoundState, SideState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { useIsStill } from '../scene/useMedia.ts';
import { CardBack } from './CardBack.tsx';
import type { Character } from './CharacterCard.tsx';
import { CharacterPicture } from './CharacterPicture.tsx';
import { Problem } from './Problem.tsx';
import { cardOfSide, sideName, sidesFor } from './rounds.ts';
import { useAction } from './useAction.ts';
import { useNextFocus } from './useNextFocus.ts';

type RoundCardsProps = {
  state: RoomState;
  round: RoundState;
  myId: string;
  secret: SideState | null;
  /** On a laptop the cards are tall, so they show more of the picture. */
  isWide: boolean;
  nextFocus: RefObject<HTMLElement | null>;
};

/**
 * The two cards of a Bid war's round: one open, one face-down. While your side picks first
 * they are buttons, to take one or to suggest it to your teammate. The server says nothing
 * about the face-down character until it turns over, so the page can't either.
 */
export function RoundCards({ state, round, myId, secret, isWide, nextFocus }: RoundCardsProps) {
  const { isConnected, lockChoice, suggestChoice } = useRoom();
  const { problem, run } = useAction();
  const section = useRef<HTMLElement>(null);
  const { mine, other } = sidesFor(round, myId);
  const canPick = round.step === 'pick' && round.firstId === myId;
  const canSuggest = round.step === 'pick' && round.firstId === mine.playerId && mine.suggesterIds.includes(myId);
  const suggested = secret?.suggestion?.choice.step === 'pick' ? secret.suggestion.choice.card : null;

  function choose(card: RoundCard) {
    if (canPick) return lockChoice(round.stepId, { step: 'pick', card });
    return suggestChoice(round.stepId, suggested === card ? null : { step: 'pick', card });
  }

  const cardOf = (card: RoundCard) => ({
    owner: cardOfSide(round, mine) === card ? sideName(state, myId, mine) : cardOfSide(round, other) === card ? sideName(state, myId, other) : null,
    isMine: cardOfSide(round, mine) === card,
    action: canPick ? ('take' as const) : canSuggest ? ('suggest' as const) : null,
    isSuggested: suggested === card,
    isConnected,
    isWide,
    nextFocus,
    onChoose: () => void run(() => choose(card)),
  });

  return (
    <section ref={section} aria-label="The two cards" className="relative flex size-full justify-center gap-2 tablet:gap-3 desktop:gap-4">
      {/* The key gives every round new cards, so they come in again. */}
      <CardTile key={`open ${round.number}`} card="open" front={round.open} back={null} {...cardOf('open')} />
      <CardTile key={`face-down ${round.number}`} card="face-down" front={round.faceDown.character} back={{ anime: round.faceDown.anime }} {...cardOf('face-down')} />
      <div className="absolute inset-x-0 bottom-0 z-10 mx-auto w-fit bg-bg px-3 py-1 font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </section>
  );
}

type CardTileProps = {
  card: RoundCard;
  /** Null while the card lies face down. */
  front: Character | null;
  /** The face-down card's anime, or null for "?". Leave it out for the open card. */
  back: { anime: string | null } | null;
  /** Whose card it is, once the first side has picked. */
  owner: string | null;
  isMine: boolean;
  action: 'take' | 'suggest' | null;
  isSuggested: boolean;
  isConnected: boolean;
  isWide: boolean;
  nextFocus: RefObject<HTMLElement | null>;
  onChoose: () => void;
};

const arriveMs = 280;
const halfTurnMs = 200;
const tile = 'punched relative m-0 flex size-full max-w-[calc(100cqh*0.86)] flex-col rounded-none border-[1.5px] bg-card px-1.5 pt-5 pb-1.5 text-left text-text desktop:max-w-[calc(100cqh*0.62)] desktop:px-2.5 desktop:pt-[26px] desktop:pb-2.5';

function CardTile({ card, front, back, owner, isMine, action, isSuggested, isConnected, isWide, nextFocus, onChoose }: CardTileProps) {
  const isStill = useIsStill();
  const box = useRef<HTMLDivElement>(null);
  const face = useRef<HTMLDivElement>(null);
  const cover = useRef<HTMLDivElement>(null);
  const wasFaceDown = useRef(front === null);

  // A new round's cards drop in. Before the browser draws, so they never show in their place first.
  useLayoutEffect(() => {
    if (isStill) return;
    const animation = box.current?.animate([{ transform: 'translateY(-10%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: arriveMs, easing: 'ease-out' });
    return () => animation?.cancel();
  }, [isStill]);

  // The face-down card turns over once the server says who it is. With reduced motion it just changes.
  const isFaceUp = front !== null;
  useLayoutEffect(() => {
    if (!isFaceUp || !wasFaceDown.current) return;
    wasFaceDown.current = false;
    if (isStill || !face.current || !cover.current) return;
    const animations = [
      cover.current.animate([{ transform: 'rotateY(0)', opacity: 1 }, { transform: 'rotateY(90deg)', opacity: 1 }], { duration: halfTurnMs, easing: 'ease-in' }),
      // "backwards" keeps the front on its edge until it is its turn.
      face.current.animate([{ transform: 'rotateY(-90deg)' }, { transform: 'none' }], { delay: halfTurnMs, duration: halfTurnMs, easing: 'ease-out', fill: 'backwards' }),
    ];
    return () => animations.forEach((animation) => animation.cancel());
  }, [isFaceUp, isStill]);

  const border = isSuggested || isMine ? 'border-highlight' : action ? 'border-purple' : 'border-line-2';
  const name = front ? front.name : 'The face-down card';
  const about = front ? front.anime : back?.anime ? `from ${back.anime}` : 'its anime is hidden';
  const label = [`${name}, ${about}`, owner && `for ${owner === 'You' ? 'you' : owner}`, isSuggested && 'suggested'].filter(Boolean).join(', ');

  const inside = (
    <>
      <span data-round-card={card} className="relative block min-h-0 flex-1 border-[1.5px] border-line-2">
        {front ? <CharacterPicture character={front} shape={isWide ? 'card' : 'face'} /> : <CardBack className="size-full border-0" />}
        {isSuggested && (
          <span aria-hidden className="absolute top-0 left-0 bg-highlight px-1 text-[13px] leading-tight font-bold text-bg">
            Tip
          </span>
        )}
        {owner && (
          <span aria-hidden className={`absolute inset-x-0 bottom-0 truncate px-1.5 py-0.5 text-[13px] leading-tight font-bold ${isMine ? 'bg-highlight text-bg' : 'bg-bg/85 text-text'}`}>
            {owner}
          </span>
        )}
      </span>
      <span aria-hidden className="mt-1 block desktop:mt-2">
        <span className="line-clamp-1 font-display text-[14px] leading-[1.2] font-normal break-all tablet:line-clamp-2 tablet:text-[16px] tablet:break-normal short:line-clamp-1 short:text-[13px] desktop:min-h-[2.4em] desktop:text-[18px]">
          {front ? front.name : 'Face-down'}
        </span>
        <span className="block truncate text-[13px] leading-tight text-text-2 desktop:text-[14px]">{front ? front.anime : (back?.anime ?? '?')}</span>
      </span>
      {action && (
        <span aria-hidden className="mt-1 block bg-purple py-1 text-center text-[14px] leading-tight font-bold text-bg group-enabled:group-hover:bg-highlight desktop:mt-2 desktop:py-2 desktop:text-[16px]">
          {action === 'take' ? 'Take this' : isSuggested ? 'Take back' : 'Suggest'}
        </span>
      )}
    </>
  );

  return (
    <div ref={box} className="flex h-full min-w-0 flex-1 justify-center perspective-[1200px] [container-type:size]">
      <div ref={face} className="relative flex size-full justify-center">
        {action ? (
          <ChoiceButton
            label={`${action === 'take' ? 'Take' : 'Suggest'} ${label.replace(/^The/, 'the')}`}
            isPressed={action === 'suggest' ? isSuggested : undefined}
            isDisabled={!isConnected}
            className={`${tile} ${border}`}
            nextFocus={nextFocus}
            onChoose={onChoose}
          >
            {inside}
          </ChoiceButton>
        ) : (
          <article aria-label={label} className={`${tile} ${border}`}>
            {inside}
          </article>
        )}
      </div>
      {back && (
        <div ref={cover} aria-hidden className="pointer-events-none absolute inset-0 flex justify-center opacity-0">
          <CardBack className="size-full max-w-[calc(100cqh*0.86)] desktop:max-w-[calc(100cqh*0.62)]" />
        </div>
      )}
    </div>
  );
}

type ChoiceButtonProps = {
  label: string;
  isPressed: boolean | undefined;
  isDisabled: boolean;
  className: string;
  nextFocus: RefObject<HTMLElement | null>;
  onChoose: () => void;
  children: ReactNode;
};

/** The whole card is the button. It is a component of its own so that the focus moves on when it goes away. */
function ChoiceButton({ label, isPressed, isDisabled, className, nextFocus, onChoose, children }: ChoiceButtonProps) {
  const button = useRef<HTMLButtonElement>(null);
  useNextFocus(button, nextFocus);
  return (
    <button
      ref={button}
      type="button"
      aria-label={label}
      aria-pressed={isPressed}
      disabled={isDisabled}
      onClick={onChoose}
      className={`${className} group cursor-pointer enabled:hover:border-highlight disabled:cursor-not-allowed`}
    >
      {children}
    </button>
  );
}
