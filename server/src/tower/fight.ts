// One fight of the Tower, by the rules of a Clash: a round for each attribute, and the higher
// rating gets the point. Plain functions: the random numbers are passed in.
//
// PRIVATE: ratings go in. What comes out has only who won each round and how close it was.

import type { ClashLabelKey, TowerFight } from '@anime-draft/shared';
import type { Attribute } from '../config/game.ts';
import { labelFor, orderRounds } from '../domain/clash.ts';
import type { RandomInt } from '../domain/match.ts';
import { scoreOf, type Opponent, type TowerCharacter } from './draw.ts';

/** The player's characters, by attribute. */
export type Build = ReadonlyMap<string, TowerCharacter>;

export type FightRound = { attributeKey: string; ownId: string; otherId: string; wonBy: 'you' | 'tower' | null; label: ClashLabelKey };
export type FightResult = Pick<TowerFight, 'isWon' | 'points' | 'decidedBy'> & { rounds: FightRound[] };

const ratingOf = (character: TowerCharacter | undefined, key: string): number => character?.ratings[key] ?? 0;

/** Who fights for an opponent: the best of a fusion, and the first of them if two are as good. */
export const fighterFor = (opponent: Opponent, key: string): TowerCharacter =>
  opponent.reduce((best, character) => (ratingOf(character, key) > ratingOf(best, key) ? character : best));

/** More points win, then the higher weighted score. If that is equal too, the player wins. */
export function fight(attributes: Attribute[], build: Build, opponent: Opponent, randomInt: RandomInt): FightResult {
  const rounds = attributes.map(({ key }) => {
    const [own, other] = [build.get(key), fighterFor(opponent, key)];
    if (!own) throw new Error('A fight needs a full build.');
    const gap = ratingOf(own, key) - ratingOf(other, key);
    const winner = gap > 0 ? you : tower;
    return { attributeKey: key, ownId: own.characterId, otherId: other.characterId, wonBy: gap === 0 ? [] : [winner], label: labelFor(Math.abs(gap)) };
  });
  const countFor = (side: string) => rounds.filter(({ wonBy }) => wonBy.includes(side)).length;
  const points = { you: countFor(you), tower: countFor(tower) };
  const lead = scoreOf(attributes, (key) => ratingOf(build.get(key), key)) - scoreOf(attributes, (key) => ratingOf(fighterFor(opponent, key), key));
  const decidedBy = points.you !== points.tower ? 'points' : lead !== 0 ? 'score' : 'equal';
  const sides = [you, tower].map((id) => ({ playerIds: [id], builderId: id }));
  return {
    ...{ points, decidedBy, isWon: decidedBy === 'points' ? points.you > points.tower : lead >= 0 },
    // As in a Clash, the order keeps the end open as long as it can.
    rounds: orderRounds(rounds, sides, randomInt).map((round) => {
      const { attributeKey, ownId, otherId, label } = rounds.find(({ attributeKey: key }) => key === round.attributeKey)!;
      const wonBy = round.wonBy.length === 0 ? null : round.wonBy[0] === you ? you : tower;
      return { attributeKey, ownId, otherId, wonBy, label };
    }),
  };
}

const you = 'you';
const tower = 'tower';

/** After a won fight, the opponent's character for the prize comes into the build, but only a better one. */
export function comparePrize(own: TowerCharacter, prize: TowerCharacter, key: string): 'taken' | 'own-was-better' | 'equal' {
  const gap = ratingOf(prize, key) - ratingOf(own, key);
  return gap > 0 ? 'taken' : gap < 0 ? 'own-was-better' : 'equal';
}
