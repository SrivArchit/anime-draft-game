// "Luck or skill?" on the results page: how well each side placed its cards, how lucky the
// cards were, and what put the winner ahead of second place.
//
// Everything here is measured in worth: what a card brings in a slot, which is its rating
// times the slot's weight. When the lowest score wins, every worth is negative. More is then
// always better, so nothing else in this file has to know how the match was won.
//
// Worths and strengths are PRIVATE. Players get only what describeResult returns.

import type { LuckLabelKey, LuckOrSkill } from '@anime-draft/shared';
import { luckLabels, luckSettings } from '../config/game.ts';
import { isTeamMatch, picksOf, ratingOf, type DraftCharacter, type Match, type RandomInt } from './match.ts';
import { modeOf } from './modes/index.ts';
import { findBestTotal, ratePlacing, type Placing } from './placing.ts';
import { winRuleOf } from './winRules/index.ts';

/** PRIVATE. A player, or a team. `best` from their placing is how strong their cards were. */
type Side = Placing & { playerIds: string[]; rank: number; total: number };

/** PRIVATE. Why the match ended as it did, before anything is known about luck. */
export type Explanation = { sides: Side[]; verdict: LuckOrSkill['verdict'] };

/** Whether chance deals every card. In the other modes players choose theirs, so nobody's cards are lucky. */
export const hasDealtCards = ({ mode }: Match): boolean => modeOf(mode).cards.from === 'deck';

/** 1 when points help, and -1 when the lowest score wins. */
const signOf = ({ howToWin }: Match): 1 | -1 => (winRuleOf(howToWin).bestPick === 'raised-most' ? 1 : -1);

/** What each of these characters brings in each slot: a row for every character. */
function worthOf(characters: DraftCharacter[], match: Match): number[][] {
  const sign = signOf(match);
  return characters.map((character) => match.attributes.map(({ key, weight }) => sign * weight * ratingOf(character, key)));
}

/**
 * How well each side placed its cards, and what decided the match. Null after a walkover.
 * Players who left a Normal match early have no score, so only the others are compared. A
 * match played to the end always has at least two of them.
 */
export function explainMatch(match: Match): Explanation | null {
  const { results } = match;
  if (results?.endReason !== 'completed') return null;
  const entries = results.teams ?? results.ranking.map((entry) => ({ ...entry, playerIds: [entry.playerId] }));
  const finishers = entries.filter(({ score }) => score !== null);
  const sides = finishers.flatMap(({ playerIds, rank, score }) => rateSide(match, playerIds, rank, score) ?? []);
  return sides.length === finishers.length ? { sides, verdict: findVerdict(sides) } : null;
}

function rateSide(match: Match, playerIds: string[], rank: number | null, score: number | null): Side | null {
  const [anyone] = playerIds; // a team's players share one build
  if (anyone === undefined || rank === null || score === null) return null;
  const picks = picksOf(match, anyone);
  if (picks.length !== match.attributes.length) return null;

  // After a restart, a character may be gone from the game or have new ratings. The picks
  // before it keep the old ones, so the best placing can't be worked out any more.
  const characters = picks.flatMap(({ character, ratingVersion }) => {
    const found = match.pool.find(({ slug }) => slug === character.characterId);
    return found?.ratingVersion === ratingVersion ? [found] : [];
  });
  if (characters.length !== picks.length) return null;

  const total = signOf(match) * score;
  return { playerIds, rank, total, ...ratePlacing(worthOf(characters, match), total) };
}

/** What put the winner ahead of second place. When several share it, the winner has to be ahead of them all. */
function findVerdict(sides: Side[]): LuckOrSkill['verdict'] {
  const winner = sides.find(({ rank }) => rank === 1);
  const seconds = sides.filter(({ rank }) => rank === 2);
  if (!winner || seconds.length === 0) return 'close'; // nobody is second when first place is shared
  // The other way round too: a Clash can be won with the lower score.
  if (seconds.some(({ total }) => Math.abs(winner.total - total) < luckSettings.tooClose)) return 'close';

  const hasBetterCards = seconds.every(({ best }) => winner.best > best);
  // Compared as players see it, so that the sentence never disagrees with the percentages.
  const hasBetterPlacing = seconds.every(({ percent }) => winner.percent > percent);
  if (hasBetterCards) return hasBetterPlacing ? 'cards-and-placing' : 'cards';
  // Two sides can show the same percentage, such as 0%. Then the exact placing decides.
  return seconds.every(({ exact }) => winner.exact > exact) ? 'placing' : 'close';
}

/** What players get to see. randomStrengths is null in a mode where they choose their cards. */
export const describeResult = ({ sides, verdict }: Explanation, randomStrengths: number[] | null): LuckOrSkill => ({
  sides: sides.map(({ playerIds, percent, best }) => ({
    playerIds: [...playerIds],
    placing: percent,
    luck: randomStrengths && findLuck(best, randomStrengths),
  })),
  verdict,
});

/** A copy with only the fields that players may see. */
export const copyLuckOrSkill = ({ sides, verdict }: LuckOrSkill): LuckOrSkill => ({
  sides: sides.map(({ playerIds, placing, luck }) => ({ playerIds: [...playerIds], placing, luck })),
  verdict,
});

/**
 * Where cards this strong stand among random sets of cards. Sets that are just as strong
 * count half, so cards that are like all the others are average.
 */
export function findLuck(strength: number, randomStrengths: number[]): LuckLabelKey {
  const weaker = randomStrengths.filter((other) => other < strength).length;
  const same = randomStrengths.filter((other) => other === strength).length;
  const standing = (100 * (weaker + same / 2)) / randomStrengths.length;

  let label: LuckLabelKey = luckLabels[0].key;
  let from = 0;
  for (const { key, share } of luckLabels) {
    if (standing >= from) label = key;
    from += share;
  }
  return label;
}

/**
 * Makes a function that deals random cards to one side of this match, each time it is
 * called, and says how strong they are at their best placing.
 */
export function makeDealer(match: Match, randomInt: RandomInt): () => number {
  const deck = worthOf(match.pool, match);
  return () => findBestTotal(dealToOneSide(deck, match.attributes.length, countSides(match), randomInt));
}

/** The same text for every match that makeDealer treats the same. */
export const dealerKeyOf = (match: Match): string =>
  JSON.stringify([signOf(match), countSides(match), match.attributes.map(({ key, weight }) => [key, weight]), match.pool.map(({ slug }) => slug)]);

const countSides = (match: Match): number => (isTeamMatch(match) ? 2 : match.players.length);

/**
 * The cards that one side gets when a match is dealt. The sides take turns, so with 3 sides
 * it gets every third card. A deck that runs out is shuffled again, as in a match (see
 * deck.ts), so with few characters a side can get the same one twice.
 */
export function dealToOneSide<Card>(deck: readonly Card[], count: number, sideCount: number, randomInt: RandomInt): Card[] {
  const cards = [...deck];
  const dealt: Card[] = [];
  let deckNumber = 0;
  let used = 0; // how many this side has from this deck. They are moved to the start of the list.
  for (let turn = 0; turn < count; turn += 1) {
    const deckOfTurn = Math.floor((turn * sideCount) / cards.length);
    if (deckOfTurn !== deckNumber) {
      deckNumber = deckOfTurn;
      used = 0;
    }
    const chosen = used + randomInt(cards.length - used);
    const card = cards[chosen] as Card; // it is in range, so it isn't undefined
    cards[chosen] = cards[used] as Card;
    cards[used] = card;
    used += 1;
    dealt.push(card);
  }
  return dealt;
}
