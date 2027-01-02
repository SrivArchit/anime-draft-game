// The one place for attributes, weights and lobby options.
// Change them here and nowhere else.

import type { RankKey, TitleKey } from '@anime-draft/shared';

export type Attribute = {
  key: string;
  name: string;
  description: string;
  /** Whole number. All weights add up to 100. Never sent to players. */
  weight: number;
};

/**
 * The kanji is only decoration, and the short label stands in for the name where it can't
 * fit, such as above the vote's pictures on a phone. Matches don't use or save either.
 */
export type ConfiguredAttribute = Attribute & {
  kanji: string;
  short: string;
  /** Said during this attribute's Clash round, where the highest rating wins it. */
  clashNote?: string;
  /** How a daily question asks for the higher rating. Without it: "Who has more Speed?" */
  question?: string;
};

// This repository is public, so the weights here are only placeholders, all equal. The real
// ones come from ATTRIBUTE_WEIGHTS in .env. Never write a real weight in this file: a test
// fails if one of them is different.
//
// The descriptions have to fit on a small card, so keep them to about 25 letters.
// Short labels are 2 or 3 capital letters, so they fit above a small picture on a phone.
// docs/game-rules.md has the full guide for rating characters.
// After changing a kanji, run "npm run fonts:kanji".
export const attributes: ConfiguredAttribute[] = [
  { key: 'strength', name: 'Strength', kanji: '力', short: 'STR', weight: 10, description: 'Raw physical power' },
  { key: 'speed', name: 'Speed', kanji: '速', short: 'SPD', weight: 10, description: 'How fast they travel' },
  { key: 'durability', name: 'Durability', kanji: '耐', short: 'DUR', weight: 10, description: 'How much they can take' },
  { key: 'combatSkills', name: 'Combat Skills', kanji: '武', short: 'CMB', weight: 10, description: 'Fighting technique', question: 'Who has better Combat Skills?' },
  { key: 'abilities', name: 'Abilities', kanji: '技', short: 'ABL', weight: 10, description: 'Special techniques', question: 'Who has better Abilities?' },
  { key: 'support', name: 'Support', kanji: '援', short: 'SUP', weight: 10, description: 'Healing and teamwork', question: 'Who is better at Support?' },
  { key: 'trashBin', name: 'Trash Bin', kanji: '敗', short: 'TRB', weight: 10, description: 'How often they lose', clashNote: 'The more useless character wins this round.', question: 'Trash Bin: who loses more often?' },
  { key: 'iq', name: 'IQ', kanji: '知', short: 'IQ', weight: 10, description: 'Knowledge and planning', question: 'Who has a higher IQ?' },
  { key: 'battleIq', name: 'Battle IQ', kanji: '戦', short: 'BIQ', weight: 10, description: 'Tactics in a fight', question: 'Who has a higher Battle IQ?' },
  { key: 'aura', name: 'Aura', kanji: '気', short: 'AUR', weight: 10, description: 'Charisma and presence' },
];

export const lobbyOptions = {
  maxPlayers: [2, 3, 4],
  turnSeconds: [10, 15, 20],
  /** A match needs at least this many characters in its chosen categories. */
  minPoolSize: 10,
};

/** What a new lobby starts with. It also starts with every anime category. */
export const lobbyDefaults = { mode: 'normal', howToWin: 'highest-score', maxPlayers: 4, turnSeconds: 15 } as const;

/**
 * The Clash after the last pick: each round shows the attribute and the sides' characters
 * for lookMs, then the winner, the label and the points for resultMs.
 */
export const clashTiming = { lookMs: 2_000, resultMs: 2_000 };

/**
 * Bid war. Each side starts with this many coins. The face-down card names its anime only
 * while at least hintFrom characters it could be are left. In the last round everyone has
 * one slot left, so the server places both cards after lastLookMs.
 */
export const bidWarSettings = { coins: 100, hintFrom: 5, lastLookMs: 3_000 };

/**
 * How close a Clash round was: the gap between the winner's rating and the next best one.
 * A round gets the first label whose `from` the gap reaches. Players see only the name and
 * the phrase, never the gap. 0 means the best rating was shared, so nobody gets the point.
 */
export const clashLabels = [
  { key: 'neg', from: 35, name: 'Neg diff', phrase: 'Not even close' },
  { key: 'low', from: 20, name: 'Low diff', phrase: 'Easy win' },
  { key: 'mid', from: 10, name: 'Mid diff', phrase: 'Solid win' },
  { key: 'high', from: 4, name: 'High diff', phrase: 'Tough fight' },
  { key: 'extreme', from: 1, name: 'Extreme diff', phrase: 'Close call' },
  { key: 'even', from: 0, name: 'Dead even', phrase: 'No point' },
] as const;

/**
 * "Luck or skill?" on the results page. A side's cards get one of these labels, by where
 * they stand among random sets of cards from the same choice of anime. From the unluckiest
 * sets to the luckiest, `share` percent of them get each label.
 */
export const luckLabels = [
  { key: 'very-unlucky', share: 10 },
  { key: 'unlucky', share: 20 },
  { key: 'average', share: 40 },
  { key: 'lucky', share: 20 },
  { key: 'very-lucky', share: 10 },
] as const;

export const luckSettings = {
  /** How many random sets a side's cards are compared with. */
  sets: 2_000,
  /** They are worked out this many at a time, about half a millisecond, so no other match has to wait. */
  setsPerStep: 6,
  /** For how many choices of anime the server remembers them. */
  maxChoices: 200,
  /** Two scores less than this far apart are too close to call: half a point, as players see it. */
  tooClose: 50,
};

/**
 * The emoji a player can send during a match and on its results. Nothing is saved or sent
 * again later. A player can send one every gapMs, and the page shows each for about 3 seconds.
 */
export const reactions: { emoji: string[]; gapMs: number } = {
  emoji: ['😂', '😱', '🔥', '💀', '👏', '😭'],
  gapMs: 2_000,
};

/** How long a room stays open when nothing happens in it. */
export const roomTimes = {
  idleLobbyMs: 30 * 60_000,
  /** Counted from the match's end, or from the last Play again, undo or rematch setting. */
  endedMatchMs: 10 * 60_000,
  /** After a restart, the server brings back matches saved within this time. */
  keepSavedMs: 10 * 60_000,
  /** How often the server looks for rooms to close. */
  checkEveryMs: 60_000,
};

export const timing = {
  /** How long a disconnected player has to return before they forfeit. */
  graceMs: 10_000,
  /** The same, after the server restarts. */
  restartGraceMs: 60_000,
  /**
   * After a match, how long the results page holds an offline player's place for a
   * rematch, also after a restart. A host who is away for graceMs loses the role sooner.
   */
  resultsSeatMs: 2 * 60_000,
  /** The friends' vote after the last pick ends after this long, or sooner once everyone here has voted. */
  voteMs: 30_000,
  /** Added to every turn for network delay and the character reveal. Players never see it. */
  turnBufferMs: 1_500,
};

/** At most this many events in this time. */
export type Limit = { max: number; perMs: number };

export type Limits = {
  eventsPerConnection: Limit;
  roomsPerAddress: Limit;
  joinsPerAddress: Limit;
  /** New connections to the game, also those that are refused. */
  connectionsPerAddress: Limit;
  /** Open at the same time. */
  openPerAddress: number;
  /** /api/config, /api/showcase and /api/health together. */
  requestsPerAddress: Limit;
  /** Started matches and rematches. Each is saved, at about 11 KB, and the free database has 512 MB. */
  matchesPerAddress: Limit;
};

export const limits: Limits = {
  eventsPerConnection: { max: 10, perMs: 1_000 },
  // Loose, because everyone in a hostel or on a campus can share one address.
  roomsPerAddress: { max: 20, perMs: 10 * 60_000 },
  joinsPerAddress: { max: 30, perMs: 60_000 },
  connectionsPerAddress: { max: 200, perMs: 60_000 },
  openPerAddress: 100,
  requestsPerAddress: { max: 300, perMs: 60_000 },
  matchesPerAddress: { max: 200, perMs: 60 * 60_000 },
};

/**
 * Accounts. Like the limits above, these count in memory only. They are loose for each
 * address, because a hostel shares one, and wrong tries count for an account from one
 * address, so that nobody can lock a friend out by typing wrong passwords.
 */
export const accountLimits = {
  /** Every request to /api/account, right or wrong. */
  requestsPerAddress: { max: 300, perMs: 60_000 },
  signUpsPerAddress: { max: 20, perMs: 60 * 60_000 },
  /** Wrong passwords and recovery codes. A right one doesn't count. */
  wrongPerAccountAndAddress: { max: 10, perMs: 15 * 60_000 },
  wrongPerAddress: { max: 60, perMs: 15 * 60_000 },
  /** Much higher: only against many addresses that guess together. */
  wrongPerAccount: { max: 200, perMs: 60 * 60_000 },
  /**
   * Right passwords, wherever one is asked for, from all addresses together. Every check takes
   * processor time, and every sign-in is saved. Only someone who knows the password can use
   * these up. So recovery codes have a count of their own, just as high: the owner can still
   * set a new password then.
   */
  rightPerAccount: { max: 20, perMs: 10 * 60_000 },
} satisfies Record<string, Limit>;

export type AccountLimits = Record<keyof typeof accountLimits, Limit>;

export const accountSettings = {
  /** How long a player stays signed in after their last visit. */
  signInMs: 30 * 24 * 60 * 60_000,
  /** A visit makes it longer at most once a day, so not every visit writes to the database. */
  extendAfterMs: 24 * 60 * 60_000,
  /** A new sign-in ends the oldest ones of that account beyond this many. */
  signInsPerAccount: 10,
  /**
   * Password checks: OWASP's scrypt setting for 32 MB. One takes about half a second of one
   * processor core, so two run at once and a few more wait. When the line is full, the answer
   * is "Try again in a moment", so a flood of sign-ins can't slow down running matches.
   */
  scrypt: { N: 2 ** 15, r: 8, p: 3 },
  passwordsAtOnce: 1,
  passwordsWaiting: 4,
  /** How long a request waits for the database, and a signed-in player who enters a room. */
  databaseLimitMs: 8_000,
  enterLimitMs: 4_000,
};

/**
 * XP, for signed-in players. It is only for show: it never changes a game or anyone's chances.
 * The rules are in xp/awards.ts.
 */
export const xpSettings = {
  /** For playing a match to the end, and on top of it for winning or sharing first place. */
  finished: 20,
  won: 30,
  /** Only the first matches of a day against the same account count. */
  matchesPerOpponent: 10,
  /** A day starts at midnight in India, which is always 5 and a half hours ahead of UTC. */
  aheadOfUtcMs: 5.5 * 60 * 60_000,
  /** Level L starts at this many XP x L x (L - 1): level 2 at 50, level 3 at 150 and so on. */
  perLevel: 25,
  /** Two scores less than this far apart are close: 1 point, as players see it. */
  closeGap: 100,
  /** How well a side's cards must be placed for Perfect Fit, in percent. In a Mega draft players choose theirs. */
  perfectFit: 95,
  perfectFitInMegaDraft: 100,
  /** Broke Billionaire: how many rounds must still have been left. */
  brokeRoundsLeft: 3,
  /** No Mercy: how many Neg diff rounds. */
  negRounds: 2,
  /** How long the XP waits for "Luck or skill?" when that is late. Two titles need it. */
  luckWaitMs: 1_000,
  /** How long the server remembers which match gave whom XP. A saved match is kept as long, from its end. */
  keepMs: 30 * 24 * 60 * 60_000,
};

/** A rank for every level from `from` on, lowest first. */
export const ranks: { key: RankKey; name: string; from: number }[] = [
  { key: 'rookie', name: 'Rookie', from: 1 },
  { key: 'challenger', name: 'Challenger', from: 5 },
  { key: 'rival', name: 'Rival', from: 10 },
  { key: 'ace', name: 'Ace', from: 15 },
  { key: 'captain', name: 'Captain', from: 20 },
  { key: 'master', name: 'Master', from: 30 },
  { key: 'legend', name: 'Legend', from: 40 },
  { key: 'mythic', name: 'Mythic', from: 50 },
];

/**
 * In the order of the profile. `times`: how many matches it takes, days for Big Brain, or
 * runs for Final Boss. The feats are in xp/titles.ts, and those two in daily/ and tower/.
 */
export const titles: { key: TitleKey; name: string; how: string; times: number }[] = [
  { key: 'unlucky-genius', name: 'Unlucky Genius', how: 'Win with very unlucky cards.', times: 1 },
  { key: 'perfect-fit', name: 'Perfect Fit', how: 'Place your cards at 95%, or at 100% in a Mega draft.', times: 1 },
  { key: 'broke-billionaire', name: 'Broke Billionaire', how: 'Win a Bid war with 0 coins in the last 3 rounds.', times: 1 },
  { key: 'no-mercy', name: 'No Mercy', how: 'Win a Clash and at least 2 Neg diff rounds in it.', times: 1 },
  { key: 'trash-collector', name: 'Trash Collector', how: 'Win 5 matches where the lowest score wins.', times: 5 },
  { key: 'by-a-hair', name: 'By a Hair', how: 'Win by less than 1 point. Not in a Clash.', times: 1 },
  { key: 'so-close', name: 'So Close', how: 'Lose 3 times by less than 1 point. Not in a Clash.', times: 3 },
  { key: 'big-brain', name: 'Big Brain', how: 'Get all 5 daily questions right on 5 days.', times: 5 },
  { key: 'final-boss', name: 'Final Boss', how: 'Clear floor 10 of the Tower.', times: 1 },
];

/**
 * The daily questions: "Who has more Speed?", with two characters to choose from. Every player
 * gets their own. The rules are in daily/.
 */
export const dailySettings = {
  /** How long a player has for each. As in a match, bufferMs more pass before it counts as too late. */
  seconds: 15,
  bufferMs: timing.turnBufferMs,
  /**
   * How far apart the two ratings are, and how many questions a day are of that kind. They come
   * in a random order. Players never hear which kind a question is.
   */
  kinds: [
    { key: 'easy', from: 35, to: 100, count: 1 },
    { key: 'medium', from: 20, to: 34, count: 2 },
    { key: 'hard', from: 10, to: 19, count: 2 },
  ],
  xpPerRight: 10,
  /** On top of it, for all of them. */
  xpForAll: 20,
  /** How long the server keeps a day's questions. */
  keepMs: 30 * 24 * 60 * 60_000,
} as const;

/**
 * The Tower, for one player. All characters stand in a list by their weighted score, the
 * weakest first, and each floor draws its opponents from one part of it, in percent. A boss
 * waits alone. An opponent of several characters fights with the best of them in every
 * attribute. These numbers were tried with the real ratings. The rules are in tower/.
 */
export const towerSettings = {
  floors: [
    { from: 5, to: 35, fighters: 1, isBoss: false },
    { from: 25, to: 55, fighters: 1, isBoss: false },
    { from: 45, to: 75, fighters: 1, isBoss: false },
    { from: 72, to: 92, fighters: 1, isBoss: true },
    { from: 35, to: 65, fighters: 2, isBoss: false },
    { from: 50, to: 80, fighters: 2, isBoss: false },
    { from: 72, to: 95, fighters: 2, isBoss: true },
    { from: 50, to: 80, fighters: 3, isBoss: false },
    { from: 60, to: 90, fighters: 3, isBoss: false },
    { from: 85, to: 100, fighters: 3, isBoss: true },
  ],
  /** How many opponents the player can choose from on a floor without a boss. */
  choices: 3,
  /** For a cleared floor, and on top of it for the last of these. Floors above them give none. Only the best run of a day counts. */
  xpPerFloor: 5,
  xpForTop: 20,
  /** Each round of a fight shows both characters, then the result. Shorter than in a match's Clash. */
  lookMs: 800,
  resultMs: 800,
  /** How long the server keeps a run after its last move. */
  keepGuestMs: 24 * 60 * 60_000,
  keepAccountMs: 7 * 24 * 60 * 60_000,
  /** Every request to /api/tower, right or wrong. New runs have the limit of matches, with a count of their own. */
  requestsPerAddress: { max: 300, perMs: 60_000 },
};

/** How many questions there are in a day. */
export const dailyCount: number = dailySettings.kinds.reduce((sum, { count }) => sum + count, 0);

export const saving = {
  /** A save that takes longer counts as failed, so it can't block the saves after it. */
  timeLimitMs: 5_000,
  /** The wait after a failed save. It doubles each time, up to the longest one. */
  firstRetryMs: 1_000,
  longestRetryMs: 30_000,
  /** How long a server that is shutting down waits for its last saves. */
  shutdownLimitMs: 10_000,
};

/** For a host that starts the new server before it stops the old one. Only with HANDOVER=on. See handover.ts. */
export const handover = {
  /** The server that holds the rooms says so this often. */
  beatMs: 2_000,
  /** After this long without a word it counts as crashed, and the next server takes the rooms. */
  staleMs: 8_000,
  /** How often a new server asks for the rooms, and for how long one question counts. */
  askMs: 500,
  askedMs: 3_000,
  /** So long after its last word a server saves without asking first. This and the longest save fit into staleMs. */
  safeMs: 3_000,
  /** An old server without rooms looks this often for a new one, and ends itself after 3 minutes without any. */
  lookMs: 5_000,
  endAfterMs: 3 * 60_000,
};

export const startup = {
  /** The wait before trying again when the database can't be reached. */
  retryMs: 5_000,
};

/** An anime with fewer characters than this goes into Special Mentions. */
export const minCategorySize = 10;

/** The same attributes with the weights from .env. Null means that there are none, so the equal ones stay. */
export const withWeights = <Item extends Attribute>(list: Item[], weights: Record<string, number> | null): Item[] =>
  list.map((attribute) => ({ ...attribute, weight: weights?.[attribute.key] ?? attribute.weight }));

/** Throws if the attribute list is broken, so the server never starts with bad scoring. */
export function assertValidAttributes(list: Attribute[]): void {
  const keys = new Set(list.map((attribute) => attribute.key));
  if (keys.size !== list.length) throw new Error('Two attributes share the same key.');

  if (list.some(({ weight }) => !Number.isInteger(weight) || weight <= 0)) {
    throw new Error('Every attribute weight must be a whole number above 0.');
  }

  const total = list.reduce((sum, { weight }) => sum + weight, 0);
  if (total !== 100) throw new Error(`Attribute weights must add up to 100, but they add up to ${total}.`);
}
