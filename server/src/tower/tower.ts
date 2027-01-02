// The moves of a run in the Tower: placing a card, a fight, giving up, and what each floor
// gives. Plain functions: the time and the random numbers are passed in, and nothing here
// saves anything.
//
// A saved run is PRIVATE, because it has ratings, weights and everyone who waits on the later
// floors. Only describeTower says what the player may see.

import type { StartFight, TitleKey, Tower, TowerRun } from '@anime-draft/shared';
import { towerSettings } from '../config/game.ts';
import type { RandomInt } from '../domain/match.ts';
import { countFeats, progressOf, type Progress } from '../xp/awards.ts';
import { describeLevel } from '../xp/levels.ts';
import { showTitles } from '../xp/news.ts';
import type { DrawnRun, TowerCharacter } from './draw.ts';
import { comparePrize, fight, fighterFor, type FightResult } from './fight.ts';

/** A fight that is over, with the characters by their IDs. */
type SavedFight = FightResult & { floor: number; opponent: number } & Pick<NonNullable<TowerRun['lastFight']>, 'prizeKey' | 'prize'>;

/** The part of a run that changes. */
export type RunState = {
  phase: TowerRun['phase'];
  build: { attributeKey: string; characterId: string }[];
  /** From 1. */
  floor: number;
  floorsCleared: number;
  lastFight: SavedFight | null;
  end: TowerRun['end'];
  xp: number;
  newTitles: TitleKey[];
};

/** Whose run it is. `accountId` is null for a guest, whose key has the hash of their token. */
export type RunOwner = { key: string; accountId: string | null };
export const accountKey = (accountId: string): string => `account:${accountId}`;
export const guestKey = (tokenHash: string): string => `guest:${tokenHash}`;

/** PRIVATE. One player has one, so a new run takes the place of the old one. */
export type SavedRun = {
  /** The key of its owner. */
  _id: string;
  runId: string;
  /** Counts the moves. */
  step: number;
  /** The day in India on which it started. Its XP belongs to that day. */
  day: string;
  drawn: DrawnRun;
  state: RunState;
  /** MongoDB deletes it at this time. It moves on with every move. */
  expiresAt: Date;
};

/** An account's record in the Tower. Missing until its first run. */
export type TowerRecord = {
  bestFloor: number;
  runs: number;
  /** The day of the last run that gave XP, and the highest floor paid for on it. */
  paidDay: string | null;
  paidFloor: number;
};

/** What an account has that the Tower can change. */
export type TowerProgress = Progress & { tower: TowerRecord };

export const noRecord: TowerRecord = { bestFloor: 0, runs: 0, paidDay: null, paidFloor: 0 };

/** Reads an account's own. */
export const progressWithTower = ({ tower = noRecord, ...account }: Partial<TowerProgress>): TowerProgress => ({ ...progressOf(account), tower });

export function makeRun({ ownerKey, runId, day, drawn }: { ownerKey: string; runId: string; day: string; drawn: DrawnRun }, expiresAt: Date): SavedRun {
  const state: RunState = { phase: 'draft', build: [], floor: 1, floorsCleared: 0, lastFight: null, end: null, xp: 0, newTitles: [] };
  return { _id: ownerKey, runId, step: 0, day, drawn, state, expiresAt };
}

// --- Moves. Null means that the rules don't allow it ---------------------------------------

/** A new title is news only until the next move, because the climb can go on after one. */
const move = (run: SavedRun, changes: Partial<RunState>): SavedRun => ({ ...run, step: run.step + 1, state: { ...run.state, newTitles: [], ...changes } });

/** Puts the card into a free attribute. After the last one, the climb starts. */
export function placeCard(run: SavedRun, attributeKey: string): SavedRun | null {
  const { attributes, cards } = run.drawn;
  const { phase, build } = run.state;
  const card = cards[build.length];
  const isFree = attributes.some(({ key }) => key === attributeKey) && build.every((slot) => slot.attributeKey !== attributeKey);
  if (phase !== 'draft' || !card || !isFree) return null;
  const isLast = build.length + 1 === attributes.length;
  return move(run, { build: [...build, { attributeKey, characterId: card.characterId }], phase: isLast ? 'choose' : 'draft' });
}

/** Fights this opponent for this prize. The last floor that was drawn has no prize, and whoever wins there has beaten the Tower. */
export function fightOpponent(run: SavedRun, { opponent: index, prizeKey }: Pick<StartFight, 'opponent' | 'prizeKey'>, randomInt: RandomInt): SavedRun | null {
  const { attributes, floors } = run.drawn;
  const { phase, build, floor, floorsCleared } = run.state;
  const opponent = floors[floor - 1]?.[index];
  const isTop = floor === floors.length;
  const isPrize = isTop ? prizeKey === null : attributes.some(({ key }) => key === prizeKey);
  if (phase !== 'choose' || !opponent || !isPrize) return null;

  const characters = charactersOf(run);
  const own = new Map(build.map(({ attributeKey, characterId }) => [attributeKey, characters.get(characterId)!]));
  const result = fight(attributes, own, opponent, randomInt);
  const prizeCharacter = prizeKey === null ? null : fighterFor(opponent, prizeKey);
  const prize = result.isWon && prizeKey !== null && prizeCharacter ? comparePrize(own.get(prizeKey)!, prizeCharacter, prizeKey) : null;
  const lastFight = { ...result, floor, opponent: index, prizeKey, prize };
  if (!result.isWon) return move(run, { phase: 'over', end: 'lost', lastFight });
  return move(run, {
    ...{ lastFight, floorsCleared: floorsCleared + 1 },
    build: build.map((slot) => (prize === 'taken' && slot.attributeKey === prizeKey ? { ...slot, characterId: prizeCharacter!.characterId } : slot)),
    ...(isTop ? { phase: 'over' as const, end: 'beaten' as const } : { floor: floor + 1 }),
  });
}

export const giveUp = (run: SavedRun): SavedRun | null => (run.state.phase === 'over' ? null : move(run, { phase: 'over', end: 'given-up' }));

// --- What an account gets ------------------------------------------------------------------

/** A run counts as soon as it starts. */
export const countRun = (progress: TowerProgress): TowerProgress => ({ ...progress, tower: { ...progress.tower, runs: progress.tower.runs + 1 } });

/**
 * For a floor that was cleared just now. Only the normal floors give XP, and the highest of
 * them gives Final Boss too. Only the best run of a day gives XP, so a floor that an earlier
 * run of that day was paid for gives none. One account has one run at a time, so the last
 * paid day is enough to know.
 *
 * Whoever beats the last floor gets the secret title, once. Not in a run that ends with the
 * normal floors, and not without a name for it in .env.
 */
export function payFloor(run: SavedRun, progress: TowerProgress, hasSecretTitle = false): { run: SavedRun; progress: TowerProgress } {
  const { floorsCleared, end } = run.state;
  const isTop = floorsCleared === towerSettings.floors.length;
  const { tower } = progress;
  const paidFloor = tower.paidDay === run.day ? tower.paidFloor : 0;
  const isNew = floorsCleared > paidFloor && floorsCleared <= towerSettings.floors.length;
  const xp = isNew ? towerSettings.xpPerFloor + (isTop ? towerSettings.xpForTop : 0) : 0;
  const { titleCounts, newTitles } = countFeats(progress, isTop ? ['final-boss'] : []);
  const hasBeatenAll = end === 'beaten' && floorsCleared > towerSettings.floors.length;
  if (hasBeatenAll && hasSecretTitle && !progress.titles.includes('secret')) newTitles.push('secret');
  return {
    run: { ...run, state: { ...run.state, xp: run.state.xp + xp, newTitles } },
    progress: {
      ...{ ...progress, xp: progress.xp + xp, titleCounts, titles: [...progress.titles, ...newTitles] },
      tower: { ...tower, bestFloor: Math.max(tower.bestFloor, floorsCleared), ...(isNew ? { paidDay: run.day, paidFloor: floorsCleared } : {}) },
    },
  };
}

// --- What the player sees ------------------------------------------------------------------

const charactersOf = ({ drawn }: SavedRun): Map<string, TowerCharacter> =>
  new Map([...drawn.cards, ...drawn.floors.flat(2)].map((character) => [character.characterId, character]));

/** Copies the fields by name. The saved character has its ratings. */
const show = ({ characterId, name, title, anime, imageUrl }: TowerCharacter) => ({ characterId, name, title, anime, imageUrl });

/** `progress` is null for a guest. `secretTitle` is PRIVATE, and goes only into the news of a run that has just won it. */
export function describeTower(run: SavedRun | null, progress: TowerProgress | null, secretTitle: string | null = null): Tower {
  const { floors, lookMs, resultMs } = towerSettings;
  return {
    run: run && describeRun(run, secretTitle),
    floors: floors.map(({ isBoss, fighters }) => ({ isBoss, fighters })),
    ...{ lookMs, resultMs },
    account: progress && { bestFloor: progress.tower.bestFloor, runs: progress.tower.runs, level: describeLevel(progress.xp) },
  };
}

/**
 * Before the first fight nothing here depends on a rating, except which part of the list the
 * opponents come from. Of the cards to come there is nothing, and of later floors only the
 * next boss of the normal ones.
 *
 * Above the normal floors, who is in a boss depends on ratings. So the player sees only the
 * boss of their own floor, and nothing says how many floors there are.
 */
function describeRun(run: SavedRun, secretTitle: string | null): TowerRun {
  const { runId, step, drawn, state } = run;
  const { phase, build, floor, floorsCleared, lastFight, end, xp, newTitles } = state;
  const news = showTitles(newTitles, secretTitle);
  const characters = charactersOf(run);
  const showId = (characterId: string) => show(characters.get(characterId)!);
  const card = phase === 'draft' ? drawn.cards[build.length] : undefined;
  // -1 above the normal floors: whoever waits on the floor stands in `opponents`.
  const bossIndex = towerSettings.floors.findIndex(({ isBoss }, index) => isBoss && index >= floor - 1);
  const boss = phase === 'over' ? undefined : drawn.floors[bossIndex]?.[0];
  return {
    ...{ runId, step, phase, floor, floorsCleared, end, xp },
    attributes: drawn.attributes.map(({ key, name, description }) => ({ key, name, description })),
    build: drawn.attributes.flatMap(({ key }) => build.filter(({ attributeKey }) => attributeKey === key).map(({ characterId }) => ({ attributeKey: key, character: showId(characterId) }))),
    card: card ? show(card) : null,
    opponents: phase === 'choose' ? drawn.floors[floor - 1]!.map((opponent) => opponent.map(show)) : [],
    nextBoss: boss ? { floor: bossIndex + 1, characters: boss.map(show) } : null,
    hasPrize: phase !== 'over' && floor < drawn.floors.length,
    lastFight: lastFight && {
      ...{ floor: lastFight.floor, isWon: lastFight.isWon, points: { you: lastFight.points.you, tower: lastFight.points.tower }, decidedBy: lastFight.decidedBy },
      ...{ prizeKey: lastFight.prizeKey, prize: lastFight.prize },
      opponent: drawn.floors[lastFight.floor - 1]![lastFight.opponent]!.map(show),
      rounds: lastFight.rounds.map(({ attributeKey, ownId, otherId, wonBy, label }) => ({ attributeKey, own: showId(ownId), other: showId(otherId), wonBy, label })),
    },
    ...{ newTitles: news.titles, ...news.name },
  };
}
