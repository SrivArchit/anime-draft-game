import type { LuckOrSkill as Explained, RoomState } from '@anime-draft/shared';
import { describeVerdict, hasLuck, luckNames } from './luck.ts';

type LuckOrSkillProps = {
  state: RoomState;
  results: NonNullable<RoomState['results']>;
  /** From the results. They are null until the server has worked it out. */
  explained: Explained;
  /** "You", "Kabir", "Your team" or "Team 2", for the side with this player. */
  sideOf: (playerId: string) => string;
};

/**
 * What explains the result: one sentence, and for each side how lucky its cards were and how
 * well it placed them. Only words and percentages, never a rating or anything like one.
 */
export function LuckOrSkill({ state, results, explained, sideOf }: LuckOrSkillProps) {
  const isDealt = hasLuck(explained);
  return (
    <>
      <p className="m-0 text-[15px] leading-tight">{describeVerdict(results, explained, state.settings.howToWin, sideOf)}</p>
      <table className="mt-2 w-full table-fixed border-collapse text-left text-[14px] leading-tight">
        <thead className="text-[13px] text-text-2">
          <tr>
            <th scope="col" className="p-0 font-medium">
              <span className="sr-only">{results.teams ? 'Team' : 'Player'}</span>
            </th>
            {isDealt && (
              <th scope="col" className="w-24 p-0 font-medium">
                Luck
              </th>
            )}
            <th scope="col" className="w-14 p-0 text-right font-medium">
              Placing
            </th>
          </tr>
        </thead>
        <tbody>
          {explained.sides.map(({ playerIds: [anyone = ''], placing, luck }) => {
            const name = sideOf(anyone);
            return (
              <tr key={anyone} data-explained={name} className="border-t border-line">
                <th scope="row" title={name} className="truncate px-0 py-[3px] pr-2 font-bold">
                  {name}
                </th>
                {isDealt && <td className="p-0">{luck && luckNames[luck]}</td>}
                <td className="p-0 text-right font-bold">{placing}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[13px] leading-tight text-text-2">
        100% is the best way to place the same cards. 0% is no better than random.
        {isDealt && ' Luck compares the cards with random ones from the same anime.'}
      </p>
    </>
  );
}
