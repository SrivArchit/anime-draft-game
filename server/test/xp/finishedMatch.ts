// Finished matches as the database has them, for the tests about XP.

import type { ClashLabelKey, LuckLabelKey, ModeKey, WinRuleKey } from '@anime-draft/shared';
import { attributes } from '../../src/config/game.ts';
import { findExpiry, savedMatchSchema, type SavedMatch } from '../../src/persistence/savedMatch.ts';

/** Someone's player ID. Their name is also the ID of their account, unless they are a guest. */
export const playerIdOf = (name: string): string => `p_${name.padEnd(10, '0')}`;

export type Player = {
  name: string;
  isGuest?: boolean;
  team?: 1 | 2;
  hasLeft?: boolean;
  /** As players see it, such as 71.5. Everyone has one after a match played to the end. */
  score?: number;
  /** How many cards they have, and how many of those the server placed. */
  picks?: number;
  auto?: number;
  /** "Luck or skill?", if there is any. */
  placing?: number;
  luck?: LuckLabelKey | null;
  /** Bid war: the round after which their side had no coins. */
  brokeIn?: number;
};

type Options = {
  id?: string;
  mode?: ModeKey;
  howToWin?: WinRuleKey;
  endReason?: 'completed' | 'walkover';
  /** 12:00 UTC, which is the afternoon of the same day in India. */
  endedAt?: string;
  /** Names. */
  winners: string[];
  /** The Clash rounds that had this label, each with its winners. */
  rounds?: [ClashLabelKey, string[]][];
};

export function makeFinished(players: Player[], { id = 'g_1', mode = 'normal', howToWin = 'highest-score', endReason = 'completed', endedAt = '2027-01-05T12:00:00Z', winners, rounds }: Options): SavedMatch {
  const at = new Date(endedAt);
  const slots = attributes.length;
  const sizeOf = (team: number | undefined) => (team === undefined ? 1 : players.filter((player) => player.team === team).length);
  let turnId = 0;
  const used = new Map<string, number>();
  const selections = players.flatMap(({ name, team, picks = slots / sizeOf(team), auto = 0 }) =>
    Array.from({ length: picks }, (_, index) => {
      turnId += 1;
      const build = team === undefined ? name : `team ${team}`;
      const slot = used.get(build) ?? 0;
      used.set(build, slot + 1);
      return {
        ...{ turnId, playerId: playerIdOf(name), attributeKey: attributes[slot]!.key, source: index < auto ? ('auto' as const) : ('manual' as const), rating: 50, ratingVersion: 1, pickedAt: at },
        character: { characterId: `c-${turnId}`, name: 'Test', title: '', anime: 'Test', imageUrl: 'https://example.com/a.png' },
      };
    }),
  );
  const explained = players.filter(({ placing }) => placing !== undefined);
  const record = {
    ...{ _id: id, roomCode: 'K7MPQ2', status: 'finished', endReason, version: 40, matchNumber: 1, hostId: playerIdOf(players[0]!.name) },
    settings: { mode, howToWin, maxPlayers: players.length, turnSeconds: 15, animeCategories: ['test'] },
    attributes: attributes.map(({ key, name, description, weight }) => ({ key, name, description, weight })),
    ...{ poolTotals: {}, poolSize: 30, turn: null, selections, winnerIds: winners.map(playerIdOf) },
    players: players.map(({ name, isGuest = false, team = null, hasLeft = false }, seat) => ({
      ...{ playerId: playerIdOf(name), username: name, seat, team, tokenHash: 'x', accountId: isGuest ? null : name },
      ...{ status: hasLeft ? 'forfeited' : 'active', forfeitedAt: hasLeft ? at : null },
    })),
    results: players.map(({ name, score, hasLeft }) => ({
      ...{ playerId: playerIdOf(name), bestAttribute: null, weakestAttribute: null },
      ...{ rank: hasLeft ? null : winners.includes(name) ? 1 : 2, score: score === undefined || hasLeft ? null : Math.round(score * 100) },
    })),
    clashRounds: rounds?.map(([label, wonBy], index) => ({ attributeKey: attributes[index]!.key, wonBy: wonBy.map(playerIdOf), label })) ?? null,
    luckOrSkill: explained.length < 2 ? null : { sides: explained.map(({ name, placing, luck = null }) => ({ playerIds: [playerIdOf(name)], placing, luck })), verdict: 'close' },
    broke: players.flatMap(({ name, brokeIn }) => (brokeIn === undefined ? [] : [{ playerId: playerIdOf(name), round: brokeIn }])),
    ...{ xpDue: true, startedAt: at, updatedAt: at, completedAt: at, expiresAt: findExpiry(at.getTime()) },
  };
  return savedMatchSchema.parse(record); // so that no test uses a match that couldn't be saved
}
