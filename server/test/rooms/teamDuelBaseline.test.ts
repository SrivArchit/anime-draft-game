// Team duels must not change when Mega draft is added.
//
// This plays one seeded Team duel through the room service: a team switch in the lobby,
// picks, suggestions, a timeout with a suggestion and one without, a drop on the player's
// own turn, a drop on someone else's, a forfeit, the results, a switch on the results
// page and a Normal rematch. It compares every room_state and notice with
// teamDuelBaseline.json, which was written before Mega draft existed. Fields added since
// then must hold their Team duel values, and are taken out before comparing.
//
// To write the file again after a change to Team duel that is meant: BASELINE=write

import type { RoomNotice } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import { unfilledAttributes, type RandomInt } from '../../src/domain/match.ts';
import { buildCatalogue } from '../../src/persistence/characterCatalogue.ts';
import { buildRoomState } from '../../src/rooms/publicView.ts';
import type { Room } from '../../src/rooms/room.ts';
import { createRoomService, type EnterResult } from '../../src/rooms/roomService.ts';
import { makeFakeClock } from './fakeClock.ts';
import { noSaver } from './fakeStores.ts';
import { noLuck } from './noLuck.ts';

const file = new URL('./teamDuelBaseline.json', import.meta.url);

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

/** What the new fields must be in a Team duel. Each is checked, then taken out. */
type Json = Record<string, unknown>;
function withoutNewFields(state: Json): Json {
  const copy = structuredClone(state) as Json & {
    settings: Json;
    turn: Json | null;
    results: (Json & { ranking: Json[]; teams: Json[] | null }) | null;
    rematch: (Json & { settings: Json }) | null;
  };
  const takeOut = (object: Json, key: string, expected: unknown) => {
    if (!(key in object)) return;
    assert.deepEqual(object[key], expected, `${key} in a Team duel`);
    delete object[key];
  };
  takeOut(copy, 'openCards', null);
  takeOut(copy, 'look', null);
  // Rounds are only for a Bid war.
  takeOut(copy, 'round', null);
  if (copy.turn) takeOut(copy.turn, 'suggestedCard', null);
  // Highest score is the way the game was always won.
  takeOut(copy.settings, 'howToWin', 'highest-score');
  if (copy.rematch) takeOut(copy.rematch.settings, 'howToWin', 'highest-score');
  // A Clash comes only with its own way to win.
  takeOut(copy, 'clash', null);
  if (copy.results) {
    takeOut(copy.results, 'rounds', null);
    // This test has nothing that says how lucky cards are. See luckOrSkill.test.ts.
    takeOut(copy.results, 'luckOrSkill', null);
    for (const entry of [...copy.results.ranking, ...(copy.results.teams ?? [])]) takeOut(entry, 'roundsWon', null);
  }
  // New modes join the list the host can choose from, so only the first is fixed.
  if (copy.rematch && 'modes' in copy.rematch) {
    const [first] = copy.rematch.modes as string[];
    assert.equal(first, (copy.rematch.settings as Json).mode, 'the next match’s own mode comes first');
    delete copy.rematch.modes;
  }
  return copy;
}

function playBaseline(): string[] {
  const clock = makeFakeClock();
  const lines: string[] = [];
  const service = createRoomService({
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
  type Member = { roomCode: string; playerId: string };
  const host = enter(service.createRoom({ username: 'Archit' }));
  const room: Room = host.room;
  const { roomCode } = host.session;
  const sessions = [host.session, ...['Rin', 'Kabir', 'Mei'].map((username) => enter(service.joinRoom({ roomCode, username })).session)];
  const [archit, rin, kabir, mei] = sessions.map(({ playerId }) => ({ roomCode, playerId })) as [Member, Member, Member, Member];
  const sessionOf = (member: Member) => sessions.find(({ playerId }) => playerId === member.playerId)!;
  const memberOf = (playerId: string): Member => ({ roomCode, playerId });

  assert.deepEqual(service.updateSettings(archit, { mode: 'team-duel', turnSeconds: 10 }), { ok: true });
  // Kabir waits to switch to the full Team 1, then Rin asks too, and the two swap.
  assert.deepEqual(service.switchTeam(kabir, { wants: true }), { ok: true });
  assert.deepEqual(service.switchTeam(rin, { wants: true }), { ok: true });
  assert.deepEqual(service.startGame(archit), { ok: true });

  const teammateOf = (playerId: string) => {
    const { team } = room.match!.players.find((player) => player.playerId === playerId)!;
    return room.match!.players.find((player) => player.team === team && player.playerId !== playerId && player.status === 'active');
  };

  // The match, step by step.
  for (let step = 0; room.match?.status === 'in_progress'; step += 1) {
    const turn = room.match.turn!;
    const active = memberOf(turn.playerId);
    const open = unfilledAttributes(room.match, turn.playerId);
    clock.advance(1_000);
    const teammate = teammateOf(turn.playerId);
    if (step === 1 && teammate) {
      // A suggestion that the picker doesn't take.
      assert.deepEqual(service.suggestAttribute(memberOf(teammate.playerId), { turnId: turn.turnId, attributeKey: open[0]!.key }), { ok: true });
    }
    if (step === 2 && teammate) {
      // A suggestion, taken back, then another, which the timeout uses.
      service.suggestAttribute(memberOf(teammate.playerId), { turnId: turn.turnId, attributeKey: open[1]!.key });
      service.suggestAttribute(memberOf(teammate.playerId), { turnId: turn.turnId, attributeKey: null });
      service.suggestAttribute(memberOf(teammate.playerId), { turnId: turn.turnId, attributeKey: open.at(-1)!.key });
      clock.advance(room.match.turnMs);
      continue;
    }
    if (step === 3) {
      clock.advance(room.match.turnMs); // the server picks a random free attribute
      continue;
    }
    if (step === 5) {
      service.dropPlayer(active); // pauses the turn
      clock.advance(3_000);
      assert.ok(service.reconnect(sessionOf(active)).ok);
    }
    if (step === 7) {
      const other = [archit, rin, kabir, mei].find(({ playerId }) => playerId !== turn.playerId && room.match!.players.find((player) => player.playerId === playerId)!.status === 'active')!;
      service.dropPlayer(other);
      clock.advance(2_000);
      assert.ok(service.reconnect(sessionOf(other)).ok);
    }
    if (step === 10) {
      service.leaveRoom(mei); // a forfeit: Mei's teammate takes all of their team's turns
      continue;
    }
    const choice = open[step % open.length]!;
    assert.deepEqual(service.selectAttribute(active, { turnId: turn.turnId, attributeKey: choice.key }), { ok: true });
  }

  // No vote: the results come at once. Kabir switches to Team 2, which has room without Mei.
  assert.equal(room.vote, null);
  clock.advance(5_000);
  assert.deepEqual(service.switchTeam(kabir, { wants: true }), { ok: true });
  service.setRematchReady(archit, { ready: true });
  service.setRematchReady(rin, { ready: true });
  service.setRematchReady(kabir, { ready: true });
  // A Team duel needs 4, so the host makes the next match Normal.
  assert.deepEqual(service.startRematch(archit), { ok: false, code: 'TEAMS_NOT_READY' });
  assert.deepEqual(service.updateSettings(archit, { mode: 'normal' }), { ok: true });
  assert.deepEqual(service.startRematch(archit), { ok: true });
  for (let step = 0; step < 3; step += 1) {
    const turn = room.match!.turn!;
    clock.advance(1_000);
    const open = room.match!.attributes.filter(({ key }) => !room.match!.selections.some((pick) => pick.playerId === turn.playerId && pick.attributeKey === key));
    service.selectAttribute(memberOf(turn.playerId), { turnId: turn.turnId, attributeKey: open.at(-1)!.key });
  }
  clock.advance(room.match!.turnMs); // and one more timeout
  service.stop();

  // Player IDs are random, so each becomes P1, P2 and so on, in the order they appear.
  const ids = new Map<string, string>();
  return lines.map((line) => line.replace(/p_[A-Za-z0-9_-]{10}/g, (id) => ids.get(id) ?? (ids.set(id, `P${ids.size + 1}`), `P${ids.size}`)));
}

test('a seeded Team duel sends exactly what it sent before Mega draft existed', () => {
  const lines = playBaseline();
  if (process.env.BASELINE === 'write') writeFileSync(file, `${JSON.stringify(lines, null, 1)}\n`);
  const expected = JSON.parse(readFileSync(file, 'utf8')) as string[];
  assert.ok(lines.length > 50, `only ${lines.length} messages`);
  assert.equal(lines.length, expected.length, 'the number of messages');
  for (const [index, line] of lines.entries()) assert.equal(line, expected[index], `message ${index + 1}`);
});
