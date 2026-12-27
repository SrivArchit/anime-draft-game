import type { RoomState } from '@anime-draft/shared';
import type { ReactNode } from 'react';
import { CharacterPicture } from './CharacterPicture.tsx';

// What the slots of the draft and the cards of the results have in common.

export const slot = 'flex flex-col justify-end border-[1.5px] px-0.5 py-1 text-left tablet:p-2 short:px-0.5 short:py-1';
// The display face needs a slot that is wide enough. "Durability" is its longest word.
export const slotName = 'block text-[13px] leading-[1.15] font-bold [overflow-wrap:normal] @min-[108px]:font-display @min-[108px]:text-[min(18px,13.2cqw)] @min-[108px]:font-normal';
export const slotText = 'line-clamp-2 desktop:line-clamp-3 text-[13px] leading-[1.25]';

/**
 * Fills the space above the attribute's text and never covers it. That text has a fixed
 * height (see kanjiSlotName and kanjiSlotText), so the kanji stands at the same height
 * in every slot of a row. Where the space is too small, it is left out.
 */
export function Kanji({ text, className }: { text: string; className: string }) {
  return (
    <span aria-hidden className="grid min-h-0 flex-1 place-items-center [container-type:size]">
      <span data-kanji className={`font-display text-[min(52cqw,88cqh)] leading-none [@container(height<20px)]:hidden ${className}`}>
        {text}
      </span>
    </span>
  );
}

/** Under a kanji: two lines for every attribute name, so that the kanji stays level. */
export const kanjiSlotName = 'flex min-h-[2.3em] flex-col justify-end';
/** Under a kanji: two lines for every description. A slot too short for them leaves them out. */
export const kanjiSlotText = 'min-h-[2.5em] [@container(height<120px)]:hidden';

type SlotPictureProps = {
  character: RoomState['selections'][number]['character'];
  /** On the lower left corner. */
  badge?: ReactNode;
  /** In a Team duel, who placed the card, on the lower right corner. */
  placer?: string;
};

/** Zoomed in on the face, because a slot is too small for a whole body. */
export function SlotPicture({ character, badge, placer }: SlotPictureProps) {
  return (
    <span className="relative mb-1 block min-h-0 flex-1 desktop:mb-1.5">
      <CharacterPicture character={character} shape="face" />
      {badge}
      {placer && (
        <span aria-hidden className="absolute right-0 bottom-0 max-w-[70%] [@container(height<66px)]:hidden truncate bg-bg/85 px-1 text-[13px] leading-tight font-bold text-text">
          {placer}
        </span>
      )}
    </span>
  );
}

type FilledSlotProps = { name: string; pick: RoomState['selections'][number]; className: string; badge?: ReactNode; placer?: string };

/** An attribute with the character that it was taken from. */
export function FilledSlot({ name, pick, className, badge, placer }: FilledSlotProps) {
  return (
    <div className={`${slot} size-full bg-card ${className}`}>
      <SlotPicture character={pick.character} badge={badge} placer={placer} />
      <p className={slotName}>
        {name}
        <span className="sr-only">: </span>
      </p>
      <p className={`${slotText} text-text-2 [@container(height<130px)]:line-clamp-1 [@container(height<130px)]:break-all [@container(height<76px)]:hidden`}>{pick.character.name}</p>
      {pick.source === 'auto' && <p className="sr-only"> (picked by the server)</p>}
      {placer && <p className="sr-only">, placed by {placer === 'You' ? 'you' : placer}</p>}
    </div>
  );
}
