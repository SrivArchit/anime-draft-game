// Rooms for the screenshots, one for each thing a page can show. The names are the
// longest that can happen, and every room has to pass the server's own check.

import { roomStateSchema, sideStateSchema, type ClashLabelKey, type ClashRound, type PublicConfig, type Reaction, type RoomState, type RoundState, type SessionEnded, type Showcase, type SideState, type XpUpdate } from '@anime-draft/shared';
import { clashLabels, attributes as realAttributes, lobbyOptions, reactions, timing } from '../../server/src/config/game.ts';
import { modes } from '../../server/src/domain/modes/index.ts';
import { winRules } from '../../server/src/domain/winRules/index.ts';
import { findVerdict } from '../../server/src/domain/vote.ts';
import type { AccountsOnScreen } from './accountScreens.ts';

export type Screen = {
  name: string;
  /** With 8, 9 and 10 attributes. The other screens look the same with any number. */
  everyCount?: boolean;
  /** Who is looking. Without it, the page is in no room. */
  myId?: string;
  state?: RoomState;
  /** Bid war: what only this player's side may see. The server sends it right behind the room. */
  sideState?: SideState;
  /** What the match gave this player. Only the screens in xpScreens.ts have it. */
  xpUpdate?: XpUpdate;
  ending?: SessionEnded['reason'];
  /** Only what is behind the page: the painted sky, or the plain moon for browsers without WebGL. */
  onlySky?: 'painted' | 'plain';
  /** The player this tab voted for. room_state never says it, so the tab keeps it. */
  myVote?: string;
  /** Emoji that arrive just after the room, so the picture shows their bubbles. */
  reactions?: Reaction[];
  /** With accounts on, and who is signed in. Only the screens in accountScreens.ts and xpScreens.ts have it. */
  accounts?: AccountsOnScreen;
  /** What to do before the picture is taken. */
  then?:
    | 'lose connection'
    | 'ask to leave'
    | 'open another invite'
    | 'open how to play'
    | 'choose a player'
    | 'change the rematch'
    | 'flag a card'
    | 'open a card'
    | 'see the rounds'
    | 'open luck or skill'
    | 'open reactions'
    | 'slow connection';
};

export const roomCode = 'K7MPQ2';
export const otherCode = 'W4XYZ9';

const me = 'p_aaaaaaaaaa';
const friends = ['p_bbbbbbbbbb', 'p_cccccccccc', 'p_dddddddddd'];
const usernames = ['Archit', 'Kabir', 'WWWWWWWWWWWWWWWW', 'Mei'];

/** The first `count` of the real attributes. */
export function makeConfig(count: number): PublicConfig {
  const real = realAttributes.map(({ key, name, description, kanji, short, clashNote }) => ({ key, name, description, kanji, short, clashNote: clashNote ?? null }));
  const anime = [
    ...['Naruto', 'One Piece', 'Bleach', 'Attack on Titan', 'Hunter x Hunter', 'Dragon Ball', 'Jujutsu Kaisen'],
    ...['Demon Slayer', 'Solo Leveling', 'Fullmetal Alchemist', 'My Hero Academia', 'One Punch Man', 'Special Mentions'],
  ];
  return {
    attributes: real.slice(0, count),
    animeCategories: anime.map((name) => ({ key: name.toLowerCase().replaceAll(' ', '-'), name, characterCount: 24 })),
    // The server's own list, as /api/config sends it.
    modes: modes.map(({ key, name, description, seats, fillsEverySeat, players, hasVote, minPool, cards }) => ({
      key,
      name,
      description,
      seats: [...seats],
      fillsEverySeat,
      minPlayers: players.min,
      maxPlayers: players.max,
      hasVote,
      minPool,
      lookSeconds: cards.from === 'open' ? cards.lookSeconds : null,
    })),
    winRules: winRules.map(({ key, name, description, notice }) => ({ key, name, description, notice })),
    clashLabels: clashLabels.map(({ key, name, phrase }) => ({ key, name, phrase })),
    reactions: { emoji: [...reactions.emoji], gapSeconds: reactions.gapMs / 1_000 },
    lobbyOptions,
    reconnectSeconds: timing.graceMs / 1_000,
    rematchSeatSeconds: timing.resultsSeatMs / 1_000,
    voteSeconds: timing.voteMs / 1_000,
  };
}

type LuckOrSkill = NonNullable<NonNullable<RoomState['results']>['luckOrSkill']>;

/** "Luck or skill?" for up to four sides, best first. Made up, but as from the server: the numbers fit the sentence. */
const explanations = {
  both: { verdict: 'cards-and-placing', placing: [87, 62, 71, 0], luck: ['lucky', 'average', 'very-unlucky', 'unlucky'] },
  cards: { verdict: 'cards', placing: [62, 71, 87, 0], luck: ['very-lucky', 'average', 'unlucky', 'very-unlucky'] },
  placing: { verdict: 'placing', placing: [100, 62, 71, 0], luck: ['average', 'lucky', 'unlucky', 'very-unlucky'] },
  draw: { verdict: 'close', placing: [87, 62, 71, 0], luck: ['average', 'lucky', 'unlucky', 'very-unlucky'] },
  /** A Clash that the winner won by the rounds alone. */
  rounds: { verdict: 'close', placing: [54, 62, 71, 0], luck: ['unlucky', 'average', 'lucky', 'very-unlucky'] },
} as const;

/** Without dealt cards, as in a Mega draft, nobody's are lucky. */
function explain(sides: string[][], how: keyof typeof explanations, isDealt = true): LuckOrSkill {
  const { verdict, placing, luck } = explanations[how];
  return {
    sides: sides.map((playerIds, index) => ({ playerIds: [...playerIds], placing: placing[index] ?? 0, luck: isDealt ? (luck[index] ?? 'average') : null })),
    verdict,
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

/** A Mega draft's 30 open cards, sorted by anime and then name, as the server sends them. */
const openCards: RoomState['selections'][number]['character'][] = [
  ...characters,
  ...[
    ['Itachi Uchiha', 'Naruto'], ['Kakashi Hatake', 'Naruto'], ['Roronoa Zoro', 'One Piece'], ['Sanji', 'One Piece'],
    ['Ichigo Kurosaki', 'Bleach'], ['Rukia Kuchiki', 'Bleach'], ['Levi Ackerman', 'Attack on Titan'], ['Mikasa Ackerman', 'Attack on Titan'],
    ['Gon Freecss', 'Hunter x Hunter'], ['Killua Zoldyck', 'Hunter x Hunter'], ['Goku', 'Dragon Ball'], ['Vegeta', 'Dragon Ball'],
    ['Satoru Gojo', 'Jujutsu Kaisen'], ['Ryomen Sukuna', 'Jujutsu Kaisen'], ['Tanjiro Kamado', 'Demon Slayer'], ['Nezuko Kamado', 'Demon Slayer'],
    ['Sung Jinwoo', 'Solo Leveling'], ['Edward Elric', 'Fullmetal Alchemist'], ['Alphonse Elric', 'Fullmetal Alchemist'], ['All Might', 'My Hero Academia'],
    ['Izuku Midoriya', 'My Hero Academia'], ['Saitama', 'One Punch Man'], ['Genos', 'One Punch Man'], ['Light Yagami', 'Death Note'],
  ].map(([name = '', anime = ''], index) => ({
    characterId: `made-up-${characters.length + index}`,
    name,
    title: index % 3 === 0 ? 'A Title Long Enough to Wrap' : '',
    anime,
    imageUrl: `https://res.cloudinary.com/demo/image/upload/c_limit,w_480/f_auto,q_auto/v1/${characters.length + index}`,
  })),
].sort((a, b) => a.anime.localeCompare(b.anime, 'en') || a.name.localeCompare(b.name, 'en'));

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
    settings: { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 15, animeCategories: config.animeCategories.map(({ key }) => key) },
    attributes,
    players,
    turn: null,
    openCards: null,
    look: null,
    round: null,
    selections: [],
    results: null,
    rematch: null,
    vote: null,
    clash: null,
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
      suggestedCard: null,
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
      roundsWon: null,
    }));
    const state = { endReason: 'completed' as const, winnerIds: [me], ranking, teams: null, rounds: null, luckOrSkill: null, ...changes };
    const isAbandoned = state.endReason === 'abandoned';
    // Only a match played to the end is explained, and only for those who finished.
    const finishers = state.ranking.filter(({ score }) => score !== null).map(({ playerId }) => playerId);
    const sides = finishers.map((playerId) => [playerId]);
    const luckOrSkill = state.endReason === 'completed' ? (state.luckOrSkill ?? explain(sides, state.winnerIds.length > 1 ? 'draw' : 'both')) : null;
    // Only a match played to the end has a vote.
    const counts = players.filter(({ playerId }) => finishers.includes(playerId)).map(({ playerId }, index) => ({ playerId, votes: [2, 1, 1, 0][index] ?? 0 }));
    return {
      ...base,
      status: isAbandoned ? 'abandoned' : 'finished',
      selections: picks(count),
      results: { ...state, luckOrSkill },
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
  // --- How to win: Lowest score ---
  const lowest = { ...base.settings, howToWin: 'lowest-score' as const };
  const lowestResults: RoomState = (() => {
    const scores = [6895, 7002, 7018, 7342];
    const ranking = players.map(({ playerId }, index) => ({ playerId, rank: index + 1, score: scores[index] ?? 0, bestAttribute: keys[2] ?? null, weakestAttribute: keys[6] ?? null, roundsWon: null }));
    const state = results({ ranking });
    return { ...state, settings: lowest, rematch: state.rematch && { ...state.rematch, settings: lowest } };
  })();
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
  const noScore = { score: null, bestAttribute: null, weakestAttribute: null, roundsWon: null };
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
      suggestedCard: null,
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
      { team: 1 as const, playerIds: [me, kabir], rank: 1, score: 7342, bestAttribute: keys[6] ?? null, weakestAttribute: keys[2] ?? null, roundsWon: null },
      { team: 2 as const, playerIds: [long, mei], rank: 2, score: 7018, bestAttribute: keys[1] ?? null, weakestAttribute: keys[4] ?? null, roundsWon: null },
    ];
    const ranking = teams.flatMap(({ playerIds, team, ...entry }) => playerIds.map((playerId) => ({ playerId, ...entry })));
    const results = { endReason: 'completed' as const, winnerIds: [me, kabir], ranking, teams, rounds: null, luckOrSkill: null, ...changes };
    const sides = (results.teams ?? []).map(({ playerIds }) => playerIds);
    const luckOrSkill = results.endReason === 'completed' ? (results.luckOrSkill ?? explain(sides, results.winnerIds.length > 2 ? 'draw' : 'placing')) : null;
    return {
      ...duel,
      status: 'finished',
      selections: duelPicks(2 * count),
      results: { ...results, luckOrSkill },
      rematch: { readyIds, settings: duelSettings, modes: ['team-duel', 'normal'], teams: nextTeams, ...next },
    };
  }
  const drawn = duelResults().results!.teams!.map((team) => ({ ...team, rank: 1, score: 7342 }));

  // --- Mega draft: 1 against 1 is Archit and Kabir, 2 against 2 has the Team duel's teams ----
  const megaSettings = { ...base.settings, mode: 'mega-draft' as const, maxPlayers: 2, turnSeconds: 20 };
  const megaTeamSettings = { ...megaSettings, maxPlayers: 4 };
  const mega: RoomState = { ...base, settings: megaSettings, players: players.slice(0, 2) };
  const megaTeams: RoomState = { ...base, settings: megaTeamSettings, players: teamPlayers };
  /** This many turns. The sides take turns, and each takes cards from all over the grid. */
  function megaPicks(turns: number, order: string[]): RoomState['selections'] {
    return Array.from({ length: turns }, (_, turn) => {
      const side = turn % 2;
      const nth = Math.floor(turn / 2);
      return {
        turnId: turn + 1,
        playerId: order[turn % order.length]!,
        attributeKey: keys[(nth * (count % 3 === 0 ? 1 : 3) + side * 5) % count]!,
        character: openCards[(turn * 7) % openCards.length]!,
        source: turn === 3 ? 'auto' : 'manual',
      };
    });
  }
  const megaOrder = [me, kabir];
  /** A Mega draft in progress, at the turn after these picks. suggester: the teammate who suggests a card. */
  function megaDraft(room: RoomState, order: string[], picksMade: number, remainingMs: number, changes: Partial<RoomState> = {}, suggester?: string): RoomState {
    const selections = megaPicks(picksMade, order);
    const playerId = order[picksMade % order.length]!;
    const roster = changes.players ?? room.players;
    const team = roster.find((player) => player.playerId === playerId)?.team ?? null;
    const builders = team === null ? [playerId] : roster.filter((player) => player.team === team).map((player) => player.playerId);
    const filled = selections.filter((pick) => builders.includes(pick.playerId)).map(({ attributeKey }) => attributeKey);
    const taken = selections.map(({ character: card }) => card.characterId);
    const free = openCards.filter(({ characterId }) => !taken.includes(characterId));
    const suggesterIds = builders.filter((id) => id !== playerId && roster.find((player) => player.playerId === id)?.status === 'active');
    const turn = {
      turnId: picksMade + 1,
      playerId,
      character: null,
      availableAttributes: keys.filter((key) => !filled.includes(key)),
      remainingMs,
      paused: changes.players?.some((player) => player.playerId === playerId && player.connection !== 'connected') ?? false,
      suggesterIds,
      suggestion: null,
      suggestedCard: suggester ? { playerId: suggester, characterId: free[5]!.characterId } : null,
    };
    return { ...room, status: 'in_progress', openCards, selections, turn, ...changes };
  }
  /** Everyone looks at the cards. */
  const megaLook = (room: RoomState, starterId: string): RoomState => ({ ...room, status: 'in_progress', openCards, look: { remainingMs: 11_900, starterId } });
  /** A finished 1 against 1 that Archit won. */
  const megaResults: RoomState = {
    ...mega,
    status: 'finished',
    openCards,
    selections: megaPicks(2 * count, megaOrder),
    results: {
      endReason: 'completed',
      winnerIds: [me],
      ranking: [
        { playerId: me, rank: 1, score: 7342, bestAttribute: keys[6] ?? null, weakestAttribute: keys[2] ?? null, roundsWon: null },
        { playerId: kabir, rank: 2, score: 7018, bestAttribute: keys[1] ?? null, weakestAttribute: keys[4] ?? null, roundsWon: null },
      ],
      teams: null,
      rounds: null,
      luckOrSkill: explain([[me], [kabir]], 'both', false),
    },
    rematch: { readyIds: [kabir], settings: megaSettings, modes: ['mega-draft', 'normal'], teams: null },
  };
  /** A finished 2 against 2 that Team 1 won. next changes the rematch. */
  function megaTeamResults(changes: Partial<RoomState> = {}, next: Partial<NonNullable<RoomState['rematch']>> = {}): RoomState {
    const duelEnd = duelResults().results!;
    // Players chose their cards, so nobody's are lucky.
    const luckOrSkill = explain([[me, kabir], [long, mei]], 'cards', false);
    return {
      ...megaTeams,
      status: 'finished',
      openCards,
      selections: megaPicks(2 * count, duelOrder),
      results: { ...duelEnd, luckOrSkill },
      rematch: { readyIds: [], settings: megaTeamSettings, modes: ['mega-draft', 'normal', 'team-duel'], teams: nextTeams, ...next },
      ...changes,
    };
  }
  /** The other team has left the results page, so a rematch can only be 1 against 1. */
  const otherTeamLeft = teamPlayers.map((player) => (player.team === 2 ? { ...player, connection: 'offline' as const } : player));

  // --- Bid war: 1 against 1 is Archit and Kabir, 2 against 2 has the Team duel's teams ----
  const bidSettings = { ...base.settings, mode: 'bid-war' as const, maxPlayers: 2 };
  const bidTeamSettings = { ...bidSettings, maxPlayers: 4 };
  const bidRoom: RoomState = { ...base, settings: bidSettings, players: players.slice(0, 2) };
  const bidTeams: RoomState = { ...base, settings: bidTeamSettings, players: teamPlayers };
  type BidRound = Partial<Omit<RoundState, 'sides' | 'faceDown'>> & {
    /** The face-down card's anime, or null for "?". */
    hint?: string | null;
    mine?: Partial<RoundState['sides'][number]>;
    other?: Partial<RoundState['sides'][number]>;
  };
  /** A round of a Bid war. The bids are 23 and 18 unless the changes say otherwise. */
  function bidding(room: RoomState, step: RoundState['step'], { hint = 'Attack on Titan', mine, other, number = 4, ...changes }: BidRound = {}): RoomState {
    const isTeams = room.players.some(({ team }) => team !== null);
    const order = isTeams ? duelOrder : [me, kabir];
    const selections = megaPicks(2 * (number - 1), order);
    const side = (index: number, playerIds: string[], coins: number, bid: number): RoundState['sides'][number] => {
      const playerId = playerIds[(number - 1) % playerIds.length]!;
      const filled = selections.filter((pick) => playerIds.includes(pick.playerId)).map(({ attributeKey }) => attributeKey);
      const isFirst = index === 0;
      return {
        playerId,
        playerIds,
        suggesterIds: playerIds.filter((id) => id !== playerId),
        coins,
        bid: step === 'bid' ? null : bid,
        isDone: step === 'pick' && !isFirst,
        availableAttributes: keys.filter((key) => !filled.includes(key)),
      };
    };
    const sides = [
      { ...side(0, isTeams ? [me, kabir] : [me], step === 'bid' ? 62 : 39, 23), ...mine },
      { ...side(1, isTeams ? [long, mei] : [kabir], 47, 18), ...other },
    ];
    const taken = step === 'place' ? ('open' as const) : null;
    const round: RoundState = {
      stepId: (number - 1) * 3 + ['bid', 'pick', 'place'].indexOf(step) + 1,
      number,
      roundCount: count,
      step,
      remainingMs: 11_900,
      paused: false,
      open: character(0),
      faceDown: { anime: hint, character: step === 'place' ? character(1) : null },
      sides,
      firstId: step === 'bid' ? null : sides[0]!.playerId,
      isTie: false,
      taken,
      ...changes,
    };
    return { ...room, status: 'in_progress', selections, round };
  }
  function bidLong(step: RoundState['step']): RoomState {
    const other = { playerId: long, playerIds: [long], coins: step === 'bid' ? 100 : 12, bid: step === 'bid' ? null : 88, isDone: false };
    const mine = { coins: 100, bid: step === 'bid' ? null : 88, isDone: step === 'pick' };
    const firstId = step === 'bid' ? null : long;
    const room = { ...bidRoom, players: [players[0]!, players[2]!], settings: { ...bidSettings, howToWin: 'lowest-score' as const } };
    return bidding(room, step, { number: 1, mine, other, firstId, isTie: step !== 'bid', open: character(1) });
  }
  const secretOf = (state: RoomState, changes: Partial<SideState> = {}): SideState => ({ roomCode, matchNumber: 1, stepId: state.round!.stepId, bid: 0, slot: null, suggestion: null, ...changes });
  /** A screen of a Bid war's round, with what the player's own side may see. */
  const bidScreen = (name: string, state: RoomState, secret: Partial<SideState> = {}, more: Partial<Screen> = {}): Screen => ({ name, myId: me, state, sideState: secretOf(state, secret), ...more });
  /** Kabir's first round is the second one, so in an odd round Archit plays for their team. */
  const freeSlot = (state: RoomState) => state.round!.sides[0]!.availableAttributes[1] ?? '';
  const bidPlace = bidding(bidRoom, 'place');
  const bidTeamPlace = bidding(bidTeams, 'place', { number: 4 });
  const bidTeamMine = bidding(bidTeams, 'place', { number: 5 });
  const bidResults: RoomState = {
    ...megaResults,
    settings: bidSettings,
    openCards: null,
    rematch: { readyIds: [kabir], settings: bidSettings, modes: ['bid-war', 'mega-draft', 'normal'], teams: null },
  };
  const bidTeamResults: RoomState = {
    ...megaTeamResults({}, { settings: bidTeamSettings, modes: ['bid-war', 'mega-draft', 'normal', 'team-duel'] }),
    settings: bidTeamSettings,
    openCards: null,
  };

  // --- How to win: Clash -------------------------------------------------------------
  const clashSettings = { ...base.settings, howToWin: 'clash' as const };
  /** The order the rounds are fought in, not the order of the attributes, so that a picture shows the difference. */
  const clashOrder = [...keys].reverse();
  const labelCycle: ClashLabelKey[] = ['mid', 'neg', 'even', 'low', 'extreme', 'high', 'neg', 'mid', 'low', 'extreme'];
  /** Every round: the sides win in turn, except where the label is Dead even. */
  const fought = (sides: string[][]): ClashRound[] =>
    clashOrder.map((attributeKey, index) => {
      const label = labelCycle[index % labelCycle.length]!;
      return { attributeKey, wonBy: label === 'even' ? [] : [...sides[index % sides.length]!], label };
    });
  const pointsOf = (rounds: ClashRound[], playerIds: string[]) => rounds.filter(({ wonBy }) => wonBy.includes(playerIds[0]!)).length;
  /** The Clash of this finished room, at this round (from 1). */
  function clashing(room: RoomState, sides: string[][], round: number, phase: 'look' | 'result', skippedIds: string[] = []): RoomState {
    const rounds = fought(sides);
    const current = rounds[round - 1]!;
    const shown = rounds.slice(0, phase === 'result' ? round : round - 1);
    return {
      ...room,
      status: 'clash',
      settings: { ...room.settings, howToWin: 'clash' },
      turn: null,
      results: null,
      rematch: null,
      vote: null,
      clash: {
        round,
        roundCount: rounds.length,
        phase,
        remainingMs: phase === 'look' ? 1_400 : 1_600,
        attributeKey: current.attributeKey,
        wonBy: phase === 'result' ? current.wonBy : null,
        label: phase === 'result' ? current.label : null,
        past: rounds.slice(0, round - 1),
        points: sides.map((playerIds) => ({ playerIds, points: pointsOf(shown, playerIds) })),
        skippedIds,
      },
    };
  }
  /** The results after that Clash: most rounds won first, then the higher score. */
  function clashResults(room: RoomState, sides: string[][], scores: number[], how: keyof typeof explanations = 'both'): RoomState {
    const rounds = fought(sides);
    const standings = sides.map((playerIds, index) => ({ playerIds, roundsWon: pointsOf(rounds, playerIds), score: scores[index] ?? 0 }));
    const beats = (a: (typeof standings)[number], b: (typeof standings)[number]) => a.roundsWon > b.roundsWon || (a.roundsWon === b.roundsWon && a.score > b.score);
    const ranked = standings
      .map((side, index) => ({ ...side, rank: 1 + standings.filter((other) => beats(other, side)).length, bestAttribute: keys[(index + 6) % count] ?? null, weakestAttribute: keys[(index + 2) % count] ?? null }))
      .sort((a, b) => a.rank - b.rank);
    const isTeams = room.players.some(({ team }) => team !== null);
    const ranking = ranked.flatMap(({ playerIds, rank, score, roundsWon, bestAttribute, weakestAttribute }) =>
      playerIds.map((playerId) => ({ playerId, rank, score, roundsWon, bestAttribute, weakestAttribute })),
    );
    const teams = isTeams ? ranked.map(({ playerIds, rank, score, roundsWon, bestAttribute, weakestAttribute }) => ({ team: room.players.find(({ playerId }) => playerId === playerIds[0])?.team ?? 1, playerIds, rank, score, roundsWon, bestAttribute, weakestAttribute })) : null;
    const settings = { ...room.settings, howToWin: 'clash' as const };
    return {
      ...room,
      status: 'finished',
      settings,
      turn: null,
      clash: null,
      vote: null,
      results: { endReason: 'completed', winnerIds: ranking.filter(({ rank }) => rank === 1).map(({ playerId }) => playerId), ranking, teams: teams as NonNullable<RoomState['results']>['teams'], rounds, luckOrSkill: explain(ranked.map(({ playerIds }) => playerIds), how) },
      rematch: { readyIds: [], settings, modes: isTeams ? ['team-duel', 'normal'] : ['normal'], teams: isTeams ? nextTeams : null },
    };
  }
  const solo = (ids: string[]) => ids.map((id) => [id]);
  const fourDone: RoomState = { ...base, status: 'finished', settings: clashSettings, selections: picks(count) };
  const twoDone: RoomState = { ...fourDone, players: both, selections: picks(count).filter(isInBoth) };
  const duelDone: RoomState = { ...duel, status: 'finished', settings: { ...duelSettings, howToWin: 'clash' }, selections: duelPicks(2 * count) };
  const teamSides = [
    [me, kabir],
    [long, mei],
  ];
  const trashRound = clashOrder.indexOf('trashBin') + 1;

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
    { name: 'slow-connection-draft', myId: me, state: draft(long, 8_900), then: 'slow connection' },
    { name: 'slow-connection-mega', myId: me, state: megaDraft(mega, megaOrder, 6, 14_900), then: 'slow connection' },
    { name: 'slow-connection-results', myId: me, state: results(), then: 'slow connection' },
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
    // "Luck or skill?" On a laptop it is on the page, and everywhere else its link opens it.
    { name: 'results-luck', myId: me, state: results(), then: 'open luck or skill' },
    { name: 'results-luck-long-name', myId: me, state: results({ winnerIds: [long], ranking: rankFrom(long), luckOrSkill: explain([[long], [me], [kabir], [mei]], 'cards') }), then: 'open luck or skill' },
    { name: 'results-luck-lowest', myId: me, state: lowestResults, then: 'open luck or skill' },
    // The most text a phone's panel can get: the host changes the next match, and everyone is ready.
    { name: 'results-luck-all-ready', myId: me, state: { ...lowestResults, rematch: { ...lowestResults.rematch!, readyIds: [me, kabir, long, mei] } }, then: 'open luck or skill' },
    {
      // Mei left a Normal match early, so only the other three are compared.
      name: 'results-luck-left',
      myId: me,
      state: {
        ...results({ ranking: rankFrom(me).map((entry) => (entry.playerId === mei ? { playerId: mei, rank: null, ...noScore } : entry)) }),
        players: players.map((player) => (player.playerId === mei ? { ...player, status: 'forfeited', connection: 'offline' } : player)),
        selections: picks(count).filter(({ playerId, turnId }) => playerId !== mei || turnId <= 12),
      },
      then: 'open luck or skill',
    },
    { name: 'results-luck-team', myId: long, state: duelResults(), then: 'open luck or skill' },
    { name: 'results-luck-mega', myId: me, state: megaTeamResults(), then: 'open luck or skill' },
    { name: 'results-luck-bid', myId: kabir, state: bidResults, then: 'open luck or skill' },
    { name: 'results-luck-rounds', myId: kabir, state: clashResults(twoDone, solo([me, kabir]), [6895, 7342], 'rounds'), then: 'open luck or skill' },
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
    // All 4 still here, so the host may choose any of the three modes. The one just played comes first.
    { name: 'results-team-rematch-settings', myId: me, state: duelResults({}, [me], { modes: ['team-duel', 'normal', 'mega-draft'] }), then: 'change the rematch' },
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
    // Mega draft
    { name: 'lobby-mega-host', myId: me, state: mega },
    { name: 'lobby-mega-teams', myId: me, state: { ...megaTeams, players: teamPlayers.slice(0, 3) } },
    { name: 'lobby-mega-few-anime', myId: me, state: { ...mega, settings: { ...megaSettings, animeCategories: ['naruto'] } } },
    { name: 'mega-look', myId: me, state: megaLook(mega, kabir) },
    { name: 'mega-look-team', myId: me, state: megaLook(megaTeams, kabir) },
    { name: 'mega-your-turn', everyCount: true, myId: me, state: megaDraft(mega, megaOrder, 6, 14_900) },
    { name: 'mega-friend', myId: me, state: megaDraft(mega, megaOrder, 7, 9_900) },
    { name: 'mega-last-seconds', myId: me, state: megaDraft(mega, megaOrder, 10, 2_400) },
    { name: 'mega-card', myId: me, state: megaDraft(mega, megaOrder, 6, 14_900), then: 'open a card' },
    { name: 'mega-friend-card', myId: me, state: megaDraft(mega, megaOrder, 7, 9_900), then: 'open a card' },
    {
      name: 'mega-paused',
      myId: me,
      state: megaDraft(mega, megaOrder, 7, 6_000, { players: mega.players.map((player) => (player.playerId === kabir ? { ...player, connection: 'reconnecting', graceRemainingMs: 7_900 } : player)) }),
    },
    { name: 'mega-team-your-turn', everyCount: true, myId: me, state: megaDraft(megaTeams, duelOrder, 8, 14_900, {}, kabir) },
    { name: 'mega-team-teammate', myId: me, state: megaDraft(megaTeams, duelOrder, 10, 12_900, {}, me) },
    { name: 'mega-team-teammate-card', myId: me, state: megaDraft(megaTeams, duelOrder, 10, 12_900), then: 'open a card' },
    { name: 'mega-team-other', myId: me, state: megaDraft(megaTeams, duelOrder, 9, 8_900, {}, mei) },
    { name: 'results-mega-win', myId: me, state: megaResults },
    { name: 'results-mega-team', myId: me, state: megaTeamResults() },
    { name: 'results-mega-shrink', myId: me, state: megaTeamResults({ players: otherTeamLeft }, { modes: ['mega-draft', 'normal'], teams: nextTeams.filter(({ team }) => team === 1) }) },
    {
      name: 'results-mega-shrink-settings',
      myId: me,
      state: megaTeamResults({ players: otherTeamLeft }, { modes: ['mega-draft', 'normal'], teams: nextTeams.filter(({ team }) => team === 1) }),
      then: 'change the rematch',
    },
    // Bid war
    { name: 'lobby-bid-host', myId: me, state: bidRoom },
    { name: 'lobby-bid-teams', myId: kabir, state: { ...bidTeams, players: teamPlayers.slice(0, 3) } },
    { name: 'lobby-bid-few-anime', myId: me, state: { ...bidRoom, settings: { ...bidSettings, animeCategories: ['naruto'] } } },
    bidScreen('bid-set', bidding(bidRoom, 'bid'), { bid: 23 }, { everyCount: true }),
    bidScreen('bid-first-round', bidding(bidRoom, 'bid', { number: 1, hint: null, mine: { coins: 100 }, other: { coins: 100 } })),
    bidScreen('bid-last-round', bidding(bidRoom, 'bid', { number: count, mine: { coins: 14 }, other: { coins: 3 } }), { bid: 4 }),
    bidScreen('bid-other-locked', bidding(bidRoom, 'bid', { hint: null, remainingMs: 2_400, other: { isDone: true } }), { bid: 23 }),
    bidScreen('bid-locked', bidding(bidRoom, 'bid', { mine: { isDone: true } }), { bid: 23 }),
    bidScreen('bid-no-coins', bidding(bidRoom, 'bid', { mine: { coins: 0, isDone: true } })),
    bidScreen('bid-other-no-coins', bidding(bidRoom, 'bid', { other: { coins: 0, isDone: true } }), { bid: 1 }),
    bidScreen('bid-away', bidding({ ...bidRoom, players: bidRoom.players.map((player) => (player.playerId === kabir ? { ...player, connection: 'reconnecting', graceRemainingMs: 7_900 } : player)) }, 'bid', { paused: true }), { bid: 23 }),
    bidScreen('bid-pick', bidding(bidRoom, 'pick', { mine: { coins: 39 } })),
    bidScreen('bid-pick-other', bidding(bidRoom, 'pick', { firstId: kabir, mine: { isDone: true, coins: 62, bid: 12 }, other: { isDone: false, coins: 29 } })),
    bidScreen('bid-pick-tie', bidding(bidRoom, 'pick', { isTie: true, mine: { coins: 44, bid: 18 } })),
    bidScreen('bid-pick-nobody-has-coins', bidding(bidRoom, 'pick', { isTie: true, mine: { coins: 0, bid: 0 }, other: { coins: 0, bid: 0 } })),
    bidScreen('bid-place', bidPlace, {}, { everyCount: true }),
    bidScreen('bid-placed', bidding(bidRoom, 'place', { mine: { isDone: true } }), { slot: freeSlot(bidPlace) }),
    bidScreen('bid-last-look', bidding(bidRoom, 'place', { number: count, mine: { isDone: true }, other: { isDone: true } })),
    // The longest name, every slot free, and the longest line about the bids.
    bidScreen('bid-long-name', bidLong('place')),
    bidScreen('bid-long-name-bid', bidLong('bid')),
    bidScreen('bid-long-name-pick', bidLong('pick')),
    bidScreen('bid-lowest', bidding({ ...bidRoom, settings: { ...bidSettings, howToWin: 'lowest-score' } }, 'bid'), { bid: 23 }),
    bidScreen('bid-team-set', bidding(bidTeams, 'bid', { number: 3 }), { bid: 10, suggestion: { playerId: kabir, choice: { step: 'bid', amount: 23 } } }),
    bidScreen('bid-team-suggest', bidding(bidTeams, 'bid')),
    bidScreen('bid-team-pick', bidding(bidTeams, 'pick', { number: 3 }), { suggestion: { playerId: kabir, choice: { step: 'pick', card: 'face-down' } } }, { everyCount: true }),
    bidScreen('bid-team-pick-suggest', bidding(bidTeams, 'pick'), { suggestion: { playerId: me, choice: { step: 'pick', card: 'open' } } }),
    bidScreen('bid-team-place', bidTeamMine, { suggestion: { playerId: kabir, choice: { step: 'place', attributeKey: freeSlot(bidTeamMine) } } }),
    bidScreen('bid-team-place-suggest', bidTeamPlace, { suggestion: { playerId: me, choice: { step: 'place', attributeKey: freeSlot(bidTeamPlace) } } }),
    { name: 'results-bid-win', myId: me, state: bidResults },
    { name: 'results-bid-team', myId: me, state: bidTeamResults },
    { name: 'results-bid-flag', myId: me, state: bidResults, then: 'flag a card' },
    // --- How to win: Clash. Rounds 2, 3 and 5 are a Neg diff, Dead even and an Extreme diff. ---
    { name: 'lobby-clash-host', myId: me, state: lobby({ settings: clashSettings }) },
    { name: 'draft-clash-your-turn', myId: me, state: draft(me, 11_900, { settings: clashSettings }) },
    { name: 'clash-look', everyCount: true, myId: me, state: clashing(fourDone, solo([me, kabir, long, mei]), 4, 'look') },
    { name: 'clash-two-look', myId: me, state: clashing(twoDone, solo([me, kabir]), 1, 'look') },
    { name: 'clash-neg', everyCount: true, myId: me, state: clashing(twoDone, solo([me, kabir]), 2, 'result') },
    { name: 'clash-even', myId: me, state: clashing(twoDone, solo([me, kabir]), 3, 'result') },
    { name: 'clash-extreme', myId: me, state: clashing(fourDone, solo([me, kabir, long, mei]), 5, 'result') },
    { name: 'clash-trash-bin', myId: me, state: clashing(twoDone, solo([me, kabir]), trashRound, 'look') },
    { name: 'clash-skipped', myId: me, state: clashing(fourDone, solo([me, kabir, long, mei]), 6, 'result', [me, long]) },
    { name: 'clash-team', myId: me, state: clashing(duelDone, teamSides, 4, 'result') },
    { name: 'clash-last-round', myId: kabir, state: clashing(twoDone, solo([me, kabir]), count, 'result') },
    { name: 'results-clash', everyCount: true, myId: me, state: clashResults(fourDone, solo([me, kabir, long, mei]), [7342, 7018, 7002, 6895]) },
    // Neither better cards nor better placing: the rounds decided it.
    { name: 'results-clash-two', myId: kabir, state: clashResults(twoDone, solo([me, kabir]), [6895, 7342], 'rounds') },
    { name: 'results-clash-team', myId: me, state: clashResults(duelDone, teamSides, [7018, 7342]) },
    { name: 'results-clash-rounds', myId: me, state: clashResults(fourDone, solo([me, kabir, long, mei]), [7342, 7018, 7002, 6895]), then: 'see the rounds' },
    // --- How to win: Lowest score. The results put the lowest score first. ---
    { name: 'lobby-lowest-host', myId: me, state: lobby({ settings: lowest }) },
    { name: 'lobby-lowest-guest', myId: kabir, state: lobby({ settings: lowest }) },
    { name: 'draft-lowest-your-turn', everyCount: true, myId: me, state: draft(me, 11_900, { settings: lowest }) },
    { name: 'draft-lowest-friend', myId: me, state: draft(long, 8_900, { settings: lowest }) },
    { name: 'draft-lowest-last-seconds', myId: me, state: draft(me, 1_900, { settings: lowest }) },
    { name: 'mega-lowest', myId: me, state: megaDraft({ ...mega, settings: { ...megaSettings, howToWin: 'lowest-score' } }, megaOrder, 6, 14_900) },
    { name: 'vote-lowest', myId: me, state: voting([kabir], 21_900, { settings: lowest }) },
    { name: 'results-lowest', myId: me, state: lowestResults },
    {
      name: 'results-abandoned',
      myId: me,
      state: {
        ...results({ endReason: 'abandoned', winnerIds: [], ranking: players.map(({ playerId }) => ({ playerId, rank: null, ...noScore })) }),
        players: players.map((player) => ({ ...player, status: 'forfeited', connection: 'offline' })),
        selections: picks(3),
      },
    },
    // --- Emoji reactions: bubbles beside names, the button showing my own, and the open tray. ---
    { name: 'reactions-draft', everyCount: true, myId: me, state: draft(long, 8_900), reactions: [{ playerId: kabir, emoji: '😂' }, { playerId: long, emoji: '🔥' }, { playerId: me, emoji: '👏' }] },
    { name: 'reactions-draft-open', myId: me, state: draft(long, 8_900), then: 'open reactions' },
    { name: 'reactions-team', myId: me, state: duelDraft(long, 8_900, { selections: duelPicks(6) }, mei), reactions: [{ playerId: long, emoji: '😱' }, { playerId: kabir, emoji: '💀' }] },
    { name: 'reactions-mega', myId: me, state: megaDraft(mega, megaOrder, 6, 14_900), reactions: [{ playerId: kabir, emoji: '😭' }] },
    { name: 'reactions-mega-open', myId: me, state: megaDraft(megaTeams, duelOrder, 8, 14_900, {}, kabir), then: 'open reactions' },
    bidScreen('reactions-bid', bidding(bidRoom, 'bid'), { bid: 23 }, { reactions: [{ playerId: kabir, emoji: '😭' }] }),
    { name: 'reactions-vote', myId: me, state: voting([kabir]), reactions: [{ playerId: kabir, emoji: '😂' }, { playerId: mei, emoji: '👏' }] },
    { name: 'reactions-clash', myId: me, state: clashing(fourDone, solo([me, kabir, long, mei]), 4, 'result'), reactions: [{ playerId: long, emoji: '💀' }, { playerId: me, emoji: '🔥' }] },
    { name: 'reactions-clash-team', myId: me, state: clashing(duelDone, teamSides, 4, 'result'), reactions: [{ playerId: mei, emoji: '😱' }] },
    { name: 'reactions-results', everyCount: true, myId: me, state: results(), reactions: [{ playerId: kabir, emoji: '😭' }, { playerId: me, emoji: '😂' }] },
    { name: 'reactions-results-team', myId: me, state: duelResults(), reactions: [{ playerId: kabir, emoji: '👏' }, { playerId: mei, emoji: '😂' }] },
    { name: 'reactions-results-open', myId: me, state: results(), then: 'open reactions' },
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
  for (const { state, sideState } of screens) {
    if (state) roomStateSchema.parse(state);
    if (sideState) sideStateSchema.parse(sideState);
  }
  return screens;
}
