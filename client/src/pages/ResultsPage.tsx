import type { RoomState } from '@anime-draft/shared';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Profiles } from '../components/Profiles.tsx';

export function ResultsPage({ state }: { state: RoomState }) {
  const { results, players, attributes } = state;
  if (!results) return null; // the server always sends them with a match that is over

  const nameOf = (id: string) => players.find(({ playerId }) => playerId === id)?.username ?? 'Unknown player';
  const attributeName = (wanted: string) => attributes.find(({ key }) => key === wanted)?.name ?? wanted;

  return (
    <>
      <PageHeading>Results</PageHeading>
      <h2>{findHeadline(results, results.winnerIds.map(nameOf))}</h2>
      <ul>
        {results.ranking.map(({ playerId, rank, score, bestAttribute, weakestAttribute }) => (
          <li key={playerId}>
            {rank === null ? 'Not ranked' : `Rank ${rank}`}: <strong>{nameOf(playerId)}</strong>
            {rank === null && ', forfeited'}
            {/* The server sends 7342 for 73.42, because whole numbers keep draws exact. */}
            {score !== null && `, ${(score / 100).toFixed(2)} points`}
            {bestAttribute !== null && weakestAttribute !== null && (
              <p>
                Best pick: {attributeName(bestAttribute)}. Weakest pick: {attributeName(weakestAttribute)}.
              </p>
            )}
          </li>
        ))}
      </ul>

      <h2>Profiles</h2>
      <Profiles state={state} />
      <LeaveButton label="Back to start" />
    </>
  );
}

function findHeadline({ endReason }: NonNullable<RoomState['results']>, winners: string[]): string {
  if (endReason === 'abandoned') return 'Everyone left, so nobody wins.';
  if (endReason === 'walkover') return `${winners.join()} wins, because everyone else left. There are no scores.`;
  if (winners.length === 1) return `${winners.join()} wins!`;
  return `It's a draw between ${winners.slice(0, -1).join(', ')} and ${winners.at(-1)}!`;
}
