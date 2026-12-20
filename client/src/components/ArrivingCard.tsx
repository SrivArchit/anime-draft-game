import { useLayoutEffect, useRef } from 'react';
import { useIsStill } from '../scene/useMedia.ts';
import { CardBack } from './CardBack.tsx';
import { CharacterCard, cardShape, type Character } from './CharacterCard.tsx';

const arriveMs = 480;
/** Until here the back shows, and from here the front. */
const turnsAt = 200;

/** The card of this turn. It drops in face down and turns over. Give it a new key for every turn. */
export function ArrivingCard({ character }: { character: Character }) {
  const isStill = useIsStill();
  const card = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLDivElement>(null);
  const front = useRef<HTMLDivElement>(null);

  // Before the browser draws, so that the card never shows in its place first.
  useLayoutEffect(() => {
    if (isStill || !card.current || !back.current || !front.current) return;
    const animations = [
      card.current.animate(
        [{ transform: 'translateY(-16%)', opacity: 0 }, { opacity: 1, offset: 0.25 }, { transform: 'none', opacity: 1 }],
        { duration: arriveMs, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' },
      ),
      back.current.animate(
        [{ transform: 'rotateY(0)', opacity: 1 }, { transform: 'rotateY(90deg)', opacity: 1 }],
        { duration: turnsAt, easing: 'ease-in' },
      ),
      // "backwards" keeps the front on its edge until it is its turn.
      front.current.animate([{ transform: 'rotateY(-90deg)' }, { transform: 'none' }], {
        delay: turnsAt,
        duration: arriveMs - turnsAt,
        easing: 'ease-out',
        fill: 'backwards',
      }),
    ];
    return () => animations.forEach((animation) => animation.cancel());
  }, [isStill]);

  return (
    <div ref={card} className="relative size-full perspective-[1200px]">
      <div ref={front} className="size-full">
        <CharacterCard character={character} />
      </div>
      <div ref={back} aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center opacity-0 [container-type:size]">
        <CardBack className={cardShape} />
      </div>
    </div>
  );
}
