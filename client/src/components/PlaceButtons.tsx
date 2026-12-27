import type { RoomState } from '@anime-draft/shared';
import { useRef, type RefObject } from 'react';
import { useRoom, type ActionResult } from '../room/useRoom.ts';
import { Problem } from './Problem.tsx';
import { useAction } from './useAction.ts';
import { useNextFocus } from './useNextFocus.ts';

type PlaceButtonsProps = {
  state: RoomState;
  turn: NonNullable<RoomState['turn']>;
  myId: string;
  shortOf: (key: string) => string;
  onTake: (attributeKey: string) => Promise<ActionResult>;
  onSuggest: (attributeKey: string | null) => Promise<ActionResult>;
  /** Takes the focus when the buttons go away. */
  nextFocus: RefObject<HTMLElement | null>;
};

/** A Bid war on a phone held sideways: your free slots as buttons beside the cards, with their short labels. */
export function PlaceButtons({ state, turn, myId, shortOf, onTake, onSuggest, nextFocus }: PlaceButtonsProps) {
  const { isConnected } = useRoom();
  const { problem, run } = useAction();
  const list = useRef<HTMLUListElement>(null);
  useNextFocus(list, nextFocus);
  const isMine = turn.playerId === myId;
  if (!isMine && !turn.suggesterIds.includes(myId)) return null;
  const free = state.attributes.filter(({ key }) => turn.availableAttributes.includes(key));
  return (
    <div className="mt-1 bg-card p-1.5">
      <ul ref={list} aria-label="Your free attributes" className="m-0 grid list-none grid-cols-5 gap-1 p-0">
        {free.map(({ key, name }) => {
          const isSuggested = turn.suggestion?.attributeKey === key;
          return (
            <li key={key} className="min-w-0">
              <button
                type="button"
                data-own-sound // it plays "pick" when both cards are placed, not a click
                aria-label={isMine ? name : `Suggest ${name}`}
                aria-pressed={isMine ? undefined : isSuggested}
                disabled={!isConnected}
                onClick={() => void run(() => (isMine ? onTake(key) : onSuggest(isSuggested ? null : key)))}
                className={`m-0 h-11 w-full cursor-pointer rounded-[3px] border-[1.5px] p-0 text-[14px] font-bold enabled:hover:border-highlight disabled:cursor-not-allowed ${isSuggested ? 'border-highlight bg-highlight text-bg' : 'border-purple bg-bg-2 text-text'}`}
              >
                {shortOf(key)}
              </button>
            </li>
          );
        })}
      </ul>
      <div className="font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </div>
  );
}
