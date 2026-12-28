// Normal matches must not change when other modes are added.
//
// This plays one seeded 4-player match through the room service: picks, a timeout, a
// drop on the player's own turn, a drop on someone else's, a forfeit, the vote and a
// rematch. It compares every room_state and notice with normalBaseline.json, which was
// written before modes existed. Fields added since then must hold their Normal values,
// and are taken out before comparing.
//
// To write the file again after a change to Normal that is meant: BASELINE=write

import type { RoomNotice } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import type { RandomInt } from '../../src/domain/match.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService, type EnterResult } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { noSaver } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';

const file = new URL('./normalBaseline.json', import.meta.url);

// Made-up characters, never the real sheet. Their ratings differ, so the scores do too.
const catalogue = buildCatalogue(
  ['Bleach', 'Naruto', 'Monster'].flatMap((anime, animeIndex) =>
    Array.from({ length: 12 }, (_, index) => ({
      slug: `${anime.toLowerCase()}-${index}`,
      name: `${anime} ${index}`,
      title: index % 3 === 0 ? '' : 'The Tester',
      anime,
      imageUrl: `https://example.com/${anime.toLowerCase()}-${index}.png`,
      ratings: Object.fromEntries(attributes.map(({ key }, attributeIndex) => [key, ((index + animeIndex) * 7 + attributeIndex * 13) % 90 + 5])),
      ratingVersion: 1,
    })),
  ),
);

/** The same numbers on every run. */
function makeSeededRandom(): RandomInt {
  let seed = 20_261_225;
  return (max) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
    return seed % max;
  };
}

/** What the new fields must be in a Normal match. Each is checked, then taken out. */
type Json = Record<string, unknown>;
function withoutNewFields(state: Json): Json {
  const copy = structuredClone(state) as Json & { settings: Json; players: Json[]; turn: Json | null; results: Json | null; rematch: (Json & { settings: Json }) | null };
  const takeOut = (object: Json, key: string, expected: unknown) => {
    if (!(key in object)) return;
    assert.deepEqual(object[key], expected, `${key} in a Normal match`);
    delete object[key];
  };
  takeOut(copy.settings, 'mode', 'normal');
  // Highest score is the way the game was always won.
  takeOut(copy.settings, 'howToWin', 'highest-score');
  // Open cards are only for a Mega draft.
  takeOut(copy, 'openCards', null);
  takeOut(copy, 'look', null);
  // Rounds are only for a Bid war.
  takeOut(copy, 'round', null);
  for (const player of copy.players) {
    takeOut(player, 'team', null);
    takeOut(player, 'wantsToSwitch', false);
  }
  // Suggestions are only for teammates.
  if (copy.turn) {
    takeOut(copy.turn, 'suggesterIds', []);
    takeOut(copy.turn, 'suggestion', null);
    takeOut(copy.turn, 'suggestedCard', null);
  }
  if (copy.results) takeOut(copy.results, 'teams', null);
  // A Clash comes only with its own way to win.
  takeOut(copy, 'clash', null);
  if (copy.results) {
    takeOut(copy.results, 'rounds', null);
    // This test has nothing that says how lucky cards are. See luckOrSkill.test.ts.
    takeOut(copy.results, 'luckOrSkill', null);
    for (const entry of copy.results.ranking as Json[]) takeOut(entry, 'roundsWon', null);
  }
  if (copy.rematch) {
    takeOut(copy.rematch.settings, 'mode', 'normal');
    takeOut(copy.rematch.settings, 'howToWin', 'highest-score');
    takeOut(copy.rematch, 'teams', null);
    // With exactly 4 players still here, the host may also choose a Team duel, so only the first is fixed.
    if ('modes' in copy.rematch) {
      assert.equal((copy.rematch.modes as string[])[0], 'normal', 'the next match stays Normal');
      delete copy.rematch.modes;
    }
  }
  return copy;
}

function playBaseline(): string[] {
  const clock = makeFakeClock();
  const lines: string[] = [];
  let service: ReturnType<typeof createRoomService>;
  service = createRoomService({
    catalogue,
    attributes,
    now: () => clock.now,
    schedule: clock.schedule,
    saver: noSaver,
    luck: noLuck,
    randomInt: makeSeededRandom(),
    events: {
      roomChanged: (room) => lines.push(`state ${JSON.stringify(withoutNewFields(buildRoomState(room, attributes, clock.now) as unknown as Json))}`),
      notice: (_room, notice: RoomNotice) => lines.push(`notice ${JSON.stringify(notice)}`),
      roomClosed: (room) => lines.push(`closed ${room.roomCode}`),
      leftOut: (_room, playerIds) => lines.push(`left out ${playerIds.join(' ')}`),
      failed: (action, error) => assert.fail(`${action}: ${error}`),
    },
  });

  const enter = (result: EnterResult) => {
    assert.ok(result.ok);
    return result;
  };
  const host = enter(service.createRoom({ username: 'Archit' }));
  const room: Room = host.room;
  const { roomCode } = host.session;
  const sessions = [host.session, ...['Rin', 'Kabir', 'Mei'].map((username) => enter(service.joinRoom({ roomCode, username })).session)];
  const [archit, rin, kabir, mei] = sessions.map(({ playerId }) => ({ roomCode, playerId })) as [Member, Member, Member, Member];
  type Member = { roomCode: string; playerId: string };
  const sessionOf = (member: Member) => sessions.find(({ playerId }) => playerId === member.playerId)!;

  assert.deepEqual(service.updateSettings(archit, { turnSeconds: 10 }), { ok: true });
  assert.deepEqual(service.startGame(archit), { ok: true });

  // The match, step by step.
  for (let step = 0; room.match?.status === 'in_progress'; step += 1) {
    const turn = room.match.turn!;
    const active = { roomCode, playerId: turn.playerId };
    clock.advance(1_000);
    if (step === 2) {
      clock.advance(room.match.turnMs); // the server picks
      continue;
    }
    if (step === 4) {
      service.dropPlayer(active); // pauses the turn
      clock.advance(3_000);
      assert.ok(service.reconnect(sessionOf(active)).ok);
    }
    if (step === 6) {
      const other = [archit, rin, kabir, mei].find(({ playerId }) => playerId !== turn.playerId && room.match!.players.find((player) => player.playerId === playerId)!.status === 'active')!;
      service.dropPlayer(other);
      clock.advance(2_000);
      assert.ok(service.reconnect(sessionOf(other)).ok);
    }
    if (step === 9) {
      service.leaveRoom(kabir); // a forfeit
      continue;
    }
    const open = room.match.attributes.filter(({ key }) => !room.match!.selections.some((pick) => pick.playerId === turn.playerId && pick.attributeKey === key));
    const choice = open[step % open.length]!;
    assert.deepEqual(service.selectAttribute(active, { turnId: turn.turnId, attributeKey: choice.key }), { ok: true });
  }

  // The vote ends early once everyone still in it has voted.
  assert.equal(room.vote?.endedAt, null);
  service.castVote(archit, { choiceId: rin.playerId });
  service.castVote(rin, { choiceId: rin.playerId });
  clock.advance(1_000);
  service.castVote(mei, { choiceId: archit.playerId });

  // A rematch without Rin.
  clock.advance(5_000);
  service.setRematchReady(archit, { ready: true });
  service.setRematchReady(mei, { ready: true });
  assert.deepEqual(service.startRematch(archit), { ok: true });
  for (let step = 0; step < 3; step += 1) {
    const turn = room.match!.turn!;
    clock.advance(1_000);
    const open = room.match!.attributes.filter(({ key }) => !room.match!.selections.some((pick) => pick.playerId === turn.playerId && pick.attributeKey === key));
    service.selectAttribute({ roomCode, playerId: turn.playerId }, { turnId: turn.turnId, attributeKey: open.at(-1)!.key });
  }
  clock.advance(room.match!.turnMs); // and one more timeout
  service.stop();

  // Player IDs are random, so each becomes P1, P2 and so on, in the order they appear.
  const ids = new Map<string, string>();
  return lines.map((line) => line.replace(/p_[A-Za-z0-9_-]{10}/g, (id) => ids.get(id) ?? (ids.set(id, `P${ids.size + 1}`), `P${ids.size}`)));
}

test('a seeded 4-player Normal match sends exactly what it sent before modes existed', () => {
  const lines = playBaseline();
  if (process.env.BASELINE === 'write') writeFileSync(file, `${JSON.stringify(lines, null, 1)}\n`);
  const expected = JSON.parse(readFileSync(file, 'utf8')) as string[];
  assert.ok(lines.length > 50, `only ${lines.length} messages`);
  assert.equal(lines.length, expected.length, 'the number of messages');
  for (const [index, line] of lines.entries()) assert.equal(line, expected[index], `message ${index + 1}`);
});
