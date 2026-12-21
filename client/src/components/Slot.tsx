import type { RoomState } from '@anime-draft/shared';
import { CharacterPicture } from './CharacterPicture.tsx';

// What the slots of the draft and the cards of the results have in common.

export const slot = 'flex flex-col justify-end border-[1.5px] px-0.5 py-1 text-left tablet:p-2 short:px-0.5 short:py-1';
// The display face needs a slot that is wide enough. "Durability" is its longest word.
export const slotName = 'block text-[13px] leading-[1.15] font-bold [overflow-wrap:normal] @min-[108px]:font-display @min-[108px]:text-[min(18px,13.2cqw)] @min-[108px]:font-normal';
export const slotText = 'line-clamp-2 desktop:line-clamp-3 text-[13px] leading-[1.25]';

export function Kanji({ text, className }: { text: string; className: string }) {
  return (
    // At the same height in every slot, however many lines the text below has.
    <span aria-hidden className={`absolute inset-x-0 top-[38%] -translate-y-1/2 text-center font-display text-[min(52cqw,34cqh)] leading-none ${className}`}>
      {text}
    </span>
  );
}

/** Zoomed in on the face, because a slot is too small for a whole body. */
export function SlotPicture({ character }: { character: RoomState['selections'][number]['character'] }) {
  return (
    <span className="mb-1 block min-h-0 flex-1 desktop:mb-1.5">
      <CharacterPicture character={character} shape="face" />
    </span>
  );
}

/** An attribute with the character that it was taken from. */
export function FilledSlot({ name, pick, className }: { name: string; pick: RoomState['selections'][number]; className: string }) {
  return (
    <div className={`${slot} size-full bg-card ${className}`}>
      <SlotPicture character={pick.character} />
      <p className={slotName}>
        {name}
        <span className="sr-only">: </span>
      </p>
      <p className={`${slotText} text-text-2 [@container(height<130px)]:line-clamp-1 [@container(height<130px)]:break-all`}>{pick.character.name}</p>
      {pick.source === 'auto' && <p className="sr-only"> (picked by the server)</p>}
    </div>
  );
}
