import { useRoom } from '../room/useRoom.ts';

/**
 * Always on the page, because screen readers only announce a change inside something
 * that was there before. In a room, a lost connection is a panel in the middle of the
 * window, and the page behind it turns grey.
 */
export function ConnectionStatus() {
  const { isConnected, state, session, config } = useRoom();
  const isLost = !isConnected && state !== null;
  // A seat is held in a lobby and in a match, and on the results page a place for the rematch.
  const isSeatHeld = state?.status === 'lobby' || state?.status === 'in_progress';
  const seconds = config?.reconnectSeconds ?? 10;
  const minutes = Math.round((config?.rematchSeatSeconds ?? 120) / 60);

  return (
    <div
      className={`pointer-events-none fixed z-30 ${isLost ? 'inset-0 grid place-items-center p-4' : 'inset-x-0 top-3 flex justify-center px-4'}`}
    >
      <p
        role="status"
        className={
          isLost
            ? 'punched w-full max-w-[440px] rounded-[3px] border border-line-2 bg-card px-6 pt-9 pb-6'
            : 'w-fit bg-card px-3 py-1 text-[14px] text-text-2 empty:hidden'
        }
      >
        {isLost && (
          <>
            <strong className="block font-display text-[26px] leading-[1.1] font-normal">Reconnecting</strong>
            <span className="mt-3 block">
              {isSeatHeld && `Your seat is held for about ${seconds} seconds.`}
              {state?.rematch && `Your place for a rematch is held for about ${minutes} minutes.`}
              {state?.status === 'voting' && 'The vote comes back when you do, if it isn’t over.'}
              {!isSeatHeld && !state?.rematch && state?.status !== 'voting' && 'The results come back when you do.'}
            </span>
          </>
        )}
        {/* Before the first connection. A server that has been asleep can take a while to wake up. */}
        {!isConnected && !state && !session && 'Connecting to the server…'}
      </p>
    </div>
  );
}
