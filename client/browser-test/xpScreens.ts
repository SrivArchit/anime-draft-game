// Rooms with signed-in players, for the pictures and the layout checks: ranks and titles in
// the lobby and on the results, and what a match gave. They are the rooms of madeUpRooms.ts
// with ranks added, so everything else on them is the same.

import { roomStateSchema, xpUpdateSchema, type RoomState, type XpUpdate } from '@anime-draft/shared';
import { signedIn, testSecretTitle } from './accountScreens.ts';
import { makeScreens, roomCode, type Screen } from './madeUpRooms.ts';

type Badge = Pick<RoomState['players'][number], 'rank' | 'title' | 'secretTitle'>;

/** By seat: Archit, Kabir, the longest name with the longest rank and title, and Mei, who is a guest. */
const badges: Badge[] = [
  { rank: 'challenger', title: 'by-a-hair' },
  { rank: 'rookie', title: null },
  { rank: 'challenger', title: 'broke-billionaire' },
  { rank: null, title: null },
];
/** The most text that everyone can have. */
const longBadges: Badge[] = badges.map(() => ({ rank: 'challenger', title: 'secret', secretTitle: testSecretTitle }));
const guest: Badge = { rank: null, title: null };

/** Archit's level after a match that gave 50 XP, in the middle of level 7. */
const added: XpUpdate = { roomCode, matchNumber: 1, status: 'added', gained: 50, reason: null, level: signedIn.level, newTitles: [] };
const nothing = (reason: NonNullable<XpUpdate['reason']>): XpUpdate => ({ ...added, gained: 0, reason });
const later: XpUpdate = { ...added, status: 'later', gained: 0, level: null };
const levelUp: XpUpdate = { ...added, level: { level: 10, rank: 'rival', xp: 2_270, from: 2_250, to: 2_750 }, newTitles: ['by-a-hair'] };
/** The most that one match can bring: a win by a hair, with the lowest score, and the cards at 95%. */
const threeTitles: XpUpdate = { ...levelUp, newTitles: ['perfect-fit', 'trash-collector', 'by-a-hair'] };

const rooms = makeScreens(10);
function roomOf(name: string): Screen & { state: RoomState } {
  const screen = rooms.find((room) => room.name === name);
  if (!screen?.state) throw new Error(`no made-up room is called ${name}`);
  return { ...screen, state: screen.state };
}

/** The room called `from`, with these ranks and titles. The player who looks at it is signed in, unless their badge says otherwise. */
function screen(name: string, from: string, xpUpdate?: XpUpdate, given = badges): Screen {
  const room = roomOf(from);
  const players = room.state.players.map((player) => ({ ...player, ...(given[player.seat] ?? guest) }));
  const isSignedIn = Boolean(players.find(({ playerId }) => playerId === room.myId)?.rank);
  return { ...room, name, then: undefined, state: { ...room.state, players }, xpUpdate, accounts: { account: isSignedIn ? signedIn : null } };
}

/** Four players, of whom one is just coming back. */
function fullLobby(): Screen {
  const lobby = screen('lobby-ranks', 'lobby-host');
  const four = screen('', 'results-win').state!.players;
  return { ...lobby, state: { ...lobby.state!, players: four } };
}

export const xpScreens: Screen[] = [
  fullLobby(),
  screen('lobby-ranks-away', 'lobby-full'),
  screen('lobby-ranks-two', 'lobby-mega-host', undefined, longBadges),
  screen('lobby-ranks-team', 'lobby-team-switch', undefined, longBadges),
  // Before the server has added it, and what can come then.
  screen('results-xp-waiting', 'results-win'),
  screen('results-xp', 'results-win', added),
  screen('results-xp-lose', 'results-lose', { ...added, gained: 20 }),
  screen('results-xp-level-up', 'results-win', levelUp),
  screen('results-xp-later', 'results-win', later),
  screen('results-xp-too-many', 'results-win', nothing('too-many')),
  screen('results-xp-too-short', 'results-walkover', nothing('too-short')),
  // A guest hears nothing about XP, but sees the ranks of the others.
  screen('results-xp-guest', 'results-win', undefined, [guest, ...badges.slice(1)]),
  // The most text at once: everyone is ready, the host may change the next match, and three new titles.
  screen('results-xp-three-titles', 'results-luck-all-ready', threeTitles),
  screen('results-xp-long-name', 'results-long-name', levelUp, longBadges),
  screen('results-xp-team', 'results-team-rematch', added, longBadges),
  screen('results-xp-clash', 'results-clash-team', levelUp, longBadges),
  screen('results-xp-bid', 'results-bid-win', added),
];

for (const { state, xpUpdate } of xpScreens) {
  roomStateSchema.parse(state);
  if (xpUpdate) xpUpdateSchema.parse(xpUpdate);
}
