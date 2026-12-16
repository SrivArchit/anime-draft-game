import type { SessionEnded } from '@anime-draft/shared';
import { PageHeading } from '../components/PageHeading.tsx';
import { useRoom } from '../room/useRoom.ts';

/** Record makes TypeScript report any reason that has no text. */
const reasons: Record<SessionEnded['reason'], string> = {
  FORFEITED: 'You were away for too long, so you forfeited this match.',
  ROOM_CLOSED: "This room has closed, so you can't go back to it.",
  INVALID_SESSION: "We couldn't find your seat. The room may have closed.",
  REPLACED: 'Your seat is now open in another tab. Continue there. You can close this one.',
};

export function SessionEndedPage({ reason }: { reason: SessionEnded['reason'] }) {
  const { goToStart } = useRoom();
  return (
    <>
      <PageHeading>You're no longer in this room</PageHeading>
      <p>{reasons[reason]}</p>
      <button type="button" onClick={goToStart}>
        Back to start
      </button>
    </>
  );
}
