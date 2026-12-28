// The words of "Luck or skill?" on the results page. The server works everything out and
// sends only keys and percentages (see luckOrSkillSchema in shared/src/room.ts). The words
// are made here, because "you" is somebody else on every page.

import type { LuckLabelKey, LuckOrSkill, RoomState } from '@anime-draft/shared';

type Results = NonNullable<RoomState['results']>;

export const luckNames: Record<LuckLabelKey, string> = {
  'very-unlucky': 'Very unlucky',
  unlucky: 'Unlucky',
  average: 'Average cards',
  lucky: 'Lucky',
  'very-lucky': 'Very lucky',
};

/** False in a Mega draft and a Bid war. Players choose their cards there, so no cards are lucky. */
export const hasLuck = ({ sides }: LuckOrSkill): boolean => sides.some(({ luck }) => luck !== null);

/**
 * One sentence: what put the winner ahead of second place. sideOf says "You", "Kabir",
 * "Your team" or "Team 2" for the side with this player.
 */
export function describeVerdict(
  { ranking, rounds }: Results,
  luckOrSkill: LuckOrSkill,
  howToWin: RoomState['settings']['howToWin'],
  sideOf: (playerId: string) => string,
): string {
  // A team's players all have their team's rank, so any of them will do.
  const sides = luckOrSkill.sides.map(({ playerIds: [anyone = ''] }) => {
    const entry = ranking.find(({ playerId }) => playerId === anyone);
    return { name: sideOf(anyone), rank: entry?.rank, roundsWon: entry?.roundsWon ?? 0 };
  });
  const winner = sides.find(({ rank }) => rank === 1);
  const seconds = sides.filter(({ rank }) => rank === 2);

  if (!winner || seconds.length === 0) return 'Too close to call.'; // first place is shared
  if (luckOrSkill.verdict === 'close') {
    // A Clash can be won by the rounds alone, even with the lower score.
    const isWonByRounds = rounds !== null && seconds.every(({ roundsWon }) => winner.roundsWon > roundsWon);
    return isWonByRounds ? 'Cards and placing didn’t decide this one. The rounds did.' : 'Too close to call.';
  }

  const beaten = joinNames(seconds.map(({ name }) => insideSentence(name)));
  const isLowest = howToWin === 'lowest-score';
  if (hasLuck(luckOrSkill)) {
    const cards = isLowest ? 'weaker cards' : 'better cards';
    const how = {
      'cards-and-placing': `${cards} and better placing`,
      cards: `${cards}, not better placing`,
      placing: `better placing, not ${cards}`,
    }[luckOrSkill.verdict];
    return `${winner.name} beat ${beaten} with ${how}.`;
  }

  const cards = isLowest ? 'weaker cards' : 'stronger cards';
  return {
    'cards-and-placing': `${winner.name} picked ${cards} than ${beaten} and placed them better.`,
    cards: `${winner.name} picked ${cards} than ${beaten}, but didn’t place them better.`,
    placing: `${winner.name} beat ${beaten} with better placing, not by picking ${cards}.`,
  }[luckOrSkill.verdict];
}

/** "You" and "Your team" start with a small letter inside a sentence. */
const insideSentence = (name: string): string => (name === 'You' || name === 'Your team' ? name.toLowerCase() : name);

/** "Kabir", "Kabir and Mei", or "Kabir, Rin and Mei". */
const joinNames = (names: string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
