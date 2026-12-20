import type { PublicConfig, ShowcaseCharacter } from '@anime-draft/shared';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useIsStill } from '../scene/useMedia.ts';
import { pictureUrl } from './pictureUrl.ts';

type Attribute = PublicConfig['attributes'][number];
export type HandCard = {
  character: ShowcaseCharacter;
  attribute: Attribute;
  /** Its picture was loaded before the card was shown. */
  isLoaded?: boolean;
};

const changeEveryMs = 4_000;
/** Half of a flip. The card is changed while it stands on its edge. */
const halfFlipMs = 130;

const pickOne = <Item>(items: Item[]): Item | undefined => items[Math.floor(Math.random() * items.length)];

/** An attribute that no other card shows. */
const freeAttribute = (cards: HandCard[], attributes: Attribute[]): Attribute | undefined =>
  pickOne(attributes.filter(({ key }) => !cards.some(({ attribute }) => attribute.key === key)));

function dealCards(size: number, showcase: ShowcaseCharacter[], attributes: Attribute[]): HandCard[] {
  const cards: HandCard[] = [];
  for (const character of showcase.slice(0, size)) {
    const attribute = freeAttribute(cards, attributes);
    if (attribute) cards.push({ character, attribute });
  }
  return cards;
}

type Options = { size: number; showcase: ShowcaseCharacter[]; attributes: Attribute[] };

/** Deals the first cards. Then one card flips to another character every few seconds. */
export function useChangingCards({ size, showcase, attributes }: Options) {
  const [cards, setCards] = useState(() => dealCards(size, showcase, attributes));
  const elements = useRef<(HTMLDivElement | null)[]>([]);
  const isStill = useIsStill();

  useEffect(() => {
    if (isStill) return;
    let newest = cards;
    let waiting = showcase.filter((character) => !cards.some((card) => card.character === character));
    let lastPlace = -1;
    let isOpen = true;

    async function changeOne(): Promise<void> {
      const place = pickOne(newest.map((_, index) => index).filter((index) => index !== lastPlace));
      const [character, ...others] = waiting;
      if (document.hidden || place === undefined || !character) return;
      const old = newest[place];
      const element = elements.current[place];
      const attribute = freeAttribute(newest, attributes) ?? old?.attribute;
      if (!old || !element || !attribute) return;

      // With the picture already here, the flip never shows an empty card.
      const image = new Image();
      image.src = pictureUrl(character.imageUrl, 'face');
      await image.decode().catch(() => {}); // a missing picture shows the initials
      await turn(element, 0, 90);
      if (!isOpen) return;
      lastPlace = place;
      waiting = [...others, old.character];
      newest = newest.map((card, index) => (index === place ? { character, attribute, isLoaded: true } : card));
      flushSync(() => setCards(newest)); // before the second half starts
      await turn(element, -90, 0);
    }

    const timer = setInterval(() => void changeOne(), changeEveryMs);
    return () => {
      isOpen = false;
      clearInterval(timer);
    };
    // The cards are only read at the start. After that, this effect is what changes them.
  }, [isStill, showcase, attributes]);

  const keepElement = (place: number) => (element: HTMLDivElement | null) => void (elements.current[place] = element);
  return { cards, keepElement };
}

async function turn(element: HTMLElement, from: number, to: number): Promise<void> {
  const frames = [from, to].map((degrees) => ({ transform: `rotateY(${degrees}deg)` }));
  // It is cancelled when the page closes. Then there is nothing left to do.
  await element.animate(frames, { duration: halfFlipMs, easing: from === 0 ? 'ease-in' : 'ease-out' }).finished.catch(() => {});
}
