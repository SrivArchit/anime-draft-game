import type { RoomState } from '@anime-draft/shared';
import { useRoom } from '../room/useRoom.ts';
import { NoticeText } from './NoticeText.tsx';

/** What just happened: the newest pick, or someone's connection. Quieter than the turn panel above it. */
export function News({ state, myId }: { state: RoomState; myId: string }) {
  const { notice } = useRoom();
  // The newest pick says this too, and it is still there after a refresh.
  const hasNotice = notice !== null && notice.type !== 'auto_picked';
  return (
    <div className="w-fit max-w-full min-w-0 border-l-[3px] border-purple bg-card px-3 py-1 text-[14px] leading-tight max-desktop:line-clamp-2 not-has-[p:not(:empty)]:hidden desktop:w-full desktop:px-5 desktop:py-2.5 desktop:text-[16px]">
      {hasNotice ? <NoticeText /> : <p role="status">{describeNewestPick(state, myId)}</p>}
    </div>
  );
}

function describeNewestPick(state: RoomState, myId: string): string {
  // Both sides of a Bid war place at the same moment.
  const newest = state.selections.slice(state.settings.mode === 'bid-war' ? -2 : -1);
  return newest.map((pick) => describePick(state, myId, pick)).join(' ');
}

function describePick({ players, attributes }: RoomState, myId: string, pick: RoomState['selections'][number]): string {
  const username = players.find(({ playerId }) => playerId === pick.playerId)?.username ?? '';
  const who = pick.playerId === myId ? 'you' : username;
  const what = `${attributes.find(({ key }) => key === pick.attributeKey)?.name} from ${pick.character.name}.`;
  if (pick.source === 'auto') return `Time ran out, so ${who} got ${what}`;
  return `${who === 'you' ? 'You' : who} took ${what}`;
}
