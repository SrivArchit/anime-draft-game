import { z } from 'zod';
import { rankKeySchema, secretTitleSchema, titleKeySchema } from './xp.ts';

// The room_state payload: everything players may see.
//
// The server builds it by copying named fields, then checks it with
// roomStateSchema before sending. z.strictObject rejects any field that is not
// listed, so a rating, weight or token added by mistake never leaves the server.
// The browser uses only the types.

export const roomCodeSchema = z.string().regex(/^[A-Z0-9]{6}$/);
export const playerIdSchema = z.string().regex(/^p_[A-Za-z0-9_-]{10}$/);

export const keySchema = z.string().min(1).max(100);
const wholeNumber = z.number().int().min(0);
const positiveNumber = z.number().int().min(1);

/** The longest countdown is the 2 minutes that the results page holds a seat for a rematch. */
const maxGraceMs = 120_000;
/** The vote lasts 30 seconds. A little room, so that a longer one can't break the game. */
const maxVoteMs = 120_000;
/** A Mega draft's look at the cards lasts 15 seconds. A little room here too. */
const maxLookMs = 60_000;
/** A Mega draft lays out 30 cards. */
const maxOpenCards = 60;
/** Each half of a Clash round lasts 2 seconds. A little room here too. */
const maxClashPhaseMs = 10_000;

/** The ways to play. Each one's rules are in server/src/domain/modes/. */
export const modeKeySchema = z.enum(['normal', 'team-duel', 'mega-draft', 'bid-war']);

/** How a match is won, in any mode. Each one's rules are in server/src/domain/winRules/. */
export const winRuleKeySchema = z.enum(['highest-score', 'clash', 'lowest-score']);

/**
 * How close a Clash round was, from the gap between the winner's rating and the next best
 * one: neg (35 or more), low, mid, high, extreme (1 to 3) and even (0, nobody gets the point).
 * The gap itself never leaves the server. The limits are in server/src/config/game.ts.
 */
export const clashLabelKeySchema = z.enum(['neg', 'low', 'mid', 'high', 'extreme', 'even']);

/**
 * How lucky the cards were that a side was dealt, compared with random cards from the same
 * choice of anime, from the unluckiest. The limits are in server/src/config/game.ts.
 */
export const luckLabelKeySchema = z.enum(['very-unlucky', 'unlucky', 'average', 'lucky', 'very-lucky']);

/**
 * What the checks below need to know about a match's mode and way to win: whether it is
 * played in two teams, whether chance deals each card, whether players choose from open
 * cards, whether it is played in rounds with bids, whether it has a vote, and
 * whether it has a Clash. The rules themselves are in the server's mode and way-to-win files,
 * and a test there checks that the two agree. A Mega draft and a Bid war have teams only as 2 against 2.
 * A Clash has no vote, because it shows who won.
 */
export function shapeOf({ mode, maxPlayers, howToWin }: { mode: ModeKey; maxPlayers: number; howToWin: WinRuleKey }) {
  return {
    hasTeams: mode === 'team-duel' || ((mode === 'mega-draft' || mode === 'bid-war') && maxPlayers === 4),
    hasDealtCards: mode === 'normal' || mode === 'team-duel',
    hasOpenCards: mode === 'mega-draft',
    hasRounds: mode === 'bid-war',
    hasVote: mode === 'normal' && howToWin !== 'clash',
    hasClash: howToWin === 'clash',
  };
}

/** Team 1 or Team 2, in a mode with teams. */
export const teamSchema = z.union([z.literal(1), z.literal(2)]);

const roomSettingsSchema = z.strictObject({
  mode: modeKeySchema,
  howToWin: winRuleKeySchema,
  maxPlayers: positiveNumber,
  turnSeconds: positiveNumber,
  animeCategories: z.array(keySchema),
});

export const publicAttributeSchema = z.strictObject({
  key: keySchema,
  name: z.string(),
  description: z.string(),
});

const publicPlayerSchema = z
  .strictObject({
    playerId: playerIdSchema,
    username: z.string(),
    seat: wholeNumber,
    status: z.enum(['active', 'forfeited']),
    connection: z.enum(['connected', 'reconnecting', 'offline']),
    graceRemainingMs: wholeNumber.max(maxGraceMs).nullable(),
    /** Null in a mode without teams. */
    team: teamSchema.nullable(),
    /** In a Team duel lobby: this player asked to switch, and the other team is full. */
    wantsToSwitch: z.boolean(),
    /** Both null for a guest, and both missing when the server has accounts off. Never XP or a level. */
    rank: rankKeySchema.nullable().optional(),
    title: titleKeySchema.nullable().optional(),
    secretTitle: secretTitleSchema,
  })
  .refine(({ title, secretTitle }) => (title === 'secret') === (secretTitle !== undefined), { message: 'the name comes only with the title', path: ['secretTitle'] })
  .refine(({ rank, title }) => (rank === undefined) === (title === undefined) && (rank !== null || title === null), {
    message: 'only a player with a rank can have a title',
    path: ['title'],
  })
  .refine((player) => (player.graceRemainingMs !== null) === (player.connection === 'reconnecting'), {
    message: 'graceRemainingMs must be a number only while reconnecting',
    path: ['graceRemainingMs'],
  })
  .refine((player) => !player.wantsToSwitch || player.team !== null, {
    message: 'only a player in a team can want to switch',
    path: ['wantsToSwitch'],
  });

export const publicCharacterSchema = z.strictObject({
  characterId: keySchema,
  name: z.string(),
  /** Empty if the character has none. */
  title: z.string(),
  anime: z.string(),
  imageUrl: z.url({ protocol: /^https?$/ }),
});

const publicTurnSchema = z
  .strictObject({
    turnId: positiveNumber,
    playerId: playerIdSchema,
    /** The card dealt for this turn. Null in a Mega draft, where the player chooses one of the open cards. */
    character: publicCharacterSchema.nullable(),
    availableAttributes: z.array(keySchema).min(1),
    /** Without the hidden 1.5-second buffer, and never below 0. */
    remainingMs: wholeNumber,
    paused: z.boolean(),
    /** Who may suggest an attribute to this turn's player: in a Team duel, their teammate. Empty otherwise. */
    suggesterIds: z.array(playerIdSchema),
    /** A teammate's suggestion, which everyone sees. Null until there is one, and again in every new turn. */
    suggestion: z.strictObject({ playerId: playerIdSchema, attributeKey: keySchema }).nullable(),
    /** In a Mega draft with teams: the open card that a teammate suggests, which everyone sees. Null until there is one. */
    suggestedCard: z.strictObject({ playerId: playerIdSchema, characterId: keySchema }).nullable(),
  })
  .refine(({ suggestion, suggesterIds, availableAttributes }) => suggestion === null || (suggesterIds.includes(suggestion.playerId) && availableAttributes.includes(suggestion.attributeKey)), {
    message: 'only a teammate can suggest, and only a free attribute',
    path: ['suggestion'],
  })
  .refine(({ suggestedCard, suggesterIds }) => suggestedCard === null || suggesterIds.includes(suggestedCard.playerId), {
    message: 'only a teammate can suggest a card',
    path: ['suggestedCard'],
  });

/** Mega draft: everyone looks at the open cards before the first turn. Nobody can take one yet. */
const lookSchema = z.strictObject({
  remainingMs: wholeNumber.max(maxLookMs),
  /** Who takes the first turn. */
  starterId: playerIdSchema,
});

/** The two cards of a Bid war's round. A request names one of these, never a character. */
export const roundCardSchema = z.enum(['open', 'face-down']);

/** The steps of a Bid war's round, in order. */
export const roundStepSchema = z.enum(['bid', 'pick', 'place']);

/** One side of a Bid war: a player, or a team. */
const roundSideSchema = z.strictObject({
  /** Who bids, picks and places for this side in this round. In a team, the players take turns by round. */
  playerId: playerIdSchema,
  /** Everyone who builds with this side. */
  playerIds: z.array(playerIdSchema).min(1),
  /** Their teammate, who may suggest. What they suggest goes only to their own side, in side_state. */
  suggesterIds: z.array(playerIdSchema),
  /** What the side has now. The bid that won this round is already paid. */
  coins: wholeNumber,
  /** Null until both sides have locked in. Until then others see only isDone. */
  bid: wholeNumber.nullable(),
  /** This step has nothing more to wait for from this side. */
  isDone: z.boolean(),
  availableAttributes: z.array(keySchema),
});

/**
 * Bid war: the round being played. Everyone gets the same one, so it holds nothing secret:
 * no bid before both are locked in, no slot before both have placed, and of the face-down
 * card only the anime until it has turned over. What a side has set goes in side_state.
 */
const roundSchema = z
  .strictObject({
    /** Goes up by one with every step. A request names the step it is for. */
    stepId: positiveNumber,
    number: positiveNumber,
    roundCount: positiveNumber,
    step: roundStepSchema,
    /** As in a turn: without the hidden 1.5 seconds, and never below 0. */
    remainingMs: wholeNumber,
    paused: z.boolean(),
    open: publicCharacterSchema,
    faceDown: z.strictObject({
      /** Null when naming it would say too much. The page then shows "?". */
      anime: z.string().nullable(),
      /** Null until the card has turned over, after the pick. */
      character: publicCharacterSchema.nullable(),
    }),
    sides: z.array(roundSideSchema).length(2),
    /** Who picks first, and paid. Null while both sides bid. */
    firstId: playerIdSchema.nullable(),
    /** The bids were equal, so the server flipped a coin. */
    isTie: z.boolean(),
    /** The card that the first side took. The other side gets the other one. */
    taken: roundCardSchema.nullable(),
  })
  .refine(({ step, sides, firstId, isTie }) => sides.every(({ bid }) => (bid === null) === (step === 'bid')) && (firstId === null) === (step === 'bid') && (step !== 'bid' || !isTie), {
    message: 'the bids show only once both are locked in',
    path: ['sides'],
  })
  .refine(({ step, faceDown, taken }) => (faceDown.character !== null) === (step === 'place') && (taken !== null) === (step === 'place'), {
    message: 'the face-down card turns over only after the pick',
    path: ['faceDown'],
  });

const publicSelectionSchema = z.strictObject({
  turnId: positiveNumber,
  playerId: playerIdSchema,
  attributeKey: keySchema,
  character: publicCharacterSchema,
  source: z.enum(['manual', 'auto']),
});

const endReasonSchema = z.enum(['completed', 'walkover', 'abandoned']);

const rankingEntrySchema = z.strictObject({
  playerId: playerIdSchema,
  /** Null for forfeited players. */
  rank: positiveNumber.nullable(),
  /** Null for forfeited players and for a walkover, as are the two attributes. */
  score: wholeNumber.nullable(),
  bestAttribute: keySchema.nullable(),
  weakestAttribute: keySchema.nullable(),
  /** After a Clash: how many rounds this player, or their team, won. Null in every other way to win. */
  roundsWon: wholeNumber.nullable(),
});

/**
 * One round of a Clash: the attribute fought over, the players of the side that won it, and
 * how close it was. Never the ratings or the gap.
 */
const clashRoundSchema = z.strictObject({
  attributeKey: keySchema,
  /** The players of the side that got the point, a team's both. Empty when the best rating was shared. */
  wonBy: z.array(playerIdSchema),
  label: clashLabelKeySchema,
});

/**
 * The Clash after the last pick, one round at a time. Each round first shows the attribute,
 * and everyone looks at the sides' characters for it. Then it shows who got the point, how
 * close it was, and the points so far. Only the rounds fought so far are here, never a later
 * one, and the results wait until it is over.
 */
const clashSchema = z
  .strictObject({
    /** The round on show, from 1. */
    round: positiveNumber,
    roundCount: positiveNumber,
    phase: z.enum(['look', 'result']),
    remainingMs: wholeNumber.max(maxClashPhaseMs),
    attributeKey: keySchema,
    /** Null while everyone looks. Empty when nobody got the point. */
    wonBy: z.array(playerIdSchema).nullable(),
    label: clashLabelKeySchema.nullable(),
    /** The rounds before this one, in the order they were fought. */
    past: z.array(clashRoundSchema),
    /** Each side's points so far, this round's too once it shows. A side is a player, or a team's players. */
    points: z.array(z.strictObject({ playerIds: z.array(playerIdSchema).min(1), points: wholeNumber })),
    /** Who pressed Skip. When every connected player in the match has, the results open. */
    skippedIds: z.array(playerIdSchema),
  })
  .refine(({ phase, wonBy, label }) => (phase === 'look') === (wonBy === null) && (wonBy === null) === (label === null), {
    message: 'the winner and the label show only after the look',
    path: ['wonBy'],
  })
  .refine(({ round, roundCount, past }) => round <= roundCount && past.length === round - 1, {
    message: 'only the rounds before this one are past',
    path: ['past'],
  });

/** While the results are shown: who pressed Play again, and the settings for the next match. */
const rematchSchema = z
  .strictObject({
    readyIds: z.array(playerIdSchema),
    settings: roomSettingsSchema,
    /** The modes the host can choose for the next match now, its own first. See canChangeRematchMode on the server. */
    modes: z.array(modeKeySchema).min(1),
    /**
     * In a Team duel: the next match's teams, each player in their team's order, with who
     * wants to switch. Only players still here. Null when the next match has no teams.
     */
    teams: z.array(z.strictObject({ playerId: playerIdSchema, team: teamSchema, wantsToSwitch: z.boolean() })).nullable(),
  })
  .refine(({ settings, modes, teams }) => modes[0] === settings.mode && (teams !== null) === shapeOf(settings).hasTeams, {
    message: 'the next match’s own mode comes first, and only a mode with teams has them',
    path: ['teams'],
  });

/**
 * "Who do you think won?", between the last pick and the scores. While it is open it says
 * only who has voted, never for whom, and there are no results yet. Once it is over, it
 * says how many votes each player got, and whether most votes went to a winner.
 */
const voteSchema = z.discriminatedUnion('isOpen', [
  z.strictObject({
    isOpen: z.literal(true),
    remainingMs: wholeNumber.max(maxVoteMs),
    votedIds: z.array(playerIdSchema),
  }),
  z.strictObject({
    isOpen: z.literal(false),
    /** Everyone still in the match, in seat order. */
    counts: z.array(z.strictObject({ playerId: playerIdSchema, votes: wholeNumber })),
    /** none: nobody voted. split: as many votes went to a winner as to someone else. */
    verdict: z.enum(['right', 'wrong', 'split', 'none']),
  }),
]);

/** A team's result. Its players share one build, so they share its score and its best and weakest pick. */
const teamResultSchema = z.strictObject({
  team: teamSchema,
  /** Who played for the team, in its order, including anyone who forfeited. */
  playerIds: z.array(playerIdSchema),
  /** Null for a team that everyone left. */
  rank: positiveNumber.nullable(),
  /** Null after a walkover, as are the two attributes. */
  score: wholeNumber.nullable(),
  bestAttribute: keySchema.nullable(),
  weakestAttribute: keySchema.nullable(),
  /** After a Clash: how many rounds the team won. Null in every other way to win. */
  roundsWon: wholeNumber.nullable(),
});

/**
 * "Luck or skill?": what explains the result. The server works it out from the ratings, so
 * only this may leave it. The best score that was possible never does, and neither does how
 * strong the cards were.
 */
export const luckOrSkillSchema = z
  .strictObject({
    /** Each player who finished, or each team, in the order of the results. */
    sides: z
      .array(
        z.strictObject({
          playerIds: z.array(playerIdSchema).min(1),
          /** In percent: 0 is what random placing gets on average, and 100 the best possible placing of the same cards. */
          placing: wholeNumber.max(100),
          /** Null in a mode where players choose their cards, because then it isn't luck. */
          luck: luckLabelKeySchema.nullable(),
        }),
      )
      .min(2),
    /** What put the winner ahead of second place: better cards, better placing or both. close: too close to call. */
    verdict: z.enum(['cards-and-placing', 'cards', 'placing', 'close']),
  })
  .refine(({ sides }) => sides.every(({ luck }) => (luck === null) === (sides[0]?.luck === null)), {
    message: 'either every side has a label for its luck or none has',
    path: ['sides'],
  });

const matchResultsSchema = z
  .strictObject({
    endReason: endReasonSchema,
    /** Two or more IDs mean a draw, except in a mode with teams, where teammates win together. */
    winnerIds: z.array(playerIdSchema),
    ranking: z.array(rankingEntrySchema),
    /** Each team, best first. Null in a mode without teams. */
    teams: z.array(teamResultSchema).nullable(),
    /** After a Clash, every round in the order it was fought. Null otherwise, and after a walkover. */
    rounds: z.array(clashRoundSchema).nullable(),
    /** Null after a walkover, and for the moment that it takes to work out. */
    luckOrSkill: luckOrSkillSchema.nullable(),
  })
  .refine(
    ({ endReason, ranking, teams, luckOrSkill }) => {
      if (luckOrSkill === null) return true;
      // A player who left early has no score, so there is nothing to explain about them.
      const inResults = teams?.map(({ playerIds }) => playerIds) ?? ranking.filter(({ score }) => score !== null).map(({ playerId }) => [playerId]);
      const explained = luckOrSkill.sides.map(({ playerIds }) => playerIds);
      return endReason === 'completed' && JSON.stringify(explained) === JSON.stringify(inResults);
    },
    { message: 'only a match played to the end is explained, with everyone who finished, in the order of the results', path: ['luckOrSkill'] },
  );

export const roomStateSchema = z
  .strictObject({
    version: wholeNumber,
    roomCode: roomCodeSchema,
    /** voting: every pick is made, and the results wait for the vote. clash: they wait for the Clash. */
    status: z.enum(['lobby', 'in_progress', 'voting', 'clash', 'finished', 'abandoned']),
    /** 1 for the room's first match, 2 for its first rematch, and so on. */
    matchNumber: positiveNumber,
    hostId: playerIdSchema,
    /** The settings of this match, or of the lobby. A rematch's settings are in rematch. */
    settings: roomSettingsSchema,
    attributes: z.array(publicAttributeSchema),
    players: z.array(publicPlayerSchema),
    /** Null outside a live match, and while a Mega draft's players look at the cards. */
    turn: publicTurnSchema.nullable(),
    /** Mega draft: the cards laid out at the start, in the order they're shown. Taken ones are in selections. Null in other modes. */
    openCards: z.array(publicCharacterSchema).max(maxOpenCards).nullable(),
    /** Mega draft: while everyone looks at the cards, before the first turn. Null otherwise. */
    look: lookSchema.nullable(),
    /** Bid war: the round being played. Null otherwise. */
    round: roundSchema.nullable(),
    selections: z.array(publicSelectionSchema),
    /** Null until the match ends. */
    results: matchResultsSchema.nullable(),
    /** Only while the results of a finished match are shown. */
    rematch: rematchSchema.nullable(),
    /** Null if the match had no vote: before it ends, after a walkover, or after everyone left. */
    vote: voteSchema.nullable(),
    /** Only while the Clash runs. Its rounds are in the results afterwards. */
    clash: clashSchema.nullable(),
  })
  .refine(({ status, turn, look, round }) => [turn, look, round].filter((part) => part !== null).length === (status === 'in_progress' ? 1 : 0), {
    message: 'a match in progress has a turn, in a Mega draft first the look at the cards, or in a Bid war a round, and only one of them',
    path: ['turn'],
  })
  .refine(({ status, results }) => (results !== null) === (status === 'finished' || status === 'abandoned'), {
    message: 'there must be results only after the match ends',
    path: ['results'],
  })
  .refine(({ status, rematch }) => rematch === null || status === 'finished', {
    message: 'there can be a rematch only after a finished match',
    path: ['rematch'],
  })
  .refine(({ status, vote }) => (vote?.isOpen === true) === (status === 'voting') && (vote === null || status !== 'in_progress'), {
    message: 'the vote is open only while the status is voting, and there is none during a match',
    path: ['vote'],
  })
  .refine(({ settings, players }) => players.every(({ team }) => (team !== null) === shapeOf(settings).hasTeams), {
    message: 'players have a team only in a mode with teams',
    path: ['players'],
  })
  .refine(
    ({ settings, turn }) => {
      const { hasTeams, hasOpenCards } = shapeOf(settings);
      if (turn === null) return true;
      return (hasTeams || turn.suggesterIds.length === 0) && (turn.suggestion === null || (hasTeams && !hasOpenCards)) && (turn.suggestedCard === null || (hasTeams && hasOpenCards));
    },
    { message: 'only teammates suggest: an attribute in a Team duel, a card in a Mega draft', path: ['turn'] },
  )
  .refine(({ settings, results, vote }) => (results === null || (results.teams !== null) === shapeOf(settings).hasTeams) && (shapeOf(settings).hasVote || vote === null), {
    message: 'only a mode with teams has team results, and only a mode with a vote has one',
    path: ['results'],
  })
  .refine(({ settings, results }) => results?.luckOrSkill?.sides.every(({ luck }) => (luck !== null) === shapeOf(settings).hasDealtCards) ?? true, {
    message: 'cards can be lucky only in a mode that deals them',
    path: ['results'],
  })
  .refine(({ settings, status, results, clash }) => (clash !== null) === (status === 'clash') && (clash === null || shapeOf(settings).hasClash) && (results?.rounds == null || shapeOf(settings).hasClash), {
    message: 'only a Clash has rounds, and its stage shows only while it runs',
    path: ['clash'],
  })
  .refine(
    ({ settings, status, turn, openCards, look }) => {
      const { hasOpenCards } = shapeOf(settings);
      const isCardOpen = (characterId: string) => openCards?.some((card) => card.characterId === characterId) ?? false;
      return (
        (openCards !== null) === (hasOpenCards && status !== 'lobby') &&
        (look === null || hasOpenCards) &&
        (turn === null || (turn.character === null) === hasOpenCards) &&
        (turn?.suggestedCard == null || isCardOpen(turn.suggestedCard.characterId))
      );
    },
    { message: 'only a Mega draft has open cards and a look at them, and its turns deal no card', path: ['openCards'] },
  )
  .refine(({ settings, status, round }) => (round !== null) === (shapeOf(settings).hasRounds && status === 'in_progress'), {
    message: 'only a Bid war has rounds, and it has nothing else',
    path: ['round'],
  });

export type RoomState = z.infer<typeof roomStateSchema>;
export type RoundState = z.infer<typeof roundSchema>;
export type RoundCard = z.infer<typeof roundCardSchema>;
export type RoundStep = z.infer<typeof roundStepSchema>;
export type RoomSettings = z.infer<typeof roomSettingsSchema>;
export type ModeKey = z.infer<typeof modeKeySchema>;
export type WinRuleKey = z.infer<typeof winRuleKeySchema>;
export type ClashLabelKey = z.infer<typeof clashLabelKeySchema>;
export type LuckLabelKey = z.infer<typeof luckLabelKeySchema>;
export type LuckOrSkill = z.infer<typeof luckOrSkillSchema>;
export type ClashRound = z.infer<typeof clashRoundSchema>;
export type ClashState = z.infer<typeof clashSchema>;
export type Team = z.infer<typeof teamSchema>;
export type TeamResult = z.infer<typeof teamResultSchema>;
export type EndReason = z.infer<typeof endReasonSchema>;
export type RankingEntry = z.infer<typeof rankingEntrySchema>;
export type MatchResults = z.infer<typeof matchResultsSchema>;
export type RematchState = z.infer<typeof rematchSchema>;
export type VoteState = z.infer<typeof voteSchema>;
