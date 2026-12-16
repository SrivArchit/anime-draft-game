import { useRoom, type Notice } from '../room/useRoom.ts';

const texts: Record<Notice['type'], (notice: Notice) => string> = {
  player_joined: ({ username }) => `${username} joined.`,
  player_left: ({ username }) => `${username} left.`,
  player_reconnecting: ({ username }) => `${username} lost the connection.`,
  player_reconnected: ({ username }) => `${username} is back.`,
  player_forfeited: ({ username }) => `${username} forfeited.`,
  host_changed: ({ username }) => `${username} is the host now.`,
  auto_picked: ({ username, attributeName }) => `Time ran out, so ${username} got ${attributeName}.`,
};

/** The last thing that happened in the room. */
export function NoticeText() {
  const { notice } = useRoom();
  return <p role="status">{notice ? texts[notice.type](notice) : ''}</p>;
}
