import { useRoom } from '../room/useRoom.ts';
import { ActionButton } from './ActionButton.tsx';
import { findLeaveWarning, LeaveButton } from './LeaveButton.tsx';

/**
 * For a tab that is in a room and opens another room's link. The room stays on the
 * page below, because a match may be going on. Leaving opens the start page, which
 * has the new code filled in.
 */
export function OtherRoom() {
  const { session, state, inviteCode, ignoreInvite } = useRoom();
  if (!session || !state || inviteCode === '' || inviteCode === state.roomCode) return null;
  return (
    <section
      aria-label="Invite to another room"
      className="punched fixed inset-x-4 top-4 z-20 mx-auto max-w-[520px] rounded-[3px] border border-line-2 bg-card px-5 pt-7 pb-5"
    >
      <p role="alert" className="text-[17px]">
        You’re still in room <strong className="font-display font-normal text-highlight">{state.roomCode}</strong>. Leave it
        to join <strong className="font-display font-normal text-highlight">{inviteCode}</strong>.
      </p>
      {/* Staying changes nothing, so it is the main button. */}
      <div className="mt-4 grid gap-3 tablet:grid-cols-2 [&_p]:col-span-full [&_p]:text-highlight">
        <ActionButton type="button" onClick={ignoreInvite}>
          Stay in room {state.roomCode}
        </ActionButton>
        <LeaveButton label={`Leave room ${state.roomCode}`} warning={findLeaveWarning(state, session.playerId)} isOutlined />
      </div>
    </section>
  );
}
