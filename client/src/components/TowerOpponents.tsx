import type { TowerRun } from '@anime-draft/shared';
import type { CSSProperties } from 'react';
import { describeFighters, mostShown, shortName } from '../tower/useTower.ts';
import { CharacterPicture } from './CharacterPicture.tsx';

type Fighters = TowerRun['opponents'][number];

/** Everyone in an opponent. Beside each other where the box is wide, otherwise the first one above the others. */
function Faces({ fighters }: { fighters: Fighters }) {
  const count = fighters.length;
  const grid = count === 1 ? '' : count === 2 ? 'grid-rows-2 [@container(min-aspect-ratio:1/1)]:grid-cols-2 [@container(min-aspect-ratio:1/1)]:grid-rows-1' : 'grid-cols-2 grid-rows-2 [@container(min-aspect-ratio:1/1)]:grid-cols-3 [@container(min-aspect-ratio:1/1)]:grid-rows-1';
  return (
    <span className="block min-h-0 flex-1 [container-type:size]">
      <span className={`grid size-full gap-0.5 *:min-h-0 *:min-w-0 ${grid}`}>
        {fighters.map((character, index) => (
          <span key={character.characterId} className={`block border border-line-2 ${count === 3 && index === 0 ? 'col-span-2 [@container(min-aspect-ratio:1/1)]:col-span-1' : ''}`}>
            <CharacterPicture character={character} shape={count === 1 ? 'card' : 'face'} />
          </span>
        ))}
      </span>
    </span>
  );
}

/** The side of each small square, so that this many are as large as possible in a box of this shape, its width divided by its height. */
function faceSize(count: number, shape: number): string {
  const sizeIn = (columns: number) => Math.min(shape / columns, 1 / Math.ceil(count / columns));
  const columns = Array.from({ length: count }, (_, index) => index + 1).reduce((best, next) => (sizeIn(next) > sizeIn(best) ? next : best));
  return `min((100cqw - 1px) / ${columns}, (100cqh - 1px) / ${Math.ceil(count / columns)})`;
}

/** A large boss: the first one large, and the others as small faces beside it, or below it where the box is so tall that a wide picture doesn't cut the head. */
function ManyFaces({ fighters: [first, ...others] }: { fighters: Fighters }) {
  const sizes = { '--flat': faceSize(others.length, 3), '--square': faceSize(others.length, 1), '--narrow': faceSize(others.length, 0.55) } as CSSProperties;
  return (
    <span className="block min-h-0 flex-1 [container-type:size]">
      <span className="flex size-full flex-col gap-1 [@container(min-aspect-ratio:4/5)]:flex-row">
        <span data-boss-first className="block min-h-0 flex-[3] border border-line-2 [@container(min-aspect-ratio:4/5)]:w-[min(75cqh,58cqw)] [@container(min-aspect-ratio:4/5)]:flex-none">
          <CharacterPicture character={first!} shape="card" />
        </span>
        {/* Beside the first one, no face is higher than half of it. */}
        <span className="block min-h-0 min-w-0 flex-1 [--most:100cqh] [container-type:size] [@container(min-aspect-ratio:4/5)]:[--most:50cqh]">
          <span style={sizes} className="flex size-full flex-wrap content-center justify-center [--face:var(--square)] [@container(max-aspect-ratio:3/4)]:[--face:var(--narrow)] [@container(min-aspect-ratio:2/1)]:[--face:var(--flat)]">
            {others.map((character) => (
              <span key={character.characterId} data-boss-face className="block size-[min(var(--face),var(--most))] p-px">
                <span className="block size-full border border-line-2">
                  <CharacterPicture character={character} shape="face" />
                </span>
              </span>
            ))}
          </span>
        </span>
      </span>
    </span>
  );
}

/**
 * A boss who is one character. On a tablet and a laptop the picture is as large as the box allows.
 * On a phone that box is so wide that it would cut the face. So there the whole 3:4 picture is as
 * high as the card, with the text beside it, and the holes are over the text.
 */
function Boss({ character: { title, anime, ...character } }: { character: Fighters[number] }) {
  const name = shortName(character.name);
  const hasLongWord = name.split(/[\s-]/).some((word) => word.length > 10); // it must fit in one line beside the picture
  return (
    <article
      data-opponent
      aria-label={`The boss: ${[character.name, title, anime].filter(Boolean).join(', ')}`}
      className={`${card} max-w-[420px] border-highlight desktop:max-w-[540px] beside:h-auto beside:max-w-[460px] beside:flex-row beside:self-center beside:bg-transparent beside:p-0 beside:[mask:none]`}
    >
      <div data-boss-picture className="min-h-0 flex-1 border border-line-2 beside:aspect-[3/4] beside:h-[min(100cqh-3px,min(100cqw,460px)*0.75)] beside:flex-none beside:border-0">
        <CharacterPicture character={character} shape="card" />
      </div>
      <div aria-hidden className="mt-1.5 min-w-0 leading-[1.25] desktop:mt-2 beside:mt-0 beside:flex beside:flex-1 beside:flex-col beside:justify-center beside:bg-card beside:px-3 beside:pt-5 beside:pb-2 beside:punched">
        <strong className={`line-clamp-2 font-display text-[20px] leading-[1.1] font-normal desktop:text-[24px] beside:line-clamp-3 ${hasLongWord ? 'beside:text-[14px]' : 'beside:text-[17px]'}`}>{name}</strong>
        {title !== '' && <span className="mt-0.5 line-clamp-1 text-[14px] desktop:text-[15px] beside:mt-2 beside:line-clamp-3">{title}</span>}
        <span className="line-clamp-1 text-[14px] text-text-2 beside:mt-1 beside:line-clamp-3">{anime}</span>
      </div>
    </article>
  );
}

const card = 'punched m-0 flex h-full min-w-0 flex-1 flex-col rounded-none border-[1.5px] bg-card px-1.5 pt-5 pb-1.5 text-left text-text desktop:px-2.5 desktop:pt-[26px] desktop:pb-2.5';

type TowerOpponentsProps = { opponents: Fighters[]; chosen: number | null; onChoose: (index: number) => void };

/** Who waits on this floor: three to choose from, or one boss. A fusion shows all its faces, and up to three names. */
export function TowerOpponents({ opponents, chosen, onChoose }: TowerOpponentsProps) {
  const isBoss = opponents.length === 1;
  const [boss, ...others] = isBoss ? opponents[0]! : [];
  if (boss && others.length === 0) {
    return (
      <section aria-label="The boss" className="flex h-full min-h-0 justify-center [container-type:size]">
        <Boss character={boss} />
      </section>
    );
  }
  return (
    <section aria-label={isBoss ? 'The boss' : 'Choose an opponent'} className="flex h-full min-h-0 justify-center gap-2 tablet:gap-3 desktop:gap-4">
      {opponents.map((fighters, index) => {
        const isChosen = index === chosen;
        const isLarge = fighters.length > mostShown;
        const inside = isLarge ? (
          <>
            <ManyFaces fighters={fighters} />
            <strong aria-hidden className="mt-1 line-clamp-2 shrink-0 font-display text-[17px] leading-[1.15] font-normal short:line-clamp-1 short:text-[15px] tablet:text-[20px] desktop:mt-2 desktop:text-[24px]">
              {describeFighters(fighters.map(({ name }) => ({ name: shortName(name) })))}
            </strong>
          </>
        ) : (
          <>
            <Faces fighters={fighters} />
            <span aria-hidden className="mt-1 block leading-[1.2] desktop:mt-2">
              {fighters.map(({ characterId, name }) => (
                <strong key={characterId} className={`text-[13px] tablet:text-[15px] short:text-[13px] desktop:text-[17px] ${fighters.length === 1 ? 'line-clamp-2 short:line-clamp-1' : 'block truncate'}`}>
                  {shortName(name)}
                </strong>
              ))}
              {fighters.length === 1 && <span className="line-clamp-1 text-[13px] break-all text-text-2 short:hidden desktop:text-[14px]">{fighters[0]?.anime}</span>}
            </span>
          </>
        );
        const label = fighters.map(({ name, anime }) => `${name}, ${anime}`).join(' and ');
        return isBoss ? (
          <article key={index} data-opponent aria-label={`The boss: ${label}`} className={`${card} max-w-[420px] border-highlight short:max-w-[460px] desktop:max-w-[540px]`}>
            {inside}
          </article>
        ) : (
          <button key={index} type="button" data-opponent aria-label={label} aria-pressed={isChosen} onClick={() => onChoose(index)} className={`${card} cursor-pointer hover:border-highlight ${isChosen ? 'border-highlight' : 'border-purple'}`}>
            {inside}
            <span aria-hidden className={`mt-1 block py-0.5 text-center text-[13px] leading-tight font-bold short:hidden desktop:mt-2 desktop:py-1.5 desktop:text-[16px] ${isChosen ? 'bg-highlight text-bg' : 'bg-mute text-text'}`}>
              {isChosen ? 'Chosen' : 'Choose'}
            </span>
          </button>
        );
      })}
    </section>
  );
}

/** The next boss is on show all the time. */
export function NextBoss({ boss }: { boss: NonNullable<TowerRun['nextBoss']> }) {
  return (
    <div data-next-boss className="m-0 mt-1.5 flex min-w-0 items-center gap-2 text-[14px] leading-tight short:mt-1 desktop:mt-3 desktop:text-[16px]">
      <span aria-hidden className="flex shrink-0 gap-0.5">
        {boss.characters.map((character) => (
          <span key={character.characterId} className="size-9 border border-line-2 short:size-7 desktop:size-12">
            <CharacterPicture character={character} shape="face" />
          </span>
        ))}
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] text-text-2 desktop:text-[15px]">Boss on floor {boss.floor}</span>
        <strong className="line-clamp-1 break-all">{describeFighters(boss.characters)}</strong>
      </span>
    </div>
  );
}
