import type { RoomState } from '@anime-draft/shared';
import { useSecondsLeft } from '../room/useRoom.ts';

type Player = RoomState['players'][number];

/** What every player has picked so far. */
export function Profiles({ state, myId }: { state: RoomState; myId?: string }) {
  return (
    <section aria-label="Profiles">
      {state.players.map((player) => (
        <section key={player.playerId} aria-label={player.username}>
          <h3>
            {player.username}
            {player.playerId === myId && ' (you)'}
          </h3>
          <PlayerStatus player={player} />
          <ul>
            {state.attributes.map(({ key, name }) => {
              const pick = state.selections.find(
                ({ playerId, attributeKey }) => playerId === player.playerId && attributeKey === key,
              );
              return (
                <li key={key}>
                  {name}: {pick ? pick.character.name : 'empty'}
                  {pick?.source === 'auto' && ' (picked by the server)'}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </section>
  );
}

export function PlayerStatus({ player }: { player: Player }) {
  if (player.status === 'forfeited') return <p>Forfeited</p>;
  if (player.connection === 'reconnecting') return <Reconnecting remainingMs={player.graceRemainingMs ?? 0} />;
  // Only someone with a full profile can be offline without forfeiting.
  if (player.connection === 'offline') return <p>Away, but still in the ranking</p>;
  return null;
}

function Reconnecting({ remainingMs }: { remainingMs: number }) {
  return <p>Reconnecting, {useSecondsLeft(remainingMs)} seconds left</p>;
}
