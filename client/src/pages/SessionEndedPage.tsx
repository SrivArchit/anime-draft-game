import type { SessionEnded } from '@anime-draft/shared';
import { ActionButton } from '../components/ActionButton.tsx';
import { panelHeading } from '../components/Dialog.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Panel } from '../components/Panel.tsx';
import { useRoom } from '../room/useRoom.ts';

/** Record makes TypeScript report any reason that has no text. */
const reasons: Record<SessionEnded['reason'], string> = {
  FORFEITED: 'You were away for too long, so you forfeited this match.',
  ROOM_CLOSED: 'This room has closed, so you can’t go back to it.',
  INVALID_SESSION: 'We couldn’t find your seat. The room may have closed.',
  REPLACED: 'Your seat is now open in another tab. Continue there. You can close this one.',
  REMATCH_STARTED: 'The rematch started without you.',
};

/** The scene behind it is grey. */
export function SessionEndedPage({ reason }: { reason: SessionEnded['reason'] }) {
  const { goToStart } = useRoom();
  return (
    <Panel>
      <PageHeading className={panelHeading}>You’re no longer in this room</PageHeading>
      <p className="mt-3">{reasons[reason]}</p>
      <div className="mt-6 grid">
        <ActionButton type="button" onClick={goToStart}>
          Back to start
        </ActionButton>
      </div>
    </Panel>
  );
}
