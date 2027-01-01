import type { PublicConfig } from '@anime-draft/shared';
import type { CSSProperties, Ref } from 'react';
import { useRoom, useShowcase } from '../room/useRoom.ts';
import { useMedia } from '../scene/useMedia.ts';
import { useSpot } from '../scene/useSpot.ts';
import { CharacterPicture } from './CharacterPicture.tsx';
import { useChangingCards, type HandCard } from './useChangingCards.ts';

type Attribute = PublicConfig['attributes'][number];

/** In degrees, from one card to the next. */
const tilt = 3.4;
/** From the middle of one card to the next, in card widths. */
const step = 1;

/**
 * The landing page's decoration: a hand of real characters, just above the sea.
 * Without them, the cards show attributes. Every size is a part of --width, the
 * width of one card.
 */
export function CardHand() {
  const { config } = useRoom();
  const showcase = useShowcase();
  const size = useMedia('(min-width: 1024px)') ? 7 : 5;
  if (!config || !showcase) return null; // still loading
  // The key starts again when the window becomes narrow or wide, or when characters arrive.
  return showcase.length < size ? (
    <Arc cards={config.attributes.slice(0, size).map((attribute) => ({ character: null, attribute }))} />
  ) : (
    <ChangingHand key={size} size={size} showcase={showcase} attributes={config.attributes} />
  );
}

type ChangingHandProps = Parameters<typeof useChangingCards>[0];

function ChangingHand(props: ChangingHandProps) {
  const { cards, keepElement } = useChangingCards(props);
  return <Arc cards={cards} keepElement={keepElement} />;
}

type ArcProps = {
  cards: (HandCard | { character: null; attribute: Attribute; isLoaded?: never })[];
  keepElement?: (place: number) => Ref<HTMLDivElement>;
};

function Arc({ cards, keepElement }: ArcProps) {
  const { horizon } = useSpot('landing');
  const toRadians = Math.PI / 180;
  /** How far a card this many places from the middle hangs down, in card widths. */
  const dropAt = (places: number) => (step * (1 - Math.cos(places * tilt * toRadians))) / Math.sin(tilt * toRadians);
  const last = (cards.length - 1) / 2;
  const lowest = dropAt(last) + Math.sin(last * tilt * toRadians) / 2; // the corner of the last card

  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 [--width:min(19vw,17svh)] low:[--width:17.8vw] short:[--width:74px] desktop:[--width:min(13vw,var(--sky)*0.345)]"
      style={{ height: 'var(--sky)', '--sky': `${horizon * 100}svh` } as CSSProperties}
    >
      {cards.map(({ character, attribute, isLoaded }, place) => {
        const places = place - last;
        const style: CSSProperties = {
          left: `calc(50% + var(--width) * ${places * step - 0.5})`,
          bottom: `calc(var(--width) * ${lowest - dropAt(places)} + 6px)`,
          transform: `rotate(${places * tilt}deg)`,
        };
        return (
          <div key={place} data-card className="@container absolute w-(--width) perspective-[600px]" style={style}>
            <div
              ref={keepElement?.(place)}
              className="punched flex flex-col items-center gap-1 border border-line-2 bg-card p-[5px] pt-[15px] text-center leading-[1.15] max-tablet:[--hole-gap:17px] max-tablet:[--hole-top:5px] max-tablet:[--hole:7px] tablet:gap-1.5 tablet:p-1.5 tablet:pt-[21px] short:gap-1 short:px-[3px] short:pt-[15px] short:pb-[3px] short:[--hole-gap:17px] short:[--hole-top:5px] short:[--hole:7px] low:gap-0.5 low:px-[3px] low:pt-3 low:pb-0.5"
            >
              <div className="aspect-square w-full low:aspect-[4/3] short:aspect-[4/3]">
                {character ? (
                  <CharacterPicture character={character} shape="face" isLoaded={isLoaded} />
                ) : (
                  <div className="grid size-full place-items-center bg-bg-2 font-display text-[calc(var(--width)*0.5)] leading-none text-highlight">
                    {attribute.kanji}
                  </div>
                )}
              </div>
              {/* Two lines of space for every name, so that all cards are equally tall. A low window has no room for them. */}
              {character && (
                <div className="grid h-[2.3em] w-full place-items-center text-[clamp(13px,calc(var(--width)*0.115),16px)] font-bold max-tablet:hidden short:hidden [@media(max-height:660px)]:hidden">
                  <span className="line-clamp-2">{character.name}</span>
                </div>
              )}
              {/* The display face is wide, so only a large card has room for it. */}
              <div className="grid h-[2.4em] w-full place-items-center text-[13px] font-bold text-highlight @min-[120px]:h-[1.5em] @min-[120px]:font-display @min-[120px]:text-[clamp(13px,calc(var(--width)*0.104),16px)] @min-[120px]:font-normal">
                {attribute.name}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
