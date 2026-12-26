import type { ClashRound, FlagDirection, RoomState } from '@anime-draft/shared';
import { useRoom } from '../room/useRoom.ts';
import { CharacterPicture } from './CharacterPicture.tsx';

type Pick = RoomState['selections'][number];

type ClashRoundsProps = {
  state: RoomState;
  rounds: ClashRound[];
  /** "You", "Kabir", "Your team" or "Team 2", for the side with this player. */
  sideOf: (playerId: string) => string;
  /** This player's flags, by turn. */
  flags?: Record<number, FlagDirection>;
  /** With this, each face is a button that asks whether the pick feels wrong. */
  onChoose?: (pick: Pick) => void;
};

/**
 * Every round of the Clash, in the order it was fought: the attribute, who got the point
 * and how close it was, and each side's face. Tapping a face opens "Does this feel wrong?".
 */
export function ClashRounds({ state, rounds, sideOf, flags = {}, onChoose }: ClashRoundsProps) {
  const { config } = useRoom();
  // The picks that were fought: in Normal only those of players still in the match, and every team's.
  const isTeams = state.players.some(({ team }) => team !== null);
  const tookPart = (pick: Pick) => isTeams || state.players.some(({ playerId, status }) => playerId === pick.playerId && status === 'active');
  const picksOf = (attributeKey: string) => state.selections.filter((pick) => pick.attributeKey === attributeKey && tookPart(pick));
  // 3 or 4 faces leave too little room beside them, so they go under the round's name.
  const first = rounds[0];
  const isStacked = first !== undefined && picksOf(first.attributeKey).length > 2;

  return (
    <ol className="m-0 list-none p-0">
      {rounds.map(({ attributeKey, wonBy, label }, index) => {
        const name = state.attributes.find(({ key }) => key === attributeKey)?.name ?? attributeKey;
        const labelName = config?.clashLabels.find(({ key }) => key === label)?.name ?? '';
        const winner = wonBy[0];
        const picks = picksOf(attributeKey);
        const outcome = `${winner ? sideOf(winner) : 'No point'} · ${labelName}`;
        return (
          <li
            key={attributeKey}
            data-round={attributeKey}
            className={`grid items-center gap-x-2 border-t border-line py-1.5 first:border-t-0 ${isStacked ? 'grid-cols-[1.5rem_minmax(0,1fr)] gap-y-1' : 'grid-cols-[1.5rem_minmax(0,1fr)_auto]'}`}
          >
            <span className="font-display text-[14px] leading-none text-text-2">{index + 1}</span>
            {isStacked ? (
              <span className="min-w-0 truncate text-[14px] leading-tight">
                <span className="font-bold">{name}</span>
                <span className="text-[13px] text-text-2"> · {outcome}</span>
              </span>
            ) : (
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[14px] font-bold">{name}</span>
                <span className="block truncate text-[13px] text-text-2">{outcome}</span>
              </span>
            )}
            <span className={`flex gap-1 ${isStacked ? 'col-start-2' : ''}`}>
              {picks.map((pick) => {
                const isWinner = wonBy.includes(pick.playerId);
                const flag = flags[pick.turnId];
                const face = (
                  <>
                    <CharacterPicture character={pick.character} shape="face" />
                    {flag && (
                      <span aria-hidden className="absolute bottom-0 left-0 bg-highlight px-0.5 text-[13px] leading-none font-bold text-bg">
                        {flag === 'better' ? '↑' : '↓'}
                      </span>
                    )}
                  </>
                );
                const look = `relative block size-11 shrink-0 border-2 p-0 ${isWinner ? 'border-highlight' : 'border-line'}`;
                const description = `${pick.character.name}, ${sideOf(pick.playerId)}${isWinner ? ', got the point' : ''}`;
                if (!onChoose) {
                  return (
                    <span key={pick.turnId} title={description} className={look}>
                      {face}
                    </span>
                  );
                }
                return (
                  <button
                    key={pick.turnId}
                    type="button"
                    title={description}
                    aria-label={`${description}. Does this feel wrong?`}
                    onClick={() => onChoose(pick)}
                    className={`m-0 cursor-pointer rounded-none hover:border-text ${look}`}
                  >
                    {face}
                  </button>
                );
              })}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
