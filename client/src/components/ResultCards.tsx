import type { FlagDirection, RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { useIsStill } from '../scene/useMedia.ts';
import { CardBack } from './CardBack.tsx';
import { FilledSlot, Kanji, kanjiSlotName, slot, slotName, slotText } from './Slot.tsx';

const dealMs = 420;
/** From one card to the next. */
const dealStepMs = 65;
/** Until here the back shows, and from here the front. */
const turnsAt = 180;

type ResultCardsProps = {
  state: RoomState;
  /** Whose build: one player, or a Team duel's team. */
  builderIds: string[];
  /** In a Team duel, who placed each card. */
  placerOf?: (playerId: string) => string;
  bestAttribute: string | null;
  weakestAttribute: string | null;
  kanjiOf: (key: string) => string;
  /** Deals the cards one by one. Otherwise they only fade in, for another player's cards. */
  isDealt: boolean;
  /** This player's flags, by turn. */
  flags?: Record<number, FlagDirection>;
  /** With this, each card is a button that asks whether the pick feels wrong. */
  onChoose?: (pick: Pick) => void;
};

type Pick = RoomState['selections'][number];

/** One finished build: a card for each attribute. Give it a new key for every build. */
export function ResultCards({ state, builderIds, placerOf, bestAttribute, weakestAttribute, kanjiOf, isDealt, flags = {}, onChoose }: ResultCardsProps) {
  const list = useRef<HTMLUListElement>(null);
  const isStill = useIsStill();

  // Before the browser draws, so that no card shows in its place first.
  useLayoutEffect(() => {
    if (isStill || !list.current) return;
    const cards = [...list.current.querySelectorAll<HTMLElement>('[data-dealt]')];
    const animations = cards.flatMap((card, index) => (isDealt ? deal(card, index) : fadeIn(card, index)));
    return () => animations.forEach((animation) => animation.cancel());
    // It plays once. Nothing that changes later on the page may start it again.
  }, []);

  const { attributes, selections } = state;
  const count = attributes.length;
  const columns: CSSProperties & Record<'--all' | '--half', number> = { '--all': count, '--half': Math.ceil(count / 2) };

  return (
    <ul
      ref={list}
      style={columns}
      className="grid h-full auto-rows-[minmax(0,1fr)] grid-cols-[repeat(var(--half),minmax(0,1fr))] gap-1.5 tablet:gap-2.5 desktop:grid-cols-[repeat(var(--all),minmax(0,1fr))] desktop:gap-3"
    >
      {attributes.map(({ key, name }, index) => {
        const pick = selections.find((selection) => builderIds.includes(selection.playerId) && selection.attributeKey === key);
        const placer = pick && placerOf?.(pick.playerId);
        // A gentle arc, like a hand of cards. In two rows the cards stand straight.
        const places = index - (count - 1) / 2;
        const arc: CSSProperties & Record<'--tilt' | '--drop', string> = {
          '--tilt': `${places * 0.8}deg`,
          '--drop': `${places * places * 0.9}px`,
        };
        return (
          <li key={key} style={arc} className="[container-type:size] desktop:translate-y-(--drop) desktop:rotate-(--tilt)">
            {/* In one row, a narrow card doesn't stretch to the whole height. */}
            <div className="grid size-full place-items-center">
              <div data-dealt className="relative h-full w-full desktop:h-[min(100cqh,190cqw)] perspective-[900px]">
                <div data-front className="relative size-full">
                  {pick && onChoose ? (
                    <button
                      type="button"
                      aria-haspopup="dialog"
                      aria-label={describeCard(name, pick, flags[pick.turnId], placer)}
                      onClick={() => onChoose(pick)}
                      className="group m-0 block size-full cursor-pointer border-0 bg-transparent p-0 text-left text-text"
                    >
                      <FilledSlot
                        name={name}
                        pick={pick}
                        className="border-line-2 group-hover:border-highlight group-focus-visible:border-highlight"
                        badge={<FlagBadge direction={flags[pick.turnId]} />}
                        placer={placer}
                      />
                    </button>
                  ) : pick ? (
                    <FilledSlot name={name} pick={pick} className="border-line-2" placer={placer} />
                  ) : (
                    <div className={`${slot} relative size-full border-mute bg-bg-2`}>
                      <Kanji text={kanjiOf(key)} className="text-line" />
                      <p className={`${slotName} ${kanjiSlotName}`}>
                        {name}
                        <span className="sr-only">: </span>
                      </p>
                      <p className={`${slotText} text-text-2`}>Not taken</p>
                    </div>
                  )}
                  {key === bestAttribute && <Mark word="Best" className="bg-purple text-bg" />}
                  {key === weakestAttribute && <Mark word="Weakest" className="bg-crimson text-text" />}
                </div>
                <div data-back aria-hidden className="pointer-events-none absolute inset-0 opacity-0">
                  <CardBack className="size-full" />
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** What a screen reader says for a card that can be flagged. */
function describeCard(attributeName: string, { character, source }: Pick, flag: FlagDirection | undefined, placer?: string): string {
  const byServer = source === 'auto' ? ' (picked by the server)' : '';
  const placed = placer ? `, placed by ${placer === 'You' ? 'you' : placer}` : '';
  const flagged = flag ? `. Your flag: should be ${flag}` : '';
  return `${attributeName}: ${character.name}${byServer}${placed}${flagged}. Does it feel wrong?`;
}

/** The player's own flag on a pick: an arrow, and a word where the card is wide enough. */
function FlagBadge({ direction }: { direction: FlagDirection | undefined }) {
  if (!direction) return null;
  const isBetter = direction === 'better';
  return (
    <span className="absolute bottom-0 left-0 bg-highlight px-1.5 py-0.5 text-[13px] leading-tight font-bold text-bg">
      <span aria-hidden>
        {isBetter ? '↑' : '↓'}
        <span className="hidden @min-[108px]:inline"> {isBetter ? 'Better' : 'Worse'}</span>
      </span>
    </span>
  );
}

/** A narrow card has room for only one word, but a screen reader always says both. */
function Mark({ word, className }: { word: string; className: string }) {
  return (
    <p className={`absolute top-0 right-0 px-1.5 py-0.5 text-[13px] leading-tight font-bold @min-[108px]:px-2.5 @min-[108px]:py-1 ${className}`}>
      {word}
      <span className="sr-only @min-[108px]:not-sr-only"> pick</span>
    </p>
  );
}

/** From where the last card of the draft stood, face down, to its place in the row. */
function deal(card: HTMLElement, index: number): Animation[] {
  const { x, y, width, height } = card.getBoundingClientRect();
  const from = `translate(${innerWidth / 2 - x - width / 2}px, ${innerHeight * 0.3 - y - height / 2}px) rotate(-8deg)`;
  const delay = index * dealStepMs;
  // "backwards" also holds each card at the start until it is its turn.
  return [
    card.animate([{ transform: from, opacity: 0 }, { opacity: 1, offset: 0.2 }, { transform: 'none', opacity: 1 }], {
      delay,
      duration: dealMs,
      easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)',
      fill: 'backwards',
    }),
    card.querySelector('[data-back]')!.animate([{ transform: 'rotateY(0)', opacity: 1 }, { transform: 'rotateY(90deg)', opacity: 1 }], {
      delay,
      duration: turnsAt,
      easing: 'ease-in',
      fill: 'backwards',
    }),
    card.querySelector('[data-front]')!.animate([{ transform: 'rotateY(-90deg)' }, { transform: 'none' }], {
      delay: delay + turnsAt,
      duration: dealMs - turnsAt,
      easing: 'ease-out',
      fill: 'backwards',
    }),
  ];
}

const fadeIn = (card: HTMLElement, index: number): Animation[] => [
  card.animate([{ transform: 'translateY(10px)', opacity: 0 }, { transform: 'none', opacity: 1 }], {
    delay: index * 10,
    duration: 180,
    easing: 'ease-out',
    fill: 'backwards',
  }),
];
