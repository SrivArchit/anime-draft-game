// Rooms for the screenshots, one for each thing a page can show. The names are the
// longest that can happen, and every room has to pass the server's own check.

import { roomStateSchema, type PublicConfig, type RoomState, type SessionEnded, type Showcase } from '@anime-draft/shared';
import { attributes as realAttributes, lobbyOptions, timing } from '../../server/src/config/game.ts';
import { modes } from '../../server/src/domain/modes/index.ts';
import { findVerdict } from '../../server/src/domain/vote.ts';

export type Screen = {
  name: string;
  /** With 8, 9 and 10 attributes. The other screens look the same with any number. */
  everyCount?: boolean;
  /** Who is looking. Without it, the page is in no room. */
  myId?: string;
  state?: RoomState;
  ending?: SessionEnded['reason'];
  /** Only what is behind the page: the painted sky, or the plain moon for browsers without WebGL. */
  onlySky?: 'painted' | 'plain';
  /** The player this tab voted for. room_state never says it, so the tab keeps it. */
  myVote?: string;
  /** What to do before the picture is taken. */
  then?:
    | 'lose connection'
    | 'ask to leave'
    | 'open another invite'
    | 'open how to play'
    | 'choose a player'
    | 'change the rematch'
    | 'flag a card';
};

export const roomCode = 'K7MPQ2';
export const otherCode = 'W4XYZ9';

const me = 'p_aaaaaaaaaa';
const friends = ['p_bbbbbbbbbb', 'p_cccccccccc', 'p_dddddddddd'];
const usernames = ['Archit', 'Kabir', 'WWWWWWWWWWWWWWWW', 'Mei'];

/** The first `count` of the real attributes. */
export function makeConfig(count: number): PublicConfig {
  const real = realAttributes.map(({ key, name, description, kanji, short }) => ({ key, name, description, kanji, short }));
  const anime = [
    ...['Naruto', 'One Piece', 'Bleach', 'Attack on Titan', 'Hunter x Hunter', 'Dragon Ball', 'Jujutsu Kaisen'],
    ...['Demon Slayer', 'Solo Leveling', 'Fullmetal Alchemist', 'My Hero Academia', 'One Punch Man', 'Special Mentions'],
  ];
  return {
    attributes: real.slice(0, count),
    animeCategories: anime.map((name) => ({ key: name.toLowerCase().replaceAll(' ', '-'), name, characterCount: 24 })),
    // The server's own list, as /api/config sends it.
    modes: modes.map(({ key, name, description, seats, players, hasTeams, hasVote }) => ({
      key,
      name,
      description,
      seats,
      minPlayers: players.min,
      maxPlayers: players.max,
      hasTeams,
      hasVote,
    })),
    lobbyOptions,
    reconnectSeconds: timing.graceMs / 1_000,
    rematchSeatSeconds: timing.resultsSeatMs / 1_000,
    voteSeconds: timing.voteMs / 1_000,
  };
}

const characters = [
  ['Nico Robin', 'One Piece', 'Devil Child'],
  ['Bertholdt Hoover (Colossal Titan)', 'Attack on Titan', 'Humanity’s Greatest Enemy'],
  ['Tony Tony Chopper', 'One Piece', 'Cotton Candy Lover'],
  ['L', 'Death Note', ''],
  ['Minato Namikaze', 'Naruto', 'Yellow Flash'],
  ['Missing Picture', 'Special Mentions', ''],
].map(([name = '', anime = '', title = ''], index) => ({
  characterId: `made-up-${index}`,
  name,
  title,
  anime,
  // The form that the import script saves. screens.ts draws a stand-in for it.
  imageUrl: `https://res.cloudinary.com/demo/image/upload/c_limit,w_480/f_auto,q_auto/v1/${name === 'Missing Picture' ? 'missing' : index}`,
}));
const character = (index: number) => characters[index % characters.length]!;

/** What /api/showcase returns, with enough for 7 cards and others to change to. */
export function makeShowcase(count = 12): Showcase {
  const made = Array.from({ length: count }, (_, index) => {
    const { name, anime, imageUrl } = character(index);
    return { characterId: `made-up-${index}`, name, anime, imageUrl };
  });
  return { characters: made };
}

export function makeScreens(count: number): Screen[] {
  const config = makeConfig(count);
  const attributes = config.attributes.map(({ key, name, description }) => ({ key, name, description }));
  const keys = attributes.map(({ key }) => key);

  const players: RoomState['players'] = [me, ...friends].map((playerId, seat) => ({
    playerId,
    username: usernames[seat] ?? '',
    seat,
    team: null,
    wantsToSwitch: false,
    status: 'active',
    connection: 'connected',
    graceRemainingMs: null,
  }));

  /** Every player gets this many picks, not all in the same order. */
  const picks = (each: number): RoomState['selections'] =>
    Array.from({ length: each * 4 }, (_, turn) => ({
      turnId: turn + 1,
      playerId: players[turn % 4]!.playerId,
      attributeKey: keys[((turn % 4) * 2 + Math.floor(turn / 4) * (count % 3 === 0 ? 1 : 3)) % count]!,
      character: character(turn + Math.floor(turn / 4)),
      source: turn === 6 ? 'auto' : 'manual',
    }));

  const base: RoomState = {
    version: 1,
    roomCode,
    status: 'lobby',
    matchNumber: 1,
    hostId: me,
    settings: { mode: 'normal', maxPlayers: 4, turnSeconds: 15, animeCategories: config.animeCategories.map(({ key }) => key) },
    attributes,
    players,
    turn: null,
    selections: [],
    results: null,
    rematch: null,
    vote: null,
  };

  const lobby = (changes: Partial<RoomState> = {}): RoomState => ({ ...base, players: players.slice(0, 3), ...changes });

  function draft(playerId: string, remainingMs: number, changes: Partial<RoomState> = {}, paused = false): RoomState {
    const selections = changes.selections ?? picks(3);
    const filled = selections.filter((pick) => pick.playerId === playerId).map(({ attributeKey }) => attributeKey);
    const turn = {
      turnId: selections.length + 1,
      playerId,
      character: character(paused ? 5 : playerId === me ? 1 : 0), // 5 has no picture
      availableAttributes: keys.filter((key) => !filled.includes(key)),
      remainingMs,
      paused,
      suggesterIds: [],
      suggestion: null,
    };
    return { ...base, status: 'in_progress', selections, turn, ...changes };
  }

  function results(changes: Partial<NonNullable<RoomState['results']>> = {}): RoomState {
    const ranking = players.map(({ playerId }, index) => ({
      playerId,
      rank: index + 1,
      score: [7342, 7018, 7002, 6895][index] ?? 0,
      bestAttribute: keys[6] ?? null,
      weakestAttribute: keys[2] ?? null,
    }));
    const state = { endReason: 'completed' as const, winnerIds: [me], ranking, teams: null, ...changes };
    const isAbandoned = state.endReason === 'abandoned';
    // Only a match played to the end has a vote.
    const counts = players.map(({ playerId }, index) => ({ playerId, votes: [2, 1, 1, 0][index] ?? 0 }));
    return {
      ...base,
      status: isAbandoned ? 'abandoned' : 'finished',
      selections: picks(count),
      results: state,
      rematch: isAbandoned ? null : { readyIds: [], settings: base.settings, modes: ['normal'], teams: null },
      // The game's own rule, so a picture can't say something the game wouldn't.
      vote: state.endReason === 'completed' ? { isOpen: false, counts, verdict: findVerdict(counts, state.winnerIds) } : null,
    };
  }
  /** Every pick is made, and the vote is open. */
  const voting = (votedIds: string[], remainingMs = 21_900, changes: Partial<RoomState> = {}): RoomState => ({
    ...base,
    status: 'voting',
    selections: picks(count),
    vote: { isOpen: true, remainingMs, votedIds },
    ...changes,
  });
  /** The results, with these players ready for a rematch and these settings for it. */
  const rematch = (readyIds: string[], settings: Partial<RoomState['settings']> = {}): RoomState => ({
    ...results(),
    rematch: { readyIds, settings: { ...base.settings, ...settings }, modes: ['normal'], teams: null },
  });
  /** The same scores, but with this player first. */
  const rankFrom = (first: string) => {
    const { ranking } = results().results!;
    const order = [first, ...players.map(({ playerId }) => playerId).filter((id) => id !== first)];
    return ranking.map((entry, index) => ({ ...entry, playerId: order[index]! }));
  };
  const both = players.slice(0, 2);
  const isInBoth = ({ playerId }: { playerId: string }) => both.some((player) => player.playerId === playerId);
  const twoPlayers = results({ ranking: results().results!.ranking.filter(isInBoth) });
  Object.assign(twoPlayers, {
    players: both,
    selections: twoPlayers.selections.filter(isInBoth),
    vote: (() => {
      const counts = both.map(({ playerId }) => ({ playerId, votes: 1 }));
      return { isOpen: false, counts, verdict: findVerdict(counts, [me]) };
    })(),
  });
  const noScore = { score: null, bestAttribute: null, weakestAttribute: null };
  const lost = (id: string, changes: Partial<RoomState['players'][number]>) =>
    players.map((player) => (player.playerId === id ? { ...player, ...changes } : player));
  const [kabir = '', long = '', mei = ''] = friends;

  // --- Team duel: Archit and Kabir are Team 1, and the long name and Mei Team 2 ----------
  const teamPlayers: RoomState['players'] = players.map((player, seat) => ({ ...player, team: seat < 2 ? 1 : 2 }));
  const duelSettings = { ...base.settings, mode: 'team-duel' as const };
  const duel: RoomState = { ...base, settings: duelSettings, players: teamPlayers };
  /** The order of play: each team's first player, then each team's second. */
  const duelOrder = [me, long, kabir, mei];
  /** This many turns of a Team duel. Each team fills its own attributes, not in the order they are listed. */
  const duelPicks = (turns: number): RoomState['selections'] =>
    Array.from({ length: turns }, (_, turn) => {
      const team = turn % 2;
      const nth = Math.floor(turn / 2);
      return {
        turnId: turn + 1,
        playerId: duelOrder[turn % 4]!,
        attributeKey: keys[(nth * (count % 3 === 0 ? 1 : 3) + team * 5) % count]!,
        character: character(turn + team),
        source: turn === 5 ? 'auto' : 'manual',
      };
    });
  /** suggester: the teammate who suggests the second free attribute. */
  function duelDraft(playerId: string, remainingMs: number, changes: Partial<RoomState> = {}, suggester?: string): RoomState {
    const selections = changes.selections ?? duelPicks(7);
    const roster = changes.players ?? teamPlayers;
    const team = roster.find((player) => player.playerId === playerId)?.team;
    const builders = roster.filter((player) => player.team === team).map((player) => player.playerId);
    const filled = selections.filter((pick) => builders.includes(pick.playerId)).map(({ attributeKey }) => attributeKey);
    const availableAttributes = keys.filter((key) => !filled.includes(key));
    const turn = {
      turnId: selections.length + 1,
      playerId,
      character: character(playerId === me ? 1 : 0),
      availableAttributes,
      remainingMs,
      paused: false,
      suggesterIds: roster.filter((player) => player.team === team && player.playerId !== playerId && player.status === 'active').map((player) => player.playerId),
      suggestion: suggester ? { playerId: suggester, attributeKey: availableAttributes[1] ?? availableAttributes[0] ?? '' } : null,
    };
    return { ...duel, status: 'in_progress', selections, turn, ...changes };
  }
  /** The next match's teams, as the finished one had them. */
  const nextTeams = teamPlayers.map(({ playerId, team }) => ({ playerId, team: team ?? 1, wantsToSwitch: false }));
  /** Mei has left the results page, so the host may choose Normal for the next match. */
  const meiLeft: Partial<RoomState> = { players: teamPlayers.map((player) => (player.playerId === mei ? { ...player, connection: 'offline' } : player)) };
  /** A finished Team duel: Team 1 wins unless the changes say otherwise. next changes the rematch. */
  function duelResults(
    changes: Partial<NonNullable<RoomState['results']>> = {},
    readyIds: string[] = [],
    next: Partial<NonNullable<RoomState['rematch']>> = {},
  ): RoomState {
    const teams = [
      { team: 1 as const, playerIds: [me, kabir], rank: 1, score: 7342, bestAttribute: keys[6] ?? null, weakestAttribute: keys[2] ?? null },
      { team: 2 as const, playerIds: [long, mei], rank: 2, score: 7018, bestAttribute: keys[1] ?? null, weakestAttribute: keys[4] ?? null },
    ];
    const ranking = teams.flatMap(({ playerIds, team, ...entry }) => playerIds.map((playerId) => ({ playerId, ...entry })));
    const results = { endReason: 'completed' as const, winnerIds: [me, kabir], ranking, teams, ...changes };
    return {
      ...duel,
      status: 'finished',
      selections: duelPicks(2 * count),
      results,
      rematch: { readyIds, settings: duelSettings, modes: ['team-duel', 'normal'], teams: nextTeams, ...next },
    };
  }
  const drawn = duelResults().results!.teams!.map((team) => ({ ...team, rank: 1, score: 7342 }));

  const screens: Screen[] = [
    { name: 'landing', everyCount: true },
    { name: 'landing-invite', then: 'open another invite' },
    { name: 'landing-how-to-play', then: 'open how to play' },
    { name: 'lobby-host', myId: me, state: lobby() },
    { name: 'lobby-guest', myId: kabir, state: lobby() },
    {
      name: 'lobby-full',
      myId: me,
      state: lobby({ players: lost(long, { connection: 'reconnecting', graceRemainingMs: 7_900 }) }),
    },
    { name: 'draft-your-turn', everyCount: true, myId: me, state: draft(me, 11_900) },
    { name: 'draft-last-second', everyCount: true, myId: me, state: draft(me, 1_900) },
    { name: 'draft-friend', everyCount: true, myId: me, state: draft(long, 8_900) },
    {
      name: 'draft-paused',
      myId: me,
      state: draft(kabir, 6_000, { players: lost(kabir, { connection: 'reconnecting', graceRemainingMs: 7_900 }) }, true),
    },
    { name: 'draft-forfeited', myId: me, state: draft(kabir, 8_900, { players: lost(long, { status: 'forfeited', connection: 'offline' }) }) },
    { name: 'draft-leave', myId: me, state: draft(kabir, 8_900), then: 'ask to leave' },
    { name: 'draft-other-room', myId: me, state: draft(me, 11_900), then: 'open another invite' },
    { name: 'lost-connection', myId: me, state: draft(me, 11_900), then: 'lose connection' },
    { name: 'lost-connection-lobby', myId: me, state: lobby(), then: 'lose connection' },
    { name: 'lost-connection-results', myId: me, state: results(), then: 'lose connection' },
    { name: 'lobby-other-room', myId: me, state: lobby(), then: 'open another invite' },
    { name: 'returning', myId: me },
    { name: 'session-ended', myId: me, ending: 'FORFEITED' },
    { name: 'vote-open', everyCount: true, myId: me, state: voting([kabir]) },
    { name: 'vote-mine', myId: me, myVote: kabir, state: voting([kabir, me, long]) },
    { name: 'vote-friend', myId: kabir, state: voting([]) },
    { name: 'vote-last-seconds', everyCount: true, myId: me, myVote: me, state: voting([me], 2_400) },
    {
      name: 'vote-someone-away',
      myId: me,
      state: voting([me], 14_900, {
        players: players.map((player) =>
          player.playerId === long
            ? { ...player, connection: 'reconnecting', graceRemainingMs: 104_900 }
            : player.playerId === friends[2]
              ? { ...player, status: 'forfeited', connection: 'offline' }
              : player,
        ),
      }),
      myVote: me,
    },
    { name: 'results-win', everyCount: true, myId: me, state: results() },
    { name: 'results-lose', myId: kabir, state: results() },
    { name: 'results-other-player', myId: me, state: results(), then: 'choose a player' },
    { name: 'results-long-name', myId: me, state: results({ winnerIds: [long], ranking: rankFrom(long) }) },
    { name: 'results-two-players', myId: me, state: twoPlayers },
    { name: 'results-rematch-start', everyCount: true, myId: me, state: rematch([kabir, me]) },
    {
      name: 'results-rematch-waiting',
      myId: kabir,
      state: rematch([kabir, long], { turnSeconds: 20, animeCategories: ['naruto', 'one-piece', 'bleach', 'demon-slayer'] }),
    },
    { name: 'results-rematch-settings', myId: me, state: rematch([me]), then: 'change the rematch' },
    { name: 'results-flag', myId: me, state: rematch([]), then: 'flag a card' },
    { name: 'results-left-out', myId: friends[2], state: rematch([me, kabir, long]), ending: 'REMATCH_STARTED' },
    {
      name: 'results-draw',
      myId: me,
      state: results({
        winnerIds: [me, kabir],
        ranking: results().results!.ranking.map((entry, index) => (index < 2 ? { ...entry, rank: 1, score: 7342 } : entry)),
      }),
    },
    {
      name: 'results-walkover',
      myId: me,
      state: {
        ...results({
          endReason: 'walkover',
          ranking: players.map(({ playerId }, index) => ({ playerId, rank: index === 0 ? 1 : null, ...noScore })),
        }),
        players: players.map((player) => (player.playerId === me ? player : { ...player, status: 'forfeited', connection: 'offline' })),
        selections: picks(3),
      },
    },
    // Team duel
    { name: 'lobby-team-host', myId: me, state: { ...duel, players: teamPlayers.slice(0, 3) } },
    { name: 'lobby-team-guest', myId: long, state: { ...duel, players: teamPlayers.slice(0, 3) } },
    {
      name: 'lobby-team-switch',
      myId: me,
      state: { ...duel, players: teamPlayers.map((player) => (player.playerId === me ? { ...player, wantsToSwitch: true } : player)) },
    },
    { name: 'draft-team-your-turn', everyCount: true, myId: me, state: duelDraft(me, 11_900, { selections: duelPicks(8) }, kabir) },
    { name: 'draft-team-teammate', everyCount: true, myId: me, state: duelDraft(kabir, 8_900, { selections: duelPicks(6) }, me) },
    { name: 'draft-team-tip', myId: me, state: duelDraft(long, 6_900, { selections: duelPicks(9) }, mei) },
    {
      name: 'draft-team-other',
      myId: me,
      state: duelDraft(long, 8_900, {
        players: teamPlayers.map((player) =>
          player.playerId === kabir ? { ...player, connection: 'reconnecting', graceRemainingMs: 7_900 } : player.playerId === mei ? { ...player, status: 'forfeited', connection: 'offline' } : player,
        ),
      }),
    },
    { name: 'results-team-win', everyCount: true, myId: me, state: duelResults() },
    { name: 'results-team-lose', myId: long, state: duelResults() },
    { name: 'results-team-draw', myId: long, state: duelResults({ winnerIds: [me, kabir, long, mei], ranking: drawn.flatMap(({ playerIds, team, ...entry }) => playerIds.map((playerId) => ({ playerId, ...entry }))), teams: drawn }) },
    { name: 'results-team-rematch', myId: me, state: duelResults({}, [me, long, mei]) },
    {
      name: 'results-team-switch',
      myId: me,
      state: duelResults({}, [me, kabir], { teams: nextTeams.map((seat) => ({ ...seat, wantsToSwitch: seat.playerId === mei })) }),
    },
    {
      name: 'results-team-waiting-to-switch',
      myId: me,
      state: duelResults({}, [me], { teams: nextTeams.map((seat) => ({ ...seat, wantsToSwitch: seat.playerId === me })) }),
    },
    {
      name: 'results-team-three-left',
      everyCount: true,
      myId: me,
      state: { ...duelResults({}, [kabir], { modes: ['team-duel', 'normal'], teams: nextTeams.filter(({ playerId }) => playerId !== mei) }), ...meiLeft },
    },
    {
      name: 'results-team-mode-settings',
      myId: me,
      state: { ...duelResults({}, [], { modes: ['team-duel', 'normal'], teams: nextTeams.filter(({ playerId }) => playerId !== mei) }), ...meiLeft },
      then: 'change the rematch',
    },
    {
      name: 'results-team-to-normal',
      myId: kabir,
      state: { ...duelResults({}, [me], { settings: { ...duelSettings, mode: 'normal' }, modes: ['normal'], teams: null }), ...meiLeft },
    },
    {
      name: 'results-team-walkover',
      myId: me,
      state: {
        ...duelResults({
          endReason: 'walkover',
          ranking: [me, kabir, long, mei].map((playerId, index) => ({ playerId, rank: index < 2 ? 1 : null, ...noScore })),
          teams: [
            { team: 1, playerIds: [me, kabir], rank: 1, ...noScore },
            { team: 2, playerIds: [long, mei], rank: null, ...noScore },
          ],
        }),
        players: teamPlayers.map((player) => (player.team === 2 ? { ...player, status: 'forfeited', connection: 'offline' } : player)),
        selections: duelPicks(6),
      },
    },
    {
      name: 'results-abandoned',
      myId: me,
      state: {
        ...results({ endReason: 'abandoned', winnerIds: [], ranking: players.map(({ playerId }) => ({ playerId, rank: null, ...noScore })) }),
        players: players.map((player) => ({ ...player, status: 'forfeited', connection: 'offline' })),
        selections: picks(3),
      },
    },
  ];
  const skies: [string, RoomState | undefined][] = [
    ['landing', undefined],
    ['lobby', lobby()],
    ['draft-start', draft(me, 15_000)],
    ['draft-half', draft(me, 8_400)],
    ['draft-last-seconds', draft(me, 2_400)],
    ['draft-time-up', draft(me, 0)],
    ['results', results()],
  ];
  for (const onlySky of ['painted', 'plain'] as const) {
    for (const [name, state] of skies) screens.push({ name: `sky-${onlySky}-${name}`, onlySky, state, ...(state && { myId: me }) });
  }
  for (const { state } of screens) if (state) roomStateSchema.parse(state);
  return screens;
}
