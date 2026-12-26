import type { RoomState } from '@anime-draft/shared';
import { useRoom } from '../room/useRoom.ts';

/**
 * "Lowest score wins.", in bold highlight, at the start of the status line's description on
 * every turn, so that nobody forgets. It comes first, so a line cut short on a small phone
 * keeps it. Nothing for the usual way to win, which has no notice.
 */
export function WinNotice({ state }: { state: RoomState }) {
  const { config } = useRoom();
  const notice = config?.winRules.find(({ key }) => key === state.settings.howToWin)?.notice;
  if (!notice) return null;
  return (
    <>
      <strong data-win-notice className="font-bold text-highlight">
        {notice}.
      </strong>{' '}
    </>
  );
}
