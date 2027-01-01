import type { TowerRun } from '@anime-draft/shared';
import { describeFighters, shortName } from '../tower/useTower.ts';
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

type TowerOpponentsProps = { opponents: Fighters[]; chosen: number | null; onChoose: (index: number) => void };

/** Who waits on this floor: three to choose from, or one boss. A fusion shows all its faces. */
export function TowerOpponents({ opponents, chosen, onChoose }: TowerOpponentsProps) {
  const isBoss = opponents.length === 1;
  return (
    <section aria-label={isBoss ? 'The boss' : 'Choose an opponent'} className="flex h-full min-h-0 justify-center gap-2 tablet:gap-3 desktop:gap-4">
      {opponents.map((fighters, index) => {
        const isChosen = index === chosen;
        const inside = (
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
        const look = `punched m-0 flex h-full min-w-0 flex-1 flex-col rounded-none border-[1.5px] bg-card px-1.5 pt-5 pb-1.5 text-left text-text desktop:px-2.5 desktop:pt-[26px] desktop:pb-2.5`;
        const label = fighters.map(({ name, anime }) => `${name}, ${anime}`).join(' and ');
        return isBoss ? (
          <article key={index} data-opponent aria-label={`The boss: ${label}`} className={`${look} max-w-[420px] border-highlight short:max-w-[460px] desktop:max-w-[540px]`}>
            {inside}
          </article>
        ) : (
          <button key={index} type="button" data-opponent aria-label={label} aria-pressed={isChosen} onClick={() => onChoose(index)} className={`${look} cursor-pointer hover:border-highlight ${isChosen ? 'border-highlight' : 'border-purple'}`}>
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
