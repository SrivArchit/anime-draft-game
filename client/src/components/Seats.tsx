import type { RoomState } from '@anime-draft/shared';
import { Octagon } from './Octagon.tsx';
import { PlayerStatus } from './Profiles.tsx';

/** One box for every seat in the lobby, taken or not. */
export function Seats({ state, myId }: { state: RoomState; myId: string }) {
  const { players, settings, hostId } = state;
  const openSeats = Array.from({ length: settings.maxPlayers - players.length }, (_, index) => index);
  const box = 'flex min-h-[68px] flex-col gap-2 tablet:justify-between border-[1.5px] px-3 py-2.5 tablet:min-h-[132px]';

  return (
    <>
      <h2 className="sr-only">
        Players ({players.length} of {settings.maxPlayers})
      </h2>
      <ul className="grid grid-cols-2 gap-2 tablet:auto-cols-[minmax(0,1fr)] tablet:grid-flow-col tablet:grid-cols-none tablet:gap-3">
        {players.map((player) => (
          <li key={player.playerId} className={`${box} min-w-0 border-line bg-bg-2`}>
            <Octagon className="w-9 max-tablet:hidden" />
            <div>
              <p className="font-display text-[18px] leading-tight">{player.username}</p>
              <div className="mt-1 text-[14px] text-text-2">
                {player.connection === 'connected' ? (
                  <p>
                    {player.playerId === hostId ? 'Host' : 'Joined'}
                    {player.playerId === myId && ' (you)'}
                  </p>
                ) : (
                  <PlayerStatus player={player} />
                )}
              </div>
            </div>
          </li>
        ))}
        {openSeats.map((seat) => (
          <li key={seat} className={`${box} border-dashed border-line`}>
            <div className="mt-auto max-tablet:mt-0">
              <p className="font-display text-[18px] leading-tight text-text-2">Open seat</p>
              <p className="mt-1 text-[14px] text-text-2">Waiting</p>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
