import type { XpUpdate } from '@anime-draft/shared';
import { useRoom } from '../room/useRoom.ts';
import { LevelBar } from './LevelBar.tsx';
import { describeNewTitles, describeXp, isLevelUp } from './xp.ts';

/**
 * On the results page, only for a signed-in player: "+50 XP" and their level, or why there is
 * no XP. It is there from the start and always as tall, so nothing moves when the XP arrives.
 */
export function XpLine({ update }: { update: XpUpdate | null }) {
  const { config } = useRoom();
  const level = update && update.gained > 0 ? update.level : null;
  const newTitles = update ? describeNewTitles(config, update) : '';
  return (
    <div data-xp role="status" className="mt-2 text-[14px] leading-tight max-tablet:[@media(height<720px)]:mt-1.5">
      <div className="flex min-h-5 items-center gap-x-3">
        {update && level ? (
          <>
            <span className="font-display text-[16px] leading-none whitespace-nowrap text-highlight">{describeXp(update)}</span>
            {isLevelUp(update) && <strong className="whitespace-nowrap">Level up!</strong>}
            <div className="max-w-[280px] min-w-0 flex-1">
              <LevelBar level={level} gained={update.gained} />
            </div>
            <span className="whitespace-nowrap">Level {level.level}</span>
          </>
        ) : (
          <span className="text-text-2">{describeXp(update)}</span>
        )}
      </div>
      {newTitles && <p className="mt-0.5 font-bold text-highlight">{newTitles}</p>}
    </div>
  );
}
