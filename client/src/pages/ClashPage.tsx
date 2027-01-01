import type { ClashState, RoomState } from '@anime-draft/shared';
import { ActionButton } from '../components/ActionButton.tsx';
import { FightStage, type FightSide } from '../components/FightStage.tsx';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { Problem } from '../components/Problem.tsx';
import { ReactionBubbles } from '../components/Reactions.tsx';
import { useAction } from '../components/useAction.ts';
import { useRoom } from '../room/useRoom.ts';

type ClashPageProps = { state: RoomState; clash: ClashState; myId: string };

/**
 * After the last pick, the attributes fight one by one. Each round first shows every side's
 * character for that attribute, then who got the point and how close it was. The server sends
 * one round at a time, never a later one, and the scores only once it is over.
 */
export function ClashPage({ state, clash, myId }: ClashPageProps) {
  const { skipClash, isConnected } = useRoom();
  const { problem, run } = useAction();

  const me = state.players.find(({ playerId }) => playerId === myId);
  const canSkip = me?.status === 'active';
  const hasSkipped = clash.skippedIds.includes(myId);
  // Only those still here hold the results up: someone away doesn't.
  const here = state.players.filter(({ status, connection }) => status === 'active' && connection === 'connected');
  const skipping = here.filter(({ playerId }) => clash.skippedIds.includes(playerId)).length;
  const shown = [...clash.past.map(({ wonBy }) => wonBy.length > 0), ...(clash.phase === 'result' ? [(clash.wonBy ?? []).length > 0] : [])];

  return (
    <FightStage
      title="Clash"
      round={clash.round}
      roundCount={clash.roundCount}
      shown={shown}
      attribute={state.attributes.find(({ key }) => key === clash.attributeKey)}
      sides={findSides(state, clash, myId)}
      phase={clash.phase}
      labelKey={clash.label}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tablet:gap-x-6">
        {canSkip && (
          <ActionButton type="button" outlined disabled={!isConnected || hasSkipped} onClick={() => void run(skipClash)}>
            {hasSkipped ? 'Skipped' : 'Skip to the results'}
          </ActionButton>
        )}
        <p className="m-0 min-w-0 flex-1 text-[13px] leading-snug text-text-2 tablet:text-[15px]">
          {skipping > 0 && skipping < here.length ? `${skipping} of ${here.length} want to skip.` : 'The results come after the last round.'}
        </p>
        <LeaveButton label={<span className="block text-right">Leave</span>} />
        <div className="w-full font-bold text-highlight empty:hidden">
          <Problem text={problem} />
        </div>
      </div>
    </FightStage>
  );
}

function findSides(state: RoomState, clash: ClashState, myId: string): FightSide[] {
  const isTeams = state.players.some(({ team }) => team !== null);
  return clash.points.map(({ playerIds, points }) => {
    const isMine = playerIds.includes(myId);
    const players = state.players.filter(({ playerId }) => playerIds.includes(playerId));
    const team = players[0]?.team ?? null;
    const name = isTeams ? (isMine ? 'Your team' : `Team ${team ?? ''}`) : isMine ? 'You' : (players[0]?.username ?? '');
    const isWinner = clash.wonBy !== null && clash.wonBy.length > 0 && playerIds.every((playerId) => clash.wonBy?.includes(playerId));
    const outcome = clash.wonBy === null ? null : clash.wonBy.length === 0 ? 'even' : isWinner ? 'won' : 'lost';
    return {
      key: playerIds.join(' '),
      points,
      name,
      members: isTeams ? players.map(({ playerId, username }) => (playerId === myId ? 'you' : username)).join(' & ') : null,
      character: state.selections.find(({ playerId, attributeKey }) => playerIds.includes(playerId) && attributeKey === clash.attributeKey)?.character,
      beside: <ReactionBubbles playerIds={playerIds} withNames={playerIds.length > 1} />,
      outcome,
    };
  });
}
