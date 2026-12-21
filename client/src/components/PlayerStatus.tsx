import type { RoomState } from '@anime-draft/shared';
import { useSecondsLeft } from '../room/useRoom.ts';

/** Says why a player isn't here. Nothing for someone who is. */
export function PlayerStatus({ player }: { player: RoomState['players'][number] }) {
  if (player.status === 'forfeited') return <p>Forfeited</p>;
  if (player.connection === 'reconnecting') return <Reconnecting remainingMs={player.graceRemainingMs ?? 0} />;
  // Only someone with a full profile can be offline without forfeiting.
  if (player.connection === 'offline') return <p>Away, but still in the ranking</p>;
  return null;
}

function Reconnecting({ remainingMs }: { remainingMs: number }) {
  return <p>Reconnecting, {useSecondsLeft(remainingMs)} seconds left</p>;
}
