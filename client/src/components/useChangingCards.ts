import type { PublicConfig, ShowcaseCharacter } from '@anime-draft/shared';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useIsStill } from '../scene/useMedia.ts';
import { pictureUrl } from './pictureUrl.ts';

type Attribute = PublicConfig['attributes'][number];

/** A card that shows a character from /api/showcase. */
export type FlippingCard = {
  character: ShowcaseCharacter;
  /** Its picture was loaded before the card was shown. */
  isLoaded?: boolean;
};
export type HandCard = FlippingCard & { attribute: Attribute };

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

/** The landing page's hand: each card shows a character and an attribute that no other card shows. */
export function useChangingCards({ size, showcase, attributes }: Options) {
  const [first] = useState(() => dealCards(size, showcase, attributes));
  return useFlippingCards({
    first,
    makeCard: (character, cards, old) => ({ character, attribute: freeAttribute(cards, attributes) ?? old.attribute, isLoaded: true }),
    showcase,
  });
}

type FlipOptions<Card extends FlippingCard> = {
  /** The cards at the start. */
  first: Card[];
  /** Every character that may be shown. Those not on a card wait for their turn. */
  showcase: ShowcaseCharacter[];
  /** What a card shows after the flip. `old` is the card that it replaces. */
  makeCard: (character: ShowcaseCharacter, cards: Card[], old: Card) => Card;
};

/**
 * Every few seconds one card flips to a character that isn't showing, never the same card
 * twice in a row. With reduced motion the cards stay as they are. The options are read
 * once, so a new list of characters needs a new component (a new `key`).
 */
export function useFlippingCards<Card extends FlippingCard>({ first, showcase, makeCard }: FlipOptions<Card>) {
  const [cards, setCards] = useState(first);
  const elements = useRef<(HTMLDivElement | null)[]>([]);
  const start = useRef({ showcase, makeCard });
  /** The cards on the page now, for an effect that starts again. */
  const shown = useRef(first);
  const isStill = useIsStill();

  useEffect(() => {
    if (isStill) return;
    let newest = shown.current;
    let waiting = start.current.showcase.filter((character) => !newest.some((card) => card.character === character));
    let lastPlace = -1;
    let isOpen = true;

    async function changeOne(): Promise<void> {
      const place = pickOne(newest.map((_, index) => index).filter((index) => index !== lastPlace));
      const [character, ...others] = waiting;
      if (document.hidden || place === undefined || !character) return;
      const old = newest[place];
      const element = elements.current[place];
      if (!old || !element) return;

      // With the picture already here, the flip never shows an empty card.
      const image = new Image();
      image.src = pictureUrl(character.imageUrl, 'face');
      await image.decode().catch(() => {}); // a missing picture shows the initials
      await turn(element, 0, 90);
      if (!isOpen) return;
      lastPlace = place;
      waiting = [...others, old.character];
      const card = start.current.makeCard(character, newest, old);
      newest = newest.map((current, index) => (index === place ? card : current));
      shown.current = newest;
      flushSync(() => setCards(newest)); // before the second half starts
      await turn(element, -90, 0);
    }

    const timer = setInterval(() => void changeOne(), changeEveryMs);
    return () => {
      isOpen = false;
      clearInterval(timer);
    };
  }, [isStill]);

  const keepElement = (place: number) => (element: HTMLDivElement | null) => void (elements.current[place] = element);
  return { cards, keepElement };
}

async function turn(element: HTMLElement, from: number, to: number): Promise<void> {
  const frames = [from, to].map((degrees) => ({ transform: `rotateY(${degrees}deg)` }));
  // It is cancelled when the page closes. Then there is nothing left to do.
  await element.animate(frames, { duration: halfFlipMs, easing: from === 0 ? 'ease-in' : 'ease-out' }).finished.catch(() => {});
}
