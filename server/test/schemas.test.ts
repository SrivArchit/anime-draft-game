import {
  castVoteSchema,
  createRoomSchema,
  emptyReplySchema,
  flagPickSchema,
  errorCodeSchema,
  joinRoomSchema,
  leaveRoomSchema,
  requestSyncSchema,
  roomNoticeSchema,
  roomReplySchema,
  roomStateSchema,
  selectAttributeSchema,
  sessionEndedSchema,
  sessionSchema,
  startGameSchema,
  updateLobbySettingsSchema,
  usernameKey,
  usernameSchema,
  xpUpdateSchema,
  type RoomState,
} from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { makeCharacter, makeMatch } from './domain/helpers.ts';

const host = 'p_8fK2mQx1Zb';
const guest = 'p_2-Lw_9RtYc';
const token = 'a'.repeat(43);

const character = {
  characterId: 'naruto-might-guy',
  name: 'Might Guy',
  title: 'The Tester',
  anime: 'Naruto',
  imageUrl: 'https://example.com/guy.png',
};

const lobby: RoomState = {
  version: 3,
  roomCode: 'K7MPQ2',
  status: 'lobby',
  matchNumber: 1,
  hostId: host,
  settings: { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 15, animeCategories: ['naruto', 'special-mentions'] },
  attributes: [{ key: 'speed', name: 'Speed', description: 'How fast the character travels' }],
  players: [
    { playerId: host, username: 'Archit', seat: 0, status: 'active', connection: 'connected', graceRemainingMs: null, team: null, wantsToSwitch: false },
    { playerId: guest, username: 'Rin', seat: 1, status: 'active', connection: 'reconnecting', graceRemainingMs: 9_000, team: null, wantsToSwitch: false },
  ],
  turn: null,
  selections: [],
  results: null,
  rematch: null,
  vote: null,
  clash: null,
  openCards: null,
  look: null,
  round: null,
};

const inProgress: RoomState = {
  ...lobby,
  status: 'in_progress',
  turn: {
    turnId: 2,
    playerId: guest,
    character,
    availableAttributes: ['speed'],
    remainingMs: 15_000,
    paused: true,
    suggesterIds: [],
    suggestion: null,
    suggestedCard: null,
  },
  selections: [{ turnId: 1, playerId: host, attributeKey: 'speed', character, source: 'manual' }],
};

const finished: RoomState = {
  ...inProgress,
  status: 'finished',
  turn: null,
  results: {
    endReason: 'completed',
    winnerIds: [host],
    ranking: [
      { playerId: host, rank: 1, score: 7342, bestAttribute: 'speed', weakestAttribute: 'speed', roundsWon: null },
      { playerId: guest, rank: null, score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null },
    ],
    teams: null,
    rounds: null,
    luckOrSkill: null,
  },
};

const voting: RoomState = {
  ...finished,
  status: 'voting',
  results: null,
  vote: { isOpen: true, remainingMs: 30_000, votedIds: [guest] },
};

const afterVote: RoomState = {
  ...finished,
  vote: { isOpen: false, counts: [{ playerId: host, votes: 1 }, { playerId: guest, votes: 1 }], verdict: 'split' },
};

/** Both players finished, so the match can be explained. */
const explained: RoomState = {
  ...finished,
  results: {
    endReason: 'completed',
    winnerIds: [host],
    ranking: [
      { playerId: host, rank: 1, score: 7342, bestAttribute: 'speed', weakestAttribute: 'speed', roundsWon: null },
      { playerId: guest, rank: 2, score: 6100, bestAttribute: 'speed', weakestAttribute: 'speed', roundsWon: null },
    ],
    teams: null,
    rounds: null,
    luckOrSkill: {
      sides: [
        { playerIds: [host], placing: 100, luck: 'average' },
        { playerIds: [guest], placing: 0, luck: 'very-lucky' },
      ],
      verdict: 'placing',
    },
  },
};

const abandoned: RoomState = {
  ...finished,
  status: 'abandoned',
  results: { endReason: 'abandoned', winnerIds: [], ranking: [], teams: null, rounds: null, luckOrSkill: null },
};

type Checkable = { safeParse: (value: unknown) => { success: boolean } };
const accepts = (schema: Checkable, value: unknown) =>
  assert.equal(schema.safeParse(value).success, true, `should accept ${JSON.stringify(value)}`);
const rejects = (schema: Checkable, value: unknown) =>
  assert.equal(schema.safeParse(value).success, false, `should reject ${JSON.stringify(value)}`);

type Path = (string | number)[];

/** Finds every object inside a value, however deep, with the path to it. */
function findObjects(value: unknown, path: Path = []): { path: Path; object: object }[] {
  if (typeof value !== 'object' || value === null) return [];
  const isList = Array.isArray(value);
  const inside = Object.entries(value).flatMap(([key, item]) =>
    findObjects(item, [...path, isList ? Number(key) : key]),
  );
  return isList ? inside : [{ path, object: value }, ...inside];
}

// --- room_state -------------------------------------------------------------

test('room_state is accepted in every status', () => {
  for (const state of [lobby, inProgress, voting, finished, explained, afterVote, abandoned]) accepts(roomStateSchema, state);
});

test('the vote holds back the results, and never says who voted for whom', () => {
  rejects(roomStateSchema, { ...voting, results: finished.results });
  rejects(roomStateSchema, { ...voting, vote: null });
  rejects(roomStateSchema, { ...voting, vote: afterVote.vote });
  rejects(roomStateSchema, { ...finished, vote: voting.vote });
  rejects(roomStateSchema, { ...inProgress, vote: afterVote.vote });
  rejects(roomStateSchema, { ...voting, rematch: { readyIds: [], settings: lobby.settings, modes: ['normal'], teams: null } });
  // Only who has voted while it is open, and only the counts after it.
  rejects(roomStateSchema, { ...voting, vote: { ...voting.vote, ballots: [{ voterId: guest, choiceId: host }] } });
  rejects(roomStateSchema, { ...voting, vote: { ...voting.vote, counts: [] } });
  rejects(roomStateSchema, { ...afterVote, vote: { ...afterVote.vote, votedIds: [guest] } });
  rejects(roomStateSchema, { ...afterVote, vote: { isOpen: false, counts: [], verdict: 'maybe' } });
  rejects(roomStateSchema, { ...voting, vote: { isOpen: true, remainingMs: 1_000_000, votedIds: [] } });
});

test('the rematch names its own mode first, and only a Team duel rematch has teams', () => {
  const duel = { ...lobby.settings, mode: 'team-duel' as const };
  const teams = [
    { playerId: host, team: 1, wantsToSwitch: false },
    { playerId: guest, team: 2, wantsToSwitch: true },
  ];
  accepts(roomStateSchema, { ...afterVote, rematch: { readyIds: [host], settings: lobby.settings, modes: ['normal', 'team-duel'], teams: null } });
  accepts(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: duel, modes: ['team-duel'], teams } });
  rejects(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: lobby.settings, modes: ['normal'], teams } });
  rejects(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: duel, modes: ['team-duel'], teams: null } });
  rejects(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: lobby.settings, modes: ['team-duel', 'normal'], teams: null } });
  rejects(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: lobby.settings, modes: [], teams: null } });
  rejects(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: lobby.settings, modes: ['mega-draft'], teams: null } });
  rejects(roomStateSchema, { ...afterVote, rematch: { readyIds: [], settings: duel, modes: ['team-duel'], teams: [{ ...teams[0], rating: 1 }] } });
});

test('"Luck or skill?" fits the results: whole percentages, every side in order, and luck only for dealt cards', () => {
  const { results } = explained;
  assert.ok(results?.luckOrSkill);
  const { luckOrSkill } = results;
  const [first, second] = luckOrSkill.sides;
  assert.ok(first && second);
  const withPart = (change: object) => ({ ...explained, results: { ...results, luckOrSkill: { ...luckOrSkill, ...change } } });
  accepts(roomStateSchema, withPart({}));
  accepts(roomStateSchema, { ...explained, results: { ...results, luckOrSkill: null } });

  for (const placing of [-1, 101, 42.5, null, '50']) rejects(roomStateSchema, withPart({ sides: [{ ...first, placing }, second] }));
  for (const luck of ['great', 'close', 87, undefined]) rejects(roomStateSchema, withPart({ sides: [{ ...first, luck }, second] }));
  for (const verdict of ['luck', null, undefined]) rejects(roomStateSchema, withPart({ verdict }));
  rejects(roomStateSchema, withPart({ sides: [second, first] }));
  rejects(roomStateSchema, withPart({ sides: [first] }));
  // Never for only one of them, and never in a mode where players choose their cards.
  rejects(roomStateSchema, withPart({ sides: [first, { ...second, luck: null }] }));
  const chosen = { sides: [{ ...first, luck: null }, { ...second, luck: null }] };
  const inMode = (mode: 'normal' | 'bid-war', change: object) => ({ ...withPart(change), settings: { ...explained.settings, mode, maxPlayers: 2 } });
  accepts(roomStateSchema, inMode('bid-war', chosen));
  rejects(roomStateSchema, inMode('bid-war', {}));
  rejects(roomStateSchema, inMode('normal', chosen));
  // Nothing to explain after a walkover.
  rejects(roomStateSchema, { ...explained, results: { ...results, endReason: 'walkover' } });

  // A player who left early has no score, and isn't in it. Everyone who finished is.
  const leaver = { playerId: 'p_LeftEarly0', rank: null, score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null };
  const withLeaver = (change: object) => ({ ...explained, results: { ...results, ranking: [...results.ranking, leaver], luckOrSkill: { ...luckOrSkill, ...change } } });
  accepts(roomStateSchema, withLeaver({}));
  rejects(roomStateSchema, withLeaver({ sides: [first, second, { playerIds: [leaver.playerId], placing: 0, luck: 'average' }] }));
  rejects(roomStateSchema, { ...explained, results: { ...results, ranking: [...results.ranking, { ...leaver, rank: 3, score: 10 }] } });
});

test('a vote names one player and holds nothing else', () => {
  accepts(castVoteSchema, { choiceId: guest });
  rejects(castVoteSchema, { choiceId: 'Rin' });
  rejects(castVoteSchema, { choiceId: guest, rating: 1 });
  rejects(castVoteSchema, {});
});

test('a private field is rejected in every object inside room_state', () => {
  const privateFields = [
    ...['rating', 'ratings', 'ratingVersion', 'weight'],
    ...['token', 'tokenHash', 'poolTotals', 'poolSize'],
    ...['best', 'exact', 'total', 'strength'],
    ...['accountId', 'badge', 'xp', 'level', 'gained', 'record', 'titles', 'titleCounts', 'broke', 'xpDue', 'xpNews'],
  ];
  const visited = new Set<string>();

  for (const state of [inProgress, explained]) {
    for (const [index, { path }] of findObjects(state).entries()) {
      const place = path.join('.') || 'the top level';
      visited.add(place);

      for (const field of privateFields) {
        const copy = structuredClone(state);
        const target = findObjects(copy)[index]?.object;
        assert.ok(target);
        Object.assign(target, { [field]: 88 });

        const issues = roomStateSchema.safeParse(copy).error?.issues ?? [];
        const isCaught = issues.some(
          (issue) =>
            issue.code === 'unrecognized_keys' &&
            issue.keys.includes(field) &&
            issue.path.join('.') === path.join('.'),
        );
        assert.ok(isCaught, `"${field}" was not rejected in ${place}`);
      }
    }
  }

  // Proves that no kind of object was missed.
  const expected = [
    ...['the top level', 'settings', 'attributes.0', 'players.0', 'turn', 'turn.character'],
    ...['selections.0', 'selections.0.character', 'results', 'results.ranking.0'],
    ...['results.luckOrSkill', 'results.luckOrSkill.sides.0'],
  ];
  assert.deepEqual(expected.filter((place) => !visited.has(place)), []);
});

test('a player has a rank and maybe a title, or as a guest neither, and never a level or XP', () => {
  const withPlayer = (change: object) => ({ ...lobby, players: [{ ...lobby.players[0], ...change }] });
  accepts(roomStateSchema, withPlayer({ rank: 'rookie', title: null }));
  accepts(roomStateSchema, withPlayer({ rank: 'mythic', title: 'by-a-hair' }));
  accepts(roomStateSchema, withPlayer({ rank: null, title: null }));
  rejects(roomStateSchema, withPlayer({ rank: null, title: 'by-a-hair' }));
  rejects(roomStateSchema, withPlayer({ rank: 'rookie' }));
  rejects(roomStateSchema, withPlayer({ title: null }));
  rejects(roomStateSchema, withPlayer({ rank: 'king', title: null }));
  rejects(roomStateSchema, withPlayer({ rank: 'rookie', title: 'king' }));
  // The name of the secret title comes with that title, and never alone.
  accepts(roomStateSchema, withPlayer({ rank: 'rookie', title: 'secret', secretTitle: 'The Test Crown' }));
  rejects(roomStateSchema, withPlayer({ rank: 'rookie', title: 'secret' }));
  rejects(roomStateSchema, withPlayer({ rank: 'rookie', title: 'by-a-hair', secretTitle: 'The Test Crown' }));
  rejects(roomStateSchema, withPlayer({ rank: null, title: null, secretTitle: 'The Test Crown' }));
});

test('the news about XP has an amount and a level, or a reason, or comes later', () => {
  const level = { level: 2, rank: 'rookie', xp: 70, from: 50, to: 150 };
  const added = { roomCode: 'K7MPQ2', matchNumber: 1, status: 'added', gained: 50, reason: null, level, newTitles: ['by-a-hair'] };
  accepts(xpUpdateSchema, added);
  accepts(xpUpdateSchema, { ...added, gained: 0, reason: 'too-many' });
  rejects(xpUpdateSchema, { ...added, gained: 0 });
  rejects(xpUpdateSchema, { ...added, reason: 'idle' });
  rejects(xpUpdateSchema, { ...added, level: null });
  rejects(xpUpdateSchema, { ...added, gained: 2.5 });
  rejects(xpUpdateSchema, { ...added, level: { ...level, xp: 150 } });
  for (const field of ['accountId', 'opponentIds', 'titleCounts', 'playerId']) rejects(xpUpdateSchema, { ...added, [field]: 'x' });

  const later = { ...added, status: 'later', gained: 0, level: null, newTitles: [] };
  accepts(xpUpdateSchema, later);
  accepts(xpUpdateSchema, { ...later, reason: 'no-opponent' });
  rejects(xpUpdateSchema, { ...later, gained: 50 });
  rejects(xpUpdateSchema, { ...later, level });
  rejects(xpUpdateSchema, { ...later, newTitles: ['by-a-hair'] });
});

test('a real match or a character with ratings is never accepted as room_state', () => {
  const match = makeMatch(2);
  rejects(roomStateSchema, match);
  rejects(roomStateSchema, { ...inProgress, turn: match.turn });
  rejects(roomStateSchema, { ...inProgress, turn: { ...inProgress.turn, character: makeCharacter('guy', 1, 2, 3) } });
  rejects(roomStateSchema, { ...inProgress, turn: { ...inProgress.turn, character: { ...character, ratings: {} } } });
});

test('the turn, the results and the countdown must match the status', () => {
  rejects(roomStateSchema, { ...inProgress, turn: null });
  rejects(roomStateSchema, { ...lobby, turn: inProgress.turn });
  rejects(roomStateSchema, { ...finished, results: null });
  rejects(roomStateSchema, { ...inProgress, results: finished.results });

  const withPlayer = (change: object) => ({ ...lobby, players: [{ ...lobby.players[0], ...change }] });
  rejects(roomStateSchema, withPlayer({ connection: 'reconnecting', graceRemainingMs: null }));
  rejects(roomStateSchema, withPlayer({ connection: 'connected', graceRemainingMs: 5_000 }));
});

test('a countdown can last up to 2 minutes, for a seat on the results page', () => {
  const withCountdown = (graceRemainingMs: number) => ({
    ...lobby,
    players: [{ ...lobby.players[1], graceRemainingMs }],
  });
  accepts(roomStateSchema, withCountdown(0));
  accepts(roomStateSchema, withCountdown(120_000));
  rejects(roomStateSchema, withCountdown(120_001));
  rejects(roomStateSchema, withCountdown(-1));
});

// --- Client to server -------------------------------------------------------

test('each client event accepts a good payload and rejects bad ones', () => {
  accepts(createRoomSchema, { username: 'Archit' });
  rejects(createRoomSchema, {});
  rejects(createRoomSchema, { username: { $ne: null } });
  rejects(createRoomSchema, { username: 'Archit', playerId: host });

  accepts(joinRoomSchema, { roomCode: 'K7MPQ2', username: 'Rin' });
  rejects(joinRoomSchema, { roomCode: 'K7MPQ', username: 'Rin' });
  rejects(joinRoomSchema, { roomCode: 'K7-PQ2', username: 'Rin' });
  rejects(joinRoomSchema, { roomCode: { $ne: null }, username: 'Rin' });

  accepts(updateLobbySettingsSchema, { turnSeconds: 20 });
  accepts(updateLobbySettingsSchema, { maxPlayers: 2, turnSeconds: 10, animeCategories: ['naruto'] });
  rejects(updateLobbySettingsSchema, {});
  rejects(updateLobbySettingsSchema, { turnSeconds: '20' });
  rejects(updateLobbySettingsSchema, { turnSeconds: 20, weight: 50 });

  accepts(selectAttributeSchema, { turnId: 4, attributeKey: 'speed' });
  rejects(selectAttributeSchema, { turnId: 4.5, attributeKey: 'speed' });
  rejects(selectAttributeSchema, { turnId: 4 });
  rejects(selectAttributeSchema, { turnId: 4, attributeKey: 'speed', playerId: guest });

  for (const schema of [startGameSchema, leaveRoomSchema, requestSyncSchema]) {
    accepts(schema, {});
    rejects(schema, undefined);
    rejects(schema, { playerId: guest });
  }
});

test('a typed room code can have spaces around it and lowercase letters', () => {
  assert.equal(joinRoomSchema.parse({ roomCode: ' k7mpq2 ', username: 'Rin' }).roomCode, 'K7MPQ2');
});

// --- Usernames --------------------------------------------------------------

/** Adds a character by its number, so that invisible ones can be seen in this file. */
const char = (code: number) => String.fromCodePoint(code);
const zeroWidthSpace = char(0x200b);
const zeroWidthJoiner = char(0x200d);

// "Shri". The joiner changes how the letters are drawn.
const hindiName = `श्${zeroWidthJoiner}री`;

test('usernames are trimmed and need a letter or number in any language', () => {
  assert.equal(usernameSchema.parse('  Archit  '), 'Archit');
  for (const name of ['Jo', '42', 'a'.repeat(16), 'りん', hindiName, `Archit${zeroWidthSpace}`]) {
    accepts(usernameSchema, name);
  }
  for (const name of ['J', ' J ', 'a'.repeat(17), '--', '   ', zeroWidthSpace.repeat(3)]) {
    rejects(usernameSchema, name);
  }
});

test('nobody can be called "You", because "You win" would then tell the others that they won', () => {
  const fullWidth = [...'You'].map((letter) => char((letter.codePointAt(0) ?? 0) + 0xfee0)).join('');
  for (const name of ['You', 'you', 'YOU', ' yOu ', fullWidth, `Y${zeroWidthSpace}ou`, `You${char(0x3164)}`]) {
    rejects(usernameSchema, name);
  }
  for (const name of ['Youssef', 'You 2', 'Yo', 'Bayou', 'Y o u']) accepts(usernameSchema, name);
});

test('usernames cannot contain line breaks, control or direction-control characters', () => {
  const controlsAndLineBreaks = [0x00, 0x09, 0x0a, 0x0d, 0x7f, 0x2028, 0x2029];
  const directionControls = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
  for (const code of [...controlsAndLineBreaks, ...directionControls]) {
    rejects(usernameSchema, `Ar${char(code)}chit`);
  }
});

test('"Archit" and "Archit" plus an invisible character count as the same name', () => {
  assert.equal(usernameKey(`Archit${zeroWidthSpace}`), usernameKey('Archit'));

  const fullWidth = [...'Archit'].map((letter) => char((letter.codePointAt(0) ?? 0) + 0xfee0)).join('');
  for (const name of ['ARCHIT', ' Archit ', fullWidth, `Archit ${zeroWidthSpace}`, `${zeroWidthSpace} Archit`]) {
    assert.equal(usernameKey(name), usernameKey('Archit'), JSON.stringify(name));
  }
  assert.notEqual(usernameKey('Archie'), usernameKey('Archit'));
});

test('a name that shows nothing is refused, even when Unicode calls its characters letters', () => {
  // Korean "fillers" are letters that draw nothing.
  for (const code of [0x115f, 0x1160, 0x3164, 0xffa0]) rejects(usernameSchema, char(code).repeat(3));
  accepts(usernameSchema, `A${char(0x3164)}`);
});

test('nothing invisible, and no second space, makes a new name out of a taken one', () => {
  // A soft hyphen, joiners, Khmer and Mongolian marks, a filler, variation selectors and a blank Braille cell.
  for (const code of [0x00ad, 0x034f, 0x200d, 0x17b4, 0x180b, 0x3164, 0xffa0, 0xfe0f, 0xe0100, 0x2800]) {
    const mark = char(code);
    for (const name of [`Archit${mark}`, `${mark}Archit`, `Arc${mark}hit`]) {
      assert.equal(usernameKey(name), usernameKey('Archit'), `U+${code.toString(16)}`);
    }
  }
  // The page shows two spaces as one.
  assert.equal(usernameKey('Tony   Tony'), usernameKey('Tony Tony'));
  assert.notEqual(usernameKey('TonyTony'), usernameKey('Tony Tony'));
  // An é made of two characters is the same é, also with something invisible between them.
  assert.equal(usernameKey(`Zoe${char(0x034f)}${char(0x0301)}`), usernameKey('Zoé'));
});

test('a Hindi name keeps its invisible joiner, but cannot be copied by leaving it out', () => {
  const withoutJoiner = hindiName.replace(zeroWidthJoiner, '');
  assert.notEqual(withoutJoiner, hindiName);
  assert.equal(usernameSchema.parse(hindiName), hindiName);
  assert.equal(usernameKey(hindiName), usernameKey(withoutJoiner));
  assert.notEqual(usernameKey(hindiName), usernameKey('राम'));
});

// --- Replies and server events ----------------------------------------------

test('internal codes are not public error codes', () => {
  for (const code of ['TURN_NOT_DUE', 'GRACE_NOT_OVER', 'FORFEITED']) {
    rejects(errorCodeSchema, code);
    rejects(emptyReplySchema, { ok: false, error: { code, message: 'No.' } });
    rejects(roomReplySchema, { ok: false, error: { code, message: 'No.' } });
  }
  accepts(emptyReplySchema, { ok: false, error: { code: 'TURN_ENDED', message: 'That turn is already over.' } });
  assert.equal(errorCodeSchema.options.length, 34);
});

test('a flag names a pick by its turn, says which way, and holds nothing else', () => {
  accepts(flagPickSchema, { turnId: 14, direction: 'worse' });
  accepts(flagPickSchema, { turnId: 14, direction: 'better' });
  accepts(flagPickSchema, { turnId: 14, direction: null });
  rejects(flagPickSchema, { turnId: 14 });
  rejects(flagPickSchema, { turnId: 0, direction: 'worse' });
  rejects(flagPickSchema, { turnId: 14, direction: 'up' });
  rejects(flagPickSchema, { turnId: 14, direction: 'worse', rating: 50 });
});

test('the token is allowed only in the session', () => {
  const session = { roomCode: 'K7MPQ2', playerId: host, token };
  accepts(sessionSchema, session);
  accepts(roomReplySchema, { ok: true, data: { session, state: lobby } });

  rejects(sessionSchema, { ...session, token: 'short' });
  rejects(sessionSchema, { ...session, tokenHash: token });
  rejects(roomReplySchema, { ok: true, data: { session, state: { ...lobby, token } } });
  rejects(roomReplySchema, { ok: true, data: { session, state: lobby, token } });
  rejects(emptyReplySchema, { ok: true, data: { session } });
  rejects(roomStateSchema, { ...lobby, hostId: token });
});

test('each notice and end reason has its own fields', () => {
  accepts(roomNoticeSchema, { type: 'player_joined', playerId: guest });
  accepts(roomNoticeSchema, { type: 'auto_picked', playerId: guest, attributeKey: 'speed' });
  rejects(roomNoticeSchema, { type: 'auto_picked', playerId: guest });
  rejects(roomNoticeSchema, { type: 'auto_picked', playerId: guest, attributeKey: 'speed', rating: 90 });
  rejects(roomNoticeSchema, { type: 'player_joined', playerId: guest, attributeKey: 'speed' });
  rejects(roomNoticeSchema, { type: 'player_danced', playerId: guest });

  accepts(sessionEndedSchema, { reason: 'FORFEITED' });
  rejects(sessionEndedSchema, { reason: 'TURN_ENDED' });
  rejects(sessionEndedSchema, { reason: 'REPLACED', token });
});

test('every shared schema is strict', () => {
  const folder = new URL('../../shared/src/', import.meta.url);
  const files = readdirSync(folder);
  assert.ok(files.includes('room.ts'));
  for (const file of files) {
    const loose = readFileSync(new URL(file, folder), 'utf8').match(
      /z\s*\.(object|looseObject|record|any|unknown)\(|\.(loose|passthrough|catchall|strip)\(/,
    );
    assert.equal(loose, null, `${file} uses ${loose?.[0]}`);
  }
});
