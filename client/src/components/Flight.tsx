import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import { useIsStill } from '../scene/useMedia.ts';
import { CharacterCard, type Character } from './CharacterCard.tsx';
import { CharacterPicture } from './CharacterPicture.tsx';
import { buildKey } from './teams.ts';

type Pick = RoomState['selections'][number];

export const flightMs = 600;

/** Marks the slot or the small cell where a pick lands. Teammates share theirs (see buildKey). */
export const landingMark = (build: string, attributeKey: string): string => `${build} ${attributeKey}`;

/** True only while the last card of the match flies. Every other pick arrives with the next turn. */
export const isTaken = ({ selections }: RoomState, turn: { turnId: number }): boolean => selections.at(-1)?.turnId === turn.turnId;

/**
 * The pick that ended the last turn, while its card is still flying. Null for a page that
 * has just opened, or that missed a turn, because then nobody saw that card in the middle.
 */
function useNewPick({ turn, selections }: RoomState) {
  const isStill = useIsStill();
  const lastTurnId = useRef<number | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);
  const turnId = turn?.turnId ?? null;
  const newest = selections.at(-1);

  useLayoutEffect(() => {
    const wasShown = newest !== undefined && newest.turnId === lastTurnId.current;
    lastTurnId.current = turnId;
    if (wasShown && !isStill) setPick(newest);
  }, [turnId, newest, isStill]);

  return { pick, endFlight: () => setPick(null) };
}

type FlightsProps = {
  state: RoomState;
  /** A Mega draft: the card flies from its place among the open cards, not from the middle. */
  isFromOpenCards?: boolean;
};

/**
 * Lies on top of the draft. The card that was just taken flies to the slot of whoever took
 * it. The page below already shows the next turn, so this is only a picture: nothing waits
 * for it, and clicks go through it. Its parent must be the box that it flies in.
 */
export function Flights({ state, isFromOpenCards = false }: FlightsProps) {
  const { pick, endFlight } = useNewPick(state);
  if (!pick) return null;
  const landing = landingMark(buildKey(state, pick.playerId), pick.attributeKey);
  return <Flight key={pick.turnId} pick={pick} landing={landing} isFromOpenCards={isFromOpenCards} onEnd={endFlight} />;
}

type FlightProps = {
  pick: { character: Character };
  landing: string;
  /** Its face flies, not the whole card. */
  isFromOpenCards: boolean;
  /** Where its face stands, as a selector. Without it: the open card of a Mega draft, or the middle. */
  from?: string;
  onEnd: () => void;
};

/**
 * In Normal and a Team duel the large card flies from the middle and shrinks to the slot's
 * width. In a Mega draft the card's face flies from the grid, and grows or shrinks until it
 * fits inside the slot or the small cell. The motion is the same.
 */
export function Flight({ pick, landing, isFromOpenCards, from: place, onEnd }: FlightProps) {
  const box = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const flying = box.current;
    const page = flying?.parentElement;
    const takeOff = place ?? (isFromOpenCards ? `[data-open-card="${CSS.escape(pick.character.characterId)}"]` : '[data-take-off]');
    const start = page?.querySelector<HTMLElement>(takeOff);
    const end = page?.querySelector(`[data-landing="${CSS.escape(landing)}"]`);
    // The card itself, not the box it stands in.
    const card = isFromOpenCards ? flying?.firstElementChild : flying?.querySelector('article');
    if (!flying || !page || !start || !end || !(card instanceof HTMLElement)) return onEnd();

    const [from, to, origin] = [start, end, page].map((element) => element.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
    // A Bid war's pictures are tall on a laptop. A square from their middle still fits its slot when it tilts.
    const width = place ? Math.min(from.width, from.height) : from.width;
    const height = place ? width : from.height;
    flying.style.left = `${from.x + (from.width - width) / 2 - origin.x}px`;
    flying.style.top = `${from.y + (from.height - height) / 2 - origin.y}px`;
    flying.style.width = `${width}px`;
    flying.style.height = `${height}px`;

    const x = to.x + to.width / 2 - (from.x + from.width / 2);
    const y = to.y + to.height / 2 - (from.y + from.height / 2);
    const scale = isFromOpenCards ? Math.min(to.width / width, to.height / height) : to.width / card.offsetWidth;
    const animation = flying.animate(
      [
        { transform: 'none', opacity: 1, easing: 'cubic-bezier(0.5, 0, 0.25, 1)' },
        { transform: `translate(${x}px, ${y}px) rotate(2.5deg) scale(${scale})`, opacity: 1, offset: 0.85 },
        { transform: `translate(${x}px, ${y}px) rotate(2.5deg) scale(${scale})`, opacity: 0 },
      ],
      { duration: flightMs },
    );
    animation.onfinish = onEnd;
    return () => animation.cancel();
    // It flies once. Nothing that changes later on the page may start it again.
  }, []);

  return (
    <div ref={box} data-flight data-name={pick.character.name} aria-hidden inert className="pointer-events-none absolute z-20">
      {isFromOpenCards ? (
        // The face as it looks among the open cards.
        <div className="size-full border-[1.5px] border-line-2">
          <CharacterPicture character={pick.character} shape="face" isLoaded />
        </div>
      ) : (
        <CharacterCard character={pick.character} isLoaded />
      )}
    </div>
  );
}
