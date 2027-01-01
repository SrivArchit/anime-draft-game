import type { TowerRun } from '@anime-draft/shared';
import type { CSSProperties } from 'react';
import { useRoom } from '../room/useRoom.ts';
import type { Character } from './CharacterCard.tsx';
import { landingMark } from './Flight.tsx';
import { Kanji, kanjiSlotName, kanjiSlotText, slot, slotName, SlotPicture, slotText } from './Slot.tsx';

type TowerBuildProps = {
  run: TowerRun;
  title: string;
  /** The card to place. Then the free attributes are buttons. */
  card?: Character | null;
  onPlace?: (attributeKey: string) => void;
  /** Before a fight, every attribute is a button that makes it the prize. */
  onPrize?: (attributeKey: string) => void;
  prizeKey?: string | null;
};

const button = 'm-0 size-full cursor-pointer rounded-none text-text transition-transform duration-150 motion-reduce:transition-none hover:-translate-y-1 focus-visible:-translate-y-1';

/** The player's own build in the Tower, one slot for each attribute. It looks like the slots of a match. */
export function TowerBuild({ run, title, card = null, onPlace, onPrize, prizeKey = null }: TowerBuildProps) {
  const { config } = useRoom();
  const count = run.attributes.length;
  const columns: CSSProperties & Record<'--all' | '--half', number> = { '--all': count, '--half': Math.ceil(count / 2) };

  return (
    <section aria-labelledby="tower-build" className="flex h-full min-h-0 flex-col">
      <h2 id="tower-build" className="m-0 mb-1 font-body text-[14px] leading-tight font-bold short:sr-only desktop:mb-2 desktop:text-[17px]">
        {title}
      </h2>
      <ul
        style={columns}
        className="grid min-h-0 flex-1 auto-rows-[minmax(0,1fr)] grid-cols-[repeat(var(--half),minmax(0,1fr))] gap-1.5 tablet:gap-2.5 short:grid-cols-[repeat(var(--all),minmax(0,1fr))] short:gap-1 desktop:gap-3"
      >
        {run.attributes.map(({ key, name, description }) => {
          const owner = run.build.find(({ attributeKey }) => attributeKey === key)?.character;
          const kanji = config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
          const isPrize = key === prizeKey;
          const filled = owner && (
            <>
              <SlotPicture
                character={owner}
                badge={
                  isPrize && (
                    <span aria-hidden className="absolute top-0 left-0 bg-highlight px-1 text-[13px] leading-tight font-bold text-bg">
                      ★<span className="max-tablet:hidden short:hidden"> Prize</span>
                    </span>
                  )
                }
              />
              <span className={`${slotName} short:tracking-tight`}>
                {name}
                <span className="sr-only">: </span>
              </span>
              <span className={`${slotText} [@container(height<130px)]:line-clamp-1 [@container(height<130px)]:break-all [@container(height<76px)]:hidden ${isPrize ? '' : 'text-text-2'}`}>{owner.name}</span>
            </>
          );
          const empty = (
            <>
              <Kanji text={kanji} className={card ? 'text-highlight' : 'text-line'} />
              <span className={`${slotName} ${kanjiSlotName} short:tracking-tight`}>{name}</span>
              <span className={`${slotText} ${kanjiSlotText} text-text-2 max-tablet:hidden short:hidden`}>{description}</span>
            </>
          );
          return (
            <li key={key} data-landing={landingMark('tower', key)} className="[container-type:size]">
              {filled && onPrize && (
                <button type="button" aria-pressed={isPrize} onClick={() => onPrize(key)} className={`${slot} ${button} bg-card ${isPrize ? 'border-highlight outline-2 outline-highlight' : 'border-purple'} hover:border-highlight`}>
                  {filled}
                </button>
              )}
              {filled && !onPrize && <div className={`${slot} size-full border-line bg-card`}>{filled}</div>}
              {!owner && card && (
                // It plays "pick" when the server has taken it, not a click.
                <button type="button" data-own-sound aria-label={name} onClick={() => onPlace?.(key)} className={`${slot} ${button} border-purple bg-card hover:border-highlight`}>
                  {empty}
                </button>
              )}
              {!owner && !card && <div className={`${slot} size-full border-mute bg-bg-2`}>{empty}</div>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
