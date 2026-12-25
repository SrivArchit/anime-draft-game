import type { RoomState } from '@anime-draft/shared';
import { CharacterPicture } from './CharacterPicture.tsx';

/** A character as the page gets it: a turn's card, an open card, or a pick. Never a rating. */
export type Character = RoomState['selections'][number]['character'];

/** As large as the box around it allows, which must have [container-type:size]. */
export const cardShape = 'aspect-[3/5] h-[min(100cqh,calc(100cqw*5/3))] -rotate-[2.5deg]';

/**
 * The big card in front of the moon. It is as large as the box it is in allows. The
 * text takes the space it needs, and the picture fills the rest.
 */
export function CharacterCard({ character, isLoaded }: { character: Character; isLoaded?: boolean }) {
  const { name, title, anime } = character;
  const isLong = name.length > 18;
  return (
    <div className="grid size-full place-items-center [container-type:size]">
      <article
        aria-label="Character"
        className={`punched flex ${cardShape} flex-col border border-line-2 bg-card px-2 pt-6 pb-2 desktop:px-2.5 desktop:pt-[26px] desktop:pb-2.5 short:px-1 short:pt-5 short:pb-1`}
      >
        <div className="min-h-0 flex-1 border-[1.5px] border-line-2">
          <CharacterPicture character={character} shape="card" isLoaded={isLoaded} />
        </div>
        <h3 className={`mt-1.5 leading-[1.1] desktop:mt-2 ${isLong ? 'text-[15px] desktop:text-[18px] [@container(height<270px)]:text-[13px]' : 'text-[18px] desktop:text-[24px] short:text-[13px]!'} short:mt-1! short:line-clamp-2`}>
          {name}
        </h3>
        {/* On a very small card, each of these gets one line, so that the picture stays large enough.
            On a phone held sideways only the name is left. */}
        {title !== '' && <p className={`mt-0.5 line-clamp-2 ${small}`}>{title}</p>}
        <p className={`line-clamp-2 text-text-2 ${small}`}>
          <span className="sr-only">From </span>
          {anime}
        </p>
      </article>
    </div>
  );
}

const small = 'text-[13px] leading-[1.25] desktop:text-[14px] [@container(height<270px)]:line-clamp-1 [@container(height<270px)]:break-all short:hidden!';
