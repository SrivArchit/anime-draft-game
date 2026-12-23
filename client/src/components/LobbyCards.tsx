import type { ShowcaseCharacter } from '@anime-draft/shared';
import type { CSSProperties, Ref } from 'react';
import { useShowcase } from '../room/useRoom.ts';
import { useSpot, useWindowSize } from '../scene/useSpot.ts';
import { CardBack } from './CardBack.tsx';
import { CharacterPicture } from './CharacterPicture.tsx';
import { useFlippingCards, type FlippingCard } from './useChangingCards.ts';

/**
 * The fan, from left to right. `shift` is to the right and `drop` is down, both in card
 * widths. The middle card is drawn last, so it lies on top.
 */
const fan = [
  { shift: -0.98, angle: -7, drop: 0.06 },
  { shift: 0, angle: 0, drop: 0 },
  { shift: 0.98, angle: 7, drop: 0.06 },
];
const drawingOrder = [0, 2, 1];
/** A card is this much taller than it is wide. */
const tallness = 1.5;
/** How far the fan reaches from its middle, in card widths: the shift, then half a turned card. */
const halfSpan = 0.98 + 0.5 * Math.cos((7 * Math.PI) / 180) + (tallness / 2) * Math.sin((7 * Math.PI) / 180);
/** The least space between the fan and the panel, or the edge of the window. */
const gap = 24;

/**
 * How wide one card is. In a wide window the fan stands between the panel and the edge
 * of the window, so it gets narrower when that room does. The panel's sizes are the same
 * as in LobbyPage.tsx. In a narrow window the fan is above the panel, as tall as the
 * room there allows.
 */
function findCardWidth(width: number, height: number, spot: ReturnType<typeof useSpot>): number {
  const moonRadius = spot.radius * height;
  if (width < 1024) return (1.55 * moonRadius) / tallness;
  const panelRight = Math.min(0.042 * width, 64) + Math.min(0.6 * width, 850);
  const moonX = spot.x * width;
  const room = Math.min(moonX - panelRight, width - moonX) - gap;
  return Math.max(0, Math.min(0.9 * moonRadius, room / halfSpan));
}

/**
 * The lobby's decoration: three cards fanned out in front of the moon. They show
 * characters from the anime that the room has ticked, and one flips to another every
 * few seconds. Until those characters arrive, or if there are none, the cards lie face down.
 */
export function LobbyCards({ categories }: { categories: readonly string[] }) {
  const showcase = useShowcase(categories);
  const spot = useSpot('lobby');
  const { width, height } = useWindowSize();
  const cardWidth = findCardWidth(width, height, spot);
  const place: CSSProperties & Record<'--card-width', string> = {
    '--card-width': `${cardWidth}px`,
    left: `${spot.x * 100}%`,
    top: `${spot.y * height}px`,
  };
  return (
    // Clipped, because while a window is being resized the cards can stick out for a moment.
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-clip">
      <div data-lobby-cards className="absolute" style={place}>
        {showcase && showcase.length > 0 ? (
          // A new list of anime deals new cards.
          <Fan key={showcase.map(({ characterId }) => characterId).join()} showcase={showcase} />
        ) : (
          drawingOrder.map((index) => <FaceDown key={index} index={index} />)
        )}
      </div>
    </div>
  );
}

function Fan({ showcase }: { showcase: ShowcaseCharacter[] }) {
  const { cards, keepElement } = useFlippingCards<FlippingCard>({
    first: showcase.slice(0, fan.length).map((character) => ({ character })),
    showcase,
    makeCard: (character) => ({ character, isLoaded: true }),
  });
  return drawingOrder.map((index) => {
    const card = cards[index];
    // With fewer characters than cards, the others lie face down.
    return card ? <FaceUp key={index} index={index} card={card} keepElement={keepElement(index)} /> : <FaceDown key={index} index={index} />;
  });
}

/** Where a card of the fan stands. The fan's middle is the moon's middle. */
function placeOf(index: number): CSSProperties {
  const { shift, angle, drop } = fan[index] ?? { shift: 0, angle: 0, drop: 0 };
  return {
    width: 'var(--card-width)',
    height: `calc(var(--card-width) * ${tallness})`,
    transform: `translate(-50%, -50%) translate(calc(var(--card-width) * ${shift}), calc(var(--card-width) * ${drop})) rotate(${angle}deg)`,
  };
}

function FaceDown({ index }: { index: number }) {
  return <CardBack className="absolute" style={placeOf(index)} />;
}

type FaceUpProps = { index: number; card: FlippingCard; keepElement: Ref<HTMLDivElement> };

function FaceUp({ index, card: { character, isLoaded }, keepElement }: FaceUpProps) {
  return (
    <div data-card className="@container absolute perspective-[600px]" style={placeOf(index)}>
      <div
        ref={keepElement}
        className="punched flex size-full flex-col gap-1 border border-line-2 bg-card p-[5px] pt-[15px] text-center leading-[1.15] [--hole-gap:17px] [--hole-top:5px] [--hole:7px] @min-[120px]:p-1.5 @min-[120px]:pt-[21px] @min-[120px]:[--hole-gap:22px] @min-[120px]:[--hole-top:7px] @min-[120px]:[--hole:9px]"
      >
        <div className="aspect-square w-full shrink-0">
          <CharacterPicture character={character} shape="face" isLoaded={isLoaded} />
        </div>
        {/* Small cards have room only for the picture, as on the landing page on phones. */}
        <div className="grid min-h-0 flex-1 content-center gap-0.5 overflow-hidden @max-[89px]:hidden">
          <span data-name className="line-clamp-2 text-[clamp(13px,9cqw,16px)] font-bold @max-[139px]:line-clamp-1">
            {character.name}
          </span>
          <span className="line-clamp-1 text-[13px] text-text-2 @max-[109px]:hidden">{character.anime}</span>
        </div>
      </div>
    </div>
  );
}
