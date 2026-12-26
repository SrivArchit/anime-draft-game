import type { RoomState } from '@anime-draft/shared';
import { useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { Character } from './CharacterCard.tsx';
import { CharacterPicture } from './CharacterPicture.tsx';

type OpenCardsProps = {
  state: RoomState;
  myId: string;
  /** On a laptop: the card shown large, which is pressed. Leave it out where a card opens in a panel. */
  chosenId?: string | null;
  onChoose: (card: Character) => void;
};

/**
 * Each card's size: as large as fits both the width and the height of the box around it,
 * which has [container-type:size]. 6 across and 5 down with their names, and on a phone
 * held sideways 10 across and 3 down with faces only. --name is the height of a name.
 */
const grid: CSSProperties = {
  ['--cell' as string]:
    'min(calc((100cqw - (var(--across) - 1) * var(--gap)) / var(--across)), calc((100cqh - (var(--down) - 1) * var(--gap)) / var(--down) - var(--name)), 128px)',
  gridTemplateColumns: 'repeat(var(--across), var(--cell))',
  gap: 'var(--gap)',
};

/** Who took this open card, and for which attribute: "You", or a name. Null while it is free. */
export function takerOf(state: RoomState, myId: string, characterId: string): { name: string; attribute: string } | null {
  const pick = state.selections.find(({ character }) => character.characterId === characterId);
  if (!pick) return null;
  const name = pick.playerId === myId ? 'You' : (state.players.find(({ playerId }) => playerId === pick.playerId)?.username ?? '');
  const attribute = state.attributes.find(({ key }) => key === pick.attributeKey)?.name ?? '';
  return { name, attribute };
}

/** Who suggested this card to the picker: "You", or a name. Null if nobody did. Everyone sees it. */
export function suggesterOf(state: RoomState, myId: string, characterId: string): string | null {
  const suggested = state.turn?.suggestedCard;
  if (suggested?.characterId !== characterId) return null;
  return suggested.playerId === myId ? 'You' : (state.players.find(({ playerId }) => playerId === suggested.playerId)?.username ?? '');
}

/**
 * The 30 open cards of a Mega draft, sorted by anime and then name, as the server sends
 * them. A taken card stays in its place, faded, with who took it. The card a teammate
 * suggested has a "Tip" tag. Every card is a button that shows it large, also while
 * everyone looks at them first. Tab stops at one card, and the arrow keys move between them.
 */
export function OpenCards({ state, myId, chosenId, onChoose }: OpenCardsProps) {
  const cards = state.openCards ?? [];
  const list = useRef<HTMLUListElement>(null);
  // The card that Tab stops at: the last one that had the focus.
  const [current, setCurrent] = useState(0);

  function move(event: KeyboardEvent<HTMLUListElement>) {
    const box = list.current;
    if (!box) return;
    const buttons = [...box.querySelectorAll('button')];
    const from = buttons.findIndex((button) => button === document.activeElement);
    if (from < 0) return;
    const across = Number(getComputedStyle(box).getPropertyValue('--across')) || 6;
    const steps: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across, Home: -from, End: buttons.length - 1 - from };
    const step = steps[event.key];
    if (step === undefined) return;
    event.preventDefault();
    buttons[Math.min(buttons.length - 1, Math.max(0, from + step))]?.focus();
  }

  return (
    <section aria-labelledby="open-cards-title" aria-describedby="open-cards-keys" className="size-full [container-type:size]">
      <h2 id="open-cards-title" className="sr-only">
        The open cards
      </h2>
      <p id="open-cards-keys" className="sr-only">
        The arrow keys move between them.
      </p>
      <ul
        ref={list}
        style={grid}
        onKeyDown={move}
        className="m-0 grid h-full list-none content-center justify-center p-0 [--across:6] [--down:5] [--gap:4px] [--name:19px] tablet:[--gap:8px] tablet:[--name:21px] short:[--across:10] short:[--down:3] short:[--gap:3px] short:[--name:0px] desktop:[--gap:8px]"
      >
        {cards.map((card, index) => (
          <li key={card.characterId} className="min-w-0">
            <CardButton
              state={state}
              myId={myId}
              card={card}
              isChosen={chosenId === undefined ? undefined : card.characterId === chosenId}
              isTabStop={index === current}
              onFocus={() => setCurrent(index)}
              onChoose={onChoose}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

type CardButtonProps = {
  state: RoomState;
  myId: string;
  card: Character;
  /** Undefined where a card opens in a panel. */
  isChosen: boolean | undefined;
  isTabStop: boolean;
  onFocus: () => void;
  onChoose: (card: Character) => void;
};

function CardButton({ state, myId, card, isChosen, isTabStop, onFocus, onChoose }: CardButtonProps) {
  const taker = takerOf(state, myId, card.characterId);
  const suggester = suggesterOf(state, myId, card.characterId);
  // A screen reader hears what the tags show.
  const about = [
    taker && `taken by ${taker.name === 'You' ? 'you' : taker.name} for ${taker.attribute}`,
    suggester && `suggested by ${suggester === 'You' ? 'you' : suggester}`,
  ].filter(Boolean);
  return (
    <button
      type="button"
      tabIndex={isTabStop ? 0 : -1}
      aria-pressed={isChosen}
      aria-haspopup={isChosen === undefined ? 'dialog' : undefined}
      aria-label={[`${card.name}, ${card.anime}`, ...about].join(', ')}
      onFocus={onFocus}
      onClick={() => onChoose(card)}
      className="group m-0 block w-full cursor-pointer rounded-none border-0 bg-transparent p-0 text-left text-text"
    >
      {/* A card that someone takes flies from here to its slot (see Flight.tsx). */}
      <span
        data-open-card={card.characterId}
        className={`relative block size-(--cell) border-[1.5px] ${suggester ? 'border-highlight' : taker ? 'border-mute' : 'border-line-2'} ${isChosen ? 'outline-3 outline-offset-1 outline-highlight' : ''} group-hover:border-highlight`}
      >
        <span className={`block size-full ${taker ? 'opacity-35' : ''}`}>
          <CharacterPicture character={card} shape="face" />
        </span>
        {suggester && (
          <span aria-hidden className="absolute top-0 left-0 bg-highlight px-1 text-[13px] leading-tight font-bold text-bg">
            Tip
          </span>
        )}
        {taker && (
          <span aria-hidden className="absolute inset-x-0 bottom-0 truncate bg-bg/85 px-1 text-[13px] leading-tight font-bold">
            {taker.name}
          </span>
        )}
      </span>
      {/* Faces only on a phone held sideways. */}
      <span aria-hidden className={`mt-0.5 block w-(--cell) truncate text-[13px] leading-[1.25] short:hidden tablet:text-[14px] ${taker ? 'text-text-2' : ''}`}>
        {card.name}
      </span>
    </button>
  );
}
