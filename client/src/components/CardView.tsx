import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useRoom, useSecondsLeft } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
import type { Character } from './CharacterCard.tsx';
import { CharacterPicture } from './CharacterPicture.tsx';
import { isTaken } from './Flight.tsx';
import { LinkButton } from './LinkButton.tsx';
import { suggesterOf, takerOf } from './OpenCards.tsx';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

type CardViewProps = {
  state: RoomState;
  myId: string;
  /** The open card to show. */
  card: Character | null;
  dialog: RefObject<HTMLDialogElement | null>;
  kanjiOf: (key: string) => string;
};

/**
 * Below a laptop's width: one of the open cards, large, in a panel over the page. On your
 * turn it lists your free attributes, and a tap on one places the card there. While your
 * teammate picks, it can suggest the card to them. Escape, Close or a tap outside closes it.
 * It changes with every room_state, so a card someone takes meanwhile says so at once.
 */
export function CardView({ state, myId, card, dialog, kanjiOf }: CardViewProps) {
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      aria-labelledby="card-view-name"
      // The inner box fills the panel, so a click on the panel itself is a click outside.
      onClick={(event) => event.target === event.currentTarget && close()}
      className="punched m-auto max-h-[calc(100svh-24px)] w-[min(440px,100vw-24px)] border-0 bg-card p-0 text-left text-text backdrop:bg-bg/80 short:w-[min(640px,100vw-24px)]"
    >
      {/* A new card starts without the last one's error. */}
      {card && <CardViewBody key={card.characterId} state={state} myId={myId} card={card} kanjiOf={kanjiOf} onClose={close} />}
    </dialog>
  );
}

type BodyProps = { state: RoomState; myId: string; card: Character; kanjiOf: (key: string) => string; onClose: () => void };

function CardViewBody({ state, myId, card, kanjiOf, onClose }: BodyProps) {
  const { isConnected, takeCard, suggestCard } = useRoom();
  const { problem, run } = useAction();
  const closeButton = useRef<HTMLButtonElement>(null);
  const { turn, look } = state;
  const timer = turn ?? (look && { remainingMs: look.remainingMs, paused: false });
  const seconds = useSecondsLeft(timer?.remainingMs ?? 0, Boolean(timer && !timer.paused));
  const taker = takerOf(state, myId, card.characterId);
  const suggester = suggesterOf(state, myId, card.characterId);
  // After the last pick the results come next.
  const isLast = turn !== null && isTaken(state, turn);
  // A turn that can still take this card.
  const openTurn = turn && !isLast && !taker ? turn : null;
  const free = openTurn?.playerId === myId ? state.attributes.filter(({ key }) => openTurn.availableAttributes.includes(key)) : [];
  const canSuggest = openTurn !== null && openTurn.suggesterIds.includes(myId);
  const isMySuggestion = suggester === 'You';

  async function take(attributeKey: string) {
    if (openTurn && (await run(() => takeCard(openTurn.turnId, card.characterId, attributeKey)))) onClose();
  }

  async function suggest() {
    if (openTurn && (await run(() => suggestCard(openTurn.turnId, isMySuggestion ? null : card.characterId)))) onClose();
  }

  function describe(): string {
    if (taker) return taker.name === 'You' ? `You took it for ${taker.attribute}.` : `${taker.name} took it for ${taker.attribute}.`;
    if (!turn) return 'Nobody can take a card yet.';
    if (isLast) return 'The results come next.';
    const tip = suggester && `${suggester} ${isMySuggestion ? 'suggest' : 'suggests'} this card.`;
    if (free.length > 0) return [tip, 'Choose an attribute for it.'].filter(Boolean).join(' ');
    return tip || '';
  }

  return (
    <div className="grid gap-x-4 px-5 pt-8 pb-5 [grid-template-areas:'picture_about'_'actions_actions'] grid-cols-2 short:grid-cols-[120px_minmax(0,1fr)] short:px-4 short:pt-5 short:pb-3 short:[grid-template-areas:'picture_about'_'picture_actions']">
      <div className={`aspect-[3/4] self-start border-[1.5px] [grid-area:picture] ${suggester ? 'border-highlight' : 'border-line-2'} ${taker ? 'opacity-50' : ''}`}>
        <CharacterPicture character={card} shape="card" />
      </div>
      <div className="min-w-0 [grid-area:about]">
        <h2 id="card-view-name" className="m-0 text-[22px] leading-[1.1] wrap-anywhere short:text-[18px]">
          {card.name}
        </h2>
        {card.title !== '' && <p className="mt-1 text-[14px] leading-snug short:hidden">{card.title}</p>}
        <p className="mt-0.5 text-[14px] leading-snug text-text-2">
          <span className="sr-only">From </span>
          {card.anime}
        </p>
        <p role="status" className="mt-2 text-[14px] leading-snug font-bold empty:hidden short:mt-1">
          {describe()}
        </p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 short:mt-1">
          {/* Without a connection, the page can't know the time. */}
          {timer && !isLast && isConnected && (
            <p role="timer" className="text-[14px] leading-tight">
              <span className="font-display text-[32px] leading-none short:text-[24px]">{seconds}</span> {timer.paused ? 'Paused' : 'seconds left'}
            </p>
          )}
          <LinkButton ref={closeButton} type="button" onClick={onClose}>
            Close
          </LinkButton>
        </div>
      </div>
      <div className="min-w-0 [grid-area:actions]">
        {free.length > 0 && <AttributeButtons attributes={free} kanjiOf={kanjiOf} isConnected={isConnected} onTake={(key) => void take(key)} nextFocus={closeButton} />}
        {canSuggest && (
          <div className="mt-4 grid short:mt-3">
            <ActionButton type="button" aria-pressed={isMySuggestion} disabled={!isConnected} onClick={() => void suggest()}>
              {isMySuggestion ? 'Take back suggestion' : 'Suggest this card'}
            </ActionButton>
          </div>
        )}
        <div className="font-bold text-highlight not-empty:mt-3">
          <Problem text={problem} />
        </div>
      </div>
    </div>
  );
}

type AttributeButtonsProps = {
  attributes: RoomState['attributes'];
  kanjiOf: (key: string) => string;
  isConnected: boolean;
  onTake: (key: string) => void;
  /** Takes the focus when the buttons go away with the turn. */
  nextFocus: RefObject<HTMLElement | null>;
};

/** Your free attributes, as buttons. Two columns on a phone, four on a phone held sideways. */
function AttributeButtons({ attributes, kanjiOf, isConnected, onTake, nextFocus }: AttributeButtonsProps) {
  const list = useRef<HTMLUListElement>(null);

  // A keyboard user whose button went away would start again at the top of the panel.
  useLayoutEffect(() => {
    const buttons = list.current;
    return () => {
      if (buttons?.contains(document.activeElement)) nextFocus.current?.focus();
    };
  }, [nextFocus]);

  return (
    <ul ref={list} aria-label="Your free attributes" className="m-0 mt-4 grid list-none grid-cols-2 gap-2 p-0 short:mt-0 short:grid-cols-4">
      {attributes.map(({ key, name }) => (
        <li key={key} className="min-w-0">
          <button
            type="button"
            data-own-sound // it plays "pick" when the server takes it, not a click
            disabled={!isConnected}
            onClick={() => onTake(key)}
            className="group m-0 flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-[3px] border-[1.5px] border-purple bg-bg-2 px-2.5 py-1 text-left text-[15px] leading-tight font-bold text-text disabled:cursor-not-allowed enabled:hover:border-highlight enabled:hover:bg-highlight enabled:hover:text-bg enabled:focus-visible:border-highlight"
          >
            {/* Four buttons side by side on a phone held sideways leave no room for it. */}
            <span aria-hidden className="font-display text-[18px] leading-none font-normal text-highlight group-enabled:group-hover:text-bg short:hidden">
              {kanjiOf(key)}
            </span>
            <span className="min-w-0">{name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
