import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { CharacterPicture } from './CharacterPicture.tsx';
import { landingMark } from './Flight.tsx';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';

type HandProps = {
  state: RoomState;
  turn: NonNullable<RoomState['turn']>;
  myId: string;
  kanjiOf: (key: string) => string;
  /** Takes the focus when the buttons go away with the turn. */
  nextFocus: RefObject<HTMLElement | null>;
};

/** Your own build along the bottom: one slot for each attribute. On your turn, the open ones are buttons. */
export function Hand({ state, turn, myId, kanjiOf, nextFocus }: HandProps) {
  const { isConnected, pick } = useRoom();
  const { problem, run } = useAction();
  const section = useRef<HTMLElement>(null);
  const isMyTurn = turn.playerId === myId;

  // A keyboard user whose button went away would start again at the top of the page.
  useLayoutEffect(() => {
    const buttons = section.current;
    return () => {
      if (buttons?.contains(document.activeElement)) nextFocus.current?.focus();
    };
  }, [nextFocus]);

  const count = state.attributes.length;
  const columns: CSSProperties & Record<'--all' | '--half', number> = { '--all': count, '--half': Math.ceil(count / 2) };

  return (
    <section ref={section} aria-label={isMyTurn ? 'Pick one attribute' : 'Your build'} className="relative h-full">
      <h2 className="sr-only">{isMyTurn ? 'Pick one attribute' : 'Your build'}</h2>
      {/* In a narrow window the slots take two rows. */}
      <ul
        style={columns}
        className="grid h-full auto-rows-[minmax(0,1fr)] grid-cols-[repeat(var(--half),minmax(0,1fr))] gap-1.5 tablet:gap-2.5 desktop:grid-cols-[repeat(var(--all),minmax(0,1fr))] desktop:gap-3"
      >
        {state.attributes.map(({ key, name, description }) => {
          const taken = state.selections.find(({ playerId, attributeKey }) => playerId === myId && attributeKey === key);
          const isOpen = isMyTurn && turn.availableAttributes.includes(key);
          return (
            <li key={key} data-landing={landingMark(myId, key)} className="[container-type:size]">
              {taken && (
                <div className={`${slot} size-full border-line bg-card`}>
                  <SlotPicture character={taken.character} />
                  <p className={slotName}>
                    {name}
                    <span className="sr-only">: </span>
                  </p>
                  <p className={`${slotText} text-text-2 [@container(height<130px)]:line-clamp-1 [@container(height<130px)]:break-all`}>{taken.character.name}</p>
                  {taken.source === 'auto' && <p className="sr-only"> (picked by the server)</p>}
                </div>
              )}
              {!taken && isOpen && (
                // These stay active at 0 seconds, because the server still accepts a pick for a moment.
                <button
                  type="button"
                  aria-label={name}
                  aria-describedby={`about-${key}`}
                  disabled={!isConnected}
                  onClick={() => void run(() => pick(turn.turnId, key))}
                  className={`${slot} group relative m-0 size-full cursor-pointer rounded-none border-purple bg-card text-text transition-transform duration-150 disabled:cursor-not-allowed enabled:hover:-translate-y-2 enabled:focus-visible:-translate-y-2 enabled:active:-translate-y-2 motion-reduce:transition-none desktop:enabled:hover:-translate-y-[18px] desktop:enabled:focus-visible:-translate-y-[18px]`}
                >
                  <Kanji text={kanjiOf(key)} className="text-highlight" />
                  <span className={slotName}>{name}</span>
                  <span id={`about-${key}`} className={`${slotText} text-text-2 max-tablet:hidden`}>
                    {description}
                  </span>
                  {/* Lies on top while the slot is aimed at. It shows what the slot would become. */}
                  <span
                    aria-hidden
                    className={`${slot} absolute -inset-[1.5px] border-highlight bg-highlight text-bg opacity-0 transition-opacity duration-150 group-enabled:group-hover:opacity-100 group-enabled:group-focus-visible:opacity-100 group-enabled:group-active:opacity-100 motion-reduce:transition-none`}
                  >
                    <SlotPicture character={turn.character} />
                    <span className={slotName}>{name}</span>
                    <span className={slotText}>Take this</span>
                  </span>
                </button>
              )}
              {!taken && !isOpen && (
                <div className={`${slot} relative size-full border-mute bg-bg-2`}>
                  <Kanji text={kanjiOf(key)} className="text-line" />
                  <p className={slotName}>{name}</p>
                  <p className={`${slotText} text-text-2 max-tablet:hidden`}>{description}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="absolute right-0 bottom-full z-10 mb-3 bg-bg px-3 py-1 font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </section>
  );
}

const slot = 'flex flex-col justify-end border-[1.5px] px-0.5 py-1 text-left tablet:p-2';
// The display face needs a slot that is wide enough. "Durability" is its longest word.
const slotName = 'block text-[13px] leading-[1.15] font-bold [overflow-wrap:normal] @min-[108px]:font-display @min-[108px]:text-[min(18px,13.2cqw)] @min-[108px]:font-normal';
const slotText = 'line-clamp-2 desktop:line-clamp-3 text-[13px] leading-[1.25]';

function Kanji({ text, className }: { text: string; className: string }) {
  return (
    // At the same height in every slot, however many lines the text below has.
    <span aria-hidden className={`absolute inset-x-0 top-[38%] -translate-y-1/2 text-center font-display text-[min(52cqw,34cqh)] leading-none ${className}`}>
      {text}
    </span>
  );
}

/** Zoomed in on the face, because a slot is too small for a whole body. */
function SlotPicture({ character }: { character: HandProps['turn']['character'] }) {
  return (
    <span className="mb-1 block min-h-0 flex-1 desktop:mb-1.5">
      <CharacterPicture character={character} shape="face" />
    </span>
  );
}
