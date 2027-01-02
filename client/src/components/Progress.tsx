import type { Account } from '@anime-draft/shared';
import { useAccount } from '../account/useAccount.ts';
import { useRoom } from '../room/useRoom.ts';
import { LevelBar } from './LevelBar.tsx';
import { Problem } from './Problem.tsx';
import { useAccountAction } from './useAccountAction.ts';

// What a player has earned, on their own profile. The names of the titles and the modes come
// from /api/config, so these parts show a moment after the page.

const heading = 'm-0 text-[20px]';
const inWords = (count: number) => count.toLocaleString('en');

export function LevelPart({ level }: { level: Account['level'] }) {
  return (
    <section aria-labelledby="level-title" className="mt-6 @min-[680px]:mt-0 @min-[680px]:self-center">
      <div className="flex items-baseline justify-between gap-x-4">
        <h2 id="level-title" className={heading}>
          Level {level.level}
        </h2>
        <span>{inWords(level.xp)} XP</span>
      </div>
      <div className="my-2">
        <LevelBar level={level} />
      </div>
      <p className="text-[14px] leading-snug text-text-2">
        {inWords(level.to - level.xp)} more XP to level {level.level + 1}. Play signed-in opponents, the daily questions or the Tower.
      </p>
    </section>
  );
}

const row = 'm-0 block w-full rounded-none border-0 border-t border-line px-2.5 py-1 text-left leading-tight desktop:py-[3px]';

/** Every title, also those that the player doesn't have yet. Only the secret one isn't there before they have it. A click on one of theirs shows it by their name, and another click takes it away. */
export function TitlesPart({ title, titles, secretTitle }: Pick<Account, 'title' | 'titles' | 'secretTitle'>) {
  const { config } = useRoom();
  const { chooseTitle } = useAccount();
  const { problem, run } = useAccountAction();
  const known = config?.accounts?.titles ?? [];
  if (known.length === 0) return null;
  const all = secretTitle ? [...known, { key: 'secret' as const, name: secretTitle, how: 'Beat the Tower.' }] : known;
  const hint = title ? 'Choose yours again to hide it.' : titles.length > 0 ? 'Choose one to show it by your name.' : 'Earn one to show it by your name.';
  return (
    <section aria-labelledby="titles-title" className="mt-6 desktop:mt-4">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 id="titles-title" className={heading}>
          Titles
        </h2>
        <p className="text-[14px] text-text-2">{hint}</p>
      </div>
      <div className="text-[14px] text-highlight not-empty:mb-2">
        <Problem text={problem} />
      </div>
      {/* A little wider than the text around it, so that the text in a row with a colour still lines up. */}
      <ul className="-mx-2.5 border-b border-line">
        {all.map(({ key, name, how }) => {
          const isEarned = titles.includes(key);
          const isShown = key === title;
          const words = (
            <>
              <span className="flex items-baseline justify-between gap-x-3">
                <strong>{name}</strong>
                {/* For a screen reader, the pressed button already says this. */}
                <span aria-hidden={isEarned} className={`text-[14px] ${isEarned && !isShown ? 'font-bold text-highlight underline decoration-2 underline-offset-4' : ''}`}>
                  {isShown ? 'Shown' : isEarned ? 'Show' : 'Not yet'}
                </span>
              </span>
              <span className={`block text-[14px] ${isShown ? '' : 'text-text-2'}`}>{how}</span>
            </>
          );
          return (
            <li key={key} data-title={key}>
              {isEarned ? (
                <button
                  type="button"
                  aria-pressed={isShown}
                  onClick={() => void run(() => chooseTitle(isShown ? null : key))}
                  className={`${row} cursor-pointer ${isShown ? 'bg-purple text-bg hover:bg-highlight' : 'bg-transparent text-text hover:bg-bg-2'}`}
                >
                  {words}
                </button>
              ) : (
                <div className={`${row} text-text-2`}>{words}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "Floor 7 in 12 climbs". The best climb is what counts, so it comes first. */
const describeTower = ({ bestFloor, runs }: Account['tower']): string =>
  runs === 0 ? 'Not climbed yet' : `${bestFloor === 0 ? 'No floor' : `Floor ${inWords(bestFloor)}`} in ${runs === 1 ? '1 climb' : `${inWords(runs)} climbs`}`;

/** Matches and wins for each mode, and the best climb of the Tower. Only the player sees them, so matches against guests count too. */
export function RecordPart({ record, tower }: Pick<Account, 'record' | 'tower'>) {
  const { config } = useRoom();
  if (!config) return null;
  return (
    <section aria-labelledby="record-title" className="mt-6 desktop:mt-4">
      <h2 id="record-title" className={heading}>
        Matches
      </h2>
      <table className="mt-1 w-full table-fixed border-collapse text-left leading-tight">
        <thead className="text-[14px] text-text-2">
          <tr>
            <th scope="col" className="p-0 pb-1 font-medium">
              <span className="sr-only">Mode</span>
            </th>
            <th scope="col" className="w-20 p-0 pb-1 text-right font-medium">
              Played
            </th>
            <th scope="col" className="w-20 p-0 pb-1 text-right font-medium">
              Won
            </th>
          </tr>
        </thead>
        <tbody>
          {record.map(({ mode, matches, wins }) => (
            <tr key={mode} data-record={mode} className="border-t border-line">
              <th scope="row" className="px-0 py-1 font-bold">
                {config.modes.find(({ key }) => key === mode)?.name ?? ''}
              </th>
              <td className="p-0 text-right">{inWords(matches)}</td>
              <td className="p-0 text-right">{inWords(wins)}</td>
            </tr>
          ))}
          <tr data-record="tower" className="border-t border-line">
            <th scope="row" className="px-0 py-1 font-bold">
              The Tower
            </th>
            <td colSpan={2} className="p-0 text-right">
              {describeTower(tower)}
            </td>
          </tr>
        </tbody>
      </table>
      <p className="border-t border-line pt-1.5 text-[14px] text-text-2">Matches against guests count here too.</p>
    </section>
  );
}
