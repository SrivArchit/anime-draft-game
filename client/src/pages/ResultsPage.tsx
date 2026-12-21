import type { RoomState } from '@anime-draft/shared';
import { useState } from 'react';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { ResultCards } from '../components/ResultCards.tsx';
import { useRoom } from '../room/useRoom.ts';

type Results = NonNullable<RoomState['results']>;
type ResultsPageProps = {
  state: RoomState;
  results: Results;
  myId: string;
  /** This page saw the match end, so the cards are dealt. After a refresh they are just there. */
  hasJustEnded: boolean;
};

/** Who won, every score, and one player's cards. The winner's cards come first. */
export function ResultsPage({ state, results, myId, hasJustEnded }: ResultsPageProps) {
  const { config } = useRoom();
  const { ranking, winnerIds } = results;
  // In a draw that you are a part of, your own cards come first.
  const firstId = winnerIds.includes(myId) ? myId : (winnerIds[0] ?? myId);
  const [shownId, setShownId] = useState(firstId);
  const [hasChosen, setHasChosen] = useState(false);

  const nameOf = (id: string) => (id === myId ? 'You' : (state.players.find(({ playerId }) => playerId === id)?.username ?? 'Unknown player'));
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shown = ranking.find(({ playerId }) => playerId === shownId);
  const { title, text } = describeEnd(results, winnerIds.map(nameOf));
  const isLong = title.length > 14;

  return (
    <div
      className="absolute inset-x-0 top-0 grid min-h-svh grid-cols-[minmax(0,1fr)] grid-rows-[minmax(28px,1fr)_auto_minmax(300px,44svh)_48px] gap-y-3 p-3 pt-0 tablet:grid-rows-[minmax(28px,1fr)_auto_minmax(300px,46svh)_48px] tablet:gap-y-5 tablet:p-6 tablet:pt-0 desktop:min-h-[max(100svh,600px)] desktop:grid-rows-[auto_minmax(270px,1fr)_48px] desktop:gap-y-3 desktop:px-10 desktop:pt-[26px] desktop:pb-[22px]"
    >
      <div className="punched row-start-2 bg-card px-4 pt-7 pb-3 tablet:px-8 tablet:pt-10 tablet:pb-5 desktop:row-start-1 desktop:w-[clamp(560px,47vw,760px)]">
        <PageHeading className={`m-0 text-balance ${isLong ? 'text-[26px] tablet:text-[36px]' : 'text-[42px] tablet:text-[clamp(48px,9.4svh,76px)]'}`}>
          <span className="sr-only">Results: </span>
          {title}
        </PageHeading>
        {text !== '' && <p className="mt-1.5 leading-snug">{text}</p>}
        <ol
          className="mt-3 grid items-end gap-1.5 tablet:gap-2.5 desktop:mt-4"
          style={{ gridTemplateColumns: ranking.map(({ playerId }) => `minmax(0, ${winnerIds.includes(playerId) ? 1.4 : 1}fr)`).join(' ') }}
        >
          {ranking.map(({ playerId, rank, score }) => (
            <li key={playerId} className="@container">
              <button
                type="button"
                data-name={nameOf(playerId)}
                aria-pressed={playerId === shownId}
                onClick={() => {
                  setHasChosen(true);
                  setShownId(playerId);
                }}
                className={`${tile} ${winnerIds.includes(playerId) ? 'py-2.5 tablet:py-4' : 'py-1.5 tablet:py-2'} ${playerId === shownId ? 'border-purple bg-purple text-bg' : 'border-text bg-transparent text-text hover:border-highlight hover:text-highlight'}`}
              >
                <span className={`block font-display leading-[1.1] whitespace-nowrap ${winnerIds.includes(playerId) ? 'text-[clamp(13px,20cqw,44px)]' : 'text-[clamp(13px,20cqw,30px)]'}`}>
                  {describeScore(score, rank)}
                  {score !== null && <span className="sr-only"> points</span>}
                </span>
                <span className="block truncate text-[14px] leading-tight font-bold tablet:text-[17px]" title={nameOf(playerId)}>
                  {score !== null && `${rank}. `}
                  {nameOf(playerId)}
                </span>
              </button>
            </li>
          ))}
        </ol>
        {/* The full name, because a long one doesn't fit on its button. */}
        <div className="mt-2.5 text-[14px] leading-tight text-text-2 desktop:mt-4 desktop:text-[16px]">
          <h2 className="m-0 mr-2 inline font-body text-[length:inherit] font-bold text-text" aria-live="polite">
            {shownId === myId ? 'Your cards' : `${nameOf(shownId)}’s cards`}
          </h2>
          <p className="inline">Choose a player to see theirs.</p>
        </div>
      </div>
      <div className="row-start-3 desktop:row-start-2 desktop:mx-[-14px] desktop:pb-4">
        <ResultCards
          key={shownId}
          state={state}
          playerId={shownId}
          bestAttribute={shown?.bestAttribute ?? null}
          weakestAttribute={shown?.weakestAttribute ?? null}
          kanjiOf={kanjiOf}
          isDealt={hasJustEnded && !hasChosen}
        />
      </div>
      <div className="relative row-start-4 grid desktop:row-start-3 desktop:justify-end [&_p]:absolute [&_p]:right-0 [&_p]:bottom-full [&_p]:mb-2 [&_p]:bg-bg [&_p]:px-3 [&_p]:py-1 [&_p]:font-bold [&_p]:text-highlight [&_p]:empty:hidden">
        <LeaveButton label="Back to start" isOutlined />
      </div>
    </div>
  );
}

const tile = 'm-0 block w-full cursor-pointer rounded-none border-0 border-t-2 px-1.5 text-left tablet:px-3';

/** The server sends 7342 for 73.42, because whole numbers keep draws exact. A walkover has no scores. */
function describeScore(score: number | null, rank: number | null): string {
  if (score !== null) return (score / 100).toFixed(2);
  return rank === null ? 'Left' : 'Won';
}

function describeEnd({ endReason }: Results, winners: string[]): { title: string; text: string } {
  if (endReason === 'abandoned') return { title: 'Nobody wins', text: 'Everyone left the match.' };
  if (winners.length > 1) return { title: 'It’s a draw', text: `${winners.slice(0, -1).join(', ')} and ${winners.at(-1)} have the same score.` };
  const [winner = ''] = winners;
  const title = winner === 'You' ? 'You win' : `${winner} wins`;
  return { title, text: endReason === 'walkover' ? 'Everyone else left, so there are no scores.' : '' };
}
