import { useRoom } from '../room/useRoom.ts';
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
    <section aria-label="Invite to another room" className="relative z-10">
      <p role="alert">
        You're still in room {state.roomCode}. Leave it to join {inviteCode}.
      </p>
      <LeaveButton label={`Leave room ${state.roomCode}`} warning={findLeaveWarning(state, session.playerId)} />{' '}
      <button type="button" onClick={ignoreInvite}>
        Stay in room {state.roomCode}
      </button>
    </section>
  );
}
