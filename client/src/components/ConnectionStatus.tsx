import { useRoom } from '../room/useRoom.ts';

/** Always on the page, because screen readers only announce a change inside something that was there before. */
export function ConnectionStatus() {
  const { isConnected, state } = useRoom();
  const lost = state ? 'Connection lost. Reconnecting…' : 'Connecting to the server…';
  return <p role="status">{isConnected ? '' : lost}</p>;
}
