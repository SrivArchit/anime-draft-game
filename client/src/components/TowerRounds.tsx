import type { TowerFight, TowerRun } from '@anime-draft/shared';
import { useRoom } from '../room/useRoom.ts';
import { CharacterPicture } from './CharacterPicture.tsx';

type TowerRoundsProps = { fight: TowerFight; attributes: TowerRun['attributes'] };

/** Every round of a fight in the Tower, in the order it was fought: how close it was, and both faces. The one with the point has the bright border. */
export function TowerRounds({ fight, attributes }: TowerRoundsProps) {
  const { config } = useRoom();
  return (
    <ol className="m-0 grid list-none grid-cols-2 gap-x-2.5 p-0 tablet:gap-x-6">
      {fight.rounds.map(({ attributeKey, own, other, wonBy, label }) => {
        const name = attributes.find(({ key }) => key === attributeKey)?.name ?? '';
        const labelName = config?.clashLabels.find(({ key }) => key === label)?.name ?? '';
        const isPrize = attributeKey === fight.prizeKey;
        const words = wonBy === 'you' ? 'you got the point' : wonBy === 'tower' ? 'the Tower got the point' : 'no point';
        return (
          <li key={attributeKey} data-round={attributeKey} className="flex min-w-0 items-center gap-1 border-t border-line py-0.5 nth-[-n+2]:border-t-0 desktop:py-1.5">
            <span className="min-w-0 flex-1 leading-[1.15]">
              <span className="block truncate text-[13px] font-bold tablet:text-[15px] short:text-[13px]">
                {name}
              </span>
              <span className="block truncate text-[13px] text-text-2">
                {isPrize && <span className="text-highlight">★ </span>}
                {labelName}
              </span>
              <span className="sr-only">
                {own.name} against {other.name}, {words}
                {isPrize && ', your prize'}
              </span>
            </span>
            {[
              { character: own, hasPoint: wonBy === 'you' },
              { character: other, hasPoint: wonBy === 'tower' },
            ].map(({ character, hasPoint }, index) => (
              <span key={index} title={character.name} className={`block size-7 shrink-0 tablet:size-9 short:size-7 border-2 desktop:size-11 ${hasPoint ? 'border-highlight' : 'border-line opacity-60'}`}>
                <CharacterPicture character={character} shape="face" />
              </span>
            ))}
          </li>
        );
      })}
    </ol>
  );
}
